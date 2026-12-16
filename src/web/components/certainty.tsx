/**
 * The line under a figure says how well it is known. Lines mean nothing else in this app, so
 * never use these styles, or any other rule, as decoration.
 */
import type { ReactNode } from 'react';
import { CERTAINTY_LABEL, type Certainty } from '@shared/domain/certainty';
import { cn } from '../lib/cn';
import { Tooltip } from './ui/tooltip';

type LinedCertainty = 'stale' | 'inferred' | 'entered' | 'worked_out';

const LINE: Record<LinedCertainty, string> = {
  stale: 'line-stale',
  inferred: 'line-inferred',
  entered: 'line-entered',
  worked_out: 'line-worked-out',
};

function hasLine(certainty: Certainty): certainty is LinedCertainty {
  return certainty in LINE;
}

/**
 * A figure with its line, a tooltip that opens on hover, focus or tap, and matching spoken text.
 * Set `captioned` when the same words are already visible beside the figure, so they aren't read twice.
 */
export function CertaintyMark({ certainty, detail, captioned, className, children }: { certainty: Certainty; detail?: ReactNode; captioned?: boolean; className?: string; children: ReactNode }) {
  if (!hasLine(certainty)) {
    if (!detail) return <span className={className}>{children}</span>;
    return (
      <Tooltip content={detail} wide>
        <span tabIndex={0} className={cn('cursor-help', className)}>
          {children}
        </span>
      </Tooltip>
    );
  }
  const label = CERTAINTY_LABEL[certainty];
  return (
    <Tooltip
      wide
      content={
        <span>
          <span className="font-medium">{label}.</span> {detail}
        </span>
      }
    >
      {/* relative keeps the hidden text inside scrolling tables, where it would otherwise widen the page. */}
      <span tabIndex={0} className={cn('relative cursor-help', LINE[certainty], className)}>
        {children}
        {captioned ? null : <span className="sr-only">{`, ${label}`}</span>}
      </span>
    </Tooltip>
  );
}

const KEY: readonly Certainty[] = ['linked', 'worked_out', 'entered', 'stale', 'inferred', 'unknown'];

/** Explains the lines, like the key on a chart. Shown wherever the navigation is. */
export function CertaintyKey() {
  return (
    <section className="text-caption text-fg-2">
      <h2 className="font-semibold text-fg">How well it’s known</h2>
      <p>Balances, rates and totals</p>
      <ul className="mt-3 flex flex-col gap-2">
        {KEY.map((certainty) => (
          <li key={certainty} className="grid grid-cols-[40px_1fr] items-center gap-3">
            <span className="text-fg" aria-hidden>
              {certainty === 'unknown' ? <span className="hatch-unknown block h-4" /> : <span className={hasLine(certainty) ? LINE[certainty] : undefined}>$420</span>}
            </span>
            {CERTAINTY_LABEL[certainty]}
          </li>
        ))}
      </ul>
    </section>
  );
}
