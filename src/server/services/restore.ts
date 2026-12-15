/**
 * Replaces the database with a backup file. The backup is checked and upgraded as a separate file
 * first, so a bad one is refused while the current data is still untouched and open.
 */
import { copyFileSync, existsSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import { openDatabase, type DatabaseHandle } from '../db/client';

/** The file can't be restored. The message is safe to show. */
export class RestoreError extends Error {
  override name = 'RestoreError';
}

/** The backup was checked but couldn't be put in place; `handle` is the current data, reopened. */
export class RestoreRolledBackError extends RestoreError {
  override name = 'RestoreRolledBackError';
  constructor(
    message: string,
    readonly handle: DatabaseHandle,
  ) {
    super(message);
  }
}

const REQUIRED_TABLES = ['accounts', 'transactions', 'account_balances', 'settings'];

function removeDatabaseFiles(path: string): void {
  for (const file of [path, `${path}-wal`, `${path}-shm`]) rmSync(file, { force: true });
}

function checkContents(path: string): void {
  const candidate = new Database(path);
  try {
    if (candidate.pragma('integrity_check', { simple: true }) !== 'ok') throw new RestoreError('That backup is damaged, so it was not restored.');
    const tables = new Set((candidate.prepare("select name from sqlite_master where type = 'table'").all() as Array<{ name: string }>).map((row) => row.name));
    const missing = REQUIRED_TABLES.find((table) => !tables.has(table));
    if (missing) throw new RestoreError(`The backup is missing the "${missing}" table.`);
  } finally {
    candidate.close();
  }
}

/**
 * Writes the backup beside the database, checks it and applies any newer migrations. It has to be
 * a real file: backups are in WAL mode, which SQLite can't open from memory.
 */
function prepareBackup(path: string, bytes: Buffer): void {
  if (bytes.length < 100 || bytes.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') throw new RestoreError('That file is not a SQLite backup.');
  writeFileSync(path, bytes);
  try {
    checkContents(path);
    openDatabase(path).sqlite.close();
  } catch (error) {
    removeDatabaseFiles(path);
    throw error instanceof RestoreError ? error : new RestoreError('That backup is damaged or was made by a different app, so it was not restored.');
  }
}

/** Returns the reopened database and where the replaced one was saved. */
export function restoreBackup(current: DatabaseHandle, bytes: Buffer): { handle: DatabaseHandle; safetyCopy: string } {
  const { path } = current;
  if (path === ':memory:') throw new RestoreError('Restore is not available for in-memory databases.');
  const stamp = Date.now();
  const prepared = `${path}.restoring-${stamp}`;
  prepareBackup(prepared, bytes);
  const safetyCopy = `${path}.before-restore-${stamp}`;
  writeFileSync(safetyCopy, current.sqlite.serialize());
  // Everything into the main file, so it is whole if it has to be reopened below.
  current.sqlite.pragma('wal_checkpoint(TRUNCATE)');
  current.sqlite.close();
  try {
    // Left behind, the old write-ahead log would be replayed onto the restored file.
    for (const suffix of ['-wal', '-shm']) if (existsSync(`${path}${suffix}`)) rmSync(`${path}${suffix}`);
    renameSync(prepared, path);
  } catch {
    // Another program may hold the file. The current file is untouched; reopen it (or the safety
    // copy, if it can't be opened).
    removeDatabaseFiles(prepared);
    let handle: DatabaseHandle;
    try {
      handle = openDatabase(path);
    } catch {
      copyFileSync(safetyCopy, path);
      handle = openDatabase(path);
    }
    throw new RestoreRolledBackError('The backup was not restored: the database file couldn’t be replaced. Your data was left as it was.', handle);
  }
  removeDatabaseFiles(prepared);
  try {
    return { handle: openDatabase(path), safetyCopy };
  } catch {
    // Swapped in but it can't be opened (a scanner may hold it). The old handle is closed, so put the
    // replaced data back and reopen that: the app must not be left without a database.
    for (const suffix of ['-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true });
    copyFileSync(safetyCopy, path);
    throw new RestoreRolledBackError('The backup was not restored: the restored file couldn’t be opened. Your data was put back as it was.', openDatabase(path));
  }
}
