// K Trading Timer — logic tests. Run: node --test tests/
// Every expected value was worked out by hand from the published DST rules:
//   US:        DST 2026-03-08 → 2026-11-01  (EST UTC-5 / EDT UTC-4)
//   UK:        BST 2026-03-29 → 2026-10-25  (GMT UTC+0 / BST UTC+1)
//   Australia: AEDT until 2026-04-05, AEST until 2026-10-04, then AEDT
//   India:     IST UTC+5:30 all year;  Japan: JST UTC+9 all year

import test from 'node:test';
import assert from 'node:assert/strict';

import { IST, formatCountdown, formatTime, isValidZone, localZone, relativeDay, resolveZone, zoneLabel, zonedToUtc } from '../js/timezone.js';
import { SESSIONS, resolveSessions, sessionOverlaps, sessionStatus } from '../js/sessions.js';
import { badgeText, nextBadgeChange } from '../js/badge.js';
import { goldStatus } from '../js/market.js';
import { candleInfo, nextCandleEvents } from '../js/candle-timer.js';
import { parseCommand, parseDuration } from '../js/commands.js';
import { eventNotifications, eventsDue, nextEventTime, upcomingEvents } from '../js/events.js';
import { DEFAULT_SETTINGS, migrateSettings, normalizeSettings, toStored } from '../js/settings-store.js';

const Z = (iso) => Date.parse(iso);
const ist = (ts) => formatTime(ts, IST);
const S = (id) => SESSIONS.find((s) => s.id === id);
const D = normalizeSettings({});
const WED = Z('2026-12-16T11:55:28Z'); // Wed 17:25:28 IST, New York on EST

// ---------------------------------------------------------------- 1–5: intraday candles

test('1. M1 closes at the next whole UTC minute', () => {
  const c = candleInfo('M1', WED, D);
  assert.equal(c.closeTs, Z('2026-12-16T11:56:00Z'));
  assert.equal(ist(c.closeTs), '17:26:00');
  assert.equal(formatCountdown(c.remainingMs), '00:32');
  assert.equal(c.state, 'live');
});

test('1b. M3 closes at the next 3-minute UTC boundary', () => {
  const c = candleInfo('M3', WED, D);
  assert.equal(c.openTs, Z('2026-12-16T11:54:00Z'));
  assert.equal(c.closeTs, Z('2026-12-16T11:57:00Z'));
  assert.equal(ist(c.closeTs), '17:27:00');
  assert.equal(formatCountdown(c.remainingMs), '01:32');
  // 3-minute candles line up with the UTC day: one closes exactly at 00:00 UTC (05:30 IST).
  assert.equal(candleInfo('M3', Z('2026-12-16T23:58:30Z'), D).closeTs, Z('2026-12-17T00:00:00Z'));
  assert.equal(ist(candleInfo('M3', Z('2026-12-16T12:00:00Z'), D).closeTs), '17:33:00');
  // On the weekend it waits for the reopen: first close Sun 18:03 New York.
  assert.equal(candleInfo('M3', Z('2026-12-19T12:00:00Z'), D).closeTs, Z('2026-12-20T23:03:00Z'));
});

test('1c. M3 alerts: a 1- or 2-minute warning works, a 5-minute one is not offered', () => {
  assert.equal(nextCandleEvents('M3', WED, 60000, D).warn, Z('2026-12-16T11:56:00Z'));
  assert.equal(nextCandleEvents('M3', WED, 2 * 60000, D).warn, Z('2026-12-16T11:58:00Z')); // 11:55 passed: next candle
  assert.equal(nextCandleEvents('M3', WED, 5 * 60000, D).warn, null);
  const s = normalizeSettings({ candleAlerts: { M3: { warn: false, close: true }, M15: { warn: false, close: true } } });
  const notes = eventNotifications(eventsDue(WED, Z('2026-12-16T12:00:00Z'), s), s).map((n) => n.message);
  assert.deepEqual(notes, ['XAUUSD M3 candle closed.', 'XAUUSD M3, M15 candles closed.']);
});

test('2. M5 closes at the next 5-minute UTC boundary', () => {
  const c = candleInfo('M5', WED, D);
  assert.equal(ist(c.closeTs), '17:30:00');
  assert.equal(formatCountdown(c.remainingMs), '04:32');
  assert.equal(c.openTs, Z('2026-12-16T11:55:00Z'));
});

test('3. M15 closes at the next quarter hour', () => {
  const c = candleInfo('M15', WED, D);
  assert.equal(c.closeTs, Z('2026-12-16T12:00:00Z'));
  assert.equal(ist(c.closeTs), '17:30:00');
  assert.equal(candleInfo('M15', Z('2026-12-16T12:07:10Z'), D).closeTs, Z('2026-12-16T12:15:00Z'));
});

test('4. H1 is UTC-aligned, so it closes at :30 IST', () => {
  const c = candleInfo('H1', WED, D);
  assert.equal(ist(c.closeTs), '17:30:00');
  assert.equal(formatCountdown(c.remainingMs), '04:32');
  assert.equal(ist(candleInfo('H1', Z('2026-12-16T12:00:01Z'), D).closeTs), '18:30:00');
});

test('5. H4 by default matches TradingView: 15 Dec 18:33:26 IST → closes 19:30 IST in 56:34', () => {
  // Reported: TradingView showed ~58 min to the 4-hour close while UTC alignment showed 2:56.
  const now = Z('2026-12-15T13:03:26Z');
  const c = candleInfo('H4', now, D);
  assert.equal(ist(c.closeTs), '19:30:00');
  assert.equal(formatCountdown(c.remainingMs), '56:34');
  // Winter closes: 19:30, 23:30, 03:30, 07:30, 11:30, 15:30 IST.
  const closes = [];
  let t = Z('2026-12-16T14:00:00Z');
  for (let i = 0; i < 6; i++) {
    const k = candleInfo('H4', t, D);
    closes.push(ist(k.closeTs).slice(0, 5));
    t = k.closeTs;
  }
  assert.deepEqual(closes, ['23:30', '03:30', '07:30', '11:30', '15:30', '19:30']);
});

