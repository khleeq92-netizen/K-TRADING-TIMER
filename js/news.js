// K Trading Timer — high-impact news: reminder templates and the
// ForexFactory weekly calendar ("red folder" = impact High). Pure: no chrome
// APIs, so it is tested in Node. The service worker does the fetching.

import { NEW_YORK, formatTime, zonedToUtc, zoneLabel } from './timezone.js';

/** The public weekly calendar feed ForexFactory publishes (this week only). */
export const FF_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
export const NEWS_KEY = 'kt_news';
/** Only USD red-folder (high impact) events are kept: they move XAUUSD most. */
export const NEWS_CURRENCY = 'USD';
export const NEWS_LEADS = [5, 10, 15, 30, 60];

/**
 * Common high-impact US releases for XAUUSD traders. `time` is the usual
 * release time in New York (it converts to the trader's zone, DST included);
 * null means the trader enters the time. `when` says which day it usually is.
 */
export const NEWS_TEMPLATES = [
  { id: 'nfp', name: 'Non-Farm Payrolls (NFP)', time: '08:30', when: 'usually the first Friday of the month' },
  { id: 'cpi', name: 'CPI (inflation)', time: '08:30', when: 'monthly, mid-month' },
  { id: 'core-pce', name: 'Core PCE Price Index', time: '08:30', when: 'monthly, end of month' },
  { id: 'ppi', name: 'PPI', time: '08:30', when: 'monthly, around CPI' },
  { id: 'retail', name: 'Retail Sales', time: '08:30', when: 'monthly, mid-month' },
  { id: 'gdp', name: 'GDP', time: '08:30', when: 'quarterly, end of month' },
  { id: 'claims', name: 'Unemployment Claims', time: '08:30', when: 'every Thursday' },
  { id: 'adp', name: 'ADP Non-Farm Employment', time: '08:15', when: 'Wednesday before NFP' },
  { id: 'ism-m', name: 'ISM Manufacturing PMI', time: '10:00', when: 'first business day of the month' },
  { id: 'ism-s', name: 'ISM Services PMI', time: '10:00', when: 'third business day of the month' },
  { id: 'jolts', name: 'JOLTS Job Openings', time: '10:00', when: 'monthly, early month' },
  { id: 'uom', name: 'UoM Consumer Sentiment', time: '10:00', when: 'mid and end of month, Fridays' },
  { id: 'fomc', name: 'FOMC Rate Decision', time: '14:00', when: '8 meetings a year' },
  { id: 'fomc-pc', name: 'FOMC Press Conference', time: '14:30', when: '30 minutes after the decision' },
  { id: 'fomc-min', name: 'FOMC Meeting Minutes', time: '14:00', when: '3 weeks after each meeting' },
  { id: 'fed-speech', name: 'Fed Chair Speaks', time: null, when: 'enter the time' },
  { id: 'custom', name: 'Other news event', time: null, when: 'enter the name and time' },
];

export function templateById(id) {
  return NEWS_TEMPLATES.find((t) => t.id === id) || null;
}

/**
 * The instant of a template's New York release time on the New York date
 * y-m-d. Daylight saving is handled by the zone database.
 */
export function templateInstant(template, year, month, day) {
  if (!template || !template.time) return null;
  const [h, m] = template.time.split(':').map(Number);
  return zonedToUtc(year, month, day, h, m, NEW_YORK);
}

/** The instant of a wall-clock "YYYY-MM-DD" + "HH:MM" in `tz`, or null if invalid. */
export function localInstant(dateText, timeText, tz) {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateText || ''));
  const t = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(String(timeText || ''));
  if (!d || !t) return null;
  return zonedToUtc(Number(d[1]), Number(d[2]), Number(d[3]), Number(t[1]), Number(t[2]), tz);
}

const IMPACTS = { high: 'high', medium: 'medium', low: 'low', holiday: 'holiday', 'non-economic': 'low' };

/**
 * Turns the feed's JSON into clean USD red-folder events, sorted by time:
 * [{ id, title, currency, ts, impact, forecast, previous }]. Anything that is
 * not a well-formed event is dropped, so a changed or broken feed can never
 * produce a wrong alert.
 */
export function parseCalendar(data) {
  if (!Array.isArray(data)) throw new Error('The calendar feed did not return a list of events.');
  const out = [];
  const seen = new Set();
  for (const e of data) {
    if (!e || typeof e !== 'object') continue;
    const title = typeof e.title === 'string' ? e.title.trim().slice(0, 120) : '';
    const currency = typeof e.country === 'string' ? e.country.trim().toUpperCase().slice(0, 4) : '';
    const impact = IMPACTS[String(e.impact || '').trim().toLowerCase()];
    // Times carry an offset ("2026-12-16T08:30:00-05:00"); a bare date is an all-day item.
    const dateText = typeof e.date === 'string' ? e.date.trim() : '';
    if (!title || !currency || !impact || !/T\d{2}:\d{2}/.test(dateText) || !/(Z|[+-]\d{2}:?\d{2})$/.test(dateText)) continue;
    const ts = Date.parse(dateText);
    if (!Number.isFinite(ts)) continue;
    if (currency !== NEWS_CURRENCY || impact !== 'high') continue;
    const id = `${currency}|${title}|${ts}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      title,
      currency,
      ts,
      impact,
      forecast: typeof e.forecast === 'string' ? e.forecast.slice(0, 24) : '',
      previous: typeof e.previous === 'string' ? e.previous.slice(0, 24) : '',
    });
  }
  return out.sort((a, b) => a.ts - b.ts || a.currency.localeCompare(b.currency) || a.title.localeCompare(b.title));
}

/** The events followed: USD red folder only. */
export function followedNews(events) {
  return (events || []).filter((e) => e.impact === 'high' && e.currency === NEWS_CURRENCY);
}

/**
 * Alert events for upcomingEvents(): a warning `newsLeadMinutes` before and
 * an alert at the release, for each followed event after `after`.
 */
export function newsAlertEvents(after, news, settings) {
  if (!settings.newsAlerts) return [];
  const leadMs = settings.newsLeadMinutes * 60000;
  const out = [];
  for (const n of followedNews(news)) {
    if (n.ts - leadMs > after) out.push({ key: `news:${n.id}:warn`, ts: n.ts - leadMs, group: 'news-warn', news: n, at: n.ts });
    if (n.ts > after) out.push({ key: `news:${n.id}:release`, ts: n.ts, group: 'news-release', news: n, at: n.ts });
  }
  return out;
}

/** One notification for news events that share an instant. */
export function newsNotification(group, list, settings) {
  const tz = settings.displayTz;
  const at = list[0].at;
  const when = `${formatTime(at, tz, { hour12: settings.hour12, seconds: false })} ${zoneLabel(tz, at)}`;
  const names = list.map((e) => `${e.news.currency} ${e.news.title}`).join(', ');
  const figures = list
    .filter((e) => e.news.forecast || e.news.previous)
    .map((e) => `${e.news.title}: forecast ${e.news.forecast || '–'}, previous ${e.news.previous || '–'}`)
    .join(' · ');
  if (group === 'news-warn') {
    const lead = settings.newsLeadMinutes;
    return {
      title: `🔴 USD high-impact news in ${lead} minute${lead === 1 ? '' : 's'}`,
      message: `${names} at ${when}.`,
      contextMessage: figures || undefined,
    };
  }
  return {
    title: '🔴 USD high-impact news now',
    message: `${names} (${when}).`,
    contextMessage: figures || undefined,
  };
}
