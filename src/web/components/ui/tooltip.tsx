import * as RadixTooltip from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export const TooltipProvider = RadixTooltip.Provider;

/** Hover/focus tooltip. The trigger must be focusable for keyboard users (pass asChild content that is). */
export function Tooltip({ content, children, side = 'top', className, wide }: { content: ReactNode; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right'; className?: string; wide?: boolean }) {
  return (
    <RadixTooltip.Root delayDuration={150}>
      <RadixTooltip.Trigger asChild>{children}</RadixTooltip.Trigger>
      <RadixTooltip.Portal>
        <RadixTooltip.Content
          side={side}
          sideOffset={6}
          collisionPadding={12}
          className={cn('z-50 animate-in rounded-md border border-border bg-raised px-3 py-2 text-body text-fg shadow-pop', wide ? 'max-w-[360px]' : 'max-w-[280px]', className)}
        >
          {content}
        </RadixTooltip.Content>
      </RadixTooltip.Portal>
    </RadixTooltip.Root>
  );
}
