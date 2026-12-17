// K Trading Timer — custom countdown alarms. Service-worker side only.
// Alarms live in chrome.storage.local with absolute expiry timestamps and are
// scheduled with chrome.alarms, which survives service-worker suspension and
// browser restarts. Every change goes through one queue, so two quick clicks
// can never write over each other, and firing is idempotent.

import { broadcast, playAlarmSound, showNotification } from './notifications.js';
import { formatDuration, formatTime, zoneLabel } from './timezone.js';
import { loadSettings } from './settings-store.js';
import { MAX_DURATION_MS } from './commands.js';
import { badgeText, nextBadgeChange } from './badge.js';

export const ALARMS_KEY = 'kt_alarms';
const PREFIX = 'kt-alarm:';
const SHORT_MS = 30000; // below this, back chrome.alarms with an in-worker timer
const KEEP_FIRED = 50;

let queue = Promise.resolve();
function serial(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

async function readAlarms() {
  const got = await chrome.storage.local.get(ALARMS_KEY);
  return Array.isArray(got[ALARMS_KEY]) ? got[ALARMS_KEY] : [];
}

async function writeAlarms(list) {
  const fired = list.filter((a) => a.status !== 'active');
  const keep = new Set(fired.slice(-KEEP_FIRED).map((a) => a.id));
  const trimmed = list.filter((a) => a.status === 'active' || keep.has(a.id));
  await chrome.storage.local.set({ [ALARMS_KEY]: trimmed });
  await updateBadge(trimmed);
  return trimmed;
}

export const BADGE_ALARM = 'kt-badge';

/**
 * The toolbar badge: "!" while an expired alarm waits to be dismissed,
 * otherwise the live countdown of the soonest alarm ("57m", "1:05"), or the
 * number of active alarms when the countdown badge is turned off. A
 * chrome.alarms alarm wakes the worker each time the text must change, so
 * it keeps counting with the popup closed.
 */
export async function updateBadge(list) {
  const alarms = list || (await readAlarms());
  const settings = await loadSettings();
  const now = Date.now();
  const unseen = alarms.filter((a) => a.status === 'fired');
  const active = alarms.filter((a) => a.status === 'active').sort((a, b) => a.expiresAt - b.expiresAt);
  const soonest = active[0];
  let title = 'K Trading Timer';
  if (unseen.length) {
    await chrome.action.setBadgeBackgroundColor({ color: '#E5484D' });
    await setBadgeTextColor('#FFFFFF');
    await chrome.action.setBadgeText({ text: '!' });
    title = `K Trading Timer: ${unseen.map((a) => a.title).join(', ')} expired`;
  } else if (soonest) {
    await chrome.action.setBadgeBackgroundColor({ color: '#D4AF37' });
    await setBadgeTextColor('#000000');
    await chrome.action.setBadgeText({ text: settings.badgeCountdown ? badgeText(soonest.expiresAt - now) : String(active.length) });
  } else {
    await chrome.action.setBadgeText({ text: '' });
  }
  if (soonest) {
    const at = `${formatTime(soonest.expiresAt, settings.displayTz, { hour12: settings.hour12, seconds: false })} ${zoneLabel(settings.displayTz, soonest.expiresAt)}`;
    title += `\n${soonest.title}: ${formatDuration(Math.ceil((soonest.expiresAt - now) / 60000) * 60000)} left (ends ${at})`;
    if (active.length > 1) title += `\n+${active.length - 1} more alarm${active.length > 2 ? 's' : ''}`;
  }
  await chrome.action.setTitle({ title });
  if (soonest && settings.badgeCountdown && !unseen.length) {
    await chrome.alarms.create(BADGE_ALARM, { when: Math.max(nextBadgeChange(soonest.expiresAt - now, now), now + 1000) });
  } else {
    await chrome.alarms.clear(BADGE_ALARM);
  }
}

async function setBadgeTextColor(color) {
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color });
}

function newId() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return Date.now().toString(36) + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const shortTimers = new Map();

/** chrome.alarms at the absolute expiry, plus an in-worker timer for short alarms. */
async function schedule(alarm) {
  await chrome.alarms.create(PREFIX + alarm.id, { when: alarm.expiresAt });
  const left = alarm.expiresAt - Date.now();
  if (left < SHORT_MS) {
    clearTimeout(shortTimers.get(alarm.id));
    shortTimers.set(alarm.id, setTimeout(() => fireAlarm(alarm.id), Math.max(0, left)));
  }
}

function unschedule(id) {
  chrome.alarms.clear(PREFIX + id);
  clearTimeout(shortTimers.get(id));
  shortTimers.delete(id);
}

export function alarmIdFromName(name) {
  return name.startsWith(PREFIX) ? name.slice(PREFIX.length) : null;
}

export function listAlarms() {
  return readAlarms();
}

export function createAlarm(durationMs, title) {
  return serial(async () => {
    const d = Math.round(Number(durationMs));
    if (!Number.isFinite(d) || d < 1000 || d > MAX_DURATION_MS) throw new Error('Duration must be between 1 second and 30 days.');
    return addAlarm({ expiresAt: Date.now() + d, title });
  });
}

/**
 * A reminder for a moment in time (a news release): an alarm at `at` and,
 * if `leadMinutes` is set and still ahead, a warning alarm that many minutes
 * before. Both show in the alarm list and on the toolbar countdown.
 */
