// K Trading Timer — "/timer" command parsing. Pure: no chrome APIs.

const UNIT_MS = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
const UNIT_WORDS = {
  s: 's', sec: 's', secs: 's', second: 's', seconds: 's',
  m: 'm', min: 'm', mins: 'm', minute: 'm', minutes: 'm',
  h: 'h', hr: 'h', hrs: 'h', hour: 'h', hours: 'h',
  d: 'd', day: 'd', days: 'd',
};
export const MAX_DURATION_MS = 30 * 86400000;

/**
 * "15m" → 900000, "1h30m" → 5400000, "90s", "2d", "1.5h", "15" (minutes).
 * Returns null when the text is not a duration.
 */
export function parseDuration(text) {
  const t = String(text).trim().toLowerCase();
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return Math.round(Number(t) * UNIT_MS.m);
  const re = /(\d+(?:\.\d+)?)\s*([a-z]+)/g;
  let total = 0;
  let consumed = '';
  let m;
  while ((m = re.exec(t))) {
    const unit = UNIT_WORDS[m[2]];
    if (!unit) return null;
    total += Number(m[1]) * UNIT_MS[unit];
    consumed += m[0];
  }
  if (consumed.replace(/\s/g, '') !== t.replace(/\s/g, '')) return null;
  return total > 0 ? Math.round(total) : null;
}

/**
 * Parses a command line from the popup, the dashboard or the omnibox.
 * The "/timer" prefix is optional.
 *   ""/"/timer"            → { action: 'open' }
 *   "/timer clear"         → { action: 'clear' }
 *   "/timer 15m CPI"       → { action: 'create', durationMs, title: 'CPI' }
 *   anything else          → { action: 'error', message }
 */
export function parseCommand(input) {
  let text = String(input ?? '').trim();
  text = text.replace(/^\/?timer\b/i, '').trim();
  if (!text) return { action: 'open' };
  if (/^(clear|clearall|clear all|reset)$/i.test(text)) return { action: 'clear' };

  const words = text.split(/\s+/);
  // The duration may be one token ("1h30m") or several ("1h 30m").
  let durationMs = null;
  let used = 0;
  for (let n = Math.min(words.length, 4); n >= 1; n--) {
    const d = parseDuration(words.slice(0, n).join(' '));
    if (d !== null) {
      durationMs = d;
      used = n;
      break;
    }
  }
  if (durationMs === null) {
    return { action: 'error', message: `"${words[0]}" is not a duration. Try 30s, 15m, 1h30m or 2d.` };
  }
  if (durationMs < 1000) return { action: 'error', message: 'The shortest timer is 1 second.' };
  if (durationMs > MAX_DURATION_MS) return { action: 'error', message: 'The longest timer is 30 days.' };
  const title = words.slice(used).join(' ').trim().slice(0, 80) || 'Timer';
  return { action: 'create', durationMs, title };
}
