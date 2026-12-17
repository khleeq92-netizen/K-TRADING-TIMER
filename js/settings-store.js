// K Trading Timer — settings: defaults, reading and saving.
import { AUTO_TZ, isValidZone, resolveZone } from './timezone.js';
import { SESSIONS } from './sessions.js';
import { NEWS_LEADS } from './news.js';

export const SETTINGS_KEY = 'kt_settings';
// 2: H4 follows the New York 17:00 day (as TradingView and MT4/MT5 draw XAUUSD).
export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS = Object.freeze({
  displayTz: AUTO_TZ, // 'auto' follows this computer's time zone; or an IANA zone
  dailyConvention: 'ny1700',
  customDailyTime: '17:00',
  customDailyTz: 'America/New_York',
  h4Alignment: 'daily',
  goldDailyBreak: true,
  soundEnabled: true,
  notificationsEnabled: true,
  sessionAlerts: false,
  overlapAlerts: false,
  showOverlaps: true,
  badgeCountdown: true,
  actionOpens: 'popup', // what a click on the toolbar icon opens: 'popup' | 'sidebar'
  // Per session: enabled, open, close (HH:MM), basis ('local' | 'display' | 'ist' | 'utc'),
  // and for the NYSE the length of its opening stretch in minutes.
  sessionConfig: Object.freeze(
    Object.fromEntries(
      SESSIONS.map((x) => [x.id, Object.freeze({ enabled: true, open: x.open, close: x.close, basis: 'local', ...(x.firstMinutes ? { firstMinutes: x.firstMinutes } : {}) })]),
    ),
  ),
  candleAlerts: Object.freeze({
    M1: Object.freeze({ warn: false, close: false }),
    M3: Object.freeze({ warn: false, close: false }),
    M5: Object.freeze({ warn: false, close: false }),
    M15: Object.freeze({ warn: false, close: false }),
    H1: Object.freeze({ warn: false, close: false }),
    H4: Object.freeze({ warn: false, close: false }),
    D1: Object.freeze({ warn: false, close: false }),
  }),
  leadMinutes: 1,
  // USD red-folder news (ForexFactory weekly calendar)
  newsEnabled: true, // load the calendar automatically
  newsAlerts: true, // notify before and at each followed release
  newsLeadMinutes: 15,
  hour12: false,
  theme: 'dark',
});

/** Fills in anything missing from a stored value with the defaults. */
export function normalizeSettings(stored) {
  const s = { ...DEFAULT_SETTINGS, ...(stored || {}) };
  s.candleAlerts = {};
  for (const tf of Object.keys(DEFAULT_SETTINGS.candleAlerts)) {
    s.candleAlerts[tf] = { ...DEFAULT_SETTINGS.candleAlerts[tf], ...((stored && stored.candleAlerts && stored.candleAlerts[tf]) || {}) };
  }
  s.sessionConfig = {};
  for (const id of Object.keys(DEFAULT_SETTINGS.sessionConfig)) {
    const given = (stored && stored.sessionConfig && stored.sessionConfig[id]) || {};
    const merged = { ...DEFAULT_SETTINGS.sessionConfig[id], ...given };
    for (const k of ['open', 'close']) {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(merged[k]))) merged[k] = DEFAULT_SETTINGS.sessionConfig[id][k];
    }
    if (!['local', 'display', 'ist', 'utc'].includes(merged.basis)) merged.basis = 'local';
    merged.enabled = merged.enabled !== false;
    if ('firstMinutes' in merged) {
      const f = Math.round(Number(merged.firstMinutes));
      merged.firstMinutes = Number.isFinite(f) && f >= 1 && f <= 120 ? f : DEFAULT_SETTINGS.sessionConfig[id].firstMinutes;
    }
    s.sessionConfig[id] = merged;
  }
  if (!['popup', 'sidebar'].includes(s.actionOpens)) s.actionOpens = 'popup';
  if (![1, 2, 5, 10].includes(Number(s.leadMinutes))) s.leadMinutes = 1;
  s.leadMinutes = Number(s.leadMinutes);
  if (!['daily', 'utc'].includes(s.h4Alignment)) s.h4Alignment = 'daily';
  s.newsEnabled = s.newsEnabled !== false;
  s.newsAlerts = s.newsAlerts !== false;
  delete s.newsCurrencies;
  delete s.newsMedium;
  s.newsLeadMinutes = NEWS_LEADS.includes(Number(s.newsLeadMinutes)) ? Number(s.newsLeadMinutes) : 15;
  // displayTzChoice is what the trader picked ('auto' or a zone); displayTz
  // is always a real zone, so every formatter can use it directly.
  const choice = s.displayTz === AUTO_TZ || isValidZone(s.displayTz) ? s.displayTz : AUTO_TZ;
  s.displayTzChoice = choice;
  s.displayTz = resolveZone(choice);
  s.settingsVersion = SETTINGS_VERSION;
  return s;
}

/** The form settings are stored in: the zone choice, not the resolved zone. */
export function toStored(s) {
  const { displayTzChoice, ...rest } = s;
  return { ...rest, displayTz: displayTzChoice ?? rest.displayTz };
}

/**
 * Settings saved by version 1 had H4 aligned to UTC, which does not match
 * TradingView's XAUUSD chart; they move to the New York 17:00 alignment once.
 */
export function migrateSettings(stored) {
  if (!stored) return stored;
  if ((stored.settingsVersion || 1) < 2) return { ...stored, h4Alignment: 'daily', settingsVersion: 2 };
  return stored;
}

export async function loadSettings() {
  const got = await chrome.storage.local.get(SETTINGS_KEY);
  const stored = got[SETTINGS_KEY];
  const migrated = migrateSettings(stored);
  if (migrated !== stored) await chrome.storage.local.set({ [SETTINGS_KEY]: toStored(normalizeSettings(migrated)) });
  return normalizeSettings(migrated);
}

export async function saveSettings(settings) {
  const s = normalizeSettings(settings);
  await chrome.storage.local.set({ [SETTINGS_KEY]: toStored(s) });
  return s;
}
