// K Trading Timer — settings page. Every change saves at once.
import { DEFAULT_SETTINGS, loadSettings, saveSettings } from '../js/settings-store.js';
import { TIMEFRAMES } from '../js/candle-timer.js';
import { LOGO_SVG, applyTheme, send } from '../js/ui.js';
import { AUTO_TZ, formatTime, isValidZone, localZone, zoneLabel } from '../js/timezone.js';
import { SESSIONS, SESSION_BASES, basisZone, resolveSessions, sessionStatus } from '../js/sessions.js';
import { NEWS_KEY } from '../js/news.js';

const ZONES = [
  ['Asia/Kolkata', 'India (UTC+5:30)'],
  ['Asia/Dubai', 'Dubai / Abu Dhabi (UTC+4)'],
  ['Asia/Muscat', 'Oman (UTC+4)'],
  ['Asia/Riyadh', 'Saudi Arabia (UTC+3)'],
  ['Asia/Qatar', 'Qatar (UTC+3)'],
  ['Asia/Kuwait', 'Kuwait (UTC+3)'],
  ['Asia/Bahrain', 'Bahrain (UTC+3)'],
  ['UTC', 'UTC'],
  ['Asia/Karachi', 'Karachi'],
  ['Asia/Dhaka', 'Dhaka'],
  ['Asia/Singapore', 'Singapore'],
  ['Asia/Hong_Kong', 'Hong Kong'],
  ['Asia/Tokyo', 'Tokyo'],
  ['Australia/Sydney', 'Sydney'],
  ['Europe/London', 'London'],
  ['Europe/Berlin', 'Frankfurt / Berlin'],
  ['Europe/Athens', 'Athens (GMT+2/+3, common broker server time)'],
  ['Africa/Johannesburg', 'Johannesburg'],
  ['America/New_York', 'New York'],
  ['America/Chicago', 'Chicago'],
];

const form = document.getElementById('form');
const savedEl = document.getElementById('saved');
document.getElementById('logo').innerHTML = LOGO_SVG;

function fillZones(select, withAuto) {
  const local = localZone();
  if (withAuto) {
    const o = document.createElement('option');
    o.value = AUTO_TZ;
    o.textContent = `Automatic: this computer's time zone (${local.replace('_', ' ')} · ${zoneLabel(local)})`;
    select.append(o);
  }
  const list = [...ZONES];
  if (local && isValidZone(local) && !list.some(([z]) => z === local)) list.push([local, `This computer (${local})`]);
  for (const [z, name] of list) {
    const o = document.createElement('option');
    o.value = z;
    o.textContent = `${name} · ${zoneLabel(z)}`;
    select.append(o);
  }
}
fillZones(document.getElementById('displayTz'), true);
fillZones(document.getElementById('customDailyTz'));

const tfBody = document.getElementById('tfBody');
for (const tf of TIMEFRAMES) {
  const tr = document.createElement('tr');
  tr.innerHTML = `<td><span class="tf">${tf.id}</span> <span class="tf-label">${tf.label}</span></td>
    <td><label><input type="checkbox" data-tf="${tf.id}" data-kind="warn" aria-label="${tf.id} warning before close" /><span class="na" data-na="${tf.id}"></span></label></td>
    <td><label><input type="checkbox" data-tf="${tf.id}" data-kind="close" aria-label="${tf.id} alert at close" /></label></td>`;
  tfBody.append(tr);
}

const sessBody = document.getElementById('sessBody');
for (const x of SESSIONS) {
  const tr = document.createElement('tr');
  tr.dataset.session = x.id;
  const opts = Object.entries(SESSION_BASES).map(([v, label]) => `<option value="${v}">${v === 'local' ? `${label} — ${x.tz.split('/')[1].replace('_', ' ')}` : label}</option>`).join('');
  tr.innerHTML = `<td><input type="checkbox" data-f="enabled" aria-label="Show ${x.name}" /></td>
    <td class="s-name">${x.name}</td>
    <td><input class="input mono" type="time" step="60" data-f="open" aria-label="${x.name} opens" /></td>
    <td><input class="input mono" type="time" step="60" data-f="close" aria-label="${x.name} closes" />
      ${x.firstMinutes ? `<label class="s-first">First <input class="input mono" type="number" min="1" max="120" data-f="firstMinutes" aria-label="NYSE opening stretch in minutes" /> min after open</label>` : ''}</td>
    <td><select data-f="basis" aria-label="${x.name} time basis">${opts}</select><span class="s-preview" data-preview></span></td>
    <td><button type="button" class="btn btn-ghost btn-sm" data-reset title="Restore ${x.name} default hours">Default</button></td>`;
  sessBody.append(tr);
}