test('5a. H4 UTC-aligned (optional) closes at 01:30/05:30/09:30/13:30/17:30/21:30 IST', () => {
  const U = normalizeSettings({ h4Alignment: 'utc' });
  assert.equal(ist(candleInfo('H4', WED, U).closeTs), '17:30:00');
  assert.equal(ist(candleInfo('H4', Z('2026-12-16T13:00:00Z'), U).closeTs), '21:30:00');
  const night = candleInfo('H4', Z('2026-12-16T23:59:59Z'), U);
  assert.equal(night.closeTs, Z('2026-12-17T00:00:00Z'));
  assert.equal(ist(night.closeTs), '05:30:00');
});

test('5c. old settings with UTC-aligned H4 move to the TradingView alignment once', () => {
  assert.equal(migrateSettings({ h4Alignment: 'utc' }).h4Alignment, 'daily');
  assert.equal(migrateSettings({ h4Alignment: 'utc', settingsVersion: 2 }).h4Alignment, 'utc'); // a later choice of UTC stays
  assert.equal(normalizeSettings({ h4Alignment: 'utc' }).settingsVersion, 2);
  assert.equal(DEFAULT_SETTINGS.h4Alignment, 'daily');
});

test('5b. H4 aligned to the New York daily close follows New York DST', () => {
  const s = normalizeSettings({ h4Alignment: 'daily' });
  // Winter: day starts 22:00Z → 4h closes 02,06,10,14,18,22 UTC.
  assert.equal(candleInfo('H4', WED, s).closeTs, Z('2026-12-16T14:00:00Z'));
  // Summer: day starts 21:00Z → 4h closes 01,05,09,13,17,21 UTC.
  assert.equal(candleInfo('H4', Z('2026-07-15T11:55:00Z'), s).closeTs, Z('2026-07-15T13:00:00Z'));
});

test('a candle starting exactly on a boundary belongs to the new candle', () => {
  const c = candleInfo('M5', Z('2026-12-16T12:00:00Z'), D);
  assert.equal(c.openTs, Z('2026-12-16T12:00:00Z'));
  assert.equal(c.closeTs, Z('2026-12-16T12:05:00Z'));
  assert.equal(c.progress, 0);
});

// ---------------------------------------------------------------- 6: D1 rollover

test('6. D1 closes at 17:00 New York: 03:30 IST in winter, 02:30 IST in summer', () => {
  const w = candleInfo('D1', WED, D);
  assert.equal(w.closeTs, Z('2026-12-16T22:00:00Z'));
  assert.equal(ist(w.closeTs), '03:30:00');
  assert.equal(relativeDay(w.closeTs, WED, IST), 'next day');
  const s = candleInfo('D1', Z('2026-07-15T11:55:00Z'), D);
  assert.equal(s.closeTs, Z('2026-07-15T21:00:00Z'));
  assert.equal(ist(s.closeTs), '02:30:00');
});

test('6b. D1 across the US spring-forward weekend (8 Mar 2026)', () => {
  // Friday still on EST.
  assert.equal(candleInfo('D1', Z('2026-03-06T15:00:00Z'), D).closeTs, Z('2026-03-06T22:00:00Z'));
  // Monday on EDT; the candle opened at the Sunday 18:00 EDT reopen.
  const mon = candleInfo('D1', Z('2026-03-09T12:00:00Z'), D);
  assert.equal(mon.closeTs, Z('2026-03-09T21:00:00Z'));
  assert.equal(mon.openTs, Z('2026-03-08T22:00:00Z'));
});

test('6c. D1 across the US fall-back weekend (1 Nov 2026)', () => {
  assert.equal(candleInfo('D1', Z('2026-10-30T15:00:00Z'), D).closeTs, Z('2026-10-30T21:00:00Z'));
  assert.equal(candleInfo('D1', Z('2026-11-02T12:00:00Z'), D).closeTs, Z('2026-11-02T22:00:00Z'));
});

test('6d. D1 never defaults to midnight IST; other conventions are opt-in', () => {
  assert.notEqual(ist(candleInfo('D1', WED, D).closeTs), '00:00:00');
  const utc = candleInfo('D1', WED, normalizeSettings({ dailyConvention: 'utc0000' }));
  assert.equal(utc.closeTs, Z('2026-12-17T00:00:00Z'));
  assert.equal(ist(utc.closeTs), '05:30:00');
  const custom = candleInfo('D1', WED, normalizeSettings({ dailyConvention: 'custom', customDailyTime: '00:00', customDailyTz: 'Asia/Kolkata' }));
  assert.equal(custom.closeTs, Z('2026-12-16T18:30:00Z'));
});

// ---------------------------------------------------------------- 7–10: sessions

test('7. London session in GMT and in BST', () => {
  const gmt = sessionStatus(S('london'), Z('2026-01-14T10:00:00Z'));
  assert.equal(gmt.isOpen, true);
  assert.equal(ist(gmt.openTs), '13:30:00');
  assert.equal(ist(gmt.closeTs), '22:30:00');
  const bst = sessionStatus(S('london'), Z('2026-07-15T10:00:00Z'));
  assert.equal(ist(bst.openTs), '12:30:00');
  assert.equal(ist(bst.closeTs), '21:30:00');
  // Change weekend 29 Mar 2026: Friday GMT, Monday BST.
  assert.equal(sessionStatus(S('london'), Z('2026-03-27T05:00:00Z')).openTs, Z('2026-03-27T08:00:00Z'));
  assert.equal(sessionStatus(S('london'), Z('2026-03-30T05:00:00Z')).openTs, Z('2026-03-30T07:00:00Z'));
});

