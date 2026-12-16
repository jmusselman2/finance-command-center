/**
 * The next 30 days as a chart: paychecks rise from the axis and bills drop. The dated list holds the
 * same items. It is what phones show and what screen readers always get.
 */
import { ArrowRight, CalendarClock, CreditCard, HandHeart, Landmark, Receipt, Wallet } from 'lucide-react';
import { useId, useState } from 'react';
import { daysBetween, formatWeekdayDate, type CalendarDate } from '@shared/dates/calendar';
import { BAR_WIDTH, barBox, barLeft, barsOf, labelBox, labelDetail, LABEL_LINE_HEIGHT, placeLabels, timelineColumns, type Direction, type PlacedLabel, type TimelineBar, type TimelineColumn } from '@shared/domain/timelineColumns';
import { formatMoney } from '@shared/money/cents';
import type { Overview, TimelineEvent } from '@shared/schemas/api';
import { cn } from '../../lib/cn';
import { useElementWidth } from '../../lib/useElementWidth';
import { EmptyState } from '../states';
import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Card, CardHeader } from '../ui/card';
import { Tooltip } from '../ui/tooltip';

const MAX_BAR_LENGTH = 82;
const FALLBACK_WIDTH = 1168;
const DIRECTIONS = ['in', 'out'] as const;

interface BarShape {
  key: string;
  bar: TimelineBar;
  direction: Direction;
  x: number;
  y: number;
}

/** Bars of one day stack away from the axis. */
function barShapes(columns: readonly TimelineColumn[], width: number, axis: number): BarShape[] {
  return columns.flatMap((column) =>
    DIRECTIONS.flatMap((direction) => {
      let reach = 0;
      return barsOf(column, direction).map((bar, index) => {
        const start = reach;
        reach += bar.length;
        return { key: `${direction}-${column.day}-${index}`, bar, direction, x: barLeft(column.day, width), y: direction === 'in' ? axis - reach : axis + start };
      });
    }),
  );
}

/** Solid when the amount is set, dotted when it is an estimate, outlined when paid, hatched when unknown. */
function Bar({ shape, hatchId }: { shape: BarShape; hatchId: string }) {
  const { bar, direction, x, y } = shape;
  const color = direction === 'in' ? 'var(--accent)' : 'var(--fg)';
  if (bar.amount === null) return <rect x={x} y={y} width={BAR_WIDTH} height={bar.length} fill={`url(#${hatchId})`} />;
  if (!bar.paid && !bar.estimated) return <rect x={x} y={y} width={BAR_WIDTH} height={bar.length} fill={color} />;
  const outline = { x: x + 1, y: y + 1, width: BAR_WIDTH - 2, height: Math.max(2, bar.length - 2), strokeWidth: 2 };
  if (bar.paid) return <rect {...outline} fill="none" stroke="var(--fg-2)" />;
  return <rect {...outline} fill={direction === 'in' ? 'var(--water)' : 'var(--bg)'} stroke={color} strokeLinecap="round" strokeDasharray="0.1 4" />;
}

function LabelText({ label, axis, width }: { label: PlacedLabel; axis: number; width: number }) {
  const box = labelBox(label, width);
  const top = label.direction === 'in' ? axis - box.bottom : axis + box.top;
  const x = label.side === 'right' ? box.left : box.right;
  const anchor = label.side === 'right' ? 'start' : 'end';
  return (
    <text x={x} textAnchor={anchor} className="text-caption">
      <tspan x={x} y={top + 13} className="fill-fg-2">
        {label.title}
      </tspan>
      <tspan x={x} y={top + 13 + LABEL_LINE_HEIGHT} className="fill-fg">
        {labelDetail(label)}
      </tspan>
    </text>
  );
}

function TimelineChart({ events, today, nextPayday }: { events: readonly TimelineEvent[]; today: CalendarDate; nextPayday: CalendarDate | null }) {
  const [ref, width] = useElementWidth(FALLBACK_WIDTH);
  const hatchId = useId();
  const columns = timelineColumns(events, today, MAX_BAR_LENGTH);
  const labels = placeLabels(columns, width);
  const shown = labels.filter((l) => l.row !== null);

  const reach = (direction: Direction) => Math.max(LABEL_LINE_HEIGHT, ...columns.map((c) => barBox(c, direction, width).bottom), ...shown.filter((l) => l.direction === direction).map((l) => labelBox(l, width).bottom));
  const axis = reach('in') + 1;
  const height = axis + reach('out') + 4;
  const safeUntil = nextPayday === null ? 0 : Math.max(0, barLeft(daysBetween(today, nextPayday), width));

  return (
    <div ref={ref} className="relative">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block max-w-full" aria-hidden="true">
        <defs>
          <pattern id={hatchId} width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="5" stroke="var(--fg-2)" strokeWidth="2" />
          </pattern>
        </defs>
        {/* The days that the safe-to-spend amount has to last. */}
        <rect x={0} y={0} width={safeUntil} height={height} fill="var(--hover)" />
        <line x1={0} x2={width} y1={axis} y2={axis} stroke="var(--fg)" strokeWidth={2} />
        {barShapes(columns, width, axis).map((shape) => (
          <Bar key={shape.key} shape={shape} hatchId={hatchId} />
        ))}
        {shown.map((label) => (
          <LabelText key={`${label.direction}-${label.day}`} label={label} axis={axis} width={width} />
        ))}
      </svg>
      {labels
        .filter((l) => l.row === null)
        .map((label) => {
          const column = columns.find((c) => c.day === label.day);
          const length = column ? barBox(column, label.direction, width).bottom : 0;
          const words = `${label.title}. ${labelDetail(label)}`;
          return (
            <Tooltip key={`${label.direction}-${label.day}`} content={words}>
              <button
                type="button"
                aria-label={words}
                className="absolute cursor-help"
                style={{ left: barLeft(label.day, width) - 4, width: BAR_WIDTH + 8, height: Math.max(24, length), top: label.direction === 'in' ? axis - Math.max(24, length) : axis }}
              />
            </Tooltip>
          );
        })}
    </div>
  );
}

