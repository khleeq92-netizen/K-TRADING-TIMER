// K Trading Timer — end-to-end test in real Chromium with the extension loaded.
// Run: node tests/e2e.mjs   (needs Playwright and a Chromium build)
// Each check prints PASS or FAIL; the process exits non-zero on any failure.

import { createRequire } from 'node:module';
import { mkdtempSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const EXT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHOTS = process.env.KT_SHOTS || path.join(EXT, 'tests', 'screenshots');
mkdirSync(SHOTS, { recursive: true });
const profile = mkdtempSync(path.join(tmpdir(), 'kt-profile-'));

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function launch() {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    // The checks below are worked out in IST: run Chrome as a computer in India.
    env: { ...process.env, TZ: 'Asia/Kolkata' },
  });
  let [sw] = context.serviceWorkers();
  if (!sw) sw = await context.waitForEvent('serviceworker', { timeout: 15000 });
  const id = new URL(sw.url()).host;
  return { context, sw, id };
}

async function waitFor(fn, timeout = 10000, step = 200) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(step);
  }
  return last;
}

const storage = (sw, key) => sw.evaluate((k) => chrome.storage.local.get(k).then((r) => r[k]), key);
const alarmsApi = (sw) => sw.evaluate(() => chrome.alarms.getAll());
const notifs = (sw) => sw.evaluate(() => new Promise((r) => chrome.notifications.getAll(r)));

let { context, sw, id } = await launch();
const pageErrors = [];
function watch(page) {
  page.on('pageerror', (e) => pageErrors.push(`${page.url()}: ${e.message}`));
  page.on('console', (m) => m.type() === 'error' && pageErrors.push(`${page.url()}: ${m.text()}`));
  return page;
}

