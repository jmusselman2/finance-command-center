import { fileURLToPath } from 'node:url';
import { calendarDate, type CalendarDate } from '@shared/dates/calendar';
import { openDatabase, type DatabaseHandle } from '@server/db/client';
import { ensureInitialized } from '@server/services/bootstrap';

export const ROOT_DIR = fileURLToPath(new URL('../..', import.meta.url));
export const TODAY: CalendarDate = calendarDate('2026-12-13');
export const NOW_ISO = '2026-12-13T18:00:00.000Z';

export function demoDb(today: CalendarDate = TODAY): DatabaseHandle {
  const handle = openDatabase(':memory:');
  ensureInitialized(handle.db, { today, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: true });
  return handle;
}

export function emptyDb(): DatabaseHandle {
  const handle = openDatabase(':memory:');
  ensureInitialized(handle.db, { today: TODAY, nowIso: NOW_ISO, rootDir: ROOT_DIR, seedDemoOnFirstRun: false });
  return handle;
}
