// Timeframes and the broker clock.
//
// The user's MT5 broker (Fusion Markets) runs on New York time + 7 h, so its day ends at the
// New York close (17:00 NY) and H4 / D1 bars start at 00:00, 04:00 ... broker time. cTrader's own
// H4 / D1 bars are UTC based, so this app builds H4 and D1 from H1 bars on the broker clock
// to get the same candles, pivots and countdowns as in MT5. All times are UTC seconds.

export const MIN = 60;
export const HOUR = 3600;
export const DAY = 86400;
export const WEEK = 7 * DAY;

// All 21 MT5 timeframes. period = cTrader's ProtoOATrendbarPeriod for the ones downloaded as they
// are; build = made here from a smaller timeframe, on the broker clock. The download set (M1, M2,
// M4, M5, M10, M15, M30, H1, daily) exists both at cTrader and at OANDA (which has no M3), so the
// rest are built: M3 from M1, M6 from M2, M12 from M4, M20 from M10, H2-H12 and D1 from H1
// (broker-clock hours and days, like MT5), W1 / MN1 from downloaded daily bars.
export const TIMEFRAMES = [
  { id: 'M1', sec: MIN, period: 1 },
  { id: 'M2', sec: 2 * MIN, period: 2 },
  { id: 'M3', sec: 3 * MIN, build: 'M1' },
  { id: 'M4', sec: 4 * MIN, period: 4 },
  { id: 'M5', sec: 5 * MIN, period: 5 },
  { id: 'M6', sec: 6 * MIN, build: 'M2' },
  { id: 'M10', sec: 10 * MIN, period: 6 },
  { id: 'M12', sec: 12 * MIN, build: 'M4' },
  { id: 'M15', sec: 15 * MIN, period: 7 },
  { id: 'M20', sec: 20 * MIN, build: 'M10' },
  { id: 'M30', sec: 30 * MIN, period: 8 },
  { id: 'H1', sec: HOUR, period: 9 },
  { id: 'H2', sec: 2 * HOUR, build: 'H1' },
  { id: 'H3', sec: 3 * HOUR, build: 'H1' },
  { id: 'H4', sec: 4 * HOUR, build: 'H1' },
  { id: 'H6', sec: 6 * HOUR, build: 'H1' },
  { id: 'H8', sec: 8 * HOUR, build: 'H1' },
  { id: 'H12', sec: 12 * HOUR, build: 'H1' },
  { id: 'D1', sec: DAY, build: 'H1' },
  { id: 'W1', sec: WEEK, build: 'D1N', calendar: 'week' },
  { id: 'MN1', sec: 31 * DAY, build: 'D1N', calendar: 'month' },
];
export const TF = Object.fromEntries(TIMEFRAMES.map((t) => [t.id, t]));
// daily bars as the server sends them (cTrader's D1 / OANDA's NY-aligned D), for W1 / MN1 and the ADR
TF.D1N = { id: 'D1N', sec: DAY, period: 12 };

/** Unix seconds of the n-th Sunday (n >= 1) of a UTC month, at 00:00 UTC. */
function nthSunday(year, month, n) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return Date.UTC(year, month, 1 + ((7 - first) % 7) + 7 * (n - 1)) / 1000;
}

/** US daylight saving: 2nd Sunday of March 02:00 EST to 1st Sunday of November 02:00 EDT. */
export function usDst(utc) {
  const year = new Date(utc * 1000).getUTCFullYear();
  const start = nthSunday(year, 2, 2) + 7 * HOUR;
  const end = nthSunday(year, 10, 1) + 6 * HOUR;
  return utc >= start && utc < end;
}

export function nyOffset(utc) {
  return usDst(utc) ? -4 * HOUR : -5 * HOUR;
}

/**
 * Broker clock offset from UTC. 'ny' = New York + 7 h (GMT+3 in US summer, GMT+2 in winter),
 * like Fusion Markets' MT5 server. 'utc' = days end at UTC midnight.
 */
export function brokerOffset(utc, dayMode = 'ny') {
  return dayMode === 'utc' ? 0 : nyOffset(utc) + 7 * HOUR;
}

/** Open time of the bar of `tf` that contains `utc`. */
export function barStart(utc, tf, dayMode = 'ny') {
  if (tf.sec <= HOUR) return Math.floor(utc / tf.sec) * tf.sec; // the offset is whole hours
  const off = brokerOffset(utc, dayMode);
  const s = utc + off;
  let local;
  if (tf.calendar === 'week') {
    // MT5 weeks start on Sunday 00:00 broker time (1970-01-01 was a Thursday)
    const day = Math.floor(s / DAY);
    local = (day - ((day + 4) % 7)) * DAY;
  } else if (tf.calendar === 'month') {
    const d = new Date(s * 1000);
    local = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / 1000;
  } else {
    local = Math.floor(s / tf.sec) * tf.sec;
  }
  // the clock offset at the bar's start, not at this tick: a week or month that contains a US
  // clock change must still be one bar
  return local - brokerOffset(local - off, dayMode);
}

/** Close time of the bar that opened at `start` (months are not a fixed length). */
export function barEnd(start, tf, dayMode = 'ny') {
  if (tf.calendar === 'month') {
    const off = brokerOffset(start, dayMode);
    const d = new Date((start + off) * 1000);
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) / 1000;
    return next - brokerOffset(next - off, dayMode);
  }
  return start + tf.sec;
}

/**
 * Offset to add to UTC for the chart's time axis.
 * 'broker' = broker clock (like MT5), 'phone' = the phone's time zone, 'utc' = none.
 */
export function displayOffset(utc, axisMode, dayMode = 'ny') {
  if (axisMode === 'phone') return -new Date(utc * 1000).getTimezoneOffset() * 60;
  if (axisMode === 'utc') return 0;
  return brokerOffset(utc, dayMode);
}

/** Forex week: closed from Friday 17:00 to Sunday 17:00 New York. */
export function forexWeekendClosed(utc) {
  const ny = new Date((utc + nyOffset(utc)) * 1000);
  const dow = ny.getUTCDay();
  const mins = ny.getUTCHours() * 60 + ny.getUTCMinutes();
  if (dow === 6) return true;
  if (dow === 5 && mins >= 17 * 60) return true;
  if (dow === 0 && mins < 17 * 60) return true;
  return false;
}