let settings;

function setForm(s) {
  form.displayTz.value = s.displayTzChoice;
  if (form.displayTz.value !== s.displayTzChoice) form.displayTz.value = AUTO_TZ;
  for (const r of form.querySelectorAll('input[name="hour12"]')) r.checked = r.value === String(s.hour12);
  for (const r of form.querySelectorAll('input[name="theme"]')) r.checked = r.value === s.theme;
  for (const r of form.querySelectorAll('input[name="actionOpens"]')) r.checked = r.value === s.actionOpens;
  form.dailyConvention.value = s.dailyConvention;
  form.customDailyTime.value = s.customDailyTime;
  form.customDailyTz.value = s.customDailyTz;
  form.h4Alignment.value = s.h4Alignment;
  form.goldDailyBreak.checked = s.goldDailyBreak;
  form.notificationsEnabled.checked = s.notificationsEnabled;
  form.soundEnabled.checked = s.soundEnabled;
  form.leadMinutes.value = String(s.leadMinutes);
  form.sessionAlerts.checked = s.sessionAlerts;
  form.overlapAlerts.checked = s.overlapAlerts;
  form.showOverlaps.checked = s.showOverlaps;
  form.badgeCountdown.checked = s.badgeCountdown;
  form.newsEnabled.checked = s.newsEnabled;
  form.newsAlerts.checked = s.newsAlerts;
  form.newsLeadMinutes.value = String(s.newsLeadMinutes);

  for (const tr of sessBody.querySelectorAll('tr[data-session]')) {
    const c = s.sessionConfig[tr.dataset.session];
    tr.querySelector('[data-f="enabled"]').checked = c.enabled;
    tr.querySelector('[data-f="open"]').value = c.open;
    tr.querySelector('[data-f="close"]').value = c.close;
    tr.querySelector('[data-f="basis"]').value = c.basis;
    tr.dataset.basis = c.basis;
    const fin = tr.querySelector('[data-f="firstMinutes"]');
    if (fin) fin.value = c.firstMinutes;
  }
  for (const box of tfBody.querySelectorAll('input[data-tf]')) box.checked = !!s.candleAlerts[box.dataset.tf][box.dataset.kind];
  refreshDerived(s);
}

function refreshDerived(s) {
  const now = Date.now();
  updateZoneHelp(s, now);
  for (const sess of resolveSessions(s)) {
    const st = sessionStatus(sess, now);
    const tz = s.displayTz;
    const t = (ts, zone) => formatTime(ts, zone, { hour12: s.hour12, seconds: false });
    const shown = `= ${t(st.openTs, tz)}–${t(st.closeTs, tz)} ${zoneLabel(tz, st.openTs)}`;
    const local = sess.basis === 'local' ? '' : ` · ${t(st.openTs, sess.homeTz)}–${t(st.closeTs, sess.homeTz)} ${zoneLabel(sess.homeTz, st.openTs)} now`;
    sessBody.querySelector(`tr[data-session="${sess.id}"] [data-preview]`).textContent = shown + local;
  }
  document.getElementById('customRow').hidden = s.dailyConvention !== 'custom';
  const leadMs = s.leadMinutes * 60000;
  const skipped = [];
  for (const tf of TIMEFRAMES) {
    const na = tfBody.querySelector(`[data-na="${tf.id}"]`);
    const warnBox = tfBody.querySelector(`input[data-tf="${tf.id}"][data-kind="warn"]`);
    const impossible = leadMs >= tf.ms;
    na.textContent = impossible ? `not with a ${s.leadMinutes}-minute lead` : '';
    warnBox.disabled = impossible;
    if (impossible) skipped.push(tf.id);
  }
  document.getElementById('leadNote').textContent =
    `Warnings arrive ${s.leadMinutes} minute${s.leadMinutes === 1 ? '' : 's'} before the close, e.g. “XAUUSD M15 candle closing in ${s.leadMinutes} minute${s.leadMinutes === 1 ? '' : 's'}.” ` +
    (skipped.length ? `${skipped.join(', ')} ${skipped.length === 1 ? 'is' : 'are'} shorter than the lead time, so only the at-close alert applies. ` : '') +
    'Candles closing together are grouped into one notification, and each alert fires once.';
  applyTheme(s);
}

