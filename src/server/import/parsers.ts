/**
 * CSV and OFX/QFX parsing into plain rows. No database access here.
 */
import { calendarDate, isCalendarDate, type CalendarDate } from '@shared/dates/calendar';
import { negCents, parseMoney, subCents, tryParseMoney, type Cents } from '@shared/money/cents';
import type { CsvMapping } from '@shared/schemas/api';

export interface ParsedRow {
  line: number;
  date: CalendarDate;
  description: string;
  amountCents: Cents;
  externalId: string | null;
}

export interface ParseResult {
  headers: string[];
  rows: ParsedRow[];
  errors: Array<{ line: number; message: string }>;
}

/** RFC 4180-style CSV: quoted fields, escaped quotes, CRLF/LF. */
export function parseCsvText(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const input = text.replace(/^\uFEFF/u, '');
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i += 1;
        } else inQuotes = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i += 1;
      row.push(field);
      if (row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}

export function parseDate(value: string, format: CsvMapping['dateFormat']): CalendarDate | null {
  const v = value.trim();
  let y: string | undefined;
  let m: string | undefined;
  let d: string | undefined;
  if (format === 'YYYY-MM-DD') [, y, m, d] = /^(\d{4})-(\d{1,2})-(\d{1,2})$/u.exec(v) ?? [];
  else if (format === 'MM/DD/YYYY' || format === 'M/D/YYYY') [, m, d, y] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(v) ?? [];
  else [, d, m, y] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(v) ?? [];
  if (!y || !m || !d) return null;
  const candidate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  return isCalendarDate(candidate) ? calendarDate(candidate) : null;
}

export function parseCsv(text: string, mapping: CsvMapping): ParseResult {
  const table = parseCsvText(text);
  const errors: ParseResult['errors'] = [];
  const headers = mapping.hasHeader ? (table[0] ?? []).map((h) => h.trim()) : (table[0] ?? []).map((_, i) => `Column ${i + 1}`);
  const body = mapping.hasHeader ? table.slice(1) : table;
  const index = (name: string | null): number => (name === null ? -1 : headers.indexOf(name));
  const dateIdx = index(mapping.dateColumn);
  const descIdx = index(mapping.descriptionColumn);
  const amountIdx = index(mapping.amountColumn);
  const debitIdx = index(mapping.debitColumn);
  const creditIdx = index(mapping.creditColumn);
  if (dateIdx < 0 || descIdx < 0 || (amountIdx < 0 && debitIdx < 0 && creditIdx < 0)) {
    return { headers, rows: [], errors: [{ line: 1, message: 'The mapping does not match the file’s columns.' }] };
  }
  const rows: ParsedRow[] = [];
  body.forEach((cells, i) => {
    const line = i + (mapping.hasHeader ? 2 : 1);
    const date = parseDate(cells[dateIdx] ?? '', mapping.dateFormat);
    if (!date) {
      errors.push({ line, message: `Date "${cells[dateIdx] ?? ''}" is not ${mapping.dateFormat}.` });
      return;
    }
    let amount: Cents | null;
    if (amountIdx >= 0) {
      amount = tryParseMoney((cells[amountIdx] ?? '').replace(/\s/gu, ''));
      if (amount !== null && mapping.signConvention === 'outflow_positive') amount = negCents(amount);
    } else {
      const debit = (cells[debitIdx] ?? '').trim();
      const credit = (cells[creditIdx] ?? '').trim();
      const debitValue = debit === '' ? null : tryParseMoney(debit);
      const creditValue = credit === '' ? null : tryParseMoney(credit);
      if ((debit !== '' && debitValue === null) || (credit !== '' && creditValue === null)) amount = null;
      else amount = subCents(creditValue === null ? parseMoney('0') : creditValue, debitValue === null ? parseMoney('0') : debitValue);
    }
    if (amount === null) {
      errors.push({ line, message: 'Amount is not a valid money value.' });
      return;
    }
    const description = (cells[descIdx] ?? '').trim();
    rows.push({ line, date, description: description === '' ? '(no description)' : description, amountCents: amount, externalId: null });
  });
  return { headers, rows, errors };
}

/** OFX 1.x (SGML) and 2.x (XML) statement transactions. TRNAMT is signed: + is money in. */
export function parseOfx(text: string): ParseResult {
  const rows: ParsedRow[] = [];
  const errors: ParseResult['errors'] = [];
  const blocks = text.split(/<STMTTRN>/iu).slice(1);
  blocks.forEach((raw, i) => {
    const block = raw.split(/<\/STMTTRN>/iu)[0] ?? raw;
    const field = (tag: string): string | null => {
      const match = new RegExp(`<${tag}>([^<\\r\\n]*)`, 'iu').exec(block);
      return match?.[1]?.trim() ?? null;
    };
    const posted = field('DTPOSTED');
    const amountText = field('TRNAMT');
    const date = posted && /^\d{8}/u.test(posted) ? `${posted.slice(0, 4)}-${posted.slice(4, 6)}-${posted.slice(6, 8)}` : '';
    const amount = amountText === null ? null : tryParseMoney(amountText);
    if (!isCalendarDate(date)) {
      errors.push({ line: i + 1, message: 'Transaction has no valid DTPOSTED.' });
      return;
    }
    if (amount === null) {
      errors.push({ line: i + 1, message: 'Transaction has no valid TRNAMT.' });
      return;
    }
    const name = field('NAME') ?? field('PAYEE') ?? '';
    const memo = field('MEMO') ?? '';
    rows.push({
      line: i + 1,
      date: calendarDate(date),
      description: decodeEntities([name, memo].filter((p) => p !== '').join(' — ') || '(no description)'),
      amountCents: amount,
      externalId: field('FITID'),
    });
  });
  if (blocks.length === 0) errors.push({ line: 1, message: 'No <STMTTRN> transactions found.' });
  return { headers: [], rows, errors };
}

function decodeEntities(value: string): string {
  return value.replace(/&amp;/gu, '&').replace(/&lt;/gu, '<').replace(/&gt;/gu, '>').replace(/&quot;/gu, '"').replace(/&apos;/gu, "'");
}

export function looksLikeOfx(fileName: string, text: string): boolean {
  return /\.(ofx|qfx)$/iu.test(fileName) || /<OFX>/iu.test(text);
}