test('8. New York session in EST and in EDT', () => {
  const est = sessionStatus(S('newyork'), Z('2026-01-14T15:00:00Z'));
  assert.equal(est.isOpen, true);
  assert.equal(ist(est.openTs), '18:30:00');
  assert.equal(ist(est.closeTs), '03:30:00');
  const edt = sessionStatus(S('newyork'), Z('2026-07-15T15:00:00Z'));
  assert.equal(ist(edt.openTs), '17:30:00');
  assert.equal(ist(edt.closeTs), '02:30:00');
  // US moves first: on 9 Mar 2026 New York is EDT while London is still GMT.
  assert.equal(sessionStatus(S('newyork'), Z('2026-03-09T05:00:00Z')).openTs, Z('2026-03-09T12:00:00Z'));
  assert.equal(sessionStatus(S('london'), Z('2026-03-09T05:00:00Z')).openTs, Z('2026-03-09T08:00:00Z'));
});

test('9. Sydney session through its April and October DST changes', () => {
  // Friday 3 Apr 2026, still AEDT (UTC+11): opens Thu 21:00Z = 02:30 IST.
  const fri = sessionStatus(S('sydney'), Z('2026-04-02T20:00:00Z'));
  assert.equal(fri.openTs, Z('2026-04-02T21:00:00Z'));
  assert.equal(ist(fri.openTs), '02:30:00');
  // Monday 6 Apr 2026, now AEST (UTC+10): opens Sun 22:00Z = 03:30 IST.
  const mon = sessionStatus(S('sydney'), Z('2026-04-04T12:00:00Z'));
  assert.equal(mon.isOpen, false);
  assert.equal(mon.openTs, Z('2026-04-05T22:00:00Z'));
  assert.equal(ist(mon.openTs), '03:30:00');
  // October: Friday 2 Oct AEST, Monday 5 Oct AEDT.
  assert.equal(sessionStatus(S('sydney'), Z('2026-10-01T20:00:00Z')).openTs, Z('2026-10-01T22:00:00Z'));
  assert.equal(sessionStatus(S('sydney'), Z('2026-10-03T12:00:00Z')).openTs, Z('2026-10-04T21:00:00Z'));
});

test('10. Tokyo session is 05:30–14:30 IST all year', () => {
  for (const iso of ['2026-01-14T03:00:00Z', '2026-07-15T03:00:00Z']) {
    const t = sessionStatus(S('tokyo'), Z(iso));
    assert.equal(t.isOpen, true);
    assert.equal(ist(t.openTs), '05:30:00');
    assert.equal(ist(t.closeTs), '14:30:00');
    assert.ok(t.progress > 0.3 && t.progress < 0.4);
  }
});

test('sessions: open progress and closed countdown', () => {
  const l = sessionStatus(S('london'), WED); // 11:55:28Z, London 08:00–17:00 GMT
  assert.equal(l.isOpen, true);
  assert.equal(formatCountdown(l.remainingMs), '5:04:32');
  const ny = sessionStatus(S('newyork'), WED);
  assert.equal(ny.isOpen, false);
  assert.equal(formatCountdown(ny.remainingMs), '1:04:32');
});

// ---------------------------------------------------------------- 11: weekend

test('11. weekend: sessions closed, gold closed, candles wait for the reopen', () => {
  const sat = Z('2026-12-19T12:00:00Z');
  for (const s of SESSIONS) assert.equal(sessionStatus(s, sat).isOpen, false, s.name);
  assert.equal(SESSIONS.length, 5);
  assert.equal(sessionStatus(S('sydney'), sat).openTs, Z('2026-12-20T21:00:00Z')); // Mon 08:00 AEDT
  assert.equal(sessionStatus(S('newyork'), sat).openTs, Z('2026-12-21T13:00:00Z'));

  const g = goldStatus(sat);
  assert.equal(g.isOpen, false);
  assert.equal(g.reason, 'weekend');
  assert.equal(g.changeTs, Z('2026-12-20T23:00:00Z')); // Sun 18:00 EST
  assert.equal(formatTime(g.changeTs, IST, { seconds: false }), '04:30');
  assert.equal(formatCountdown(g.remainingMs), '1d 11:00:00');

  const m1 = candleInfo('M1', sat, D);
  assert.equal(m1.state, 'waiting');
  assert.equal(m1.closeTs, Z('2026-12-20T23:01:00Z'));
  assert.equal(m1.progress, 0);
  assert.equal(candleInfo('H1', sat, D).closeTs, Z('2026-12-21T00:00:00Z'));
  assert.equal(candleInfo('H4', sat, D).closeTs, Z('2026-12-21T02:00:00Z')); // 21:00 New York = 07:30 IST Mon
  assert.equal(candleInfo('H4', sat, normalizeSettings({ h4Alignment: 'utc' })).closeTs, Z('2026-12-21T00:00:00Z'));
  assert.equal(candleInfo('D1', sat, D).closeTs, Z('2026-12-21T22:00:00Z'));
});

test('11b. Friday: candles that run past the weekly close end at it', () => {
  const fri = Z('2026-12-18T21:30:00Z'); // 16:30 EST
  const g = goldStatus(fri);
  assert.equal(g.isOpen, true);
  assert.equal(g.changeTs, Z('2026-12-18T22:00:00Z'));
  assert.equal(g.changeTs, g.weekCloseTs);
  assert.equal(candleInfo('H4', fri, D).closeTs, Z('2026-12-18T22:00:00Z'));
  assert.equal(candleInfo('H4', fri, normalizeSettings({ h4Alignment: 'utc' })).closeTs, Z('2026-12-18T22:00:00Z')); // natural 24:00
  assert.equal(candleInfo('D1', fri, D).closeTs, Z('2026-12-18T22:00:00Z'));
});

test('11c. the daily gold break, and turning it off', () => {
  const brk = Z('2026-12-16T22:30:00Z'); // 17:30 EST
  const g = goldStatus(brk);
  assert.equal(g.isOpen, false);
  assert.equal(g.reason, 'daily-break');
  assert.equal(g.changeTs, Z('2026-12-16T23:00:00Z'));
  assert.equal(candleInfo('M1', brk, D).closeTs, Z('2026-12-16T23:01:00Z'));
  assert.equal(candleInfo('H1', brk, D).closeTs, Z('2026-12-17T00:00:00Z'));
  assert.equal(candleInfo('D1', brk, D).closeTs, Z('2026-12-17T22:00:00Z'));
  const noBreak = normalizeSettings({ goldDailyBreak: false });
  assert.equal(goldStatus(brk, { dailyBreak: false }).isOpen, true);
  assert.equal(candleInfo('M1', brk, noBreak).state, 'live');
});