try {
  check('service worker registers (Manifest V3 module worker)', sw && id, `id ${id}`);
  const settings = await waitFor(() => storage(sw, 'kt_settings'));
  check('default settings saved on install (automatic time zone, NY 17:00 close, H4 like TradingView)', settings && settings.displayTz === 'auto' && settings.dailyConvention === 'ny1700' && settings.h4Alignment === 'daily');

  // ---------------------------------------------------------------- popup
  let popup = watch(await context.newPage());
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.waitForSelector('.candle-row');
  check('popup renders 5 session cards (4 Forex + NYSE)', (await popup.locator('.sess-card').count()) === 5);
  check('popup renders all 7 candle timeframes, M3 included', (await popup.locator('.candle-row .tf').allTextContents()).join(',') === 'M1,M3,M5,M15,H1,H4,D1');
  check('popup clock follows the computer (India): labelled IST', /IST$/.test(await popup.locator('.clock-time').textContent()));
  await sleep(600);
  await popup.screenshot({ path: path.join(SHOTS, 'popup.png') });
  await popup.evaluate(() => document.body.scrollTo(0, document.body.scrollHeight));
  await sleep(400);
  check('popup scrolls to the Custom Alarms section', await popup.locator('#sec-alarms').isVisible());
  await popup.screenshot({ path: path.join(SHOTS, 'popup-bottom.png') });
  await popup.evaluate(() => document.body.scrollTo(0, 0));

  // ---------------------------------------------------------------- sidebar
  const panelOpts = await sw.evaluate(() => chrome.sidePanel.getOptions({}));
  check('side panel is registered (sidepanel/sidepanel.html)', panelOpts && panelOpts.path === 'sidepanel/sidepanel.html' && panelOpts.enabled !== false, JSON.stringify(panelOpts));
  check('popup has an "Open in the sidebar" button', (await popup.locator('[data-action="sidebar"]').count()) === 1);
  await popup.click('[data-action="sidebar"]');
  const sideCtx = await waitFor(() => sw.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['SIDE_PANEL'] }).then((c) => c.length)), 4000);
  check('the popup closes itself after opening the sidebar', await waitFor(() => popup.isClosed(), 3000));
  popup = watch(await context.newPage());
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.waitForSelector('.candle-row');
  if (sideCtx) check('clicking it opens the side panel', true);
  else console.log('SKIP  side panel opening: headless Chromium does not show a side panel; checked the page itself below');
  const side = watch(await context.newPage());
  await side.setViewportSize({ width: 360, height: 900 });
  await side.goto(`chrome-extension://${id}/sidepanel/sidepanel.html`);
  await side.waitForSelector('.candle-row');
  await sleep(600);
  check('sidebar renders 5 sessions and all 7 candle timeframes at 360 px', (await side.locator('.sess-card').count()) === 5 && (await side.locator('.candle-row').count()) === 7);
  check('sidebar has dashboard-tab, window and settings buttons, no sidebar button', (await side.locator('.header-actions .icon-btn').count()) === 3 && (await side.locator('[data-action="sidebar"]').count()) === 0);
  const overflow = await side.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('sidebar fits its width with no sideways scrolling', overflow <= 0, `${overflow}px`);
  await side.screenshot({ path: path.join(SHOTS, 'sidebar.png'), fullPage: true });
  await side.setViewportSize({ width: 300, height: 900 });
  check('sidebar still fits at 300 px', (await side.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0);
  await side.close();

  // ---------------------------------------------------------------- 12. create via command
  await popup.fill('.cmd-input', '/timer 15m CPI');
  await popup.press('.cmd-input', 'Enter');
  let list = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.some((a) => a.title === 'CPI') ? l : null;
  });
  const cpi = list && list.find((a) => a.title === 'CPI');
  check('12. "/timer 15m CPI" creates a 15-minute alarm titled CPI', cpi && cpi.durationMs === 900000 && cpi.status === 'active' && cpi.expiresAt - cpi.createdAt === 900000, JSON.stringify(cpi));
  const scheduled = (await alarmsApi(sw)).find((a) => a.name === `kt-alarm:${cpi?.id}`);
  check('12. the alarm is scheduled with chrome.alarms at its absolute expiry', scheduled && Math.abs(scheduled.scheduledTime - cpi.expiresAt) < 5, scheduled ? `scheduled ${scheduled.scheduledTime - cpi.expiresAt} ms from expiry` : 'not found: ' + JSON.stringify((await alarmsApi(sw)).map((a) => a.name)) + ' stored: ' + JSON.stringify(list.map((a) => [a.id, a.title])));
  check('12. popup confirms the command', await waitFor(async () => /CPI: 15 minutes timer started/.test(await popup.locator('.cmd-hint').textContent()), 3000), await popup.locator('.cmd-hint').textContent());
  await popup.waitForSelector('.alarm .a-title');
  check('12. the alarm appears in the list with a countdown', /^1[45]:\d\d$/.test((await popup.locator('.alarm-active .a-count').first().textContent()).trim()));

  // ---------------------------------------------------------------- dashboard
  let dash = watch(await context.newPage());
  await dash.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  await dash.waitForSelector('.alarm');
  await dash.fill('.alarm-form input[aria-label="Duration"]', '5m');
  await dash.fill('.alarm-form input[aria-label="Alarm title"]', 'News');
  await dash.click('.alarm-form button[type="submit"]');
  list = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.length === 2 ? l : null;
  });
  check('12. dashboard form creates an alarm without a command', list && list.some((a) => a.title === 'News' && a.durationMs === 300000));
  check('12. each alarm has a unique id', list && new Set(list.map((a) => a.id)).size === list.length);
  await dash.screenshot({ path: path.join(SHOTS, 'dashboard.png') });

  // ---------------------------------------------------------------- 13. delete
  const news = list.find((a) => a.title === 'News');
  await dash.click(`.alarm button[aria-label="Delete News"]`);
  list = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.length === 1 ? l : null;
  });
  const leftAlarms = await alarmsApi(sw);
  check('13. ✕ deletes the alarm from storage and from chrome.alarms', list && list[0].title === 'CPI' && !leftAlarms.some((a) => a.name === `kt-alarm:${news.id}`));
  check('13. the popup list updates live (2 pages, one store)', await waitFor(async () => (await popup.locator('.alarm').count()) === 1));

  // ---------------------------------------------------------------- 14. clear all
  await popup.fill('.cmd-input', '/timer 1h London Entry');
  await popup.press('.cmd-input', 'Enter');
  await waitFor(async () => ((await storage(sw, 'kt_alarms')) || []).length === 2);
  await popup.fill('.cmd-input', '/timer clear');
  await popup.press('.cmd-input', 'Enter');
  list = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.length === 0 ? l : null;
  });
  const ktAlarms = (await alarmsApi(sw)).filter((a) => a.name.startsWith('kt-alarm:'));
  check('14. "/timer clear" removes every alarm and its schedule', list && list.length === 0 && ktAlarms.length === 0);

  // ---------------------------------------------------------------- live toolbar badge
  await popup.fill('.cmd-input', '/timer 57m PPI News');
  await popup.press('.cmd-input', 'Enter');
  await waitFor(async () => ((await storage(sw, 'kt_alarms')) || []).some((a) => a.title === 'PPI News'));
  check('badge shows the minutes left on the soonest alarm ("57m")', (await waitFor(async () => ((await sw.evaluate(() => chrome.action.getBadgeText({}))) === '57m'))));
  const tip = await sw.evaluate(() => chrome.action.getTitle({}));
  check('icon tooltip names the alarm and its end time', /PPI News: 57 minutes left \(ends \d\d:\d\d IST\)/.test(tip), tip.replace(/\n/g, ' | '));
  await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:command', text: '/timer 125s Badge Tick' }));
  check('badge switches to the sooner alarm ("3m")', await waitFor(async () => (await sw.evaluate(() => chrome.action.getBadgeText({}))) === '3m'));
  const badgeAlarm = (await alarmsApi(sw)).find((a) => a.name === 'kt-badge');
  check('a chrome.alarms alarm is set for the next badge change', badgeAlarm && badgeAlarm.scheduledTime - Date.now() < 6000, badgeAlarm ? `in ${Math.round((badgeAlarm.scheduledTime - Date.now()) / 1000)} s` : 'none');
  // Close every extension page: the badge must keep counting on its own.
  await popup.close();
  await dash.close();
  console.log('      all extension pages closed; waiting for the badge to tick from 3m to 2m…');
  const ticked = await waitFor(async () => (await sw.evaluate(() => chrome.action.getBadgeText({}))) === '2m', 12000, 250);
  check('badge counts down by itself with the popup and dashboard closed (3m → 2m)', ticked);
  await sw.evaluate(() => chrome.storage.local.get('kt_alarms').then(() => null));
  // Re-open the pages the rest of the test uses.
  popup = watch(await context.newPage());
  await popup.setViewportSize({ width: 420, height: 600 });
  await popup.goto(`chrome-extension://${id}/popup.html`);
  dash = watch(await context.newPage());
  await dash.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  await dash.waitForSelector('.candle-row');
  await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:clear' }));
  check('badge clears when no alarms remain', await waitFor(async () => (await sw.evaluate(() => chrome.action.getBadgeText({}))) === ''));

  // ---------------------------------------------------------------- pre-trade checklist
  {
    await dash.waitForSelector('.panel-checklist .ck-item');
    const grade = () => dash.locator('.ck-grade').textContent();
    const titles = await dash.locator('.ck-title').allTextContents();
    check('checklist: dashboard shows 6 confirmations, liquidity second', titles.length === 6 && /sell-side liquidity/.test(titles[1]) && /DEMAND/.test(titles[0]), titles.join(' | '));
    check('checklist: starts at 0/6 with "NO SETUP YET"', (await dash.locator('.ck-score').textContent()) === '0/6' && (await grade()) === 'NO SETUP YET');
    check('checklist: sweep and close boxes are locked until the UHV box is ticked', (await dash.locator('#ck-swept').isDisabled()) && (await dash.locator('#ck-close').isDisabled()));
    await dash.check('#ck-zone');
    check('checklist: 1 ticked = LOW PROBABILITY', (await grade()) === 'LOW PROBABILITY');
    await dash.selectOption('.ck-tf-liq', 'PDH/PDL');
    await dash.check('#ck-liquidity');
    await dash.check('#ck-cisd');
    check('checklist: 3 ticked = MEDIUM PROBABILITY', (await grade()) === 'MEDIUM PROBABILITY');
    await dash.check('#ck-uhv');
    check('checklist: 4 ticked = MEDIUM PROBABILITY', (await grade()) === 'MEDIUM PROBABILITY');
    await dash.check('#ck-swept');
    check('checklist: 5 ticked = HIGH PROBABILITY', (await grade()) === 'HIGH PROBABILITY');
    await dash.check('#ck-close');
    check('checklist: 6 ticked = HIGH PROBABILITY, 6/6, all met', (await grade()) === 'HIGH PROBABILITY' && (await dash.locator('.ck-score').textContent()) === '6/6' && /All 6 confirmations met/.test(await dash.locator('.ck-verdict').textContent()));
    const stored = await storage(sw, 'kt_checklist');
    check('checklist: ticks and the liquidity choice are saved', stored && Object.keys(stored.checks).length === 6 && stored.liq === 'PDH/PDL');
    check('checklist: the popup shows the same 6/6 live', await waitFor(async () => (await popup.locator('.ck-score').textContent()) === '6/6'));
    await dash.fill('.ck-note', 'Asia low swept');
    await dash.locator('.ck-note').press('Tab');
    await dash.click('.ck-actions .btn-gold');
    const log = await waitFor(async () => (await storage(sw, 'kt_checklist_log')) || null);
    check('checklist: "Log this setup" saves a high-probability entry with the note', Array.isArray(log) && log[0].grade === 'high' && log[0].note === 'Asia low swept' && log[0].liq === 'PDH/PDL', JSON.stringify(log && log[0]));
    check('checklist: the log row shows HIGH 6/6', /HIGH 6\/6/.test(await dash.locator('.ck-log-row').first().textContent()));
    await dash.screenshot({ path: path.join(SHOTS, 'checklist-dashboard.png') });
    await dash.uncheck('#ck-uhv');
    check('checklist: unticking UHV also clears sweep and close (3 left = MEDIUM)', (await dash.locator('.ck-score').textContent()) === '3/6' && (await grade()) === 'MEDIUM PROBABILITY');
    await dash.click('.ck-dir-sell');
    check('checklist: Sell switches the wording to SUPPLY / buy-side / HIGH swept', /SUPPLY/.test(await dash.locator('.ck-title').first().textContent()) && /buy-side liquidity/.test(await dash.locator('.ck-title').nth(1).textContent()));
    await dash.click('.panel-checklist .panel-actions .btn');
    check('checklist: Reset clears every tick', (await dash.locator('.ck-score').textContent()) === '0/6' && (await grade()) === 'NO SETUP YET');
  }

  // ---------------------------------------------------------------- news: ForexFactory calendar (served locally)
  {
    // A feed in the ForexFactory format, built around the current time, served
    // in place of nfs.faireconomy.media so the test never depends on the network.
    const iso = (ts) => new Date(Math.floor(ts / 60000) * 60000).toISOString().replace('.000Z', '+00:00');
    const t0 = Date.now();
    const cpiTs = Math.floor((t0 + 5 * 60000 + 70000) / 60000) * 60000; // warning (5 min lead) ~10–70 s from now
    const feed = [
      { title: 'CPI m/m', country: 'USD', date: iso(cpiTs), impact: 'High', forecast: '0.3%', previous: '0.2%' },
      { title: 'Core CPI m/m', country: 'USD', date: iso(cpiTs), impact: 'High', forecast: '0.3%', previous: '0.3%' },
      { title: 'Unemployment Claims', country: 'USD', date: iso(t0 + 26 * 3600000), impact: 'High', forecast: '225K', previous: '221K' },
      { title: 'Philly Fed Manufacturing Index', country: 'USD', date: iso(t0 + 27 * 3600000), impact: 'Medium', forecast: '', previous: '' },
      { title: 'Main Refinancing Rate', country: 'EUR', date: iso(t0 + 3 * 3600000), impact: 'High', forecast: '2.90%', previous: '2.65%' },
      { title: 'Old news', country: 'USD', date: iso(t0 - 5 * 3600000), impact: 'High', forecast: '', previous: '' },
    ];
    let feedHits = 0;
    await context.route('https://nfs.faireconomy.media/**', (route) => {
      feedHits++;
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(feed) });
    });
    await sw.evaluate(() => chrome.storage.local.get('kt_settings').then((r) => chrome.storage.local.set({ kt_settings: { ...r.kt_settings, newsLeadMinutes: 5 } })));
    await sw.evaluate(() => chrome.storage.local.remove('kt_news'));
    const nd = watch(await context.newPage());
    await nd.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
    await nd.waitForSelector('.candle-row');
    const rr = await nd.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:news-refresh' }));
    check('news: the calendar loads from the ForexFactory feed (served locally), keeping USD red folder only (4 of 6)', rr && rr.ok && feedHits >= 1 && (await storage(sw, 'kt_news')).events.length === 4, JSON.stringify(rr).slice(0, 160));
    const alarmsNews = await alarmsApi(sw);
    check('news: a refresh alarm is set for every 3 hours', alarmsNews.some((a) => a.name === 'kt-news-refresh' && a.periodInMinutes === 180), JSON.stringify(alarmsNews.map((a) => a.name)));
    const rows = await waitFor(async () => {
      const r = await nd.locator('.news-row').allTextContents();
      return r.length === 3 ? r : null;
    });
    check('news panel: only upcoming USD red-folder events (3), not EUR, orange or past', rows && rows.some((r) => r.startsWith('USDCPI m/m')) && rows.some((r) => r.startsWith('USDCore CPI m/m')) && /Unemployment Claims/.test(rows[2]) && !/Refinancing|Philly|Old news/.test(rows.join('|')), JSON.stringify(rows));
    const cpiTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(cpiTs));
    const cpiRow = rows && rows.find((r) => r.startsWith('USDCPI m/m'));
    check(`news panel: CPI shows ${cpiTime} IST, forecast and previous`, cpiRow && cpiRow.includes(`${cpiTime} IST`) && cpiRow.includes('F 0.3%') && cpiRow.includes('P 0.2%'), cpiRow);
    check('news panel: status names the source time and the 5-minute alerts', /USD · red folder · updated .* IST · alerts 5 min before and at release/.test(await nd.locator('.news-status').textContent()), await nd.locator('.news-status').textContent());
    // The 5-minute warning fires as a notification.
    const warnId = `kt-evt-news-warn-${cpiTs - 5 * 60000}`;
    const warned = await waitFor(async () => (await notifs(sw))[warnId], 90000, 500);
    check('news alert: "USD high-impact news in 5 minutes" notification fires on time', !!warned && (await notifs(sw))[warnId] !== undefined && Date.now() >= cpiTs - 5 * 60000 - 1500, warnId);
    const st = await storage(sw, 'kt_events_state');
    check('news alert: recorded once (dedupe key saved)', st.fired.filter((k) => k.startsWith('news:USD|CPI m/m|') && k.endsWith(':warn')).length === 1);
    // One-click reminder from the list.
    await nd.locator('.news-row', { hasText: 'Unemployment Claims' }).locator('.bell').click();
    const rem = await waitFor(async () => {
      const a = (await storage(sw, 'kt_alarms')) || [];
      const r = a.filter((x) => x.kind === 'reminder' && x.title.startsWith('USD Unemployment Claims'));
      return r.length === 2 ? r : null;
    });
    check('🔔 on a news row sets two reminders: 5 min before and at release', rem && rem.some((x) => x.title === 'USD Unemployment Claims in 5 min') && rem.every((x) => x.eventAt === Math.floor((t0 + 26 * 3600000) / 60000) * 60000), JSON.stringify(rem && rem.map((x) => x.title)));
    check('…and the row then shows ✓', await waitFor(async () => (await nd.locator('.news-row', { hasText: 'Unemployment Claims' }).locator('.bell').textContent()) === '✓'));
    // Template: NFP on Fri 8 Jan 2027 = 08:30 New York = 19:00 IST.
    await nd.locator('.tpl-box summary').click();
    await nd.locator('.tpl-form select').first().selectOption('nfp');
    await nd.locator('.tpl-form input[type="date"]').fill('2027-01-08');
    const prev = await nd.locator('.tpl-preview').textContent();
    check('template: NFP on 8 Jan 2027 previews 19:00 IST (08:30 New York, EST)', /Fri 8 Jan 19:00 IST \(08:30 New York, EST\)/.test(prev), prev);
    await nd.locator('.tpl-form select').nth(1).selectOption('15');
    await nd.locator('.tpl-form button[type="submit"]').click();
    const nfp = await waitFor(async () => {
      const a = (await storage(sw, 'kt_alarms')) || [];
      const r = a.filter((x) => x.title.startsWith('Non-Farm Payrolls'));
      return r.length === 2 ? r : null;
    });
    check('template: sets NFP reminders at 19:00 IST and 18:45 IST', nfp && nfp.some((x) => x.expiresAt === Date.parse('2027-01-08T13:30:00Z')) && nfp.some((x) => x.expiresAt === Date.parse('2027-01-08T13:15:00Z') && x.title === 'Non-Farm Payrolls (NFP) in 15 min'), JSON.stringify(nfp && nfp.map((x) => [x.title, new Date(x.expiresAt).toISOString()])));
    const chromeAl = await alarmsApi(sw);
    check('template: each reminder is scheduled with chrome.alarms', nfp && nfp.every((x) => chromeAl.some((a) => a.name === `kt-alarm:${x.id}`)));
    // Custom event in the trader's own time.
    await nd.locator('.tpl-form select').first().selectOption('custom');
    await nd.locator('.tpl-form input[type="text"]').fill('RBI Policy');
    await nd.locator('.tpl-form input[type="time"]').fill('10:00');
    await nd.locator('.tpl-form input[type="date"]').fill('2027-01-05');
    await nd.locator('.tpl-form select').nth(1).selectOption('0');
    await nd.locator('.tpl-form button[type="submit"]').click();
    const rbi = await waitFor(async () => ((await storage(sw, 'kt_alarms')) || []).find((x) => x.title === 'RBI Policy'));
    check('template: a custom event uses your own time zone (10:00 IST = 04:30 UTC)', rbi && rbi.expiresAt === Date.parse('2027-01-05T04:30:00Z'));
    await nd.screenshot({ path: path.join(SHOTS, 'dashboard-news.png') });
    // Clean up so the later alarm checks start from the same list as before.
    for (const a of (await storage(sw, 'kt_alarms')) || []) if (a.kind === 'reminder') await nd.evaluate((aid) => chrome.runtime.sendMessage({ type: 'kt:delete', id: aid }), a.id);
    await nd.close();
    await sw.evaluate(() => chrome.storage.local.get('kt_settings').then((r) => chrome.storage.local.set({ kt_settings: { ...r.kt_settings, newsLeadMinutes: 15 } })));
  }

  // ---------------------------------------------------------------- 15. firing + notification
  const r = await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:command', text: '/timer 3s Check Gold' }));
  check('a 3-second alarm is accepted', r && r.ok);
  const fired = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.find((a) => a.title === 'Check Gold' && a.status === 'fired');
  }, 10000);
  check('alarm fires on time (status becomes fired)', fired && fired.firedAt - fired.expiresAt < 1500, fired ? `fired ${fired.firedAt - fired.expiresAt} ms after expiry` : '');
  const n = await notifs(sw);
  check('15. a Chrome notification is created for the expired alarm', fired && n[`kt-alarm:${fired.id}`]);
  check('in-extension alert modal appears', await waitFor(() => dash.locator('.modal:not([hidden])').count()));
  check('modal says the timer expired', /Check Gold timer expired/.test(await dash.locator('.modal-title').textContent()));
  check('the expired alarm is highlighted in the list', (await dash.locator('.alarm-fired').count()) === 1);
  const offscreen = await sw.evaluate(() => chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] }));
  check('alarm sound: offscreen audio document was started', offscreen.length === 1);
  const badge = await sw.evaluate(() => chrome.action.getBadgeText({}));
  check('toolbar badge shows "!" for an unseen alarm', badge === '!');
  await dash.screenshot({ path: path.join(SHOTS, 'alarm-fired.png') });
  await dash.click('.modal .btn-gold');
  const dismissed = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.find((a) => a.id === fired.id && a.status === 'dismissed');
  });
  const cleared = await waitFor(async () => !(await notifs(sw))[`kt-alarm:${fired.id}`], 3000);
  check('Dismiss marks it seen and clears its notification', dismissed && cleared);

  // ---------------------------------------------------------------- duplicates
  await sw.evaluate((aid) => chrome.alarms.create(`kt-alarm:${aid}`, { when: Date.now() + 100 }), fired.id);
  await sleep(1500);
  const after = (await storage(sw, 'kt_alarms')).find((a) => a.id === fired.id);
  check('no duplicate: a repeated alarm event does not re-notify', after.status === 'dismissed' && !(await notifs(sw))[`kt-alarm:${fired.id}`]);

  // ---------------------------------------------------------------- settings + candle alerts
  const set = watch(await context.newPage());
  await set.goto(`chrome-extension://${id}/settings/settings.html`);
  await set.waitForSelector('#tfBody input');
  await set.check('input[data-tf="M1"][data-kind="close"]');
  const s2 = await waitFor(async () => {
    const s = await storage(sw, 'kt_settings');
    return s && s.candleAlerts.M1.close ? s : null;
  });
  check('settings page saves a change at once', !!s2);
  check('M1 warning is disabled with a 1-minute lead', await set.locator('input[data-tf="M1"][data-kind="warn"]').isDisabled());
  check('settings lists M3 with its own warning and at-close switches', (await set.locator('input[data-tf="M3"]').count()) === 2 && !(await set.locator('input[data-tf="M3"][data-kind="warn"]').isDisabled()));
  const market = await waitFor(async () => (await alarmsApi(sw)).find((a) => a.name === 'kt-market-events'));
  const nextMinute = Math.ceil(Date.now() / 60000) * 60000;
  check('candle alerts: one chrome.alarms alarm is set for the next M1 close', market && Math.abs(market.scheduledTime - nextMinute) < 60001 && market.scheduledTime % 60000 === 0, market ? new Date(market.scheduledTime).toISOString() : 'none');
  // Pin New York to fixed IST times: the hours convert from New York time.
  const nyRow = set.locator('tr[data-session="newyork"]');
  const isSummer = (await dash.evaluate(async () => (await import('../js/timezone.js')).zoneLabel('America/New_York'))) === 'EDT';
  await nyRow.locator('[data-f="basis"]').selectOption('ist');
  const pinned = await waitFor(async () => {
    const s = await storage(sw, 'kt_settings');
    return s.sessionConfig.newyork.basis === 'ist' ? s.sessionConfig.newyork : null;
  });
  check('settings: switching New York to Fixed IST converts its hours', pinned && pinned.open === (isSummer ? '17:30' : '18:30') && pinned.close === (isSummer ? '02:30' : '03:30'), JSON.stringify(pinned));
  await nyRow.locator('[data-f="open"]').fill('18:00');
  await nyRow.locator('[data-f="open"]').dispatchEvent('change');
  check('settings: a custom open time is saved', await waitFor(async () => (await storage(sw, 'kt_settings')).sessionConfig.newyork.open === '18:00'));
  check('dashboard: New York card shows the IST pin and 18:00 IST open', await waitFor(async () => /IST 18:00–/.test(await dash.locator('.sess-card', { hasText: 'New York' }).first().locator('.sess-ist').textContent()) && (await dash.locator('.sess-card .pin').count()) === 1));
  await set.screenshot({ path: path.join(SHOTS, 'settings-sessions.png'), fullPage: true });
  await nyRow.locator('[data-reset]').click();
  check('settings: "Default" restores New York to local 08:00–17:00', await waitFor(async () => {
    const c = (await storage(sw, 'kt_settings')).sessionConfig.newyork;
    return c.basis === 'local' && c.open === '08:00' && c.close === '17:00';
  }));
  await set.check('input[name="actionOpens"][value="sidebar"]');
  check('setting "icon opens Sidebar": no popup, panel opens on icon click', await waitFor(async () => {
    const popupPath = await sw.evaluate(() => chrome.action.getPopup({}));
    const b = await sw.evaluate(() => chrome.sidePanel.getPanelBehavior());
    return popupPath === '' && b.openPanelOnActionClick === true;
  }));
  await set.check('input[name="actionOpens"][value="popup"]');
  check('setting back to "Popup" restores the popup', await waitFor(async () => {
    const popupPath = await sw.evaluate(() => chrome.action.getPopup({}));
    const b = await sw.evaluate(() => chrome.sidePanel.getPanelBehavior());
    return popupPath.endsWith('/popup.html') && b.openPanelOnActionClick === false;
  }));
  await set.selectOption('select[name="leadMinutes"]', '5');
  check('lead time setting saved (5 minutes)', await waitFor(async () => (await storage(sw, 'kt_settings')).leadMinutes === 5));
  await set.click('#testNotif');
  check('15. "Send test notification" delivers a notification', await waitFor(async () => (await notifs(sw))['kt-test']));
  check('notification permission reads granted', /allows notifications/.test(await set.locator('#perm').textContent()));
  await set.screenshot({ path: path.join(SHOTS, 'settings.png'), fullPage: true });

  // Is the market open now? M1 alerts only fire while gold trades.
  const goldOpen = await dash.evaluate(async () => (await import('../js/market.js')).goldStatus(Date.now()).isOpen);
  if (goldOpen) {
    console.log('      waiting for the next M1 candle close (up to 62 s)…');
    const closeKey = await waitFor(async () => {
      const all = await notifs(sw);
      return Object.keys(all).find((k) => k.startsWith('kt-evt-candle-close-'));
    }, 65000, 500);
    check('8. M1 candle-close alert notification fires at the close', !!closeKey, closeKey || '');
    const ts = closeKey && Number(closeKey.split('-').pop());
    const st = await storage(sw, 'kt_events_state');
    check('candle alert recorded once (dedupe key saved before notifying)', st && st.fired.filter((k) => k === `candle:M1:close:${ts}`).length === 1);
    check('candle alert fired at a whole minute', ts % 60000 === 0);
  } else {
    console.log('SKIP  live M1 alert: the gold market is closed right now');
  }
  await sw.evaluate(() => chrome.storage.local.get('kt_settings').then((r) => chrome.storage.local.set({ kt_settings: { ...r.kt_settings, candleAlerts: { ...r.kt_settings.candleAlerts, M1: { warn: false, close: false } } } })));

  // ---------------------------------------------------------------- 16/17. restart + missed while closed
  await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:command', text: '/timer 6s Missed While Closed' }));
  await dash.evaluate(() => chrome.runtime.sendMessage({ type: 'kt:command', text: '/timer 2h FOMC' }));
  const before = await storage(sw, 'kt_alarms');
  const fomc = before.find((a) => a.title === 'FOMC');
  await context.close();
  console.log('      Chrome closed; waiting 9 s so one alarm expires while it is closed…');
  await sleep(9000);
  ({ context, sw, id } = await launch());
  const afterRestart = await waitFor(async () => {
    const l = await storage(sw, 'kt_alarms');
    return l && l.find((a) => a.title === 'Missed While Closed' && a.status === 'fired') ? l : null;
  }, 15000);
  const fomc2 = afterRestart && afterRestart.find((a) => a.id === fomc.id);
  check('16. active alarm survives a Chrome restart with the same expiry', fomc2 && fomc2.status === 'active' && fomc2.expiresAt === fomc.expiresAt);
  check('16. its chrome.alarms schedule is present after restart', await waitFor(async () => (await alarmsApi(sw)).some((a) => a.name === `kt-alarm:${fomc.id}`)));
  const missed = afterRestart && afterRestart.find((a) => a.title === 'Missed While Closed');
  check('17. an alarm that expired while Chrome was closed fires on restart', missed && missed.status === 'fired' && missed.missedMs > 2000, missed ? `fired ${Math.round(missed.missedMs / 1000)} s late` : '');
  check('17. …with a notification', missed && (await waitFor(async () => (await notifs(sw))[`kt-alarm:${missed.id}`])));
  const dash2 = watch(await context.newPage());
  await dash2.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  check('17. an alarm that expired with no page open shows its alert when a page opens', await waitFor(() => dash2.locator('.modal:not([hidden])').count()));

  // ---------------------------------------------------------------- 17/18. sleep, absolute time, IST
  const frozen = watch(await context.newPage());
  await frozen.clock.install({ time: new Date('2026-12-16T11:55:28Z') });
  await frozen.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  await frozen.waitForSelector('.candle-row');
  await frozen.clock.runFor(100);
  await frozen.evaluate(() => document.querySelector('.modal:not([hidden]) .btn-gold')?.click());
  await frozen.clock.runFor(100);
  const rows = async () => frozen.$$eval('.candle-row', (rs) => rs.map((r) => [r.querySelector('.tf').textContent, r.querySelector('.c-close').textContent, r.querySelector('.c-count').textContent]));
  const r1 = await rows();
  const tf = (rs, name) => rs.find((r) => r[0] === name) || [];
  check('18. IST display at Wed 17:25:28 IST: M1 17:26:00 (00:32), M5 17:30:00 (04:32)', tf(r1, 'M1')[1] === '17:26:00' && tf(r1, 'M1')[2] === '00:32' && tf(r1, 'M5')[1] === '17:30:00' && tf(r1, 'M5')[2] === '04:32', JSON.stringify(r1.slice(0, 3)));
  check('18. M3 17:27:00 IST (01:32)', tf(r1, 'M3')[1] === '17:27:00' && tf(r1, 'M3')[2] === '01:32', JSON.stringify(tf(r1, 'M3')));
  check('18. H1 17:30:00, H4 19:30:00 (TradingView alignment), D1 03:30:00 next day', tf(r1, 'H1')[1] === '17:30:00' && tf(r1, 'H4')[1] === '19:30:00' && tf(r1, 'H4')[2] === '2:04:32' && tf(r1, 'D1')[1] === '03:30:00' && /next day/.test(await frozen.locator('.c-day').nth(6).textContent()));
  check('18. header clock shows 17:25:28 IST', (await frozen.locator('.clock-time').textContent()).startsWith('17:25:2'));
  const sess = await frozen.$$eval('.sess-card', (cs) => cs.map((c) => [c.querySelector('.sess-name').textContent, c.querySelector('.badge').textContent, c.querySelector('.count').textContent, c.querySelector('.sess-ist').textContent]));
  check('18. London OPEN closing in 5:04:32 (13:30–22:30 IST)', sess[2][1] === 'OPEN' && sess[2][2] === '5:04:32' && /13:30–22:30/.test(sess[2][3]), JSON.stringify(sess[2]));
  check('18. New York CLOSED opening in 1:04:32 (18:30 IST)', sess[3][1] === 'CLOSED' && sess[3][2] === '1:04:32' && /18:30–03:30/.test(sess[3][3]));
  const nyse = await frozen.locator('.sess-card.exchange').textContent();
  check('NYSE card: CLOSED, 20:00–02:30 IST, opening bell in 2:34:32, first 30 min 20:00–20:30 IST', /CLOSED/.test(nyse) && /IST 20:00–02:30/.test(nyse) && /Opening bell in2:34:32/.test(nyse) && /First 30 min 20:00–20:30 IST \(09:30–10:00 EST\)/.test(nyse), nyse);
  const ov = await frozen.$$eval('.overlap', (rs) => rs.map((r) => r.textContent));
  check('overlaps listed: London × New York 18:30–22:30 IST, starts in 1:04:32', ov.some((t) => /London × New York18:30–22:30 IST/.test(t) && /starts in1:04:32/.test(t)), JSON.stringify(ov));
  check('overlaps listed: Sydney × Tokyo and Tokyo × London too', ov.some((t) => t.startsWith('Sydney × Tokyo')) && ov.some((t) => t.startsWith('Tokyo × London')));
  // Sleep: the clock jumps 3 h 7 min with no timers running in between.
  await frozen.clock.fastForward('03:07:00');
  await frozen.clock.runFor(1100);
  const r2 = await rows();
  // 11:55:28.1 + 3:07:00 + 1.1 s = 15:02:29.2 UTC (20:32:29 IST).
  const pageNow = await frozen.evaluate(() => Date.now());
  check('17. page clock jumped by 3 h 7 min', pageNow - Date.parse('2026-12-16T11:55:28Z') >= 11220000);
  check('17. after a 3 h 7 min jump (sleep), countdowns match the new time at once', tf(r2, 'M1')[1] === '20:33:00' && tf(r2, 'M1')[2] === '00:31' && tf(r2, 'M3')[1] === '20:33:00' && tf(r2, 'M5')[2] === '02:31' && tf(r2, 'H1')[1] === '21:30:00' && tf(r2, 'H1')[2] === '57:31', JSON.stringify(r2.slice(0, 5)));
  check('17. New York shows OPEN after the jump', (await frozen.locator('.sess-card .badge').nth(3).textContent()) === 'OPEN');
  const ovNow = await frozen.locator('.overlap.active').first().textContent();
  check('overlap shows as active after the jump: London × New York, ends in 1:57:31', /London × New York/.test(ovNow) && /OVERLAP NOW · ends in1:57:31/.test(ovNow), ovNow);
  const nyseDone = await frozen.locator('.sess-card.exchange').textContent();
  check('NYSE card after 10:00 New York: OPEN, first 30 min marked done', /OPEN/.test(nyseDone) && /First 30 min 20:00–20:30 IST.*done/.test(nyseDone), nyseDone);
  // Into the next day's first 30 minutes: Thu 09:45 EST = 14:45 UTC = 20:15 IST.
  await frozen.clock.fastForward('23:42:31');
  await frozen.clock.runFor(1000);
  const nyseFirst = await frozen.locator('.sess-card.exchange').textContent();
  check('NYSE card shows FIRST 30 with the time left in the opening stretch', /FIRST 30/.test(nyseFirst) && /ends in 14:5\d/.test(nyseFirst), nyseFirst);
  await frozen.setViewportSize({ width: 1280, height: 1100 });
  await sleep(400);
  await frozen.screenshot({ path: path.join(SHOTS, 'dashboard-nyse-first.png') });
  await frozen.setViewportSize({ width: 1280, height: 900 });
  await frozen.screenshot({ path: path.join(SHOTS, 'dashboard-fixed-time.png') });

  // Weekend view
  const wk = watch(await context.newPage());
  await wk.clock.install({ time: new Date('2026-12-19T12:00:00Z') });
  await wk.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  await wk.waitForSelector('.candle-row');
  await wk.clock.runFor(100);
  const goldTxt = await wk.locator('.gold-status').textContent();
  check('11. weekend: GOLD MARKET CLOSED, reopens Mon 04:30 IST in 1d 11:00:00', /CLOSED/.test(goldTxt) && /Weekend · reopens 04:30 IST \(Mon\)/.test(goldTxt) && /1d 11:00:00/.test(goldTxt), goldTxt);
  check('11. weekend: all five sessions CLOSED', (await wk.locator('.sess-card .badge-closed').count()) === 5);
  check('11. weekend: candle rows wait for the reopen (dimmed)', (await wk.locator('.candle-row.waiting').count()) === 7);
  await wk.screenshot({ path: path.join(SHOTS, 'dashboard-weekend.png') });

  // An install from before this fix: H4 UTC-aligned, no settings version.
  await sw.evaluate(() => chrome.storage.local.get('kt_settings').then((r) => { const o = { ...r.kt_settings, h4Alignment: 'utc' }; delete o.settingsVersion; return chrome.storage.local.set({ kt_settings: o }); }));
  const mig = watch(await context.newPage());
  await mig.goto(`chrome-extension://${id}/dashboard/dashboard.html`);
  await mig.waitForSelector('.candle-row');
  check('an older install switches to the TradingView H4 alignment on its own', await waitFor(async () => {
    const st = await storage(sw, 'kt_settings');
    return st.h4Alignment === 'daily' && st.settingsVersion === 2;
  }));
  await mig.close();

  // Light theme + 12-hour
  await sw.evaluate(() => chrome.storage.local.get('kt_settings').then((r) => chrome.storage.local.set({ kt_settings: { ...r.kt_settings, theme: 'light', hour12: true } })));
  await frozen.clock.runFor(1100);
  await frozen.evaluate(() => document.querySelector('.modal .btn-gold')?.click());
  await frozen.clock.runFor(600);
  check('settings: light theme applies live', (await frozen.evaluate(() => document.documentElement.dataset.theme)) === 'light');
  check('settings: 12-hour format applies live', / (AM|PM)$/.test((await frozen.locator('.c-close').first().textContent()).trim()));
  await frozen.screenshot({ path: path.join(SHOTS, 'dashboard-light.png') });

  check('no script errors on any page', pageErrors.length === 0, pageErrors.join(' | '));
} catch (err) {
  check('test run finished without an exception', false, err.stack || String(err));
} finally {
  await context.close().catch(() => {});
  rmSync(profile, { recursive: true, force: true });
}

