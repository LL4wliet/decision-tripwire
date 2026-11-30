// Time zone helpers without dependencies.

/** Offset of `timeZone` from UTC at instant `ms`, in minutes (e.g. +330 for Asia/Kolkata). */
export function tzOffsetMinutes(ms: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(ms));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}

/** The instant of 00:00 on `date` (YYYY-MM-DD) in `timeZone`, as an ISO string with Z. */
export function startOfDayIn(date: string, timeZone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error('Date must be YYYY-MM-DD.');
  const naiveUtc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // Two passes handle DST changes around midnight.
  let guess = naiveUtc - tzOffsetMinutes(naiveUtc, timeZone) * 60000;
  guess = naiveUtc - tzOffsetMinutes(guess, timeZone) * 60000;
  return new Date(guess).toISOString();
}