test('11d. gold opens Sunday 18:00 New York time in summer too', () => {
  const g = goldStatus(Z('2026-07-18T12:00:00Z'));
  assert.equal(g.changeTs, Z('2026-07-19T22:00:00Z'));
  assert.equal(formatTime(g.changeTs, IST, { seconds: false }), '03:30');
});

// ---------------------------------------------------------------- 18: IST display, midnight

test('18. IST display, 12-hour format and labels', () => {
  assert.equal(formatTime(Z('2026-12-16T11:56:00Z'), IST), '17:26:00');
  assert.equal(formatTime(Z('2026-12-16T11:56:00Z'), IST, { hour12: true }), '05:26:00 PM');
  assert.equal(formatTime(Z('2026-12-16T18:30:00Z'), IST), '00:00:00');
  assert.equal(zoneLabel(IST), 'IST');
  assert.equal(zoneLabel('Europe/London', Z('2026-07-15T00:00:00Z')), 'BST');
  assert.equal(zoneLabel('America/New_York', Z('2026-12-15T00:00:00Z')), 'EST');
});

test('IST midnight: the candles closing at 00:00 IST are marked next day', () => {
  const now = Z('2026-12-16T18:29:59Z'); // 23:59:59 IST
  const m1 = candleInfo('M1', now, D);
  assert.equal(ist(m1.closeTs), '00:00:00');
  assert.equal(formatCountdown(m1.remainingMs), '00:01');
  assert.equal(relativeDay(m1.closeTs, now, IST), 'next day');
  assert.equal(ist(candleInfo('H1', now, D).closeTs), '00:30:00');
});

test('zonedToUtc handles DST gaps without throwing', () => {
  // 02:30 on 8 Mar 2026 does not exist in New York.
  const t = zonedToUtc(2026, 3, 8, 2, 30, 'America/New_York');
  assert.ok(Number.isFinite(t));
  assert.equal(zonedToUtc(2026, 12, 16, 17, 0, 'America/New_York'), Z('2026-12-16T22:00:00Z'));
});

// ---------------------------------------------------------------- commands

test('commands: the examples from the brief', () => {
  assert.deepEqual(parseCommand('/timer 15m CPI'), { action: 'create', durationMs: 900000, title: 'CPI' });
  assert.deepEqual(parseCommand('/timer 5m News'), { action: 'create', durationMs: 300000, title: 'News' });
  assert.deepEqual(parseCommand('/timer 1h London Entry'), { action: 'create', durationMs: 3600000, title: 'London Entry' });
  assert.deepEqual(parseCommand('/timer 30s Check Gold'), { action: 'create', durationMs: 30000, title: 'Check Gold' });
  assert.deepEqual(parseCommand('/timer 2h FOMC'), { action: 'create', durationMs: 7200000, title: 'FOMC' });
  assert.deepEqual(parseCommand('/timer'), { action: 'open' });
  assert.deepEqual(parseCommand('/timer clear'), { action: 'clear' });
});

test('commands: units, combinations and errors', () => {
  assert.equal(parseDuration('2d'), 172800000);
  assert.equal(parseDuration('1h30m'), 5400000);
  assert.equal(parseDuration('1.5h'), 5400000);
  assert.equal(parseDuration('15'), 900000);
  assert.equal(parseDuration('10 minutes'), 600000);
  assert.equal(parseCommand('1h 30m NFP').durationMs, 5400000);
  assert.equal(parseCommand('1h 30m NFP').title, 'NFP');
  assert.equal(parseCommand('15m').title, 'Timer');
  assert.equal(parseCommand('/timer soon CPI').action, 'error');
  assert.equal(parseCommand('/timer 31d x').action, 'error');
  assert.equal(parseCommand('/timer 0s x').action, 'error');
  assert.equal(parseDuration('5x'), null);
});

// ---------------------------------------------------------------- alert events

test('candle alerts: warnings, closes, grouping and no duplicates', () => {
  const s = normalizeSettings({ candleAlerts: { M5: { warn: true, close: true }, M15: { warn: true, close: true } } });
  const due = eventsDue(WED, WED + 20 * 60000, s);
  const keys = due.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length, 'each event once');
  const notes = eventNotifications(due, s);
  assert.equal(notes[0].message, 'XAUUSD M5, M15 candles closing in 1 minute.');
  assert.equal(notes[0].ts, Z('2026-12-16T11:59:00Z'));
  assert.equal(notes[1].message, 'XAUUSD M5, M15 candles closed.');
  assert.equal(notes[2].message, 'XAUUSD M5 candle closing in 1 minute.');
  assert.equal(notes.length, 8);
});

test('candle alerts: a lead as long as the candle gives no warning', () => {
  assert.equal(nextCandleEvents('M1', WED, 60000, D).warn, null);
  assert.equal(nextCandleEvents('M5', WED, 5 * 60000, D).warn, null);
  const m15 = nextCandleEvents('M15', WED, 5 * 60000, D);
  assert.equal(m15.warn, Z('2026-12-16T12:10:00Z')); // 11:55 already passed, so the next candle
  assert.equal(m15.warnClose, Z('2026-12-16T12:15:00Z'));
});

test('candle alerts: none over the weekend except the first closes after reopening', () => {
  const s = normalizeSettings({ candleAlerts: { H1: { warn: false, close: true } } });
  const sat = Z('2026-12-19T12:00:00Z');
  const ev = upcomingEvents(sat, s);
  assert.equal(ev[0].ts, Z('2026-12-21T00:00:00Z'));
});

test('session alerts: pre-open warning, open and close', () => {
  const s = normalizeSettings({ displayTz: 'Asia/Kolkata', sessionAlerts: true, leadMinutes: 5 });
  const due = eventsDue(Z('2026-12-16T12:50:00Z'), Z('2026-12-16T13:01:00Z'), s);
  const notes = eventNotifications(due, s);
  assert.deepEqual(notes.map((n) => n.message), [
    'New York session opening in 5 minutes (18:30 IST).',
    'New York session opened (18:30 IST).',
  ]);
});