function readForm() {
  const s = {
    displayTz: form.displayTz.value,
    hour12: form.querySelector('input[name="hour12"]:checked')?.value === 'true',
    theme: form.querySelector('input[name="theme"]:checked')?.value || 'dark',
    actionOpens: form.querySelector('input[name="actionOpens"]:checked')?.value || 'popup',
    dailyConvention: form.dailyConvention.value,
    customDailyTime: form.customDailyTime.value || '17:00',
    customDailyTz: form.customDailyTz.value,
    h4Alignment: form.h4Alignment.value,
    goldDailyBreak: form.goldDailyBreak.checked,
    notificationsEnabled: form.notificationsEnabled.checked,
    soundEnabled: form.soundEnabled.checked,
    leadMinutes: Number(form.leadMinutes.value),
    sessionAlerts: form.sessionAlerts.checked,
    overlapAlerts: form.overlapAlerts.checked,
    showOverlaps: form.showOverlaps.checked,
    badgeCountdown: form.badgeCountdown.checked,
    newsEnabled: form.newsEnabled.checked,
    newsAlerts: form.newsAlerts.checked,
    newsLeadMinutes: Number(form.newsLeadMinutes.value),
    candleAlerts: {},
    sessionConfig: {},
  };
  for (const tr of sessBody.querySelectorAll('tr[data-session]')) {
    const c = {
      enabled: tr.querySelector('[data-f="enabled"]').checked,
      open: tr.querySelector('[data-f="open"]').value,
      close: tr.querySelector('[data-f="close"]').value,
      basis: tr.querySelector('[data-f="basis"]').value,
    };
    const fin = tr.querySelector('[data-f="firstMinutes"]');
    if (fin) c.firstMinutes = Number(fin.value);
    s.sessionConfig[tr.dataset.session] = c;
  }
  for (const tf of TIMEFRAMES) s.candleAlerts[tf.id] = { warn: false, close: false };
  for (const box of tfBody.querySelectorAll('input[data-tf]')) s.candleAlerts[box.dataset.tf][box.dataset.kind] = box.checked && !box.disabled;
  return s;
}

// Help texts quote real times in the trader's own zone.
function updateZoneHelp(s, now) {
  const tz = s.displayTz;
  const lab = (ts) => zoneLabel(tz, ts);
  const t = (ts) => formatTime(ts, tz, { hour12: s.hour12, seconds: false });
  // A winter and a summer New York 17:00 close, as instants.
  const winter = Date.UTC(2026, 0, 15, 22, 0);
  const summer = Date.UTC(2026, 6, 15, 21, 0);
  document.getElementById('tzHelp').textContent =
    s.displayTzChoice === AUTO_TZ
      ? `Follows this computer: ${tz.replace('_', ' ')} (${lab(now)}). Every time in the extension is shown in this zone.`
      : `Every time in the extension is shown in ${tz.replace('_', ' ')} (${lab(now)}).`;
  document.getElementById('d1Help').textContent =
    `Most Forex brokers, including MT4/MT5 servers on GMT+2/GMT+3, close the day at 17:00 New York time. That is ${t(winter)} ${lab(winter)} in winter and ${t(summer)} ${lab(summer)} while New York is on daylight time.`;
  const h4 = [0, 4, 8, 12, 16, 20].map((h) => t(winter + h * 3600000)).join(', ');
  document.getElementById('h4Help').textContent =
    `With the New York 17:00 daily close, 4-hour candles close at ${h4} ${lab(winter)} in winter, and an hour earlier while New York is on daylight time.`;
}

let savedTimer;
async function save() {
  settings = await saveSettings(readForm());
  refreshDerived(settings);
  savedEl.textContent = 'Saved';
  savedEl.classList.add('show');
  clearTimeout(savedTimer);
  savedTimer = setTimeout(() => savedEl.classList.remove('show'), 1500);
}

