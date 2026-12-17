// K Trading Timer — service worker.
// Owns every write to alarms and alert state, so the popup, the dashboard and
// the omnibox can all ask for changes without racing each other.

import {
  BADGE_ALARM,
  alarmIdFromName,
  clearAlarms,
  clearHistory,
  createAlarm,
  createReminder,
  deleteAlarm,
  dismissAlarm,
  dismissAll,
  fireAlarm,
  listAlarms,
  reconcileAlarms,
  updateBadge,
} from './js/alarm-manager.js';
import { parseCommand } from './js/commands.js';
import { eventNotifications, eventsDue, nextEventTime } from './js/events.js';
import { notificationPermission, openDashboard, openDashboardWindow, playAlarmSound, showNotification } from './js/notifications.js';
import { SETTINGS_KEY, loadSettings, saveSettings } from './js/settings-store.js';
import { formatDuration } from './js/timezone.js';
import { FF_URL, NEWS_KEY, parseCalendar } from './js/news.js';

const MARKET_ALARM = 'kt-market-events';
const EVENTS_STATE_KEY = 'kt_events_state';
const STALE_MS = 120000; // a candle/session alert more than 2 minutes late is skipped
const MAX_LOOKBACK_MS = 6 * 3600000;
const NEWS_ALARM = 'kt-news-refresh';
const NEWS_EVERY_MIN = 180; // the feed is refreshed every 3 hours
const NEWS_MIN_GAP_MS = 5 * 60000; // and never more often than every 5 minutes

// ---------------------------------------------------------------- news calendar

async function readNews() {
  const got = await chrome.storage.local.get(NEWS_KEY);
  return got[NEWS_KEY] || { events: [], fetchedAt: null, error: null };
}

let newsFetching = null;

/**
 * Loads this week's ForexFactory calendar into storage. Keeps the last good
 * copy when the feed cannot be reached or returns something unexpected.
 * Only a plain GET is sent: no cookies, nothing about the user.
 */
function refreshNews({ force = false } = {}) {
  if (newsFetching) return newsFetching;
  newsFetching = (async () => {
    const settings = await loadSettings();
    if (!settings.newsEnabled) return { ok: false, reason: 'disabled' };
    const cached = await readNews();
    const now = Date.now();
    const last = Math.max(cached.fetchedAt || 0, cached.triedAt || 0);
    if (now - last < (force ? 30000 : NEWS_MIN_GAP_MS)) return { ok: true, skipped: true, news: cached };
    let next;
    try {
      const res = await fetch(FF_URL, { credentials: 'omit', cache: 'no-store' });
      if (!res.ok) throw new Error(`ForexFactory answered ${res.status}${res.status === 429 ? ' (too many requests; it will retry later)' : ''}.`);
      const events = parseCalendar(await res.json());
      if (!events.length) throw new Error('The calendar feed was empty.');
      next = { events, fetchedAt: now, triedAt: now, error: null };
    } catch (err) {
      next = { ...cached, triedAt: now, error: String(err && err.message ? err.message : err).slice(0, 200) };
    }
    await chrome.storage.local.set({ [NEWS_KEY]: next });
    await runMarketEvents();
    return { ok: !next.error, news: next };
  })().finally(() => {
    newsFetching = null;
  });
  return newsFetching;
}

/** Keeps the 3-hourly refresh alarm in step with the setting. */
async function scheduleNews() {
  const settings = await loadSettings();
  if (!settings.newsEnabled) {
    await chrome.alarms.clear(NEWS_ALARM);
    return;
  }
  const existing = await chrome.alarms.get(NEWS_ALARM);
  if (!existing) await chrome.alarms.create(NEWS_ALARM, { delayInMinutes: NEWS_EVERY_MIN, periodInMinutes: NEWS_EVERY_MIN });
  const cached = await readNews();
  if (!cached.fetchedAt || Date.now() - cached.fetchedAt > NEWS_EVERY_MIN * 60000) await refreshNews();
}

// ---------------------------------------------------------------- market alerts

let marketQueue = Promise.resolve();
function marketSerial(fn) {
  const run = marketQueue.then(fn, fn);
  marketQueue = run.catch(() => {});
  return run;
}

