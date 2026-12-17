// Pre-trade checklist: the trader's own six confirmations, checked before
// every entry. Pure logic here; the panel lives in ui.js. State is kept in
// chrome.storage.local so the popup, sidebar and dashboard stay in step.

export const CHECKLIST_KEY = 'kt_checklist';
export const CHECKLIST_LOG_KEY = 'kt_checklist_log';
export const LOG_LIMIT = 50;
export const HTF_OPTIONS = ['M15', 'H1', 'H4', 'D1', 'W1'];
export const LTF_OPTIONS = ['M1', 'M3', 'M5', 'M15'];
export const LIQ_OPTIONS = ['Session', 'Swing', 'PDH/PDL', 'PWH/PWL'];
const LIQ_LABELS = { Session: 'Session (Asia/London/NY)', Swing: 'Previous swing', 'PDH/PDL': 'Previous day', 'PWH/PWL': 'Previous week' };
const LIQ_SHORT = { Session: 'Session', Swing: 'Prev swing', 'PDH/PDL': 'Prev day', 'PWH/PWL': 'Prev week' };
export const liqLabel = (v) => LIQ_LABELS[v] || v;
export const liqShort = (v) => LIQ_SHORT[v] || v;

/** The six confirmations, worded for a buy (demand) or a sell (supply). */
export function checklistItems(direction = 'buy') {
  const buy = direction !== 'sell';
  return [
    {
      id: 'zone',
      title: `Price is in a higher-timeframe ${buy ? 'DEMAND' : 'SUPPLY'} zone`,
      help: 'The setup forms inside an HTF zone. Pick the zone timeframe.',
      option: 'htf',
    },
    {
      id: 'liquidity',
      title: `Price has taken ${buy ? 'sell-side' : 'buy-side'} liquidity`,
      help: `A ${buy ? 'low' : 'high'} was swept: session, previous swing, previous day or previous week. Pick which.`,
      option: 'liq',
    },
    {
      id: 'cisd',
      title: `${buy ? 'Bullish' : 'Bearish'} CISD on a lower timeframe`,
      help: 'Change in state of delivery on M3, M5 or M15. Pick the timeframe.',
      option: 'ltf',
    },
    {
      id: 'uhv',
      title: 'Ultra-high-volume candle in this setup',
      help: 'There is an ultra-high-volume (UHV) candle in the move.',
    },
    {
      id: 'swept',
      title: `The UHV candle's ${buy ? 'LOW' : 'HIGH'} is already swept`,
      help: `Price has already taken the ${buy ? 'low' : 'high'} of that UHV candle.`,
      needs: 'uhv',
    },
    {
      id: 'close',
      title: `A ${buy ? 'bullish' : 'bearish'} candle closed ${buy ? 'ABOVE' : 'BELOW'} the UHV candle's ${buy ? 'HIGH' : 'LOW'}`,
      help: `An M5 (or other) candle body closed ${buy ? 'above the high' : 'below the low'} of the UHV candle.`,
      needs: 'uhv',
    },
  ];
}

export function defaultChecklist() {
  return { direction: 'buy', checks: {}, htf: 'H4', liq: 'Session', ltf: 'M5', note: '', updatedAt: null };
}

/** Accepts anything from storage and returns a well-formed state. */
export function normalizeChecklist(raw) {
  const base = defaultChecklist();
  if (!raw || typeof raw !== 'object') return base;
  const items = checklistItems();
  const checks = {};
  for (const it of items) if (raw.checks && raw.checks[it.id] === true) checks[it.id] = true;
  // A dependent check cannot stand without the one it needs.
  for (const it of items) if (it.needs && !checks[it.needs]) delete checks[it.id];
  return {
    direction: raw.direction === 'sell' ? 'sell' : 'buy',
    checks,
    htf: HTF_OPTIONS.includes(raw.htf) ? raw.htf : base.htf,
    liq: LIQ_OPTIONS.includes(raw.liq) ? raw.liq : base.liq,
    ltf: LTF_OPTIONS.includes(raw.ltf) ? raw.ltf : base.ltf,
    note: typeof raw.note === 'string' ? raw.note.slice(0, 200) : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : null,
  };
}

/** Sets or clears one check, keeping dependent checks consistent. */
export function toggleCheck(state, id, value) {
  const s = normalizeChecklist(state);
  const checks = { ...s.checks };
  if (value) checks[id] = true;
  else delete checks[id];
  return normalizeChecklist({ ...s, checks, updatedAt: Date.now() });
}

export function evaluateChecklist(state) {
  const s = normalizeChecklist(state);
  const items = checklistItems(s.direction);
  const missing = items.map((it, i) => (s.checks[it.id] ? null : i + 1)).filter(Boolean);
  const done = items.length - missing.length;
  return { done, total: items.length, ok: missing.length === 0, missing };
}

/**
 * Probability grade from how many confirmations are ticked:
 * 5 or 6 = high, 3-4 = medium, 1-2 = low, none = no setup.
 */
export function probabilityGrade(result) {
  if (result.ok || result.done >= 5) return { level: 'high', label: 'HIGH PROBABILITY' };
  if (result.done >= 3) return { level: 'medium', label: 'MEDIUM PROBABILITY' };
  if (result.done >= 1) return { level: 'low', label: 'LOW PROBABILITY' };
  return { level: 'none', label: 'NO SETUP YET' };
}

export function verdictText(result) {
  if (result.ok) return `All ${result.total} confirmations met.`;
  if (result.done === 0) return 'Tick each confirmation as the setup forms.';
  return `${result.done} of ${result.total} met · missing ${result.missing.join(', ')}.`;
}

/** One entry for the setup log, written when the trader logs a checked setup. */
export function logEntry(state, at = Date.now()) {
  const s = normalizeChecklist(state);
  const r = evaluateChecklist(s);
  return { at, direction: s.direction, htf: s.htf, liq: s.liq, ltf: s.ltf, done: r.done, total: r.total, ok: r.ok, grade: probabilityGrade(r).level, note: s.note };
}

export function appendLog(log, entry) {
  const list = Array.isArray(log) ? log : [];
  return [entry, ...list].slice(0, LOG_LIMIT);
}

function gradeName(e) {
  const level = e.grade || probabilityGrade({ ok: e.ok, done: e.done }).level;
  return { high: 'High', medium: 'Medium', low: 'Low', none: 'None' }[level] || '';
}

/** CSV of the log, newest first, with times in the given zone label. */
export function logToCsv(log, formatTs) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Time', 'Direction', 'HTF zone', 'Liquidity taken', 'LTF CISD', 'Confirmations', 'Probability', 'Note']];
  for (const e of Array.isArray(log) ? log : []) {
    rows.push([formatTs(e.at), e.direction === 'sell' ? 'Sell' : 'Buy', e.htf, liqLabel(e.liq || ''), e.ltf, `${e.done}/${e.total}`, gradeName(e), e.note || '']);
  }
  return rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
