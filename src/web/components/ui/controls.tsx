import * as RadixCheckbox from '@radix-ui/react-checkbox';
import * as RadixSlider from '@radix-ui/react-slider';
import * as RadixSwitch from '@radix-ui/react-switch';
import { Check, Minus } from 'lucide-react';
import type { ReactNode } from 'react';
import { basisPointsToPercent } from '@shared/money/rates';
import { cn } from '../../lib/cn';

export function Checkbox({ checked, onCheckedChange, id, ariaLabel, className }: { checked: boolean | 'indeterminate'; onCheckedChange: (checked: boolean) => void; id?: string; ariaLabel?: string; className?: string }) {
  return (
    <RadixCheckbox.Root
      id={id}
      checked={checked}
      onCheckedChange={(value) => onCheckedChange(value === true)}
      aria-label={ariaLabel}
      className={cn(
        'flex size-4 shrink-0 items-center justify-center rounded-sm border border-border-strong bg-surface transition-ui hover:border-accent data-[state=checked]:border-accent-bg data-[state=checked]:bg-accent-bg data-[state=indeterminate]:border-accent-bg data-[state=indeterminate]:bg-accent-bg',
        className,
      )}
    >
      <RadixCheckbox.Indicator className="text-accent-fg">{checked === 'indeterminate' ? <Minus className="size-3" aria-hidden /> : <Check className="size-3" aria-hidden />}</RadixCheckbox.Indicator>
    </RadixCheckbox.Root>
  );
}

export function Switch({ checked, onCheckedChange, id, ariaLabel, disabled }: { checked: boolean; onCheckedChange: (checked: boolean) => void; id?: string; ariaLabel?: string; disabled?: boolean }) {
  return (
    <RadixSwitch.Root
      id={id}
      checked={checked}
      onCheckedChange={onCheckedChange}
      aria-label={ariaLabel}
      {...(disabled === undefined ? {} : { disabled })}
      className="relative h-5 w-9 shrink-0 rounded-full bg-border-strong transition-ui disabled:opacity-50 data-[state=checked]:bg-accent-bg"
    >
      <RadixSwitch.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow-card transition-ui data-[state=checked]:translate-x-[18px]" />
    </RadixSwitch.Root>
  );
}

export function SwitchRow({ id, label, description, checked, onCheckedChange, disabled }: { id: string; label: string; description?: ReactNode; checked: boolean; onCheckedChange: (value: boolean) => void; disabled?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label htmlFor={id} className="text-body font-medium text-fg">
          {label}
        </label>
        {description ? <p className="mt-1 text-caption text-fg-3">{description}</p> : null}
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} {...(disabled === undefined ? {} : { disabled })} />
    </div>
  );
}

export function SegmentedControl<T extends string>({ value, onValueChange, options, ariaLabel, size = 'md' }: { value: T; onValueChange: (value: T) => void; options: ReadonlyArray<{ value: T; label: string }>; ariaLabel: string; size?: 'sm' | 'md' }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-md border border-border bg-hover p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          onClick={() => onValueChange(option.value)}
          className={cn(
            'rounded-sm px-3 text-body font-medium transition-ui',
            size === 'sm' ? 'h-6' : 'h-7',
            value === option.value ? 'bg-surface text-fg shadow-card' : 'text-fg-2 hover:text-fg',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Slider({ value, onValueChange, min, max, step, ariaLabel, id }: { value: number; onValueChange: (value: number) => void; min: number; max: number; step: number; ariaLabel: string; id?: string }) {
  return (
    <RadixSlider.Root id={id} value={[value]} onValueChange={(v) => onValueChange(v[0] ?? min)} min={min} max={max} step={step} className="relative flex h-5 w-full touch-none items-center select-none">
      <RadixSlider.Track className="relative h-1 grow rounded-full bg-border">
        <RadixSlider.Range className="absolute h-full rounded-full bg-accent-bg" />
      </RadixSlider.Track>
      <RadixSlider.Thumb aria-label={ariaLabel} className="block size-4 rounded-full border-2 border-accent-bg bg-surface shadow-card transition-ui hover:scale-110 focus-visible:ring-4 focus-visible:ring-accent-soft focus-visible:outline-none" />
    </RadixSlider.Root>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-skeleton rounded-md bg-hover', className)} aria-hidden />;
}

/** Progress bar with optional pace marker (0–1 fractions in basis points of 10000). */
export function ProgressBar({ valueBps, markerBps, tone = 'accent', label, className, color }: { valueBps: number; markerBps?: number | null; tone?: 'accent' | 'warning' | 'negative' | 'positive'; label: string; className?: string; color?: string }) {
  const width = basisPointsToPercent(Math.max(0, Math.min(10000, valueBps)));
  const toneClass = { accent: 'bg-accent', warning: 'bg-warning', negative: 'bg-negative', positive: 'bg-positive' }[tone];
  return (
    <div className={cn('relative h-2 w-full rounded-full bg-hover', className)} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(basisPointsToPercent(valueBps))}>
      <div className={cn('h-full rounded-full transition-ui', color ? '' : toneClass)} style={{ width: `${width}%`, ...(color ? { backgroundColor: color } : {}) }} />
      {markerBps !== null && markerBps !== undefined ? (
        <div className="absolute -top-1 h-4 w-0.5 rounded-full bg-fg" style={{ left: `calc(${basisPointsToPercent(Math.max(0, Math.min(10000, markerBps)))}% - 1px)` }} title="Today's pace" aria-hidden />
      ) : null}
    </div>
  );
}
