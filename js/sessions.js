// K Trading Timer — Forex sessions, the NYSE trading day, and overlaps.
// Hours are kept in a chosen "basis" zone: by default each centre's own local
// time (so DST shifts move them automatically), or fixed times in the
// trader's own zone, IST or UTC when they prefer to pin them. Every instant is converted through the IANA
// zone database. Forex hours are indicative, not exchange opening hours.

import { IST, addDays, resolveZone, parseHHMM, zonedParts, zonedToUtc } from './timezone.js';

/** Default sessions. `tz` is the centre's home zone. */
export const SESSIONS = [
  { id: 'sydney', name: 'Sydney', tz: 'Australia/Sydney', open: '08:00', close: '17:00', flag: 'AU', kind: 'forex' },
  { id: 'tokyo', name: 'Tokyo', tz: 'Asia/Tokyo', open: '09:00', close: '18:00', flag: 'JP', kind: 'forex' },
  { id: 'london', name: 'London', tz: 'Europe/London', open: '08:00', close: '17:00', flag: 'GB', kind: 'forex' },
  { id: 'newyork', name: 'New York', tz: 'America/New_York', open: '08:00', close: '17:00', flag: 'US', kind: 'forex' },
  { id: 'nyse', name: 'NYSE', tz: 'America/New_York', open: '09:30', close: '16:00', flag: 'NYSE', kind: 'exchange', firstMinutes: 30 },
];

export const SESSION_BASES = {
  local: 'Local time (follows DST)',
  display: 'Fixed in my time zone',
  ist: 'Fixed IST time',
  utc: 'Fixed UTC time',
};

/** The zone a basis stands for, for a session. */
export function basisZone(session, basis, displayTz) {
  if (basis === 'display') return resolveZone(displayTz);
  if (basis === 'ist') return IST;
  if (basis === 'utc') return 'UTC';
  return session.tz;
}

/**
 * The sessions as configured: defaults overlaid with settings.sessionConfig.
 * Each carries `homeTz` (the centre's zone, for "Local" labels) and `tz`
 * (the zone its open/close are counted in).
 */
export function resolveSessions(settings = {}) {
  const cfg = settings.sessionConfig || {};
  return SESSIONS.map((s) => {
    const c = cfg[s.id] || {};
    const basis = SESSION_BASES[c.basis] ? c.basis : 'local';
    return {
      ...s,
      homeTz: s.tz,
      basis,
      tz: basisZone(s, basis, settings.displayTz),
      open: validTime(c.open) || s.open,
      close: validTime(c.close) || s.close,
      enabled: c.enabled !== false,
      firstMinutes: s.kind === 'exchange' ? clampFirst(c.firstMinutes ?? s.firstMinutes) : 0,
    };
  });
}

function validTime(t) {
  try {
    parseHHMM(t);
    return t;
  } catch {
    return null;
  }
}

function clampFirst(n) {
  const v = Math.round(Number(n));
  return Number.isFinite(v) && v >= 1 && v <= 120 ? v : 30;
}

/**
 * Every window of a session whose trading day (Monday to Friday, in the
 * session's basis zone) falls within `daysBack` before and `daysAhead` after
 * the date of `now` there. Sorted by opening time.
 */
export function sessionWindows(session, now, daysBack = 8, daysAhead = 8) {
  const open = parseHHMM(session.open);
  const close = parseHHMM(session.close);
  const today = zonedParts(now, session.tz);
  const out = [];
  for (let i = -daysBack; i <= daysAhead; i++) {
    const d = addDays(today.year, today.month, today.day, i);
    if (d.weekday === 0 || d.weekday === 6) continue;
    const openTs = zonedToUtc(d.year, d.month, d.day, open.h, open.m, session.tz);
    // A close at or before the open runs past midnight.
    const overnight = close.h * 60 + close.m <= open.h * 60 + open.m ? 1 : 0;
    const c = addDays(d.year, d.month, d.day, overnight);
    const closeTs = zonedToUtc(c.year, c.month, c.day, close.h, close.m, session.tz);
    out.push({ openTs, closeTs });
  }
  return out.sort((a, b) => a.openTs - b.openTs);
}

/**
 * Status of one session at `now`:
 * { isOpen, openTs, closeTs, nextChangeTs, remainingMs, progress, first }
 * Open: the current window, progress 0 → 1 across it. Closed: the next
 * window, progress from the previous close to that opening.
 * For an exchange with firstMinutes, `first` = { startTs, endTs, isActive,
 * isDone, remainingMs } for the opening stretch of the current (or next)
 * trading day: remainingMs runs to its start before the open, to its end
 * while active.
 */
