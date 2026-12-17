// K Trading Timer — XAUUSD candle boundaries.
// M1, M3, M5, M15 and H1 are aligned to UTC. H4 follows the daily candle
// boundary by default, as TradingView and MT4/MT5 brokers draw XAUUSD: with
// the New York 17:00 day it closes 19:30/23:30/03:30/07:30/11:30/15:30 IST in
// winter (one hour earlier in US summer). It can be switched to UTC-aligned. D1 follows the New York 17:00 rollover by
// default, adjusted automatically for New York daylight saving time.
// Every result is computed from an absolute timestamp; nothing counts down.

import { NEW_YORK, addDays, parseHHMM, zonedParts, zonedToUtc } from './timezone.js';
import { goldStatus } from './market.js';

export const TIMEFRAMES = [
  { id: 'M1', label: '1 Minute', ms: 60000 },
  { id: 'M3', label: '3 Minutes', ms: 180000 },
  { id: 'M5', label: '5 Minutes', ms: 300000 },
  { id: 'M15', label: '15 Minutes', ms: 900000 },
  { id: 'H1', label: '1 Hour', ms: 3600000 },
  { id: 'H4', label: '4 Hours', ms: 14400000 },
  { id: 'D1', label: '1 Day', ms: 86400000 },
];

export const DAILY_CONVENTIONS = {
  ny1700: { label: 'New York 17:00 (Forex standard)', time: '17:00', tz: NEW_YORK },
  utc0000: { label: 'UTC midnight 00:00', time: '00:00', tz: 'UTC' },
  custom: { label: 'Custom time and zone' },
};

/** The time and zone of the daily rollover the settings choose. */
export function dailyRollover(settings = {}) {
  const c = settings.dailyConvention || 'ny1700';
  if (c === 'custom') {
    return { time: settings.customDailyTime || '17:00', tz: settings.customDailyTz || NEW_YORK };
  }
  return DAILY_CONVENTIONS[c] || DAILY_CONVENTIONS.ny1700;
}

/** The daily candle that contains `t`: { openTs, closeTs }. */
export function dailyCandle(t, settings = {}) {
  const { time, tz } = dailyRollover(settings);
  const hm = parseHHMM(time);
  const today = zonedParts(t, tz);
  const bounds = [];
  for (let i = -2; i <= 2; i++) {
    const d = addDays(today.year, today.month, today.day, i);
    bounds.push(zonedToUtc(d.year, d.month, d.day, hm.h, hm.m, tz));
  }
  bounds.sort((a, b) => a - b);
  let openTs = bounds[0];
  let closeTs = bounds[bounds.length - 1];
  for (let i = 0; i < bounds.length - 1; i++) {
    if (bounds[i] <= t && t < bounds[i + 1]) {
      openTs = bounds[i];
      closeTs = bounds[i + 1];
    }
  }
  return { openTs, closeTs };
}

/** The candle of `tf` that contains `t`, ignoring market hours. */
export function naturalCandle(tf, t, settings = {}) {
  const def = TIMEFRAMES.find((x) => x.id === tf);
  if (!def) throw new Error(`Unknown timeframe ${tf}`);
  if (tf === 'D1') return dailyCandle(t, settings);
  if (tf === 'H4' && settings.h4Alignment === 'daily') {
    const day = dailyCandle(t, settings);
    const k = Math.floor((t - day.openTs) / def.ms);
    const openTs = day.openTs + k * def.ms;
    return { openTs, closeTs: Math.min(openTs + def.ms, day.closeTs) };
  }
  const openTs = Math.floor(t / def.ms) * def.ms;
  return { openTs, closeTs: openTs + def.ms };
}

/**
 * The XAUUSD candle of `tf` at `now`, with market hours applied:
 * { tf, openTs, closeTs, remainingMs, progress, state }
 * state 'live': the market is open; the close is capped at Friday's close.
 * state 'waiting': the market is closed (daily break or weekend); closeTs is
 * the first candle close after the market reopens and progress is 0.
 */
export function candleInfo(tf, now, settings = {}) {
  const market = goldStatus(now, { dailyBreak: settings.goldDailyBreak !== false });
  if (market.isOpen) {
    const nat = naturalCandle(tf, now, settings);
    const openTs = Math.max(nat.openTs, market.weekOpenTs);
    const closeTs = Math.min(nat.closeTs, market.weekCloseTs);
    return {
      tf,
      openTs,
      closeTs,
      remainingMs: closeTs - now,
      progress: Math.min(1, Math.max(0, (now - openTs) / (closeTs - openTs))),
      state: 'live',
    };
  }
  const reopen = market.changeTs;
  const nat = naturalCandle(tf, reopen, settings);
  const week = goldStatus(reopen, { dailyBreak: false });
  const closeTs = Math.min(nat.closeTs, week.weekCloseTs);
  return {
    tf,
    openTs: Math.max(nat.openTs, reopen),
    closeTs,
    remainingMs: closeTs - now,
    progress: 0,
    state: 'waiting',
  };
}

/** Every timeframe's candle at `now`. */
export function allCandles(now, settings = {}) {
  return TIMEFRAMES.map((d) => ({ ...candleInfo(d.id, now, settings), label: d.label }));
}

/**
 * The next close of `tf` strictly after `after`, and the next pre-close
 * warning `leadMs` before a close that is strictly after `after`.
 * A warning is skipped when the lead is not shorter than the candle.
 */
export function nextCandleEvents(tf, after, leadMs, settings = {}) {
  const first = candleInfo(tf, after, settings);
  const out = { close: first.closeTs, warn: null, warnClose: null };
  let c = first;
  for (let i = 0; i < 4 && leadMs > 0; i++) {
    const length = c.closeTs - naturalCandle(tf, c.closeTs - 1, settings).openTs;
    const warn = c.closeTs - leadMs;
    if (leadMs < length && warn > after) {
      out.warn = warn;
      out.warnClose = c.closeTs;
      break;
    }
    c = candleInfo(tf, c.closeTs, settings);
  }
  return out;
}