async function readEventsState() {
  const got = await chrome.storage.local.get(EVENTS_STATE_KEY);
  return got[EVENTS_STATE_KEY] || { lastCheck: null, fired: [] };
}

/**
 * Fires every candle and session alert due since the last check, skips any
 * that are stale (the computer slept through them), and sets one alarm for
 * the next. `reset` starts from now, firing nothing (after a settings change).
 */
function runMarketEvents({ reset = false } = {}) {
  return marketSerial(async () => {
    const settings = await loadSettings();
    const news = settings.newsEnabled ? (await readNews()).events || [] : [];
    const state = await readEventsState();
    const now = Date.now();
    let lastCheck = reset || !state.lastCheck ? now : Math.max(state.lastCheck, now - MAX_LOOKBACK_MS);
    const fired = new Set(state.fired || []);

    let fresh = [];
    if (!reset) {
      const due = eventsDue(lastCheck, now + 1000, settings, news).filter((e) => !fired.has(e.key));
      fresh = due.filter((e) => now - e.ts <= STALE_MS);
      for (const e of due) {
        fired.add(e.key);
        lastCheck = Math.max(lastCheck, e.ts);
      }
      lastCheck = Math.max(lastCheck, now);
    }

    // Record what is about to be shown before showing it, so a worker that
    // is suspended mid-way can never show the same alert twice.
    await chrome.storage.local.set({
      [EVENTS_STATE_KEY]: { lastCheck, fired: Array.from(fired).slice(-300) },
    });

    for (const n of eventNotifications(fresh, settings)) {
      await showNotification({ id: n.id, title: n.title, message: n.message, contextMessage: n.contextMessage, requireInteraction: n.group === 'news-warn' });
    }
    if (fresh.length) await playAlarmSound('chime');

    const next = nextEventTime(lastCheck, settings, news);
    if (next === null) {
      await chrome.alarms.clear(MARKET_ALARM);
    } else {
      await chrome.alarms.create(MARKET_ALARM, { when: Math.max(next, Date.now() + 500) });
    }
    return next;
  });
}

// ---------------------------------------------------------------- toolbar icon: popup or sidebar

/** Makes a click on the toolbar icon open the popup or the side panel, as set. */
async function applyActionBehavior() {
  const settings = await loadSettings();
  const sidebar = settings.actionOpens === 'sidebar';
  await chrome.action.setPopup({ popup: sidebar ? '' : 'popup.html' });
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: sidebar });
  }
}

// ---------------------------------------------------------------- startup

async function startUp(reason) {
  await applyActionBehavior();
  await reconcileAlarms();
  await runMarketEvents({ reset: reason === 'install' });
  await scheduleNews();
}

chrome.runtime.onInstalled.addListener(async (details) => {
  const got = await chrome.storage.local.get(SETTINGS_KEY);
  if (!got[SETTINGS_KEY]) await saveSettings({});
  await startUp(details.reason === 'install' ? 'install' : 'update');
});

chrome.runtime.onStartup.addListener(() => startUp('startup'));

// A service worker that was suspended and woken by any event also checks.
startUp('wake');

// ---------------------------------------------------------------- alarms

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === MARKET_ALARM) {
    await runMarketEvents();
    return;
  }
  if (alarm.name === NEWS_ALARM) {
    await refreshNews();
    return;
  }
  if (alarm.name === BADGE_ALARM) {
    await updateBadge();
    return;
  }
  const id = alarmIdFromName(alarm.name);
  if (id) await fireAlarm(id);
});

// ---------------------------------------------------------------- settings

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[SETTINGS_KEY]) {
    runMarketEvents({ reset: true });
    updateBadge();
    applyActionBehavior();
    const was = changes[SETTINGS_KEY].oldValue;
    const now = changes[SETTINGS_KEY].newValue;
    if (!was || was.newsEnabled !== now?.newsEnabled) scheduleNews();
  }
});

// ---------------------------------------------------------------- notifications

chrome.notifications.onClicked.addListener(async (notificationId) => {
  const id = alarmIdFromName(notificationId);
  if (id) await dismissAlarm(id);
  chrome.notifications.clear(notificationId);
  await openDashboard();
});

chrome.notifications.onButtonClicked.addListener(async (notificationId, buttonIndex) => {
  const id = alarmIdFromName(notificationId);
  if (id) await dismissAlarm(id);
  chrome.notifications.clear(notificationId);
  if (buttonIndex === 1) await openDashboard();
});

