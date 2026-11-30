// Dates are plain "yyyy-mm-dd" strings in India time. The shop runs on IST whatever the phone's clock zone says.

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

export function todayIST(now: number = Date.now()): string {
  return new Date(now + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Days are counted in UTC on the date strings, so there is no daylight-saving or zone drift. */
export function addDays(date: string, days: number): string {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayName(date: string): string {
  return ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][new Date(date + 'T00:00:00Z').getUTCDay()]!;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_HI = ['जनवरी', 'फ़रवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितंबर', 'अक्टूबर', 'नवंबर', 'दिसंबर'];

const parts = (date: string) => ({ y: Number(date.slice(0, 4)), m: Number(date.slice(5, 7)), d: Number(date.slice(8, 10)) });

/** "29 Nov" */
export function shortDate(date: string): string {
  const { m, d } = parts(date);
  return `${d} ${MONTHS[m - 1]}`;
}

export const monthName = (date: string): string => MONTHS_LONG[parts(date).m - 1]!;
export const monthNameHi = (date: string): string => MONTHS_HI[parts(date).m - 1]!;
export const dayOfMonth = (date: string): number => parts(date).d;

export const monthStart = (date: string): string => date.slice(0, 8) + '01';

export function monthEnd(date: string): string {
  const { y, m } = parts(date);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); // day 0 of the next month = last day of this one
}

/** Monday of the week the date falls in. */
export function weekStart(date: string): string {
  const dow = new Date(date + 'T00:00:00Z').getUTCDay(); // 0 = Sunday
  return addDays(date, dow === 0 ? -6 : 1 - dow);
}

export const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(to + 'T00:00:00Z') - Date.parse(from + 'T00:00:00Z')) / 86_400_000);

export interface DateRange {
  from: string | null; // null = from the beginning
  to: string | null; // null = up to today
}

export const inRange = (date: string, r: DateRange): boolean => (!r.from || date >= r.from) && (!r.to || date <= r.to);

export type RangeKey = 'today' | 'week' | 'last30' | 'month' | 'lastMonth' | 'all';

export const RANGE_LABELS: Record<RangeKey, string> = {
  today: 'Today',
  week: 'Last 7 days',
  last30: 'Last 30 days',
  month: 'This month',
  lastMonth: 'Last month',
  all: 'All time',
};

export function presetRange(key: RangeKey, today: string): DateRange {
  switch (key) {
    case 'today':
      return { from: today, to: today };
    case 'week':
      return { from: addDays(today, -6), to: today };
    case 'last30':
      return { from: addDays(today, -29), to: today };
    case 'month':
      return { from: monthStart(today), to: today };
    case 'lastMonth': {
      const lastDayPrev = addDays(monthStart(today), -1);
      return { from: monthStart(lastDayPrev), to: lastDayPrev };
    }
    case 'all':
      return { from: null, to: null };
  }
}

/** "1 Nov – 29 Nov", or "All time". */
export function rangeLabel(r: DateRange, today: string): string {
  if (!r.from && !r.to) return 'All time';
  const from = r.from ? shortDate(r.from) : 'Shuru';
  const to = shortDate(r.to ?? today);
  return from === to ? from : `${from} – ${to}`;
}