test('settings: defaults follow the computer time zone, New York close, 24-hour, dark', () => {
  assert.equal(DEFAULT_SETTINGS.displayTz, 'auto');
  const d = normalizeSettings({});
  assert.equal(d.displayTzChoice, 'auto');
  assert.equal(d.displayTz, localZone());
  assert.ok(isValidZone(d.displayTz));
  // A chosen zone is kept; a bad one falls back to automatic.
  assert.equal(normalizeSettings({ displayTz: 'Asia/Dubai' }).displayTz, 'Asia/Dubai');
  assert.equal(normalizeSettings({ displayTz: 'Mars/Base' }).displayTzChoice, 'auto');
  // Storage keeps the choice, not the zone it resolved to.
  assert.equal(toStored(d).displayTz, 'auto');
  assert.ok(!('displayTzChoice' in toStored(d)));
  assert.equal(DEFAULT_SETTINGS.dailyConvention, 'ny1700');
  assert.equal(DEFAULT_SETTINGS.hour12, false);
  assert.equal(DEFAULT_SETTINGS.theme, 'dark');
  assert.equal(normalizeSettings({ leadMinutes: 7 }).leadMinutes, 1);
});

// ---------------------------------------------------------------- NYSE

test('NYSE: 09:30–16:00 New York = 20:00–02:30 IST in winter, first 30 min 20:00–20:30 IST', () => {
  const nyse = S('nyse');
  const before = sessionStatus(nyse, Z('2026-12-16T11:55:28Z')); // 17:25:28 IST
  assert.equal(before.isOpen, false);
  assert.equal(ist(before.openTs), '20:00:00');
  assert.equal(ist(before.closeTs), '02:30:00');
  assert.equal(ist(before.first.startTs), '20:00:00');
  assert.equal(ist(before.first.endTs), '20:30:00');
  assert.equal(formatCountdown(before.first.remainingMs), '2:34:32');
  const during = sessionStatus(nyse, Z('2026-12-16T14:40:00Z')); // 09:40 EST
  assert.equal(during.first.isActive, true);
  assert.equal(formatCountdown(during.first.remainingMs), '20:00');
  const after = sessionStatus(nyse, Z('2026-12-16T16:00:00Z')); // 11:00 EST
  assert.equal(after.first.isActive, false);
  assert.equal(after.first.isDone, true);
});

test('NYSE in summer: 19:00–01:30 IST, first 30 min 19:00–19:30 IST', () => {
  const st = sessionStatus(S('nyse'), Z('2026-07-15T13:45:00Z')); // 09:45 EDT
  assert.equal(ist(st.openTs), '19:00:00');
  assert.equal(ist(st.closeTs), '01:30:00');
  assert.equal(st.first.isActive, true);
  assert.equal(ist(st.first.endTs), '19:30:00');
  assert.equal(formatCountdown(st.first.remainingMs), '15:00');
});

test('NYSE is closed at weekends and opens Monday 09:30 New York', () => {
  const st = sessionStatus(S('nyse'), Z('2026-12-19T12:00:00Z'));
  assert.equal(st.isOpen, false);
  assert.equal(st.openTs, Z('2026-12-21T14:30:00Z'));
  assert.equal(st.first.endTs, Z('2026-12-21T15:00:00Z'));
});

test('NYSE opening stretch length is configurable', () => {
  const [nyse] = resolveSessions({ sessionConfig: { nyse: { firstMinutes: 15 } } }).filter((x) => x.id === 'nyse');
  const st = sessionStatus(nyse, Z('2026-12-16T11:55:28Z'));
  assert.equal(ist(st.first.endTs), '20:15:00');
});

// ---------------------------------------------------------------- custom session times

test('custom: New York pinned to fixed IST times does not move with US DST', () => {
  const s = normalizeSettings({ sessionConfig: { newyork: { open: '18:30', close: '03:30', basis: 'ist' } } });
  const ny = resolveSessions(s).find((x) => x.id === 'newyork');
  for (const iso of ['2026-01-14T10:00:00Z', '2026-07-15T10:00:00Z']) {
    const st = sessionStatus(ny, Z(iso));
    assert.equal(ist(st.openTs), '18:30:00');
    assert.equal(ist(st.closeTs), '03:30:00');
  }
  // Local basis (the default) does move: 17:30 IST in July.
  const local = sessionStatus(S('newyork'), Z('2026-07-15T10:00:00Z'));
  assert.equal(ist(local.openTs), '17:30:00');
});

test('custom: edited local hours and a disabled session', () => {
  const s = normalizeSettings({ sessionConfig: { london: { open: '07:00', close: '16:00' }, sydney: { enabled: false } } });
  const all = resolveSessions(s);
  assert.equal(ist(sessionStatus(all.find((x) => x.id === 'london'), Z('2026-01-14T10:00:00Z')).openTs), '12:30:00');
  assert.equal(all.find((x) => x.id === 'sydney').enabled, false);
  assert.equal(normalizeSettings({ sessionConfig: { london: { open: '25:00', basis: 'mars' } } }).sessionConfig.london.open, '08:00');
  assert.equal(normalizeSettings({ sessionConfig: { london: { basis: 'mars' } } }).sessionConfig.london.basis, 'local');
});

// ---------------------------------------------------------------- overlaps

const overlapOf = (list, a, b) => list.find((o) => o.a.id === a && o.b.id === b);

