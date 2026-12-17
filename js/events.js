// K Trading Timer — candle and session alert events. Pure: no chrome APIs.
// The service worker asks for the next event, sets one chrome.alarms alarm
// for it, and on waking fires every event due since its last check, each
// keyed so it is never notified twice.

import { TIMEFRAMES, nextCandleEvents } from './candle-timer.js';
import { overlapEventsAfter, resolveSessions, sessionEventsAfter } from './sessions.js';
import { formatTime, zoneLabel } from './timezone.js';
import { newsAlertEvents, newsNotification } from './news.js';

/**
 * Every alert the settings ask for, the earliest of each source after `after`.
 * `news` is the cached ForexFactory calendar (parsed), if any.
 */
export function upcomingEvents(after, settings, news = []) {
  const leadMs = settings.leadMinutes * 60000;
  const events = [];
  for (const def of TIMEFRAMES) {
    const want = settings.candleAlerts[def.id];
    if (!want || (!want.warn && !want.close)) continue;
    const next = nextCandleEvents(def.id, after, leadMs, settings);
    if (want.close) {
      events.push({ key: `candle:${def.id}:close:${next.close}`, ts: next.close, group: 'candle-close', tf: def.id });
    }
    if (want.warn && next.warn !== null) {
      events.push({ key: `candle:${def.id}:warn:${next.warnClose}`, ts: next.warn, group: 'candle-warn', tf: def.id });
    }
  }
  const sessions = resolveSessions(settings);
  if (settings.sessionAlerts) {
    for (const e of sessionEventsAfter(after - leadMs, sessions)) {
      if (e.kind === 'open' && e.ts - leadMs > after) {
        events.push({ key: `session:${e.session.id}:warn:${e.ts}`, ts: e.ts - leadMs, group: 'session-warn', session: e.session.name, at: e.ts });
      }
      if (e.ts > after) {
        events.push({ key: `session:${e.session.id}:${e.kind}:${e.ts}`, ts: e.ts, group: `session-${e.kind}`, session: e.session.name, at: e.ts, minutes: e.session.firstMinutes });
      }
    }
  }
  if (settings.overlapAlerts) {
    for (const e of overlapEventsAfter(after, sessions)) {
      const pair = `${e.a.name} × ${e.b.name}`;
      events.push({ key: `overlap:${e.a.id}-${e.b.id}:${e.kind}:${e.ts}`, ts: e.ts, group: e.kind, session: pair, at: e.startTs, until: e.endTs });
    }
  }
  events.push(...newsAlertEvents(after, news, settings));
  return events.sort((a, b) => a.ts - b.ts);
}

/** The earliest upcoming event time after `after`, or null when none is asked for. */
export function nextEventTime(after, settings, news = []) {
  const events = upcomingEvents(after, settings, news);
  return events.length ? events[0].ts : null;
}

/**
 * Every event due in (from, to], walking forward event by event.
 * Capped, so a long sleep cannot produce an endless list.
 */
export function eventsDue(from, to, settings, news = [], cap = 500) {
  const due = [];
  let cursor = from;
  while (due.length < cap) {
    const events = upcomingEvents(cursor, settings, news);
    if (!events.length || events[0].ts > to) break;
    const ts = events[0].ts;
    for (const e of events) if (e.ts === ts) due.push(e);
    cursor = ts;
  }
  return due;
}

/**
 * Groups events that fall on one instant into notifications:
 * [{ id, title, message }]. Five timeframes closing together become one.
 */
export function eventNotifications(events, settings) {
  const tz = settings.displayTz;
  const label = (ts) => `${formatTime(ts, tz, { hour12: settings.hour12, seconds: false })} ${zoneLabel(tz, ts)}`;
  const lead = settings.leadMinutes;
  const byGroup = new Map();
  for (const e of events) {
    const k = `${e.group}|${e.ts}`;
    if (!byGroup.has(k)) byGroup.set(k, []);
    byGroup.get(k).push(e);
  }
  const out = [];
  for (const [k, list] of byGroup) {
    const [group, ts] = k.split('|');
    if (group === 'news-warn' || group === 'news-release') {
      out.push({ id: `kt-evt-${group}-${ts}`, ...newsNotification(group, list, settings), group, ts: Number(ts) });
      continue;
    }
    const tfs = list.map((e) => e.tf).join(', ');
    const sessions = list.map((e) => e.session).join(', ');
    const plural = list.length > 1;
    let message;
    if (group === 'candle-warn') message = `XAUUSD ${tfs} candle${plural ? 's' : ''} closing in ${lead} minute${lead === 1 ? '' : 's'}.`;
    else if (group === 'candle-close') message = `XAUUSD ${tfs} candle${plural ? 's' : ''} closed.`;
    else if (group === 'session-warn') message = `${sessions} session${plural ? 's' : ''} opening in ${lead} minute${lead === 1 ? '' : 's'} (${label(list[0].at)}).`;
    else if (group === 'session-first-end') message = `${sessions}: first ${list[0].minutes} minutes after the open are over (${label(list[0].at)}).`;
    else if (group === 'overlap-start') message = `Session overlap started: ${sessions}, ${label(list[0].at)}–${label(list[0].until)}.`;
    else if (group === 'overlap-end') message = `Session overlap ended: ${sessions}.`;
    else if (group === 'session-open') message = `${sessions} session${plural ? 's' : ''} opened (${label(list[0].at)}).`;
    else message = `${sessions} session${plural ? 's' : ''} closed (${label(list[0].at)}).`;
    out.push({ id: `kt-evt-${group}-${ts}`, title: 'K TRADING TIMER', message, group, ts: Number(ts) });
  }
  return out;
}