const ICON = { bill: Receipt, transfer: ArrowRight, payday: Wallet, giving: HandHeart, loan_payment: Landmark, card_payment: CreditCard, subscription: Receipt } as const;

function EventAmount({ event }: { event: TimelineEvent }) {
  // Plain text, not UnknownValue: the list can be visually hidden, and must not hold invisible tab stops.
  if (event.amount === null) {
    return (
      <span className="inline-flex items-baseline gap-1">
        <span className="hatch-unknown h-4 w-3 self-center" aria-hidden />
        Unknown
      </span>
    );
  }
  const sign = event.kind === 'payday' ? '+' : event.approximate ? '~' : '';
  return (
    <span className="tabular whitespace-nowrap">
      {sign}
      {formatMoney(event.amount)}
    </span>
  );
}

function TimelineList({ events, today, className }: { events: readonly TimelineEvent[]; today: CalendarDate; className?: string }) {
  const days = [...new Set(events.map((e) => e.date))];
  return (
    <ol className={cn('flex max-w-[720px] flex-col gap-4', className)}>
      {days.map((day) => (
        <li key={day}>
          <p className="text-caption font-medium text-fg-2">{day === today ? 'Today' : formatWeekdayDate(day)}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {events
              .filter((e) => e.date === day)
              .map((event, index) => {
                const Icon = ICON[event.kind];
                return (
                  <li key={`${event.label}-${event.kind}-${index}`} className="flex items-center gap-3 text-body">
                    <Icon className="size-4 shrink-0 text-fg-2" aria-hidden />
                    <span className={cn('min-w-0 flex-1', event.kind === 'payday' && 'font-medium')}>{event.label}</span>
                    {event.paid ? <Badge>Paid</Badge> : event.paid === null ? <span className="text-caption text-fg-2">Can’t tell if paid</span> : null}
                    <EventAmount event={event} />
                  </li>
                );
              })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

function Undated({ items }: { items: Overview['undated'] }) {
  if (items.length === 0) return null;
  return (
    <div className="mt-4 pt-4">
      <p className="text-caption font-medium text-fg-2">Due date not set</p>
      <ul className="mt-2 flex flex-col gap-2">
        {items.map((item) => (
          <li key={`${item.label}-${item.kind}`} className="flex flex-wrap items-center gap-3 text-body">
            <span className="min-w-[120px] flex-1 text-fg">{item.label}</span>
            {item.paid ? <Badge>Paid</Badge> : <span className="text-caption text-fg-2">{item.paid === null ? 'Can’t tell if paid' : 'No payment seen this month'}</span>}
            {item.amount !== null ? <span className="tabular text-right">{item.approximate ? '~' : ''}{formatMoney(item.amount)}</span> : <span className="inline-flex items-baseline gap-1"><span className="hatch-unknown h-4 w-3 self-center" aria-hidden />Unknown</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NextThirtyDays({ events, today, nextPayday, undated = [] }: { undated?: Overview['undated']; events: readonly TimelineEvent[]; today: CalendarDate; nextPayday: CalendarDate | null }) {
  const [view, setView] = useState<'chart' | 'list'>('chart');
  if (events.length === 0) {
    return (
      <Card id="timeline">
        <CardHeader title="Next 30 days" />
        <EmptyState icon={CalendarClock} title="Nothing scheduled" body="No bills, transfers or paydays in the next 30 days. Add fixed commitments in Settings → Household." />
        <Undated items={undated} />
      </Card>
    );
  }
  const chart = view === 'chart';
  return (
    // The scroll margin clears the sticky top bar when a link jumps here.
    <Card id="timeline" className="scroll-mt-[72px]">
      <CardHeader
        title="Next 30 days"
        description={
          <>
            <span className={cn('hidden', chart && 'lg:inline')}>Paychecks rise, bills drop. Dotted bars are estimates.</span>
            <span className={cn(chart && 'lg:hidden')}>Bills, transfers and paydays</span>
          </>
        }
        actions={
          <Button size="sm" variant="ghost" className="hidden lg:inline-flex" onClick={() => setView(chart ? 'list' : 'chart')}>
            {chart ? 'Show as list' : 'Show as chart'}
          </Button>
        }
      />
      <div className={cn('hidden pt-2', chart && 'lg:block')}>
        <TimelineChart events={events} today={today} nextPayday={nextPayday} />
      </div>
      <TimelineList events={events} today={today} className={cn('pt-4', chart && 'lg:sr-only')} />
      <Undated items={undated} />
    </Card>
  );
}
