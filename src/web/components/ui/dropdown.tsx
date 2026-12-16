import * as RadixDropdown from '@radix-ui/react-dropdown-menu';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export const DropdownMenu = RadixDropdown.Root;
export const DropdownTrigger = RadixDropdown.Trigger;

export function DropdownContent({ children, align = 'end' }: { children: ReactNode; align?: 'start' | 'end' }) {
  return (
    <RadixDropdown.Portal>
      <RadixDropdown.Content align={align} sideOffset={4} className="z-50 min-w-48 animate-in rounded-sm border border-border-strong bg-raised p-1 shadow-pop">
        {children}
      </RadixDropdown.Content>
    </RadixDropdown.Portal>
  );
}

export function DropdownItem({ children, onSelect, destructive, disabled }: { children: ReactNode; onSelect: () => void; destructive?: boolean; disabled?: boolean }) {
  return (
    <RadixDropdown.Item
      onSelect={onSelect}
      {...(disabled === undefined ? {} : { disabled })}
      className={cn('flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-body outline-none select-none data-[disabled]:opacity-50 data-[highlighted]:bg-water [&_svg]:size-4', destructive ? 'text-flag data-[highlighted]:text-fg' : 'text-fg')}
    >
      {children}
    </RadixDropdown.Item>
  );
}

/** Space, not a line: groups of items are told apart by the gap. */
export function DropdownSeparator() {
  return <RadixDropdown.Separator className="h-2" />;
}