export function createReminder({ at, title, leadMinutes = 0, note = '' }) {
  return serial(async () => {
    const ts = Math.round(Number(at));
    const now = Date.now();
    if (!Number.isFinite(ts) || ts - now < 1000) throw new Error('That time has already passed.');
    if (ts - now > MAX_DURATION_MS) throw new Error('Reminders can be set up to 30 days ahead.');
    const name = String(title || 'News').trim().slice(0, 70) || 'News';
    const created = [];
    const lead = Math.round(Number(leadMinutes)) || 0;
    if (lead > 0 && ts - lead * 60000 - now >= 1000) {
      created.push(await addAlarm({ expiresAt: ts - lead * 60000, title: `${name} in ${lead} min`, kind: 'reminder', note, eventAt: ts }));
    }
    created.push(await addAlarm({ expiresAt: ts, title: name, kind: 'reminder', note, eventAt: ts }));
    return created;
  });
}

async function addAlarm({ expiresAt, title, kind = 'timer', note = '', eventAt }) {
  const now = Date.now();
  const alarm = {
    id: newId(),
    title: String(title || 'Timer').trim().slice(0, 80) || 'Timer',
    createdAt: now,
    durationMs: expiresAt - now,
    expiresAt,
    status: 'active',
  };
  if (kind !== 'timer') alarm.kind = kind;
  if (note) alarm.note = String(note).slice(0, 140);
  if (eventAt) alarm.eventAt = eventAt;
  // Schedule first, then store: once an alarm is visible it is already
  // scheduled. (A schedule with no stored alarm is cleaned up at startup.)
  await schedule(alarm);
  const list = await readAlarms();
  list.push(alarm);
  await writeAlarms(list);
  return alarm;
}

export function deleteAlarm(id) {
  return serial(async () => {
    unschedule(id);
    const list = await readAlarms();
    await writeAlarms(list.filter((a) => a.id !== id));
    chrome.notifications.clear(PREFIX + id);
  });
}

export function clearAlarms() {
  return serial(async () => {
    const list = await readAlarms();
    for (const a of list) {
      unschedule(a.id);
      chrome.notifications.clear(PREFIX + a.id);
    }
    await writeAlarms([]);
  });
}

/** Marks a fired alarm as seen; it stays in history, no longer highlighted. */
export function dismissAlarm(id) {
  return serial(async () => {
    const list = await readAlarms();
    for (const a of list) if (a.id === id && a.status === 'fired') a.status = 'dismissed';
    await writeAlarms(list);
    chrome.notifications.clear(PREFIX + id);
  });
}

export function dismissAll() {
  return serial(async () => {
    const list = await readAlarms();
    for (const a of list) {
      if (a.status === 'fired') {
        a.status = 'dismissed';
        chrome.notifications.clear(PREFIX + a.id);
      }
    }
    await writeAlarms(list);
  });
}

/** Removes alarms that have finished (fired or dismissed). */
export function clearHistory() {
  return serial(async () => {
    const list = await readAlarms();
    await writeAlarms(list.filter((a) => a.status === 'active'));
  });
}

/**
 * Fires one alarm if it is still active and due. Safe to call any number of
 * times for the same alarm: only the first call notifies.
 */
export function fireAlarm(id) {
  return serial(async () => {
    const list = await readAlarms();
    const alarm = list.find((a) => a.id === id);
    if (!alarm || alarm.status !== 'active') return null;
    const now = Date.now();
    if (alarm.expiresAt - now > 1500) {
      // Woken early (should not happen): put it back on schedule.
      schedule(alarm);
      return null;
    }
    alarm.status = 'fired';
    alarm.firedAt = now;
    alarm.missedMs = Math.max(0, now - alarm.expiresAt);
    await writeAlarms(list);
    unschedule(id);
    await announce(alarm);
    return alarm;
  });
}

async function announce(alarm) {
  const settings = await loadSettings();
  const late = alarm.missedMs > 60000;
  const at = `${formatTime(alarm.expiresAt, settings.displayTz, { hour12: settings.hour12 })} ${zoneLabel(settings.displayTz, alarm.expiresAt)}`;
  const reminder = alarm.kind === 'reminder';
  const eventAt = alarm.eventAt ? `${formatTime(alarm.eventAt, settings.displayTz, { hour12: settings.hour12, seconds: false })} ${zoneLabel(settings.displayTz, alarm.eventAt)}` : at;
  await showNotification({
    id: PREFIX + alarm.id,
    title: reminder ? '🔔 News reminder' : undefined,
    message: reminder ? `${alarm.title} · release at ${eventAt}.` : `Your ${alarm.title} timer has expired.`,
    contextMessage: late
      ? `${reminder ? (alarm.note || 'Reminder') : `${formatDuration(alarm.durationMs)} completed`} · due ${at} (Chrome was asleep or closed)`
      : reminder ? (alarm.note || 'K Trading Timer') : `${formatDuration(alarm.durationMs)} completed`,
    requireInteraction: true,
    buttons: [{ title: 'Dismiss' }, { title: 'Open dashboard' }],
  });
  await playAlarmSound('alarm');
  await broadcast({ type: 'kt:alarm-fired', alarm });
}

/**
 * Brings stored alarms and chrome.alarms back in line: fires anything that
 * came due while Chrome was closed or asleep, and re-creates any schedule
 * Chrome lost. Runs at every service-worker start.
 */
export async function reconcileAlarms() {
  const list = await readAlarms();
  const now = Date.now();
  const scheduled = new Set((await chrome.alarms.getAll()).map((a) => a.name));
  for (const a of list) {
    if (a.status !== 'active') continue;
    if (a.expiresAt <= now + 500) await fireAlarm(a.id);
    else if (!scheduled.has(PREFIX + a.id) || a.expiresAt - now < SHORT_MS) schedule(a);
  }
  // Drop chrome alarms whose stored alarm is gone.
  const ids = new Set(list.filter((a) => a.status === 'active').map((a) => a.id));
  for (const name of scheduled) {
    const id = alarmIdFromName(name);
    if (id && !ids.has(id)) chrome.alarms.clear(name);
  }
  await updateBadge();
}