test('overlaps in winter: London × New York 18:30–22:30 IST, Tokyo × London 13:30–14:30, Sydney × Tokyo 05:30–11:30', () => {
  const now = Z('2026-12-16T11:55:28Z'); // Wed 17:25 IST
  const list = sessionOverlaps(resolveSessions(D), now);
  const ln = overlapOf(list, 'london', 'newyork');
  assert.equal(ist(ln.startTs), '18:30:00');
  assert.equal(ist(ln.endTs), '22:30:00');
  assert.equal(ln.isActive, false);
  assert.equal(formatCountdown(ln.remainingMs), '1:04:32');
  const tl = overlapOf(list, 'tokyo', 'london');
  assert.equal(ist(tl.startTs), '13:30:00'); // tomorrow's
  assert.equal(ist(tl.endTs), '14:30:00');
  const st = overlapOf(list, 'sydney', 'tokyo');
  assert.equal(ist(st.startTs), '05:30:00');
  assert.equal(ist(st.endTs), '11:30:00');
  assert.equal(list.some((o) => o.a.id === 'nyse' || o.b.id === 'nyse'), false);
});

test('overlaps: an active one comes first with time to its end', () => {
  const list = sessionOverlaps(resolveSessions(D), Z('2026-12-16T14:00:00Z')); // 19:30 IST
  assert.equal(list[0].a.id, 'london');
  assert.equal(list[0].isActive, true);
  assert.equal(formatCountdown(list[0].remainingMs), '3:00:00');
});

test('overlaps follow DST: London × New York 17:30–21:30 IST in summer, 17:30–22:30 in the March gap', () => {
  const summer = overlapOf(sessionOverlaps(resolveSessions(D), Z('2026-07-15T05:00:00Z')), 'london', 'newyork');
  assert.equal(ist(summer.startTs), '17:30:00');
  assert.equal(ist(summer.endTs), '21:30:00');
  const march = overlapOf(sessionOverlaps(resolveSessions(D), Z('2026-03-10T05:00:00Z')), 'london', 'newyork');
  assert.equal(ist(march.startTs), '17:30:00');
  assert.equal(ist(march.endTs), '22:30:00');
});

test('overlap alerts: start and end, once each', () => {
  const s = normalizeSettings({ displayTz: 'Asia/Kolkata', overlapAlerts: true });
  const due = eventsDue(Z('2026-12-16T12:55:00Z'), Z('2026-12-16T17:05:00Z'), s);
  const notes = eventNotifications(due, s).map((n) => n.message);
  assert.deepEqual(notes, ['Session overlap started: London × New York, 18:30 IST–22:30 IST.', 'Session overlap ended: London × New York.']);
});

test('NYSE alerts: open, end of the first 30 minutes, close', () => {
  const s = normalizeSettings({ displayTz: 'Asia/Kolkata', sessionAlerts: true, sessionConfig: { sydney: { enabled: false }, tokyo: { enabled: false }, london: { enabled: false }, newyork: { enabled: false } } });
  const due = eventsDue(Z('2026-12-16T14:00:00Z'), Z('2026-12-16T21:10:00Z'), s);
  const notes = eventNotifications(due, s).map((n) => n.message);
  assert.deepEqual(notes, [
    'NYSE session opening in 1 minute (20:00 IST).',
    'NYSE session opened (20:00 IST).',
    'NYSE: first 30 minutes after the open are over (20:30 IST).',
    'NYSE session closed (02:30 IST).',
  ]);
});

// ---------------------------------------------------------------- toolbar badge

test('badge: minutes left, rounded up, and when it next changes', () => {
  assert.equal(badgeText(57 * 60000), '57m');
  assert.equal(badgeText(56 * 60000 + 30000), '57m');
  assert.equal(badgeText(53 * 60000), '53m');
  assert.equal(badgeText(40000), '1m');
  assert.equal(badgeText(65 * 60000), '1:05');
  assert.equal(badgeText(12 * 3600000), '12h');
  assert.equal(badgeText(2 * 86400000 + 5000), '2d');
  const now = 1_000_000;
  assert.equal(nextBadgeChange(56 * 60000 + 30000, now), now + 30000); // 57m → 56m in 30 s
  assert.equal(nextBadgeChange(40000, now), now + 40000); // last minute: at expiry
  for (const t of ['57m', '1:05', '12h', '2d']) assert.ok(t.length <= 4);
});

// ---------------------------------------------------------------- other countries

test('Dubai (GST, UTC+4): candle closes, sessions and labels', () => {
  const s = normalizeSettings({ displayTz: 'Asia/Dubai' });
  const now = Z('2026-12-15T13:03:26Z'); // 17:03:26 GST, 18:33:26 IST
  assert.equal(zoneLabel('Asia/Dubai', now), 'GST');
  // D1 at New York 17:00 = 02:00 GST in winter (01:00 in summer).
  const d1 = candleInfo('D1', now, s);
  assert.equal(formatTime(d1.closeTs, 'Asia/Dubai', { seconds: false }), '02:00');
  assert.equal(formatTime(Z('2026-07-15T21:00:00Z'), 'Asia/Dubai', { seconds: false }), '01:00');
  // H4 closes at 18:00 GST: the same instant as 19:30 IST and TradingView.
  const h4 = candleInfo('H4', now, s);
  assert.equal(formatTime(h4.closeTs, 'Asia/Dubai', { seconds: false }), '18:00');
  // London × New York overlap: 17:00–21:00 GST in winter.
  const ov = sessionOverlaps(resolveSessions(s), now).find((o) => o.a.id === 'london' && o.b.id === 'newyork');
  assert.equal(`${formatTime(ov.startTs, 'Asia/Dubai', { seconds: false })}-${formatTime(ov.endTs, 'Asia/Dubai', { seconds: false })}`, '17:00-21:00');
  // Session alert text uses GST.
  const sa = normalizeSettings({ displayTz: 'Asia/Dubai', sessionAlerts: true, leadMinutes: 5 });
  const due = eventsDue(Z('2026-12-15T12:55:00Z'), Z('2026-12-15T13:00:30Z'), sa);
  assert.ok(eventNotifications(due, sa).some((n) => /New York session opened \(17:00 GST\)/.test(n.message)));
});

