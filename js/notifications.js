// K Trading Timer — notifications, sound and the in-extension alert relay.
// Service-worker side only.

import { loadSettings } from './settings-store.js';

const ICON = 'assets/icon128.png';
const OFFSCREEN_URL = 'offscreen/offscreen.html';

/** Opens the dashboard tab, or focuses the one already open. */
export async function openDashboard() {
  const url = chrome.runtime.getURL('dashboard/dashboard.html');
  const tabs = await chrome.tabs.query({ url });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true });
    if (tabs[0].windowId !== undefined) await chrome.windows.update(tabs[0].windowId, { focused: true });
    return tabs[0];
  }
  return chrome.tabs.create({ url });
}

/** Opens the dashboard as its own small window. */
export async function openDashboardWindow() {
  return chrome.windows.create({
    url: chrome.runtime.getURL('dashboard/dashboard.html?window=1'),
    type: 'popup',
    width: 1180,
    height: 860,
  });
}

/** 'granted' or 'denied', as Chrome reports this extension's notification permission. */
export function notificationPermission() {
  return new Promise((resolve) => {
    try {
      chrome.notifications.getPermissionLevel((level) => resolve(level || 'granted'));
    } catch {
      resolve('denied');
    }
  });
}

/**
 * Shows a Chrome notification unless notifications are turned off.
 * Same id replaces, so repeating an id never stacks duplicates.
 */
export async function showNotification({ id, title, message, contextMessage, requireInteraction = false, buttons }) {
  const settings = await loadSettings();
  if (!settings.notificationsEnabled) return { shown: false, reason: 'disabled' };
  const options = {
    type: 'basic',
    iconUrl: chrome.runtime.getURL(ICON),
    title: title || 'K TRADING TIMER',
    message,
    priority: 2,
    requireInteraction,
    silent: !settings.soundEnabled ? true : false,
  };
  if (contextMessage) options.contextMessage = contextMessage;
  if (buttons) options.buttons = buttons;
  try {
    const shownId = await chrome.notifications.create(id, options);
    return { shown: true, id: shownId };
  } catch (err) {
    return { shown: false, reason: String(err && err.message ? err.message : err) };
  }
}

let offscreenCreating = null;

async function ensureOffscreen() {
  if (!chrome.offscreen) return false;
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  if (chrome.runtime.getContexts) {
    const found = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    if (found.length) return true;
  }
  if (!offscreenCreating) {
    offscreenCreating = chrome.offscreen
      .createDocument({ url: OFFSCREEN_URL, reasons: ['AUDIO_PLAYBACK'], justification: 'Plays the alarm sound when a trading timer expires.' })
      .catch((err) => {
        if (!String(err).includes('single offscreen')) throw err;
      })
      .finally(() => {
        offscreenCreating = null;
      });
  }
  await offscreenCreating;
  return true;
}

/** Plays the alarm tone, unless sound is off (or `force` for the settings test). */
export async function playAlarmSound(kind = 'alarm', force = false) {
  const settings = await loadSettings();
  if (!settings.soundEnabled && !force) return false;
  try {
    if (!(await ensureOffscreen())) return false;
    await chrome.runtime.sendMessage({ target: 'offscreen', type: 'kt:play', kind });
    return true;
  } catch {
    return false;
  }
}

/** Tells any open popup, dashboard or settings page about an event. */
export async function broadcast(message) {
  try {
    await chrome.runtime.sendMessage({ target: 'ui', ...message });
  } catch {
    // No page is open: the stored state carries it instead.
  }
}