export function sessionStatus(session, now) {
  const windows = sessionWindows(session, now);
  const current = windows.find((w) => w.openTs <= now && now < w.closeTs);
  const withFirst = (w, st) => {
    if (!session.firstMinutes) return st;
    const startTs = w.openTs;
    const endTs = Math.min(w.closeTs, w.openTs + session.firstMinutes * 60000);
    const isActive = now >= startTs && now < endTs;
    const isDone = now >= endTs;
    return { ...st, first: { startTs, endTs, isActive, isDone, remainingMs: isActive ? endTs - now : startTs - now } };
  };
  if (current) {
    return withFirst(current, {
      isOpen: true,
      openTs: current.openTs,
      closeTs: current.closeTs,
      nextChangeTs: current.closeTs,
      remainingMs: current.closeTs - now,
      progress: (now - current.openTs) / (current.closeTs - current.openTs),
    });
  }
  const next = windows.find((w) => w.openTs > now);
  const prevClose = windows.filter((w) => w.closeTs <= now).reduce((m, w) => Math.max(m, w.closeTs), -Infinity);
  const from = Number.isFinite(prevClose) ? prevClose : now;
  return withFirst(next, {
    isOpen: false,
    openTs: next.openTs,
    closeTs: next.closeTs,
    nextChangeTs: next.openTs,
    remainingMs: next.openTs - now,
    progress: next.openTs === from ? 0 : (now - from) / (next.openTs - from),
  });
}

/** Every open, close and opening-stretch end strictly after `after`, sorted. */
export function sessionEventsAfter(after, sessions = SESSIONS) {
  const events = [];
  for (const s of sessions) {
    if (s.enabled === false) continue;
    for (const w of sessionWindows(s, after, 1, 9)) {
      if (w.openTs > after) events.push({ ts: w.openTs, kind: 'open', session: s });
      if (w.closeTs > after) events.push({ ts: w.closeTs, kind: 'close', session: s });
      if (s.firstMinutes) {
        const f = Math.min(w.closeTs, w.openTs + s.firstMinutes * 60000);
        if (f > after) events.push({ ts: f, kind: 'first-end', session: s });
      }
    }
  }
  return events.sort((a, b) => a.ts - b.ts);
}

/** Every overlap of two sessions' windows within the range of `now`. */
export function pairOverlaps(a, b, now) {
  const wa = sessionWindows(a, now, 2, 9);
  const wb = sessionWindows(b, now, 2, 9);
  const out = [];
  for (const x of wa) {
    for (const y of wb) {
      const startTs = Math.max(x.openTs, y.openTs);
      const endTs = Math.min(x.closeTs, y.closeTs);
      if (startTs < endTs) out.push({ startTs, endTs });
    }
  }
  return out.sort((p, q) => p.startTs - q.startTs);
}

/**
 * The current or next overlap for every pair of enabled Forex sessions that
 * overlap at all: [{ a, b, startTs, endTs, isActive, remainingMs }], active
 * first, then by start. The NYSE day sits inside the New York Forex session,
 * so it is left out of the pairs.
 */
export function sessionOverlaps(sessions, now) {
  const list = sessions.filter((s) => s.enabled !== false && s.kind === 'forex');
  const out = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const o = pairOverlaps(list[i], list[j], now).find((w) => w.endTs > now);
      if (!o) continue;
      const isActive = o.startTs <= now;
      out.push({ a: list[i], b: list[j], startTs: o.startTs, endTs: o.endTs, isActive, remainingMs: isActive ? o.endTs - now : o.startTs - now });
    }
  }
  return out.sort((p, q) => Number(q.isActive) - Number(p.isActive) || p.startTs - q.startTs);
}

/** Overlap starts and ends strictly after `after`, for alerts. */
export function overlapEventsAfter(after, sessions) {
  const list = sessions.filter((s) => s.enabled !== false && s.kind === 'forex');
  const events = [];
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      for (const o of pairOverlaps(list[i], list[j], after)) {
        if (o.startTs > after) events.push({ ts: o.startTs, kind: 'overlap-start', a: list[i], b: list[j], startTs: o.startTs, endTs: o.endTs });
        if (o.endTs > after) events.push({ ts: o.endTs, kind: 'overlap-end', a: list[i], b: list[j], startTs: o.startTs, endTs: o.endTs });
      }
    }
  }
  return events.sort((p, q) => p.ts - q.ts);
}
