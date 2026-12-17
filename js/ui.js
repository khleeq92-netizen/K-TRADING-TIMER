// K Trading Timer — dashboard UI shared by the popup and the full dashboard.
// The layout is built once; each second only text and bar widths change.
// Every number shown is recomputed from Date.now(), so a sleeping computer
// or a suspended page is correct again on its next tick.

import { resolveSessions, sessionOverlaps, sessionStatus } from './sessions.js';
import { TIMEFRAMES, candleInfo, dailyRollover } from './candle-timer.js';
import { goldStatus } from './market.js';
import { parseCommand } from './commands.js';
import { DEFAULT_SETTINGS, SETTINGS_KEY, loadSettings } from './settings-store.js';
import {
  CHECKLIST_KEY,
  CHECKLIST_LOG_KEY,
  HTF_OPTIONS,
  LIQ_OPTIONS,
  LTF_OPTIONS,
  liqShort,
  appendLog,
  checklistItems,
  evaluateChecklist,
  logEntry,
  logToCsv,
  normalizeChecklist,
  probabilityGrade,
  toggleCheck,
  verdictText,
} from './checklist.js';
import { NEWS_KEY, NEWS_LEADS, NEWS_TEMPLATES, followedNews, localInstant, templateById, templateInstant } from './news.js';
import {
  NEW_YORK,
  formatCountdown,
  formatDay,
  formatDuration,
  formatTime,
  relativeDay,
  zoneLabel,
  zonedParts,
} from './timezone.js';

const ALARMS_KEY = 'kt_alarms';

// ------------------------------------------------------------------ helpers

/** Creates an element: el('div', { class: 'x', text: 'hi' }, child, …). */
export function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) if (c) node.append(c);
  return node;
}

export function send(message) {
  return chrome.runtime.sendMessage(message).catch((err) => ({ ok: false, message: String(err.message || err) }));
}

export function applyTheme(settings) {
  document.documentElement.dataset.theme = settings.theme === 'light' ? 'light' : 'dark';
}

export const LOGO_SVG = `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="ktg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#F6E27A"/><stop offset=".55" stop-color="#D4AF37"/><stop offset="1" stop-color="#9C7A16"/></linearGradient></defs><circle cx="32" cy="34" r="24" fill="none" stroke="url(#ktg)" stroke-width="5"/><rect x="27" y="3" width="10" height="6" rx="2" fill="url(#ktg)"/><path d="M32 34 L32 19" stroke="url(#ktg)" stroke-width="4.5" stroke-linecap="round"/><path d="M32 34 L42 40" stroke="url(#ktg)" stroke-width="4.5" stroke-linecap="round"/><circle cx="32" cy="34" r="3.5" fill="url(#ktg)"/></svg>`;

// ------------------------------------------------------------------ app

/**
 * Mounts the dashboard into `root`.
 * mode 'popup' is compact; 'dashboard' lays the three sections out side by side.
 */