// Changing a session's basis keeps the same real-world hours: the times are
// converted from the old zone to the new one as they stand today.
sessBody.addEventListener('change', (e) => {
  const sel = e.target.closest('[data-f="basis"]');
  if (!sel) return;
  const tr = sel.closest('tr');
  const id = tr.dataset.session;
  const def = SESSIONS.find((x) => x.id === id);
  const old = resolveSessions({ displayTz: settings.displayTz, sessionConfig: { [id]: { open: tr.querySelector('[data-f="open"]').value, close: tr.querySelector('[data-f="close"]').value, basis: tr.dataset.basis } } }).find((x) => x.id === id);
  const st = sessionStatus(old, Date.now());
  const zone = basisZone(def, sel.value, settings.displayTz);
  tr.querySelector('[data-f="open"]').value = formatTime(st.openTs, zone, { seconds: false });
  tr.querySelector('[data-f="close"]').value = formatTime(st.closeTs, zone, { seconds: false });
  tr.dataset.basis = sel.value;
}, true);

sessBody.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-reset]');
  if (!btn) return;
  const id = btn.closest('tr').dataset.session;
  settings = await saveSettings({ ...readForm(), sessionConfig: { ...readForm().sessionConfig, [id]: { ...DEFAULT_SETTINGS.sessionConfig[id] } } });
  setForm(settings);
});

document.getElementById('resetSessions').addEventListener('click', async () => {
  settings = await saveSettings({ ...readForm(), sessionConfig: DEFAULT_SETTINGS.sessionConfig });
  setForm(settings);
});

form.addEventListener('change', save);
form.addEventListener('submit', (e) => e.preventDefault());

document.getElementById('reset').addEventListener('click', async () => {
  settings = await saveSettings({ ...DEFAULT_SETTINGS });
  setForm(settings);
  savedEl.textContent = 'Defaults restored';
  savedEl.classList.add('show');
});

let myWindowId = null;
chrome.windows.getCurrent().then((w) => (myWindowId = w.id));
document.getElementById('openSidebar').addEventListener('click', () => {
  if (myWindowId !== null) chrome.sidePanel.open({ windowId: myWindowId });
});

const permEl = document.getElementById('perm');
async function showPermission() {
  const r = await send({ type: 'kt:permission' });
  const ok = r && r.level === 'granted';
  permEl.className = `perm ${ok ? 'ok' : 'bad'}`;
  permEl.textContent = ok
    ? 'Chrome allows notifications from K Trading Timer.'
    : 'Chrome is blocking notifications from K Trading Timer. Allow them in chrome://settings/content/notifications and in your operating system’s notification settings for Chrome.';
}

document.getElementById('testNotif').addEventListener('click', async () => {
  const r = await send({ type: 'kt:test-notification' });
  if (!r || !r.ok) {
    permEl.className = 'perm bad';
    permEl.textContent = r && r.reason === 'disabled' ? 'Desktop notifications are turned off above.' : `Notification failed: ${(r && (r.reason || r.message)) || 'unknown error'}`;
  } else {
    await showPermission();
  }
});
document.getElementById('testSound').addEventListener('click', () => send({ type: 'kt:test-sound', kind: 'alarm' }));

// News feed state
const newsState = document.getElementById('newsState');
async function showNewsState() {
  const got = await chrome.storage.local.get(NEWS_KEY);
  const n = got[NEWS_KEY];
  const s = settings;
  if (!s.newsEnabled) newsState.textContent = 'Automatic loading is off.';
  else if (!n || !n.fetchedAt) newsState.textContent = n && n.error ? `Not loaded yet: ${n.error}` : 'Not loaded yet.';
  else {
    const at = `${formatTime(n.fetchedAt, s.displayTz, { hour12: s.hour12, seconds: false })} ${zoneLabel(s.displayTz, n.fetchedAt)}`;
    newsState.textContent = `${n.events.length} USD red-folder events this week · loaded ${at}${n.error ? ` · latest try failed: ${n.error}` : ''}`;
  }
}
document.getElementById('newsRefresh').addEventListener('click', async (e) => {
  e.target.disabled = true;
  newsState.textContent = 'Loading…';
  const r = await send({ type: 'kt:news-refresh' });
  e.target.disabled = false;
  if (r && r.reason === 'disabled') newsState.textContent = 'Turn on automatic loading first.';
  else await showNewsState();
});
chrome.storage.onChanged.addListener((c, area) => area === 'local' && (c[NEWS_KEY] || c.kt_settings) && showNewsState());

settings = await loadSettings();
setForm(settings);
showPermission();
showNewsState();
