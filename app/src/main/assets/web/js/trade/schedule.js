// Is a symbol's market open? cTrader gives each symbol weekly trading intervals in seconds from
// Sunday 00:00 in the symbol's time zone, plus broker holidays. Used for QuickLot's
// "market closed - send anyway?" warning (QuickLotTrading.mqh's ConfirmTradingSession).

const WEEK = 7 * 86400;
const DAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Seconds since Sunday 00:00 in `timeZone` at `utc`, and that day's date (days since epoch). */
export function weekSeconds(utc, timeZone) {
  let parts;
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || 'UTC', weekday: 'short', year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric', hourCycle: 'h23',
    }).formatToParts(new Date(utc * 1000));
  } catch {
    return weekSeconds(utc, 'UTC');
  }
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const h = Number(get('hour')) % 24, m = Number(get('minute')), s = Number(get('second'));
  const daySec = h * 3600 + m * 60 + s;
  const localDay = Math.floor(Date.UTC(Number(get('year')), Number(get('month')) - 1, Number(get('day'))) / 86400000);
  return { sec: DAYS[get('weekday')] * 86400 + daySec, daySec, localDay };
}

function inHoliday(symbol, utc) {
  for (const hol of symbol.holiday || []) {
    const { daySec, localDay } = weekSeconds(utc, hol.scheduleTimeZone);
    const date = new Date(Number(hol.holidayDate) * 86400000);
    let match;
    if (hol.isRecurring) {
      const today = new Date(localDay * 86400000);
      match = today.getUTCMonth() === date.getUTCMonth() && today.getUTCDate() === date.getUTCDate();
    } else {
      match = localDay === Number(hol.holidayDate);
    }
    if (!match) continue;
    const start = hol.startSecond ?? 0;
    const end = hol.endSecond ?? 86400;
    if (daySec >= start && daySec < end) return hol;
  }
  return null;
}

/**
 * { open, reason, nextOpen (UTC seconds, approximate) }. A symbol without a schedule is
 * treated as always open.
 */
export function marketStatus(symbol, utc) {
  const sched = symbol?.schedule || [];
  const hol = symbol ? inHoliday(symbol, utc) : null;
  if (hol) return { open: false, reason: `holiday: ${hol.name}`, nextOpen: null };
  if (!sched.length) return { open: true };
  const { sec } = weekSeconds(utc, symbol.scheduleTimeZone);
  for (const iv of sched) {
    if (sec >= iv.startSecond && sec < iv.endSecond) return { open: true };
  }
  // next interval start after now, wrapping into next week
  let best = Infinity;
  for (const iv of sched) {
    let d = iv.startSecond - sec;
    if (d <= 0) d += WEEK;
    if (d < best) best = d;
  }
  return { open: false, reason: 'outside trading hours', nextOpen: Number.isFinite(best) ? utc + best : null };
}