// ---------------------------------------------------------------- a computer in Dubai
{
  const profile2 = mkdtempSync(path.join(tmpdir(), 'kt-dubai-'));
  const ctx = await chromium.launchPersistentContext(profile2, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
    env: { ...process.env, TZ: 'Asia/Dubai' },
  });
  try {
    let [sw2] = ctx.serviceWorkers();
    if (!sw2) sw2 = await ctx.waitForEvent('serviceworker', { timeout: 15000 });
    const id2 = new URL(sw2.url()).host;
    await waitFor(() => storage(sw2, 'kt_settings'));
    const p = await ctx.newPage();
    await p.clock.install({ time: new Date('2026-12-15T13:03:26Z') }); // 17:03:26 GST
    await p.setViewportSize({ width: 420, height: 600 });
    await p.goto(`chrome-extension://${id2}/popup.html`);
    await p.waitForSelector('.candle-row');
    await p.clock.runFor(1100);
    check('Dubai computer: popup clock reads 17:03 GST with no setup', /^17:03:2\d GST$/.test((await p.locator('.clock-time').textContent()).trim()), await p.locator('.clock-time').textContent());
    const rows = await p.locator('.candle-row').evaluateAll((els) => els.map((e) => [e.querySelector('.tf').textContent, e.querySelector('.c-close').textContent.trim()]));
    const get = (tf) => (rows.find((r) => r[0] === tf) || [])[1] || '';
    check('Dubai: H4 closes 18:00:00 GST, D1 closes 02:00:00 GST (New York 17:00)', get('H4').startsWith('18:00:00') && get('D1').startsWith('02:00:00'), JSON.stringify(rows));
    const ny = await p.locator('.sess-card', { hasText: 'New York' }).first().textContent();
    check('Dubai: New York session shown as GST 17:00–02:00', /GST 17:00–02:00/.test(ny), ny);
    const set = await ctx.newPage();
    await set.goto(`chrome-extension://${id2}/settings/settings.html`);
    await set.waitForSelector('#displayTz option', { state: 'attached' });
    await set.waitForFunction(() => document.getElementById('d1Help').textContent.includes('GST'));
    const first = await set.locator('#displayTz option').first().textContent();
    check('Dubai: settings offer "Automatic" (Asia/Dubai · GST) and it is selected', /Automatic.*Asia\/Dubai · GST/.test(first) && (await set.locator('#displayTz').inputValue()) === 'auto', first);
    check('Dubai: D1 help quotes 02:00 GST / 01:00 GST', /02:00 GST in winter and 01:00 GST/.test(await set.locator('#d1Help').textContent()));
  } catch (err) {
    check('Dubai run finished without an exception', false, err.stack || String(err));
  } finally {
    await ctx.close().catch(() => {});
    rmSync(profile2, { recursive: true, force: true });
  }
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
