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

// period = cTrader's ProtoOATrendbarPeriod. build = built here from H1 bars on the broker clock.
export const TIMEFRAMES = [
  { id: 'M1', sec: MIN, period: 1 },
  { id: 'M5', sec: 5 * MIN, period: 5 },
  { id: 'M15', sec: 15 * MIN, period: 7 },
  { id: 'M30', sec: 30 * MIN, period: 8 },
  { id: 'H1', sec: HOUR, period: 9 },
  { id: 'H4', sec: 4 * HOUR, period: 10, build: 'H1' },
  { id: 'D1', sec: DAY, period: 12, build: 'H1' },
];
export const TF = Object.fromEntries(TIMEFRAMES.map((t) => [t.id, t]));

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
  return Math.floor((utc + off) / tf.sec) * tf.sec - off;
}

export function barEnd(start, tf) {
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
