// K Trading Timer — spot gold (XAUUSD) market hours.
// Standard spot Forex/metals week: opens Sunday 18:00 New York time and closes
// Friday 17:00 New York time, with an optional daily break 17:00–18:00 New
// York time (the usual metals maintenance hour). Broker holidays, early
// closes and maintenance can differ; there is no live broker connection.

import { NEW_YORK, addDays, zonedParts, zonedToUtc } from './timezone.js';

/**
 * Trading intervals for XAUUSD around `now`, sorted.
 * With dailyBreak each weekday is its own interval (Sun 18:00 → Mon 17:00,
 * Mon 18:00 → Tue 17:00 …). Without it the week is one interval.
 * Each interval: { startTs, endTs, endsWeek } — endsWeek marks Friday's close.
 */
export function goldIntervals(now, { dailyBreak = true } = {}) {
  const today = zonedParts(now, NEW_YORK);
  const daily = [];
  for (let i = -9; i <= 9; i++) {
    const d = addDays(today.year, today.month, today.day, i);
    if (d.weekday > 4) continue; // sessions start Sunday–Thursday evening
    const n = addDays(d.year, d.month, d.day, 1);
    daily.push({
      startTs: zonedToUtc(d.year, d.month, d.day, 18, 0, NEW_YORK),
      endTs: zonedToUtc(n.year, n.month, n.day, 17, 0, NEW_YORK),
      endsWeek: n.weekday === 5,
    });
  }
  daily.sort((a, b) => a.startTs - b.startTs);
  if (dailyBreak) return daily;
  const merged = [];
  for (const iv of daily) {
    const last = merged[merged.length - 1];
    if (last && !last.endsWeek && iv.startTs - last.endTs <= 3600000) {
      last.endTs = iv.endTs;
      last.endsWeek = iv.endsWeek;
    } else {
      merged.push({ ...iv });
    }
  }
  return merged;
}

/**
 * XAUUSD market status at `now`:
 * { isOpen, reason, changeTs, remainingMs, weekOpenTs, weekCloseTs }
 * reason: 'open' | 'daily-break' | 'weekend'. changeTs is the next close
 * when open, else the next reopening. weekOpenTs/weekCloseTs bound the
 * current trading week (or the next one, when closed for the weekend).
 */
export function goldStatus(now, { dailyBreak = true } = {}) {
  const ivs = goldIntervals(now, { dailyBreak });
  const weeks = goldIntervals(now, { dailyBreak: false });
  const week = weeks.find((w) => now < w.endTs);
  const current = ivs.find((iv) => iv.startTs <= now && now < iv.endTs);
  if (current) {
    return {
      isOpen: true,
      reason: 'open',
      changeTs: current.endTs,
      remainingMs: current.endTs - now,
      weekOpenTs: week.startTs,
      weekCloseTs: week.endTs,
    };
  }
  const next = ivs.find((iv) => iv.startTs > now);
  const inWeek = week && week.startTs <= now;
  return {
    isOpen: false,
    reason: inWeek ? 'daily-break' : 'weekend',
    changeTs: next.startTs,
    remainingMs: next.startTs - now,
    weekOpenTs: week.startTs,
    weekCloseTs: week.endTs,
  };
}