chrome.notifications.onClosed.addListener(async (notificationId, byUser) => {
  const id = alarmIdFromName(notificationId);
  if (id && byUser) await dismissAlarm(id);
});

// ---------------------------------------------------------------- commands

/** Runs a "/timer …" command line; used by the popup, dashboard and omnibox. */
async function runCommand(text, { openOnEmpty = true } = {}) {
  const cmd = parseCommand(text);
  if (cmd.action === 'open') {
    if (openOnEmpty) await openDashboard();
    return { ok: true, action: 'open', message: 'Dashboard opened.' };
  }
  if (cmd.action === 'clear') {
    await clearAlarms();
    return { ok: true, action: 'clear', message: 'All alarms cleared.' };
  }
  if (cmd.action === 'create') {
    const alarm = await createAlarm(cmd.durationMs, cmd.title);
    return { ok: true, action: 'create', alarm, message: `${alarm.title}: ${formatDuration(alarm.durationMs)} timer started.` };
  }
  return { ok: false, action: 'error', message: cmd.message };
}

chrome.omnibox.setDefaultSuggestion({ description: 'K Trading Timer: type 15m CPI, 1h London Entry, or clear' });

chrome.omnibox.onInputChanged.addListener((text, suggest) => {
  const cmd = parseCommand(text);
  let description;
  if (cmd.action === 'create') description = `Start a ${formatDuration(cmd.durationMs)} timer: ${cmd.title}`;
  else if (cmd.action === 'clear') description = 'Clear all alarms';
  else if (cmd.action === 'open') description = 'Open the K Trading Timer dashboard';
  else description = cmd.message;
  chrome.omnibox.setDefaultSuggestion({ description: description.replace(/[<>&]/g, ' ') });
  suggest([]);
});

chrome.omnibox.onInputEntered.addListener(async (text) => {
  const result = await runCommand(text);
  if (result.action !== 'open') {
    await showNotification({ id: `kt-cmd-${Date.now()}`, message: result.message });
  }
});

// ---------------------------------------------------------------- messages from pages

const handlers = {
  'kt:command': (m) => runCommand(m.text, { openOnEmpty: m.openOnEmpty !== false }),
  'kt:create': async (m) => ({ ok: true, alarm: await createAlarm(m.durationMs, m.title) }),
  'kt:remind': async (m) => ({ ok: true, alarms: await createReminder({ at: m.at, title: m.title, leadMinutes: m.leadMinutes, note: m.note }) }),
  'kt:news-refresh': async () => refreshNews({ force: true }),
  'kt:delete': async (m) => (await deleteAlarm(m.id), { ok: true }),
  'kt:clear': async () => (await clearAlarms(), { ok: true }),
  'kt:dismiss': async (m) => (await dismissAlarm(m.id), { ok: true }),
  'kt:dismiss-all': async () => (await dismissAll(), { ok: true }),
  'kt:clear-history': async () => (await clearHistory(), { ok: true }),
  'kt:list': async () => ({ ok: true, alarms: await listAlarms() }),
  'kt:open-dashboard': async () => (await openDashboard(), { ok: true }),
  'kt:open-window': async () => (await openDashboardWindow(), { ok: true }),
  'kt:open-settings': async () => (await chrome.runtime.openOptionsPage(), { ok: true }),
  'kt:permission': async () => ({ ok: true, level: await notificationPermission() }),
  'kt:test-notification': async () => {
    const r = await showNotification({
      id: 'kt-test',
      message: 'Test notification: alerts will look like this.',
      contextMessage: 'K Trading Timer',
    });
    return { ok: r.shown, ...r };
  },
  'kt:test-sound': async (m) => ({ ok: await playAlarmSound(m.kind || 'alarm', true) }),
  'kt:reschedule': async () => ({ ok: true, next: await runMarketEvents({ reset: true }) }),
  'kt:refresh-badge': async () => (await updateBadge(), { ok: true }),
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target === 'offscreen' || message.target === 'ui') return false;
  const handler = handlers[message.type];
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(message, sender))
    .then(sendResponse, (err) => sendResponse({ ok: false, message: String(err && err.message ? err.message : err) }));
  return true;
});
