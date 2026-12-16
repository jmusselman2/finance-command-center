/**
 * Calendar dates are "YYYY-MM-DD" strings. We never use a JS Date at local midnight to
 * represent a day. Arithmetic converts to an integer day number via Date.UTC, which has no
 * timezone or DST behaviour.
 */
declare const calendarDateBrand: unique symbol;
export type CalendarDate = string & { readonly [calendarDateBrand]: 'CalendarDate' };

/** "YYYY-MM" */
export type MonthKey = string;

export const APP_TIME_ZONE = 'America/Chicago';

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/u;

export function isCalendarDate(value: string): value is CalendarDate {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function calendarDate(value: string): CalendarDate {
  if (!isCalendarDate(value)) throw new RangeError(`Not a calendar date: "${value}"`);
  return value;
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parts(date: CalendarDate): { year: number; month: number; day: number } {
  return {
    year: Number(date.slice(0, 4)),
    month: Number(date.slice(5, 7)),
    day: Number(date.slice(8, 10)),
  };
}

export function fromParts(year: number, month: number, day: number): CalendarDate {
  const value = `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day
    .toString()
    .padStart(2, '0')}`;
  return calendarDate(value);
}

/** Day in the given month, clamped to the month's length (the 31st in February → the 28th/29th). */
export function dateInMonth(year: number, month: number, day: number): CalendarDate {
  return fromParts(year, month, Math.min(day, daysInMonth(year, month)));
}

const MS_PER_DAY = 86_400_000;

export function toDayNumber(date: CalendarDate): number {
  const { year, month, day } = parts(date);
  return Date.UTC(year, month - 1, day) / MS_PER_DAY;
}

export function fromDayNumber(dayNumber: number): CalendarDate {
  const d = new Date(dayNumber * MS_PER_DAY);
  return fromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

export function addDays(date: CalendarDate, days: number): CalendarDate {
  return fromDayNumber(toDayNumber(date) + days);
}

/** Same day-of-month N months later, clamped to month length. */
export function addMonths(date: CalendarDate, months: number): CalendarDate {
  const { year, month, day } = parts(date);
  const index = year * 12 + (month - 1) + months;
  const newYear = Math.floor(index / 12);
  const newMonth = (index % 12) + 1;
  return dateInMonth(newYear, newMonth, day);
}

/** b − a in days. */
export function daysBetween(a: CalendarDate, b: CalendarDate): number {
  return toDayNumber(b) - toDayNumber(a);
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function minDate(a: CalendarDate, b: CalendarDate): CalendarDate {
  return a <= b ? a : b;
}

export function maxDate(a: CalendarDate, b: CalendarDate): CalendarDate {
  return a >= b ? a : b;
}

/** 0 = Sunday … 6 = Saturday */
export function dayOfWeek(date: CalendarDate): number {
  // 1970-01-01 was a Thursday (4).
  return (((toDayNumber(date) + 4) % 7) + 7) % 7;
}

export function monthKey(date: CalendarDate): MonthKey {
  return date.slice(0, 7);
}

export function startOfMonth(date: CalendarDate): CalendarDate {
  return calendarDate(`${date.slice(0, 7)}-01`);
}

export function endOfMonth(date: CalendarDate): CalendarDate {
  const { year, month } = parts(date);
  return fromParts(year, month, daysInMonth(year, month));
}

export function monthStart(key: MonthKey): CalendarDate {
  return calendarDate(`${key}-01`);
}

export function addMonthsToKey(key: MonthKey, months: number): MonthKey {
  return monthKey(addMonths(monthStart(key), months));
}

export function isMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/u.test(value);
}

/** Inclusive list of month keys from a to b. */
export function monthRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const result: MonthKey[] = [];
  let current = from;
  while (current <= to) {
    result.push(current);
    current = addMonthsToKey(current, 1);
  }
  return result;
}

export function isBetweenInclusive(date: CalendarDate, from: CalendarDate, to: CalendarDate): boolean {
  return date >= from && date <= to;
}

/** "Today" as a calendar date in America/Chicago (or another zone), from an instant. */
export function todayInTimeZone(now: Date = new Date(), timeZone: string = APP_TIME_ZONE): CalendarDate {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return calendarDate(formatter.format(now));
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const LONG_MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const;
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const LONG_WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** "Nov 19" */
export function formatShortDate(date: CalendarDate): string {
  const { month, day } = parts(date);
  return `${MONTH_NAMES[month - 1]} ${day}`;
}

/** "Nov 19, 2026" */
export function formatLongDate(date: CalendarDate): string {
  const { year, month, day } = parts(date);
  return `${MONTH_NAMES[month - 1]} ${day}, ${year}`;
}

/** "Mon, Nov 19" */
export function formatWeekdayDate(date: CalendarDate): string {
  return `${WEEKDAY_NAMES[dayOfWeek(date)]}, ${formatShortDate(date)}`;
}

/** "Monday" */
export function formatWeekdayLong(date: CalendarDate): string {
  return LONG_WEEKDAY_NAMES[dayOfWeek(date)] ?? '';
}

/** "Nov 2026" */
export function formatMonthKey(key: MonthKey): string {
  const year = key.slice(0, 4);
  const month = Number(key.slice(5, 7));
  return `${MONTH_NAMES[month - 1]} ${year}`;
}

/** "November 2026" */
export function formatMonthKeyLong(key: MonthKey): string {
  const year = key.slice(0, 4);
  const month = Number(key.slice(5, 7));
  return `${LONG_MONTH_NAMES[month - 1]} ${year}`;
}

/** "Nov" */
export function formatMonthShort(key: MonthKey): string {
  return MONTH_NAMES[Number(key.slice(5, 7)) - 1] ?? key;
}

/** Converts an ISO instant to the calendar date it falls on in the app time zone. */
export function instantToCalendarDate(iso: string, timeZone: string = APP_TIME_ZONE): CalendarDate {
  return todayInTimeZone(new Date(iso), timeZone);
}
