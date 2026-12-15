import type { ReactNode } from 'react';
import { formatMonthShort } from '@shared/dates/calendar';
import { cents as toCents, formatMoney } from '@shared/money/cents';
import type { RangeCoverageDto } from '@shared/schemas/primitives';

/** Recharts values are integer cents; axes use compact money. */
export function axisMoney(value: number): string {
  return Number.isSafeInteger(value) ? formatMoney(toCents(value), { compact: true }) : '';
}

export function axisMonth(value: string): string {
  return /^\d{4}-\d{2}$/u.test(value) ? formatMonthShort(value) : value;
}

/** One line saying which months on a chart have no data or only part of it. Null when all are complete. */
export function monthGapNote(months: ReadonlyArray<{ month: string; coverage: RangeCoverageDto }>): string | null {
  const partial = months.filter((m) => m.coverage.status === 'partial').map((m) => formatMonthShort(m.month));
  const empty = months.some((m) => m.coverage.status === 'none');
  const parts = [
    empty ? 'Gaps are months with no data, not months with $0.' : '',
    partial.length > 0 ? `${partial.join(', ')} ${partial.length === 1 ? 'is' : 'are'} only partly covered.` : '',
  ].filter((part) => part !== '');
  return parts.length > 0 ? parts.join(' ') : null;
}

export interface TooltipRow {
  label: string;
  value: number | null;
  color?: string;
  dashed?: boolean;
}

/** The one tooltip used by every chart. */
export function ChartTooltipBox({ title, rows, footer }: { title: ReactNode; rows: readonly TooltipRow[]; footer?: ReactNode }) {
  return (
    <div className="min-w-48 rounded-md border border-border bg-raised px-3 py-2 shadow-pop">
      <p className="text-caption font-medium text-fg-2">{title}</p>
      <div className="mt-2 flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 text-body">
            <span className="flex items-center gap-2 text-fg-2">
              {row.color ? <span className="inline-block size-2 rounded-full" style={{ backgroundColor: row.color }} aria-hidden /> : null}
              {row.label}
            </span>
            <span className="tabular text-fg">{row.value === null ? 'Unknown' : formatMoney(toCents(row.value))}</span>
          </div>
        ))}
      </div>
      {footer ? <div className="mt-2 border-t border-border pt-2 text-caption text-fg-3">{footer}</div> : null}
    </div>
  );
}

export function Legend({ items }: { items: ReadonlyArray<{ label: string; color: string; shape?: 'dot' | 'line' }> }) {
  return (
    <ul className="flex flex-wrap items-center gap-4 text-caption text-fg-2">
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-2">
          {item.shape === 'line' ? <span className="inline-block h-0.5 w-4 rounded-full" style={{ backgroundColor: item.color }} aria-hidden /> : <span className="inline-block size-2 rounded-full" style={{ backgroundColor: item.color }} aria-hidden />}
          {item.label}
        </li>
      ))}
    </ul>
  );
}
