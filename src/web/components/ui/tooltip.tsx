import * as RadixTooltip from '@radix-ui/react-tooltip';
import { useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cn } from '../../lib/cn';

export const TooltipProvider = RadixTooltip.Provider;

/**
 * Opens on hover, focus or tap. The trigger must be focusable for keyboard users (pass asChild content that is).
 *
 * Radix closes a tooltip on click. After a tap the browser sends focus and then click, so the tooltip
 * would open and close within milliseconds. For touch, a tap therefore toggles it, and Radix's own
 * close from that same click is ignored.
 */
export function Tooltip({ content, children, side = 'top', className, wide }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string; wide?: boolean }) {
  const [open, setOpen] = useState(false);
  const touch = useRef<{ wasOpen: boolean } | null>(null);
  const onPointerDown = (event: PointerEvent) => {
    touch.current = event.pointerType === 'touch' ? { wasOpen: open } : null;
  };
  const onClick = () => {
    if (!touch.current) return;
    setOpen(!touch.current.wasOpen);
    // Radix's handler runs right after this one, inside the same event.
    queueMicrotask(() => {
      touch.current = null;
    });
  };
  const onOpenChange = (next: boolean) => {
    if (touch.current && !next) return;
    setOpen(next);
  };
  return (
    <RadixTooltip.Root delayDuration={150} open={open} onOpenChange={onOpenChange}>
      <RadixTooltip.Trigger asChild onPointerDown={onPointerDown} onClick={onClick}>
        {children}
      </RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={12}
          className={cn('z-50 animate-in rounded-sm border border-border-strong bg-raised px-3 py-2 text-body text-fg shadow-pop', wide ? 'max-w-[360px]' : 'max-w-[280px]', className)}
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