test('other zones get sensible labels', () => {
  const t = Z('2026-12-15T12:00:00Z');
  assert.equal(zoneLabel('Asia/Riyadh', t), 'AST');
  assert.equal(zoneLabel('Asia/Karachi', t), 'PKT');
  assert.equal(zoneLabel('Asia/Singapore', t), 'SGT');
  assert.equal(zoneLabel('Europe/London', t), 'GMT');
  assert.equal(zoneLabel('America/New_York', t), 'EST');
  assert.equal(resolveZone('auto'), localZone());
  assert.equal(resolveZone('Asia/Dubai'), 'Asia/Dubai');
});

test('session basis "Fixed in my time zone" pins hours to the display zone', () => {
  const s = normalizeSettings({ displayTz: 'Asia/Dubai', sessionConfig: { newyork: { open: '17:00', close: '02:00', basis: 'display' } } });
  const ny = resolveSessions(s).find((x) => x.id === 'newyork');
  assert.equal(ny.tz, 'Asia/Dubai');
  // In July it stays 17:00 GST although New York moved to daylight time.
  const st = sessionStatus(ny, Z('2026-07-15T10:00:00Z'));
  assert.equal(formatTime(st.openTs, 'Asia/Dubai', { seconds: false }), '17:00');
});

// ---------------------------------------------------------------- high-impact news (ForexFactory)
// The fixture is a trimmed copy of the live feed downloaded on 15 Dec 2026
// (week of 13–19 Dec), plus four malformed entries the parser must drop.

import { readFileSync } from 'node:fs';
import { NEWS_TEMPLATES, followedNews, localInstant, newsAlertEvents, parseCalendar, templateById, templateInstant } from '../js/news.js';

const FEED = JSON.parse(readFileSync(new URL('./fixtures/ff-calendar-sample.json', import.meta.url)));

test('news: the ForexFactory feed parses to USD red-folder events only; malformed entries are dropped', () => {
  const ev = parseCalendar(FEED);
  // The fixture holds 21 red-folder events in 8 currencies plus orange and yellow ones.
  assert.equal(FEED.filter((e) => e && e.impact === 'High').length, 23); // 21 real + 2 malformed
  assert.deepEqual(ev.map((e) => e.title), ['Core PPI m/m', 'PPI m/m', 'Core Retail Sales m/m', 'Retail Sales m/m']);
  assert.ok(ev.every((e) => e.currency === 'USD' && e.impact === 'high'));
  const retail = ev.find((e) => e.currency === 'USD' && e.title === 'Retail Sales m/m');
  assert.equal(retail.ts, Z('2026-12-16T13:30:00Z')); // 08:30 New York (EST)
  assert.equal(retail.forecast, '0.0%');
  assert.equal(retail.previous, '0.2%');
  assert.ok(ev.every((e, i) => i === 0 || ev[i - 1].ts <= e.ts), 'sorted by time');
  assert.throws(() => parseCalendar('<html>Request denied</html>'));
});

test('news: USD red folder only, even for cached or foreign entries; old options are gone', () => {
  const d = normalizeSettings({ newsCurrencies: ['GBP'], newsMedium: true });
  assert.equal(d.newsLeadMinutes, 15);
  assert.ok(!('newsCurrencies' in d) && !('newsMedium' in d));
  const mixed = [
    { id: 'a', title: 'CPI y/y', currency: 'GBP', ts: 1, impact: 'high' },
    { id: 'b', title: 'Philly Fed', currency: 'USD', ts: 2, impact: 'medium' },
    { id: 'c', title: 'CPI m/m', currency: 'USD', ts: 3, impact: 'high' },
  ];
  assert.deepEqual(followedNews(mixed).map((e) => e.id), ['c']);
  assert.equal(normalizeSettings({ newsLeadMinutes: 7 }).newsLeadMinutes, 15);
});

test('news alerts: 15 minutes before and at release, grouped, with IST and GST times', () => {
  const ev = parseCalendar(FEED);
  const s = normalizeSettings({ displayTz: 'Asia/Kolkata' });
  // Retail Sales and Core Retail Sales both at 13:30 UTC = 19:00 IST.
  const due = eventsDue(Z('2026-12-16T13:00:00Z'), Z('2026-12-16T13:31:00Z'), s, ev);
  const notes = eventNotifications(due, s);
  assert.equal(notes.length, 2);
  assert.equal(notes[0].title, '🔴 USD high-impact news in 15 minutes');
  assert.equal(notes[0].message, 'USD Core Retail Sales m/m, USD Retail Sales m/m at 19:00 IST.');
  assert.match(notes[0].contextMessage, /Retail Sales m\/m: forecast 0\.0%, previous 0\.2%/);
  assert.equal(notes[1].title, '🔴 USD high-impact news now');
  const dubai = normalizeSettings({ displayTz: 'Asia/Dubai', newsLeadMinutes: 30 });
  const n2 = eventNotifications(eventsDue(Z('2026-12-16T12:59:00Z'), Z('2026-12-16T13:00:30Z'), dubai, ev), dubai);
  assert.equal(n2[0].title, '🔴 USD high-impact news in 30 minutes');
  assert.match(n2[0].message, /at 17:30 GST\.$/);
});

test('news alerts: off switch, nothing for past events, next wake-up includes news', () => {
  const ev = parseCalendar(FEED);
  const off = normalizeSettings({ newsAlerts: false });
  assert.equal(newsAlertEvents(Z('2026-12-14T00:00:00Z'), ev, off).length, 0);
  const s = normalizeSettings({});
  assert.equal(newsAlertEvents(Z('2026-12-20T00:00:00Z'), ev, s).length, 0);
  // With every other alert off, the next wake-up is the next news warning.
  assert.equal(nextEventTime(Z('2026-12-15T14:00:00Z'), s, ev), Z('2026-12-16T13:15:00Z'));
  assert.equal(nextEventTime(Z('2026-12-15T14:00:00Z'), s, []), null);
});