export async function mountApp(root, { mode = 'dashboard' } = {}) {
  let settings = await loadSettings();
  applyTheme(settings);
  let alarms = [];
  const fmt = (ts, seconds = true) => formatTime(ts, settings.displayTz, { hour12: settings.hour12, seconds });
  const zl = (ts) => zoneLabel(settings.displayTz, ts);

  // ---------------- header
  const clockEl = el('span', { class: 'clock-time mono' });
  const clockDay = el('span', { class: 'clock-day' });
  const headerActions = el('div', { class: 'header-actions' });
  // The side panel must be opened inside the click itself (Chrome requires a
  // user gesture), so the window id is looked up in advance.
  let windowId = null;
  if (chrome.windows) chrome.windows.getCurrent().then((w) => (windowId = w.id), () => {});
  const closeIfPopup = () => mode === 'popup' && window.close();
  if (mode !== 'dashboard') {
    headerActions.append(
      el('button', { class: 'icon-btn', title: 'Open dashboard in a tab', 'aria-label': 'Open dashboard in a tab', onclick: () => send({ type: 'kt:open-dashboard' }).then(closeIfPopup) }, iconExpand()),
      el('button', { class: 'icon-btn', title: 'Open dashboard in its own window', 'aria-label': 'Open dashboard in its own window', onclick: () => send({ type: 'kt:open-window' }).then(closeIfPopup) }, iconWindow()),
    );
  }
  if (mode !== 'sidebar' && chrome.sidePanel) {
    headerActions.append(
      el(
        'button',
        {
          class: 'icon-btn',
          title: 'Open in the sidebar',
          'aria-label': 'Open in the sidebar',
          'data-action': 'sidebar',
          onclick: () => {
            const target = windowId !== null ? { windowId } : null;
            const opening = target ? chrome.sidePanel.open(target) : chrome.windows.getCurrent().then((w) => chrome.sidePanel.open({ windowId: w.id }));
            opening.then(closeIfPopup, (err) => hint(`Could not open the sidebar: ${err.message || err}`, 'error'));
          },
        },
        iconSidebar(),
      ),
    );
  }
  headerActions.append(
    el('button', { class: 'icon-btn', title: 'Settings', 'aria-label': 'Settings', onclick: () => send({ type: 'kt:open-settings' }).then(closeIfPopup) }, iconGear()),
  );
  const logo = el('span', { class: 'logo' });
  logo.innerHTML = LOGO_SVG;
  const header = el(
    'header',
    { class: 'app-header' },
    el('div', { class: 'brand' }, logo, el('div', {}, el('div', { class: 'brand-name', text: 'K TRADING TIMER' }), el('div', { class: 'brand-sub', text: 'Sessions · XAUUSD candles · Alarms' }))),
    el('div', { class: 'clock' }, clockEl, clockDay),
    headerActions,
  );

  // ---------------- command bar
  const cmdInput = el('input', { class: 'cmd-input mono', type: 'text', placeholder: '/timer 15m CPI', 'aria-label': 'Timer command', autocomplete: 'off', spellcheck: 'false' });
  const cmdHint = el('div', { class: 'cmd-hint', text: 'Try /timer 15m CPI · /timer 1h London Entry · /timer clear' });
  const cmdForm = el(
    'form',
    {
      class: 'cmd-bar',
      onsubmit: async (ev) => {
        ev.preventDefault();
        const text = cmdInput.value.trim(); // "/timer 15m CPI" or plain "15m CPI"
        const parsed = parseCommand(text);
        if (parsed.action === 'error') return hint(parsed.message, 'error');
        const r = await send({ type: 'kt:command', text });
        if (!r || !r.ok) return hint((r && r.message) || 'Could not run that command.', 'error');
        if (r.action === 'open' && mode === 'popup') window.close();
        hint(r.message, 'ok');
        cmdInput.value = '';
      },
    },
    el('span', { class: 'cmd-prompt mono', text: '›' }),
    cmdInput,
    el('button', { class: 'btn btn-gold', type: 'submit', text: 'Run' }),
  );
  let hintTimer;
  function hint(text, kind) {
    cmdHint.textContent = text;
    cmdHint.dataset.kind = kind;
    clearTimeout(hintTimer);
    hintTimer = setTimeout(() => {
      cmdHint.textContent = 'Try /timer 15m CPI · /timer 1h London Entry · /timer clear';
      delete cmdHint.dataset.kind;
    }, 5000);
  }

  // ---------------- A. sessions
  const sessGrid = el('div', { class: 'sess-grid' });
  const overlapList = el('div', { class: 'overlap-list' });
  const overlapBlock = el('div', { class: 'overlaps' }, el('div', { class: 'sub-head', text: 'Session overlaps' }), overlapList);
  const sessionNote = el('p', { class: 'note' });
  let sessionRows = [];
  let overlapRows = new Map();
  function buildSessions() {
    sessionRows = resolveSessions(settings)
      .filter((s) => s.enabled)
      .map((s) => {
        const status = el('span', { class: 'badge' });
        const local = el('div', { class: 'sess-local' });
        const shown = el('div', { class: 'sess-ist mono' });
        const countLabel = el('span', { class: 'count-label' });
        const count = el('span', { class: 'count mono' });
        const bar = el('div', { class: 'bar-fill' });
        const firstLine = s.firstMinutes ? el('div', { class: 'sess-first' }) : null;
        const pinTo = s.basis === 'display' ? zoneLabel(s.tz) : s.basis.toUpperCase();
        const pinned = s.basis !== 'local' ? el('span', { class: 'pin', title: `Times pinned to ${pinTo}; they do not move with daylight saving`, text: pinTo }) : null;
        const card = el(
          'div',
          { class: `sess-card${s.kind === 'exchange' ? ' exchange' : ''}` },
          el('div', { class: 'sess-top' }, el('div', { class: 'sess-name' }, el('span', { class: 'flag', text: s.flag }), s.name, pinned), status),
          el('div', { class: 'sess-times' }, local, shown),
          firstLine,
          el('div', { class: 'sess-count' }, countLabel, count),
          el('div', { class: 'bar' }, bar),
        );
        return { s, card, status, local, shown, countLabel, count, bar, firstLine };
      });
    sessGrid.replaceChildren(...sessionRows.map((r) => r.card));
    if (!sessionRows.length) sessGrid.append(el('div', { class: 'empty', text: 'All sessions are hidden. Turn them on in Settings.' }));
    overlapRows = new Map();
    overlapList.replaceChildren();
    overlapBlock.hidden = !settings.showOverlaps;
    const custom = resolveSessions(settings).some((s) => s.basis !== 'local' || s.open !== defaultsFor(s.id).open || s.close !== defaultsFor(s.id).close);
    sessionNote.textContent =
      'Forex sessions are indicative hours, Monday to Friday; the NYSE row is the exchange’s regular 09:30–16:00 New York day (holidays not included). ' +
      (custom ? 'Some session times are customised in Settings. ' : 'Daylight saving is applied automatically; customise times in Settings.');
  }
  const sessionsSection = el(
    'section',
    { class: 'panel', 'aria-labelledby': 'sec-sessions' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'sec-sessions', text: 'Market Sessions' }), el('span', { class: 'panel-tag', text: 'Forex + NYSE' })),
    sessGrid,
    overlapBlock,
    sessionNote,
  );

  function tickOverlaps(now) {
    if (!settings.showOverlaps) return;
    const list = sessionOverlaps(resolveSessions(settings), now);
    const keys = list.map((o) => `${o.a.id}-${o.b.id}`);
    if (keys.join() !== [...overlapRows.keys()].join()) {
      overlapRows = new Map();
      overlapList.replaceChildren(
        ...list.map((o) => {
          const status = el('span', { class: 'ov-status' });
          const when = el('span', { class: 'ov-when mono' });
          const count = el('span', { class: 'ov-count mono' });
          const row = el('div', { class: 'overlap' }, el('div', { class: 'ov-pair', text: `${o.a.name} × ${o.b.name}` }), when, status, count);
          overlapRows.set(`${o.a.id}-${o.b.id}`, { row, status, when, count });
          return row;
        }),
      );
      if (!list.length) overlapList.append(el('div', { class: 'note', text: 'No two enabled sessions overlap with the current times.' }));
    }
    for (const o of list) {
      const v = overlapRows.get(`${o.a.id}-${o.b.id}`);
      v.row.classList.toggle('active', o.isActive);
      const startDay = relativeDay(o.startTs, now, settings.displayTz);
      v.when.textContent = `${fmt(o.startTs, false)}–${fmt(o.endTs, false)} ${zl(o.startTs)}${!o.isActive && startDay ? ` · ${startDay}` : ''}`;
      v.status.textContent = o.isActive ? 'OVERLAP NOW · ends in' : 'starts in';
      v.count.textContent = formatCountdown(o.remainingMs);
    }
  }

  // ---------------- B. gold candles
  const goldBadge = el('span', { class: 'badge' });
  const goldText = el('span', { class: 'gold-text' });
  const goldCount = el('span', { class: 'mono gold-count' });
  const candleRows = TIMEFRAMES.map((d) => {
    const close = el('span', { class: 'mono c-close' });
    const closeDay = el('span', { class: 'c-day' });
    const count = el('span', { class: 'mono c-count' });
    const bar = el('div', { class: 'bar-fill gold' });
    const row = el(
      'div',
      { class: 'candle-row' },
      el('div', { class: 'c-tf' }, el('span', { class: 'tf', text: d.id }), el('span', { class: 'tf-label', text: d.label })),
      el('div', { class: 'c-next' }, close, closeDay),
      count,
      el('div', { class: 'bar c-bar' }, bar),
    );
    return { d, row, close, closeDay, count, bar };
  });
  const candleHeadZone = el('span');
  const conventionNote = el('p', { class: 'note' });
  const goldSection = el(
    'section',
    { class: 'panel panel-gold', 'aria-labelledby': 'sec-gold' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'sec-gold', text: 'Gold Candle Timer — XAUUSD' })),
    el('div', { class: 'gold-status' }, el('span', { class: 'gold-label', text: 'GOLD MARKET' }), goldBadge, goldText, goldCount),
    el('div', { class: 'candle-head' }, el('span', { text: 'Timeframe' }), el('span', {}, 'Next close (', candleHeadZone, ')'), el('span', { text: 'Countdown' })),
    el('div', { class: 'candles' }, candleRows.map((r) => r.row)),
    conventionNote,
  );

  // ---------------- C. alarms
  const durInput = el('input', { class: 'input mono', type: 'text', placeholder: '15m', 'aria-label': 'Duration', autocomplete: 'off', spellcheck: 'false', required: true });
  const titleInput = el('input', { class: 'input', type: 'text', placeholder: 'Title, e.g. CPI', 'aria-label': 'Alarm title', maxlength: '80', autocomplete: 'off' });
  const formMsg = el('div', { class: 'form-msg' });
  const alarmForm = el(
    'form',
    {
      class: 'alarm-form',
      onsubmit: async (ev) => {
        ev.preventDefault();
        const parsed = parseCommand(`${durInput.value} ${titleInput.value}`.trim());
        if (parsed.action !== 'create') {
          formMsg.textContent = parsed.action === 'error' ? parsed.message : 'Enter a duration such as 30s, 15m, 1h or 2d.';
          formMsg.dataset.kind = 'error';
          return;
        }
        const r = await send({ type: 'kt:create', durationMs: parsed.durationMs, title: titleInput.value.trim() || parsed.title });
        if (!r || !r.ok) {
          formMsg.textContent = (r && r.message) || 'Could not start the timer.';
          formMsg.dataset.kind = 'error';
          return;
        }
        formMsg.textContent = `${r.alarm.title}: ${formatDuration(r.alarm.durationMs)} timer started.`;
        formMsg.dataset.kind = 'ok';
        durInput.value = '';
        titleInput.value = '';
      },
    },
    el('div', { class: 'form-row' }, durInput, titleInput, el('button', { class: 'btn btn-gold', type: 'submit', text: 'Start timer' })),
    el(
      'div',
      { class: 'presets' },
      ['30s', '1m', '5m', '15m', '30m', '1h', '4h'].map((p) =>
        el('button', { type: 'button', class: 'chip', text: p, onclick: () => { durInput.value = p; titleInput.focus(); } }),
      ),
    ),
    formMsg,
  );
  const alarmList = el('div', { class: 'alarm-list', 'aria-live': 'polite' });
  const clearAllBtn = el('button', { class: 'btn btn-ghost btn-sm', text: 'Clear all', onclick: () => confirmClear() });
  const clearDoneBtn = el('button', { class: 'btn btn-ghost btn-sm', text: 'Clear finished', onclick: () => send({ type: 'kt:clear-history' }) });
  const alarmsSection = el(
    'section',
    { class: 'panel', 'aria-labelledby': 'sec-alarms' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'sec-alarms', text: 'Custom Alarms' }), el('div', { class: 'panel-actions' }, clearDoneBtn, clearAllBtn)),
    alarmForm,
    alarmList,
  );
  let clearArmed = 0;
  function confirmClear() {
    if (Date.now() - clearArmed < 3000) {
      clearArmed = 0;
      clearAllBtn.textContent = 'Clear all';
      send({ type: 'kt:clear' });
      return;
    }
    clearArmed = Date.now();
    clearAllBtn.textContent = 'Click again to clear';
    setTimeout(() => (clearAllBtn.textContent = 'Clear all'), 3000);
  }

  // ---------------- D. high-impact news (ForexFactory) and news reminders
  let news = { events: [], fetchedAt: null, error: null };
  const newsLimit = mode === 'dashboard' ? 14 : 8;
  const newsStatus = el('div', { class: 'news-status' });
  const newsList = el('div', { class: 'news-list', 'aria-live': 'polite' });
  const refreshBtn = el('button', {
    class: 'btn btn-ghost btn-sm',
    text: 'Refresh',
    title: 'Load the latest ForexFactory calendar',
    onclick: async () => {
      refreshBtn.disabled = true;
      refreshBtn.textContent = 'Loading…';
      const r = await send({ type: 'kt:news-refresh' });
      refreshBtn.disabled = false;
      refreshBtn.textContent = 'Refresh';
      if (r && r.reason === 'disabled') newsStatus.textContent = 'News loading is off. Turn it on in Settings.';
    },
  });
  const newsSection = el(
    'section',
    { class: 'panel panel-news', 'aria-labelledby': 'sec-news' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'sec-news', text: 'USD Red-Folder News' }), el('span', { class: 'panel-tag red', text: 'ForexFactory' }), el('div', { class: 'panel-actions' }, refreshBtn)),
    newsStatus,
    newsList,
  );
  let newsViews = [];
  let newsKeys = '';

  function upcomingNews(now) {
    // Releases from the last 30 minutes stay on the list, marked as out.
    return followedNews(news.events).filter((n) => n.ts > now - 30 * 60000).slice(0, newsLimit);
  }

  function hasReminder(n) {
    return alarms.some((a) => a.status === 'active' && a.eventAt === n.ts && a.title.startsWith(`${n.currency} ${n.title}`));
  }

  function renderNews(now = Date.now()) {
    const list = upcomingNews(now);
    newsKeys = list.map((n) => `${n.id}:${hasReminder(n)}`).join();
    newsViews = [];
    if (!settings.newsEnabled) {
      newsList.replaceChildren(el('div', { class: 'empty', text: 'Automatic news loading is off. Turn it on in Settings → High-impact news.' }));
      return;
    }
    if (!news.fetchedAt) {
      newsList.replaceChildren(el('div', { class: 'empty', text: news.error ? 'Could not load the calendar yet. It will retry automatically.' : 'Loading this week’s calendar…' }));
      return;
    }
    if (!list.length) {
      newsList.replaceChildren(el('div', { class: 'empty', text: 'No more USD red-folder news this week.' }));
      return;
    }
    newsList.replaceChildren(
      ...list.map((n) => {
        const when = el('span', { class: 'mono n-when' });
        const count = el('span', { class: 'mono n-count' });
        const reminded = hasReminder(n);
        const bell = el('button', {
          class: `icon-btn bell${reminded ? ' on' : ''}`,
          title: reminded ? 'Reminder set (see Custom Alarms)' : `Remind me ${settings.newsLeadMinutes} min before and at release`,
          'aria-label': reminded ? `Reminder set for ${n.title}` : `Remind me about ${n.title}`,
          text: reminded ? '✓' : '🔔',
          disabled: reminded || n.ts <= now,
          onclick: async () => {
            const figures = [n.forecast && `Forecast ${n.forecast}`, n.previous && `Previous ${n.previous}`].filter(Boolean).join(' · ');
            const r = await send({ type: 'kt:remind', at: n.ts, title: `${n.currency} ${n.title}`, leadMinutes: settings.newsLeadMinutes, note: figures || 'ForexFactory high-impact news' });
            if (!r || !r.ok) hint((r && r.message) || 'Could not set the reminder.', 'error');
            else hint(`Reminder set: ${n.currency} ${n.title}.`, 'ok');
          },
        });
        const figures = [n.forecast && `F ${n.forecast}`, n.previous && `P ${n.previous}`].filter(Boolean).join(' · ');
        const row = el(
          'div',
          { class: `news-row impact-${n.impact}` },
          el('span', { class: 'n-dot', title: n.impact === 'high' ? 'High impact (red folder)' : 'Medium impact' }),
          el('div', { class: 'n-main' }, el('div', { class: 'n-title' }, el('span', { class: 'n-cur', text: n.currency }), n.title), el('div', { class: 'n-meta' }, when, figures ? el('span', { class: 'n-fig', text: figures }) : null)),
          count,
          bell,
        );
        newsViews.push({ n, row, when, count });
        return row;
      }),
    );
    tickNews(now);
  }

  function tickNews(now) {
    if (!settings.newsEnabled) return;
    const list = upcomingNews(now);
    if (list.map((n) => `${n.id}:${hasReminder(n)}`).join() !== newsKeys) return renderNews(now);
    for (const v of newsViews) {
      const day = formatDay(v.n.ts, settings.displayTz);
      const rel = relativeDay(v.n.ts, now, settings.displayTz);
      v.when.textContent = `${rel ? day : 'Today'} ${fmt(v.n.ts, false)} ${zl(v.n.ts)}`;
      const out = v.n.ts <= now;
      v.count.textContent = out ? 'OUT' : formatCountdown(v.n.ts - now);
      v.row.classList.toggle('released', out);
      v.row.classList.toggle('soon', !out && v.n.ts - now <= settings.newsLeadMinutes * 60000);
    }
    const who = 'USD · red folder';
    if (!settings.newsEnabled) newsStatus.textContent = '';
    else if (news.error && news.fetchedAt) newsStatus.textContent = `${who} · last loaded ${fmt(news.fetchedAt, false)} ${zl(news.fetchedAt)}; latest try failed: ${news.error}`;
    else if (news.error) newsStatus.textContent = `${who} · ${news.error}`;
    else if (news.fetchedAt) newsStatus.textContent = `${who} · updated ${fmt(news.fetchedAt, false)} ${zl(news.fetchedAt)}${dayNote(news.fetchedAt, now)}${settings.newsAlerts ? ` · alerts ${settings.newsLeadMinutes} min before and at release` : ' · alerts off'}`;
    newsStatus.dataset.kind = news.error ? 'error' : '';
  }

  // News reminder from a template: US releases at their usual New York time.
  const tplSelect = el('select', { class: 'input', 'aria-label': 'News event' }, NEWS_TEMPLATES.map((t) => el('option', { value: t.id, text: t.time ? `${t.name} · ${t.time} NY` : t.name })));
  const tplDate = el('input', { class: 'input mono', type: 'date', 'aria-label': 'Release date' });
  const tplTime = el('input', { class: 'input mono', type: 'time', step: '60', 'aria-label': 'Release time' });
  const tplTitle = el('input', { class: 'input', type: 'text', placeholder: 'Event name, e.g. Powell speech', maxlength: '60', 'aria-label': 'Event name' });
  const tplLead = el('select', { class: 'input', 'aria-label': 'Remind before' }, [0, ...NEWS_LEADS].map((m) => el('option', { value: String(m), text: m ? `${m} min before + at release` : 'Only at release' })));
  const tplDateLabel = el('span', { class: 'field-mini' });
  const tplTimeLabel = el('span', { class: 'field-mini' });
  const tplPreview = el('div', { class: 'tpl-preview' });
  const tplMsg = el('div', { class: 'form-msg' });
  function todayIn(tz) {
    const p = zonedParts(Date.now(), tz);
    return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
  }
  function tplInstant() {
    const t = templateById(tplSelect.value);
    if (t && t.time) {
      const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(tplDate.value);
      return d ? templateInstant(t, Number(d[1]), Number(d[2]), Number(d[3])) : null;
    }
    return localInstant(tplDate.value, tplTime.value, settings.displayTz);
  }
  function updateTpl() {
    const t = templateById(tplSelect.value);
    const fixed = !!(t && t.time);
    tplTime.hidden = fixed;
    tplTimeLabel.hidden = fixed;
    tplTitle.hidden = t.id !== 'custom' && t.id !== 'fed-speech';
    tplTitle.placeholder = t.id === 'fed-speech' ? 'Optional, e.g. Powell at Jackson Hole' : 'Event name, e.g. Powell speech';
    tplDateLabel.textContent = fixed ? 'US release date' : 'Date';
    tplTimeLabel.textContent = `Time (${zl(Date.now())})`;
    const at = tplInstant();
    const now = Date.now();
    if (at === null) {
      tplPreview.textContent = fixed ? `Released at ${t.time} New York time, ${t.when}.` : `Enter the date and time in your time zone (${zl(now)}).`;
      return;
    }
    const base = `${formatDay(at, settings.displayTz)} ${fmt(at, false)} ${zl(at)}`;
    const ny = fixed ? ` (${t.time} New York, ${zoneLabel(NEW_YORK, at)})` : '';
    const left = at > now ? ` · in ${formatCountdown(at - now)}` : ' · already passed';
    tplPreview.textContent = `${base}${ny}${left}${fixed ? ` · ${t.when}` : ''}`;
    tplPreview.dataset.kind = at > now ? '' : 'error';
  }
  tplSelect.addEventListener('change', updateTpl);
  tplDate.addEventListener('input', updateTpl);
  tplTime.addEventListener('input', updateTpl);
  const tplForm = el(
    'form',
    {
      class: 'tpl-form',
      onsubmit: async (ev) => {
        ev.preventDefault();
        const t = templateById(tplSelect.value);
        const at = tplInstant();
        if (at === null) {
          tplMsg.textContent = t.time ? 'Pick the release date.' : 'Enter the date and the time.';
          tplMsg.dataset.kind = 'error';
          return;
        }
        let title = t.id === 'custom' ? tplTitle.value.trim() : t.name;
        if (t.id === 'custom' && !title) {
          tplMsg.textContent = 'Give the event a name.';
          tplMsg.dataset.kind = 'error';
          return;
        }
        if (t.id === 'fed-speech' && tplTitle.value.trim()) title = tplTitle.value.trim();
        const r = await send({ type: 'kt:remind', at, title, leadMinutes: Number(tplLead.value), note: t.time ? `Usual release ${t.time} New York` : 'News reminder' });
        if (!r || !r.ok) {
          tplMsg.textContent = (r && r.message) || 'Could not set the reminder.';
          tplMsg.dataset.kind = 'error';
          return;
        }
        tplMsg.textContent = `Reminder set: ${title}, ${formatDay(at, settings.displayTz)} ${fmt(at, false)} ${zl(at)}.`;
        tplMsg.dataset.kind = 'ok';
        tplTitle.value = '';
      },
    },
    el('div', { class: 'tpl-grid' },
      el('label', { class: 'tpl-field wide' }, el('span', { class: 'field-mini', text: 'Event' }), tplSelect),
      el('label', { class: 'tpl-field' }, tplDateLabel, tplDate),
      el('label', { class: 'tpl-field' }, tplTimeLabel, tplTime),
      el('label', { class: 'tpl-field wide' }, tplTitle),
      el('label', { class: 'tpl-field wide' }, el('span', { class: 'field-mini', text: 'Remind me' }), tplLead),
    ),
    tplPreview,
    el('div', { class: 'tpl-actions' }, el('button', { class: 'btn btn-gold', type: 'submit', text: 'Set news reminder' })),
    tplMsg,
  );
  const tplBox = el('details', { class: 'tpl-box' }, el('summary', { text: 'News reminder from a template (NFP, CPI, FOMC…)' }), tplForm);
  tplBox.addEventListener('toggle', () => {
    if (tplBox.open && !tplDate.value) tplDate.value = todayIn(settings.displayTz);
    updateTpl();
  });
  alarmsSection.insertBefore(tplBox, alarmList);

  // ---------------- modal for expired alarms
  const modalTitle = el('div', { class: 'modal-title' });
  const modalText = el('div', { class: 'modal-text' });
  const modalBtn = el('button', { class: 'btn btn-gold', text: 'Dismiss' });
  const modal = el(
    'div',
    { class: 'modal', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'kt-modal-title', hidden: true },
    el('div', { class: 'modal-card' }, el('div', { class: 'modal-icon', text: '⏰' }), Object.assign(modalTitle, { id: 'kt-modal-title' }), modalText, modalBtn),
  );
  let modalId = null;
  modalBtn.addEventListener('click', async () => {
    const id = modalId;
    modal.hidden = true;
    modalId = null;
    if (id) await send({ type: 'kt:dismiss', id });
  });
  function showModal(alarm) {
    modalId = alarm.id;
    const late = alarm.missedMs > 60000 ? ` · due ${fmt(alarm.expiresAt)} ${zl(alarm.expiresAt)}` : '';
    if (alarm.kind === 'reminder') {
      modalTitle.textContent = `🔔 ${alarm.title}`;
      const at = alarm.eventAt || alarm.expiresAt;
      modalText.textContent = `Release at ${fmt(at, false)} ${zl(at)}${alarm.note ? ` · ${alarm.note}` : ''}${late}`;
    } else {
      modalTitle.textContent = `${alarm.title} timer expired`;
      modalText.textContent = `${formatDuration(alarm.durationMs)} completed${late}`;
    }
    modal.hidden = false;
    modalBtn.focus();
  }


  // ---------------- E. pre-trade checklist (the trader's own confirmations)
  let checklist = normalizeChecklist(null);
  let checklistLog = [];
  const ckList = el('div', { class: 'ck-list' });
  const ckScore = el('span', { class: 'ck-score mono' });
  const ckBarFill = el('div', { class: 'bar-fill' });
  const ckGrade = el('div', { class: 'ck-grade', role: 'status', 'aria-live': 'polite' });
  const ckVerdict = el('div', { class: 'ck-verdict' });
  const ckNote = el('input', { class: 'ck-note', type: 'text', maxlength: '200', placeholder: 'Note (optional), e.g. Asia low swept, London open', 'aria-label': 'Setup note' });
  const ckLogList = el('div', { class: 'ck-log' });
  const dirBtns = ['buy', 'sell'].map((d) =>
    el('button', {
      type: 'button',
      class: `ck-dir ck-dir-${d}`,
      'data-dir': d,
      text: d === 'buy' ? '▲ Buy · demand' : '▼ Sell · supply',
      onclick: () => saveChecklist({ ...checklist, direction: d, updatedAt: Date.now() }),
    }),
  );
  const ckReset = el('button', { class: 'btn btn-ghost btn-sm', text: 'Reset', title: 'Untick everything for the next trade', onclick: () => saveChecklist({ ...checklist, checks: {}, note: '', updatedAt: Date.now() }) });
  const ckLogBtn = el('button', {
    class: 'btn btn-gold btn-sm',
    text: 'Log this setup',
    title: 'Save this check to your setup log',
    onclick: async () => {
      const entry = logEntry(checklist);
      await chrome.storage.local.set({ [CHECKLIST_LOG_KEY]: appendLog(checklistLog, entry) });
      hint(`Setup logged: ${probabilityGrade(evaluateChecklist(checklist)).label.toLowerCase()} (${entry.done}/${entry.total}).`, 'ok');
    },
  });
  const ckCsvBtn = el('button', {
    class: 'btn btn-ghost btn-sm',
    text: 'Export CSV',
    title: 'Download your setup log as a CSV file',
    onclick: () => {
      if (!checklistLog.length) return hint('The setup log is empty.', 'error');
      const csv = logToCsv(checklistLog, (ts) => `${formatDay(ts, settings.displayTz)} ${fmt(ts, false)} ${zl(ts)}`);
      const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv' })), download: 'k-trading-timer-setups.csv' });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    },
  });
  ckNote.addEventListener('change', () => saveChecklist({ ...checklist, note: ckNote.value, updatedAt: Date.now() }));
  const checklistSection = el(
    'section',
    { class: 'panel panel-checklist', 'aria-labelledby': 'sec-checklist' },
    el('div', { class: 'panel-head' }, el('h2', { id: 'sec-checklist', text: 'Pre-Trade Checklist' }), el('span', { class: 'panel-tag', text: 'XAUUSD' }), el('div', { class: 'panel-actions' }, ckReset)),
    el('div', { class: 'ck-dirs', role: 'group', 'aria-label': 'Trade direction' }, ...dirBtns),
    ckGrade,
    el('div', { class: 'ck-progress' }, ckScore, el('div', { class: 'bar' }, ckBarFill)),
    ckVerdict,
    ckList,
    ckNote,
    el('div', { class: 'ck-actions' }, ckLogBtn, ckCsvBtn),
    ckLogList,
  );

  async function saveChecklist(next) {
    checklist = normalizeChecklist(next);
    renderChecklist();
    await chrome.storage.local.set({ [CHECKLIST_KEY]: checklist });
  }

  function renderChecklist() {
    const s = checklist;
    const r = evaluateChecklist(s);
    dirBtns.forEach((b) => b.classList.toggle('on', b.dataset.dir === s.direction));
    ckScore.textContent = `${r.done}/${r.total}`;
    ckBarFill.style.width = `${(r.done / r.total) * 100}%`;
    const g = probabilityGrade(r);
    checklistSection.dataset.grade = g.level;
    ckGrade.textContent = g.label;
    ckVerdict.textContent = verdictText(r);
    if (document.activeElement !== ckNote) ckNote.value = s.note;
    const items = checklistItems(s.direction);
    ckList.replaceChildren(
      ...items.map((it, i) => {
        const checked = !!s.checks[it.id];
        const blocked = it.needs && !s.checks[it.needs];
        const needNo = it.needs ? items.findIndex((x) => x.id === it.needs) + 1 : 0;
        const box = el('input', { type: 'checkbox', id: `ck-${it.id}`, 'data-id': it.id });
        box.checked = checked;
        box.disabled = !!blocked;
        box.addEventListener('change', () => saveChecklist(toggleCheck(checklist, it.id, box.checked)));
        let picker = null;
        if (it.option) {
          const opts = { htf: HTF_OPTIONS, liq: LIQ_OPTIONS, ltf: LTF_OPTIONS }[it.option];
          const label = { htf: 'Zone timeframe', liq: 'Liquidity taken', ltf: 'CISD timeframe' }[it.option];
          picker = el('select', { class: `ck-tf ck-tf-${it.option} mono`, 'aria-label': label }, ...opts.map((o) => el('option', { value: o, text: it.option === 'liq' ? liqShort(o) : o })));
          picker.value = s[it.option];
          picker.addEventListener('change', () => saveChecklist({ ...checklist, [it.option]: picker.value, updatedAt: Date.now() }));
        }
        return el(
          'div',
          { class: `ck-item${checked ? ' done' : ''}${blocked ? ' blocked' : ''}` },
          el('span', { class: 'ck-num', text: String(i + 1) }),
          box,
          el('label', { for: `ck-${it.id}`, class: 'ck-text' }, el('span', { class: 'ck-title', text: it.title }), el('span', { class: 'ck-help', text: blocked ? `Tick ${needNo} (UHV candle) first.` : it.help })),
          picker,
        );
      }),
    );
    const shown = checklistLog.slice(0, mode === 'dashboard' ? 5 : 3);
    ckLogList.replaceChildren(
      ...(shown.length ? [el('div', { class: 'ck-log-head', text: `Setup log (${checklistLog.length})` })] : []),
      ...shown.map((e) =>
        el(
          'div',
          { class: `ck-log-row grade-${e.grade || probabilityGrade(e).level}` },
          el('span', { class: 'mono', text: `${relativeDay(e.at, Date.now(), settings.displayTz)} ${fmt(e.at, false)}` }),
          el('span', { class: `ck-log-dir ${e.direction}`, text: e.direction === 'sell' ? 'SELL' : 'BUY' }),
          el('span', { class: 'mono', text: `${e.htf} zone · ${e.liq ? `${liqShort(e.liq)} liq · ` : ''}${e.ltf} CISD` }),
          el('span', { class: 'ck-log-score mono', text: `${{ high: 'HIGH', medium: 'MED', low: 'LOW', none: '-' }[e.grade || probabilityGrade(e).level]} ${e.done}/${e.total}` }),
          e.note ? el('span', { class: 'ck-log-note', text: e.note }) : null,
        ),
      ),
    );
  }

  buildSessions();

  // ---------------- assemble
  const main = el('main', { class: `app-main mode-${mode}` }, sessionsSection, el('div', { class: 'col-stack' }, goldSection, checklistSection), el('div', { class: 'col-stack' }, newsSection, alarmsSection));
  root.replaceChildren(header, cmdForm, cmdHint, main, modal);

  // ---------------- alarms rendering
  let alarmViews = [];
  const seenAlarmIds = new Set();
  let firstAlarmRender = true;
  function renderAlarms() {
    const shown = [...alarms].sort((a, b) => {
      const rank = (x) => (x.status === 'fired' ? 0 : x.status === 'active' ? 1 : 2);
      return rank(a) - rank(b) || (a.status === 'active' ? a.expiresAt - b.expiresAt : (b.firedAt || 0) - (a.firedAt || 0));
    });
    alarmViews = [];
    if (!shown.length) {
      alarmList.replaceChildren(el('div', { class: 'empty', text: 'No alarms yet. Start one above or type /timer 15m CPI.' }));
      firstAlarmRender = false;
      return;
    }
    alarmList.replaceChildren(
      ...shown.map((a) => {
        const count = el('span', { class: 'mono a-count' });
        const bar = el('div', { class: 'bar-fill' });
        const meta = el('div', { class: 'a-meta' });
        const actions = el('div', { class: 'a-actions' });
        if (a.status === 'fired') {
          actions.append(el('button', { class: 'btn btn-gold btn-sm', text: 'Dismiss', onclick: () => send({ type: 'kt:dismiss', id: a.id }) }));
        }
        actions.append(el('button', { class: 'icon-btn del', title: `Delete ${a.title}`, 'aria-label': `Delete ${a.title}`, text: '✕', onclick: () => send({ type: 'kt:delete', id: a.id }) }));
        const node = el(
          'div',
          { class: `alarm alarm-${a.status}${a.kind === 'reminder' ? ' alarm-reminder' : ''}${!firstAlarmRender && !seenAlarmIds.has(a.id) ? ' is-new' : ''}` },
          el('div', { class: 'a-main' }, el('div', { class: 'a-title', text: a.title }), meta),
          count,
          actions,
          el('div', { class: 'bar a-bar' }, bar),
        );
        alarmViews.push({ a, count, bar, meta });
        return node;
      }),
    );
    for (const a of shown) seenAlarmIds.add(a.id);
    firstAlarmRender = false;
    tickAlarms(Date.now());
  }

  function tickAlarms(now) {
    for (const v of alarmViews) {
      const a = v.a;
      if (a.status === 'active') {
        v.count.textContent = formatCountdown(a.expiresAt - now);
        v.bar.style.width = `${Math.min(100, ((now - a.createdAt) / a.durationMs) * 100).toFixed(2)}%`;
        v.meta.textContent = a.kind === 'reminder'
          ? `Reminder ${fmt(a.expiresAt, false)} ${zl(a.expiresAt)}${dayNote(a.expiresAt, now)}${a.note ? ` · ${a.note}` : ''}`
          : `Ends ${fmt(a.expiresAt)} ${zl(a.expiresAt)}${dayNote(a.expiresAt, now)} · ${formatDuration(a.durationMs)} · set ${fmt(a.createdAt, false)}`;
      } else {
        v.count.textContent = a.status === 'fired' ? 'EXPIRED' : 'Done';
        v.bar.style.width = '100%';
        const late = a.missedMs > 60000 ? ' (fired late: Chrome was asleep or closed)' : '';
        v.meta.textContent = a.kind === 'reminder'
          ? `Reminder ${fmt(a.expiresAt, false)} ${zl(a.expiresAt)}${dayNote(a.expiresAt, now)}${late}`
          : `Expired ${fmt(a.expiresAt)} ${zl(a.expiresAt)}${dayNote(a.expiresAt, now)} · ${formatDuration(a.durationMs)}${late}`;
      }
    }
  }

  function dayNote(ts, now) {
    const r = relativeDay(ts, now, settings.displayTz);
    return r ? ` (${r})` : '';
  }

  // ---------------- per-second tick
  function tick() {
    const now = Date.now();
    const tz = settings.displayTz;
    clockEl.textContent = `${fmt(now)} ${zl(now)}`;
    clockDay.textContent = formatDay(now, tz);

    for (const r of sessionRows) {
      const st = sessionStatus(r.s, now);
      const inFirst = st.first && st.first.isActive;
      r.card.classList.toggle('open', st.isOpen);
      r.card.classList.toggle('first', !!inFirst);
      r.status.textContent = inFirst ? `FIRST ${r.s.firstMinutes}` : st.isOpen ? 'OPEN' : 'CLOSED';
      r.status.className = `badge ${inFirst ? 'badge-first' : st.isOpen ? 'badge-open' : 'badge-closed'}`;
      const home = r.s.homeTz;
      r.local.textContent = `${r.s.kind === 'exchange' ? 'Exchange' : 'Local'} ${formatTime(st.openTs, home, { hour12: settings.hour12, seconds: false })}–${formatTime(st.closeTs, home, { hour12: settings.hour12, seconds: false })} ${zoneLabel(home, st.openTs)}`;
      const openDay = relativeDay(st.openTs, now, tz);
      r.shown.textContent = `${zl(st.openTs)} ${fmt(st.openTs, false)}–${fmt(st.closeTs, false)}${!st.isOpen && openDay ? ` · ${openDay}` : ''}`;
      if (r.firstLine) {
        const f = st.first;
        const label = `First ${r.s.firstMinutes} min ${fmt(f.startTs, false)}–${fmt(f.endTs, false)} ${zl(f.startTs)} (${formatTime(f.startTs, home, { hour12: settings.hour12, seconds: false })}–${formatTime(f.endTs, home, { hour12: settings.hour12, seconds: false })} ${zoneLabel(home, f.startTs)})`;
        r.firstLine.textContent = f.isActive ? `${label} · ends in ${formatCountdown(f.remainingMs)}` : f.isDone ? `${label} · done` : label;
        r.firstLine.classList.toggle('done', !!f.isDone);
      }
      r.countLabel.textContent = st.isOpen ? (r.s.kind === 'exchange' ? 'Closing bell in' : 'Closes in') : r.s.kind === 'exchange' ? 'Opening bell in' : 'Opens in';
      r.count.textContent = formatCountdown(st.remainingMs);
      r.bar.style.width = `${(st.progress * 100).toFixed(2)}%`;
      r.bar.classList.toggle('green', st.isOpen && !inFirst);
      r.bar.classList.toggle('gold', !!inFirst);
    }
    tickOverlaps(now);

    const goldOpts = { dailyBreak: settings.goldDailyBreak !== false };
    const g = goldStatus(now, goldOpts);
    goldBadge.textContent = g.isOpen ? 'OPEN' : 'CLOSED';
    goldBadge.className = `badge ${g.isOpen ? 'badge-open' : 'badge-closed'}`;
    goldSection.classList.toggle('market-closed', !g.isOpen);
    if (g.isOpen) {
      goldText.textContent = `${g.changeTs === g.weekCloseTs ? 'Weekly close' : 'Daily break'} at ${fmt(g.changeTs, false)} ${zl(g.changeTs)}${dayNote(g.changeTs, now)} in`;
    } else {
      goldText.textContent = `${g.reason === 'weekend' ? 'Weekend' : 'Daily break'} · reopens ${fmt(g.changeTs, false)} ${zl(g.changeTs)}${dayNote(g.changeTs, now)} in`;
    }
    goldCount.textContent = formatCountdown(g.remainingMs);

    candleHeadZone.textContent = zl(now);
    for (const r of candleRows) {
      const c = candleInfo(r.d.id, now, settings);
      r.close.textContent = fmt(c.closeTs);
      r.closeDay.textContent = dayNote(c.closeTs, now);
      r.count.textContent = formatCountdown(c.remainingMs);
      r.bar.style.width = `${(c.progress * 100).toFixed(2)}%`;
      r.row.classList.toggle('waiting', c.state === 'waiting');
      r.row.classList.toggle('closing', c.state === 'live' && c.remainingMs <= Math.min(60000, r.d.ms / 5));
    }
    const roll = dailyRollover(settings);
    const d1 = candleInfo('D1', now, settings);
    conventionNote.textContent =
      `D1 rolls over at ${roll.time} ${roll.tz === 'UTC' ? 'UTC' : roll.tz.replace(/_/g, ' ')} (${zoneLabel(roll.tz, d1.closeTs)}), next at ${fmt(d1.closeTs, false)} ${zl(d1.closeTs)}. ` +
      `H4 ${settings.h4Alignment === 'daily' ? 'follows the daily rollover (as on TradingView)' : 'is UTC-aligned'}; M1, M3, M5, M15 and H1 are UTC-aligned. ` +
      'Standard spot hours: Sunday 18:00 to Friday 17:00 New York time' + (settings.goldDailyBreak !== false ? ', with a daily 17:00–18:00 break' : '') + '. Broker holidays and maintenance may differ; no live broker data is used.';

    tickAlarms(now);
    tickNews(now);
    if (tplBox.open && now % 5000 < 1000) updateTpl();
  }

  function schedule() {
    tick();
    setTimeout(schedule, 1000 - (Date.now() % 1000) + 5);
  }

  // ---------------- data
  async function loadAlarms() {
    const got = await chrome.storage.local.get(ALARMS_KEY);
    alarms = Array.isArray(got[ALARMS_KEY]) ? got[ALARMS_KEY] : [];
    renderAlarms();
  }
  async function loadChecklist() {
    const got = await chrome.storage.local.get([CHECKLIST_KEY, CHECKLIST_LOG_KEY]);
    checklist = normalizeChecklist(got[CHECKLIST_KEY]);
    checklistLog = Array.isArray(got[CHECKLIST_LOG_KEY]) ? got[CHECKLIST_LOG_KEY] : [];
    renderChecklist();
  }
  async function loadNews() {
    const got = await chrome.storage.local.get(NEWS_KEY);
    news = got[NEWS_KEY] || { events: [], fetchedAt: null, error: null };
    renderNews();
  }

  chrome.storage.onChanged.addListener(async (changes, area) => {
    if (area !== 'local') return;
    if (changes[SETTINGS_KEY]) {
      settings = await loadSettings();
      applyTheme(settings);
      buildSessions();
      tick();
      renderAlarms();
      renderNews();
      if (tplBox.open) updateTpl();
    }
    if (changes[CHECKLIST_KEY] || changes[CHECKLIST_LOG_KEY]) {
      if (changes[CHECKLIST_KEY]) checklist = normalizeChecklist(changes[CHECKLIST_KEY].newValue);
      if (changes[CHECKLIST_LOG_KEY]) checklistLog = changes[CHECKLIST_LOG_KEY].newValue || [];
      renderChecklist();
    }
    if (changes[NEWS_KEY]) {
      news = changes[NEWS_KEY].newValue || { events: [], fetchedAt: null, error: null };
      renderNews();
    }
    if (changes[ALARMS_KEY]) {
      alarms = changes[ALARMS_KEY].newValue || [];
      renderAlarms();
      renderNews();
      if (modalId && !alarms.some((a) => a.id === modalId && a.status === 'fired')) modal.hidden = true;
    }
  });

  chrome.runtime.onMessage.addListener((message) => {
    if (message && message.target === 'ui' && message.type === 'kt:alarm-fired') showModal(message.alarm);
    return false;
  });

  // Back from sleep or a hidden tab: redraw at once.
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && tick());

  await loadAlarms();
  await loadNews();
  await loadChecklist();
  // An alarm that expired while no page was open still gets its alert here.
  const pending = alarms.filter((a) => a.status === 'fired').sort((a, b) => (b.firedAt || 0) - (a.firedAt || 0))[0];
  if (pending) showModal(pending);
  schedule();
  if (mode === 'popup') cmdInput.focus();
  document.body.dataset.mode = mode;
  return { tick };
}

function defaultsFor(id) {
  return DEFAULT_SETTINGS.sessionConfig[id];
}

// ------------------------------------------------------------------ icons

function svgIcon(path) {
  const span = el('span', { class: 'ico' });
  span.innerHTML = `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  return span;
}
function iconExpand() {
  return svgIcon('<path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>');
}
function iconWindow() {
  return svgIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18"/>');
}
function iconSidebar() {
  return svgIcon('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>');
}
function iconGear() {
  return svgIcon('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>');
}
