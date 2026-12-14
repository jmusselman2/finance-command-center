import { Info } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cents as toCents, formatMoney, interpolateCentsForDisplay, type Cents } from '@shared/money/cents';
import { cn } from '../lib/cn';
import { Card } from './ui/card';
import { Tooltip } from './ui/tooltip';

let kpisAnimated = false;

/** Counts up to the value on the first load of the session only; respects reduced motion. */
export function useCountUp(target: Cents | null): Cents | null {
  const [shown, setShown] = useState<Cents | null>(() => (kpisAnimated || target === null ? target : toCents(0)));
  const frame = useRef(0);
  useEffect(() => {
    if (target === null) {
      setShown(null);
      return;
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (kpisAnimated || reduced) {
      setShown(target);
      return;
    }
    const start = performance.now();
    const duration = 600;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      setShown(interpolateCentsForDisplay(target, eased));
      if (t < 1) frame.current = requestAnimationFrame(step);
      else kpisAnimated = true;
    };
    frame.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame.current);
  }, [target]);
  return shown;
}

export function AnimatedMoney({ cents, className }: { cents: Cents; className?: string }) {
  const shown = useCountUp(cents) ?? cents;
  return (
    <span className={cn('tabular', shown < 0 && 'text-negative', className)}>
      <span aria-hidden>{formatMoney(shown)}</span>
      <span className="sr-only">{formatMoney(cents)}</span>
    </span>
  );
}

export function KpiCard({ title, info, value, footer, className, valueLabel }: { title: string; info?: ReactNode; value: ReactNode; footer: ReactNode; className?: string; valueLabel?: string }) {
  return (
    <Card className={cn('flex min-h-[148px] flex-col p-4 md:p-6', className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-body font-medium text-fg-2">{title}</h2>
        {info ? (
          <Tooltip content={info} wide side="bottom">
            <button type="button" className="rounded-sm p-1 text-fg-3 transition-ui hover:text-fg" aria-label={valueLabel ? `How ${valueLabel} is calculated` : `About ${title}`}>
              <Info className="size-4" aria-hidden />
            </button>
          </Tooltip>
        ) : null}
      </div>
      <div className="mt-2 text-kpi font-semibold tracking-tight text-fg">{value}</div>
      <div className="mt-auto pt-2 text-body text-fg-2">{footer}</div>
    </Card>
  );
}