test('news templates: usual New York times converted, DST included', () => {
  const nfp = templateById('nfp');
  assert.equal(nfp.time, '08:30');
  const winter = templateInstant(nfp, 2027, 1, 8);
  assert.equal(winter, Z('2027-01-08T13:30:00Z'));
  assert.equal(formatTime(winter, 'Asia/Kolkata', { seconds: false }), '19:00');
  assert.equal(formatTime(winter, 'Asia/Dubai', { seconds: false }), '17:30');
  const summer = templateInstant(nfp, 2027, 7, 2);
  assert.equal(formatTime(summer, 'Asia/Kolkata', { seconds: false }), '18:00');
  // FOMC at 14:00 New York is 00:30 IST the next day.
  const fomc = templateInstant(templateById('fomc'), 2026, 12, 16);
  assert.equal(fomc, Z('2026-12-16T19:00:00Z'));
  assert.equal(relativeDay(fomc, Z('2026-12-16T10:00:00Z'), 'Asia/Kolkata'), 'next day');
  assert.equal(templateInstant(templateById('custom'), 2026, 12, 16), null);
  assert.ok(NEWS_TEMPLATES.length >= 15);
  assert.equal(localInstant('2026-12-18', '19:00', 'Asia/Kolkata'), Z('2026-12-18T13:30:00Z'));
  assert.equal(localInstant('2026-12-18', '25:00', 'Asia/Kolkata'), null);
});

// ---------------------------------------------------------------- pre-trade checklist
import {
  appendLog as ckAppendLog,
  checklistItems,
  evaluateChecklist,
  logEntry as ckLogEntry,
  logToCsv as ckLogToCsv,
  normalizeChecklist,
  probabilityGrade,
  toggleCheck,
  verdictText,
} from '../js/checklist.js';

test('probability: 5-6 = high, 3-4 = medium, 1-2 = low, 0 = none', () => {
  const ids = ['zone', 'liquidity', 'cisd', 'uhv', 'swept', 'close'];
  const levels = [];
  for (let n = 0; n <= 6; n++) {
    let s = null;
    for (const id of ids.slice(0, n)) s = toggleCheck(s, id, true);
    levels.push(probabilityGrade(evaluateChecklist(s)).level);
  }
  assert.deepEqual(levels, ['none', 'low', 'low', 'medium', 'medium', 'high', 'high']);
});

test('checklist has the six confirmations in order, liquidity second', () => {
  const ids = checklistItems('buy').map((i) => i.id);
  assert.deepEqual(ids, ['zone', 'liquidity', 'cisd', 'uhv', 'swept', 'close']);
});

test('checklist wording mirrors for buy and sell', () => {
  const buy = checklistItems('buy').map((i) => i.title).join(' | ');
  const sell = checklistItems('sell').map((i) => i.title).join(' | ');
  assert.match(buy, /DEMAND/);
  assert.match(buy, /sell-side liquidity/);
  assert.match(buy, /LOW is already swept/);
  assert.match(buy, /bullish candle closed ABOVE the UHV candle's HIGH/);
  assert.match(sell, /SUPPLY/);
  assert.match(sell, /buy-side liquidity/);
  assert.match(sell, /HIGH is already swept/);
  assert.match(sell, /bearish candle closed BELOW the UHV candle's LOW/);
});

test('checklist is valid only when all six are ticked', () => {
  let s = normalizeChecklist(null);
  assert.deepEqual(evaluateChecklist(s), { done: 0, total: 6, ok: false, missing: [1, 2, 3, 4, 5, 6] });
  for (const id of ['zone', 'liquidity', 'cisd', 'uhv', 'swept']) s = toggleCheck(s, id, true);
  const r = evaluateChecklist(s);
  assert.equal(r.ok, false);
  assert.deepEqual(r.missing, [6]);
  assert.equal(verdictText(r), '5 of 6 met · missing 6.');
  s = toggleCheck(s, 'close', true);
  assert.equal(evaluateChecklist(s).ok, true);
  assert.equal(verdictText(evaluateChecklist(s)), 'All 6 confirmations met.');
});

test('sweep and close checks need the UHV candle check', () => {
  let s = toggleCheck(null, 'swept', true);
  assert.equal(s.checks.swept, undefined, 'cannot tick sweep before UHV');
  s = toggleCheck(s, 'uhv', true);
  s = toggleCheck(s, 'swept', true);
  s = toggleCheck(s, 'close', true);
  assert.equal(evaluateChecklist(s).done, 3);
  s = toggleCheck(s, 'uhv', false);
  assert.deepEqual(s.checks, {}, 'unticking UHV clears its dependents');
});

test('checklist state from storage is cleaned', () => {
  const s = normalizeChecklist({ direction: 'x', checks: { zone: true, bogus: true, cisd: 'yes' }, htf: 'H7', liq: 'PDH/PDL', ltf: 'M3', note: 5 });
  assert.equal(s.direction, 'buy');
  assert.deepEqual(s.checks, { zone: true });
  assert.equal(s.htf, 'H4');
  assert.equal(s.liq, 'PDH/PDL');
  assert.equal(s.ltf, 'M3');
  assert.equal(s.note, '');
});

test('setup log keeps the newest 50 and exports CSV', () => {
  let log = [];
  for (let i = 0; i < 55; i++) log = ckAppendLog(log, { at: i, direction: 'buy', htf: 'H4', liq: 'Session', ltf: 'M5', done: 6, total: 6, ok: true, note: '' });
  assert.equal(log.length, 50);
  assert.equal(log[0].at, 54);
  const e = ckLogEntry({ direction: 'sell', checks: { zone: true, liquidity: true }, htf: 'D1', liq: 'PWH/PWL', ltf: 'M3', note: 'NY "open"' }, 1000);
  assert.deepEqual({ ...e }, { at: 1000, direction: 'sell', htf: 'D1', liq: 'PWH/PWL', ltf: 'M3', done: 2, total: 6, ok: false, grade: 'low', note: 'NY "open"' });
  const csv = ckLogToCsv([e], () => 'Thu 17 Dec 20:00 IST');
  assert.equal(csv.split('\r\n')[0], '"Time","Direction","HTF zone","Liquidity taken","LTF CISD","Confirmations","Probability","Note"');
  assert.equal(csv.split('\r\n')[1], '"Thu 17 Dec 20:00 IST","Sell","D1","Previous week","M3","2/6","Low","NY ""open"""');
});
