import { calendarDate, todayInTimeZone, type CalendarDate } from '@shared/dates/calendar';

export interface Clock {
  today(): CalendarDate;
  nowIso(): string;
}

/** "Today" in America/Chicago, or a pinned date (FINANCE_TODAY) for demos, screenshots and tests. */
export function createClock(pinnedToday?: string): Clock {
  const pinned = pinnedToday ? calendarDate(pinnedToday) : null;
  return {
    today: () => pinned ?? todayInTimeZone(new Date()),
    nowIso: () => new Date().toISOString(),
  };
}
