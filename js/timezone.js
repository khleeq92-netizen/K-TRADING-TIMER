// K Trading Timer — time zone helpers.
// Every conversion goes through the IANA database via Intl.DateTimeFormat,
// so daylight saving changes in Sydney, London and New York are picked up
// automatically. Nothing here stores offsets.

export const IST = 'Asia/Kolkata';
export const NEW_YORK = 'America/New_York';
/** Display-zone setting meaning "use this computer's time zone". */
export const AUTO_TZ = 'auto';
export const DAY_MS = 86400000;

const partFormatters = new Map();

function partFormatter(tz) {
  let f = partFormatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    });
    partFormatters.set(tz, f);
  }
  return f;
}

const WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 0 };

/**
 * Wall-clock parts of `ts` in `tz`.
 * weekday follows Date#getDay: 0 = Sunday … 6 = Saturday.
 */
export function zonedParts(ts, tz) {
  const out = {};
  for (const p of partFormatter(tz).formatToParts(new Date(ts))) {
    if (p.type !== 'literal') out[p.type] = p.value;
  }
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS[out.weekday],
  };
}

/** Offset of `tz` from UTC at instant `ts`, in milliseconds (IST = +19800000). */
export function tzOffsetMs(ts, tz) {
  const p = zonedParts(ts, tz);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(ts / 1000) * 1000;
}

/**
 * The UTC instant of a wall-clock time in `tz`. Month is 1-based, and day may
 * overflow (day 32 rolls into the next month), as with Date.UTC.
 * For a time skipped by a spring-forward change the later valid instant is used.
 */
export function zonedToUtc(year, month, day, hour, minute, tz, second = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second);
  const first = guess - tzOffsetMs(guess, tz);
  const second2 = guess - tzOffsetMs(first, tz);
  if (first === second2) return first;
  // Around a change the two guesses differ; keep the one that maps back.
  const back = (t) => {
    const p = zonedParts(t, tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) === guess;
  };
  if (back(second2)) return second2;
  if (back(first)) return first;
  return Math.max(first, second2);
}

/** Civil date `days` after y-m-d, normalised. */
export function addDays(y, m, d, days) {
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return { year: t.getUTCFullYear(), month: t.getUTCMonth() + 1, day: t.getUTCDate(), weekday: t.getUTCDay() };
}

/** "08:00" → { h: 8, m: 0 }. */
export function parseHHMM(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim());
  if (!m) throw new Error(`Bad time "${text}"`);
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) throw new Error(`Bad time "${text}"`);
  return { h, m: min };
}

// Zones without a standard English abbreviation in Intl ("GMT+4" otherwise).
const ABBREVIATIONS = {
  'Asia/Kolkata': 'IST',
  'Asia/Calcutta': 'IST',
  'Asia/Dubai': 'GST',
  'Asia/Muscat': 'GST',
  'Asia/Riyadh': 'AST',
  'Asia/Qatar': 'AST',
  'Asia/Kuwait': 'AST',
  'Asia/Bahrain': 'AST',
  'Asia/Karachi': 'PKT',
  'Asia/Singapore': 'SGT',
  'Asia/Hong_Kong': 'HKT',
  'Asia/Kathmandu': 'NPT',
  'Asia/Colombo': 'IST',
  UTC: 'UTC',
  'Etc/UTC': 'UTC',
};

/** Short label for a zone at an instant: IST, UTC, GMT, BST, EST, EDT, AEDT… */
export function zoneLabel(tz, ts = Date.now()) {
  if (ABBREVIATIONS[tz]) return ABBREVIATIONS[tz];
  const locales = tz.startsWith('America/') ? 'en-US' : tz.startsWith('Australia/') ? 'en-AU' : tz.startsWith('Europe/London') ? 'en-GB' : 'en-US';
  const part = new Intl.DateTimeFormat(locales, { timeZone: tz, timeZoneName: 'short' })
    .formatToParts(new Date(ts))
    .find((p) => p.type === 'timeZoneName');
  return part ? part.value : tz;
}

const timeFormatters = new Map();

/**
 * Formats `ts` as a wall time in `tz`: "17:26:00", or "5:26:00 PM" with hour12.
 */
export function formatTime(ts, tz, { hour12 = false, seconds = true } = {}) {
  const key = `${tz}|${hour12}|${seconds}`;
  let f = timeFormatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: seconds ? '2-digit' : undefined,
      hourCycle: hour12 ? 'h12' : 'h23',
    });
    timeFormatters.set(key, f);
  }
  return f.format(new Date(ts));
}

/** "Mon 15 Dec" in `tz`. */
export function formatDay(ts, tz) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(ts));
}

/**
 * The day of `ts` relative to `now`, both read in `tz`: "" for today,
 * "tomorrow", or a weekday name for anything later.
 */
export function relativeDay(ts, now, tz) {
  const a = zonedParts(now, tz);
  const b = zonedParts(ts, tz);
  const diff = Math.round((Date.UTC(b.year, b.month - 1, b.day) - Date.UTC(a.year, a.month - 1, a.day)) / DAY_MS);
  if (diff === 0) return '';
  if (diff === 1) return 'next day';
  if (diff === -1) return 'yesterday';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short' }).format(new Date(ts));
}

/** Countdown text from milliseconds: "04:32", "34:32", "2:34:32", "1d 02:34:32". */
export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${pad(m)}:${pad(s)}`;
}

/** Human duration: 900000 → "15 minutes", 5400000 → "1 hour 30 minutes". */
export function formatDuration(ms) {
  let s = Math.round(ms / 1000);
  const parts = [];
  for (const [unit, size] of [['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]]) {
    const n = Math.floor(s / size);
    if (n > 0) {
      parts.push(`${n} ${unit}${n === 1 ? '' : 's'}`);
      s -= n * size;
    }
  }
  return parts.length ? parts.join(' ') : '0 seconds';
}

/** True when `tz` is a zone this browser's Intl knows. */
export function isValidZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** This computer's IANA zone, or UTC if the browser cannot say. */
export function localZone() {
  try {
    const z = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return z && isValidZone(z) ? z : 'UTC';
  } catch {
    return 'UTC';
  }
}

/** A display-zone setting ('auto' or an IANA name) as a real zone. */
export function resolveZone(choice) {
  if (!choice || choice === AUTO_TZ || !isValidZone(choice)) return localZone();
  return choice;
}
