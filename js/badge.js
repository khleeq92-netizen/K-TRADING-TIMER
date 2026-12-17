// K Trading Timer — toolbar badge text. Pure: no chrome APIs.
// The badge has room for about four characters, so the countdown of the
// soonest alarm is shown in whole minutes, rounded up like a kitchen timer.

/**
 * 57 min → "57m", 1 h 5 min → "1:05", 12 h → "12h", 2 days → "2d",
 * 40 s → "1m" (the last minute still shows as one minute).
 */
export function badgeText(remainingMs) {
  const minutes = Math.max(1, Math.ceil(remainingMs / 60000));
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 600) return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)}h`;
  return `${Math.floor(minutes / 1440)}d`;
}

/**
 * When the badge text next changes: the moment the rounded-up minute count
 * drops by one. Never later than the expiry itself.
 */
export function nextBadgeChange(remainingMs, now) {
  const minutes = Math.max(1, Math.ceil(remainingMs / 60000));
  const expiresAt = now + remainingMs;
  return Math.min(expiresAt, expiresAt - (minutes - 1) * 60000);
}
