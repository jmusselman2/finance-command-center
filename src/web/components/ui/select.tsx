import * as RadixSelect from '@radix-ui/react-select';
import { Check, ChevronDown } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export interface SelectOption {
  value: string;
  label: string;
  icon?: ReactNode;
  group?: string;
}

export function Select({
  value,
  onValueChange,
  options,
  placeholder,
  id,
  className,
  ariaLabel,
  disabled,
  invalid,
  open,
  onOpenChange,
  triggerClassName,
  returnFocus = true,
}: {
  value: string | undefined;
  onValueChange: (value: string) => void;
  options: readonly SelectOption[];
  placeholder?: string;
  id?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  triggerClassName?: string;
  /** false: after choosing, focus goes back to the page (keeps table keyboard shortcuts working). */
  returnFocus?: boolean;
}) {
  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  return (
    <RadixSelect.Root {...(value === undefined ? {} : { value })} onValueChange={onValueChange} {...(disabled === undefined ? {} : { disabled })} {...(open === undefined ? {} : { open })} {...(onOpenChange ? { onOpenChange } : {})}>
      <RadixSelect.Trigger
        id={id}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        className={cn(
          'flex h-9 w-full items-center justify-between gap-2 rounded-sm border border-border-strong bg-surface px-3 text-left text-body text-fg transition-ui hover:border-accent data-[placeholder]:text-fg-2 aria-[invalid=true]:border-flag',
          className,
          triggerClassName,
        )}
      >
        <span className="flex min-w-0 items-center gap-2 truncate">
          <RadixSelect.Value {...(placeholder === undefined ? {} : { placeholder })} />
        </span>
        <RadixSelect.Icon>
          <ChevronDown className="size-4 text-fg-2" aria-hidden />
        </RadixSelect.Icon>
      </RadixSelect.Trigger>
      <RadixSelect.Portal>
        <RadixSelect.Content position="popper" sideOffset={4} {...(returnFocus ? {} : { onCloseAutoFocus: (event: Event) => event.preventDefault() })} className="z-50 max-h-[min(360px,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-sm border border-border-strong bg-raised shadow-pop">
          <RadixSelect.Viewport className="p-1">
            {groups.map((group) => (
              <RadixSelect.Group key={group || 'default'}>
                {group ? <RadixSelect.Label className="px-2 pt-2 pb-1 text-caption font-medium text-fg-2">{group}</RadixSelect.Label> : null}
                {options
                  .filter((o) => (o.group ?? '') === group)
                  .map((option) => (
                    <RadixSelect.Item
                      key={option.value}
                      value={option.value}
                      className="relative flex h-8 cursor-default items-center gap-2 rounded-sm pr-8 pl-2 text-body text-fg outline-none select-none data-[highlighted]:bg-water"
                    >
                      {option.icon}
                      <RadixSelect.ItemText>{option.label}</RadixSelect.ItemText>
                      <RadixSelect.ItemIndicator className="absolute right-2">
                        <Check className="size-4" aria-hidden />
                      </RadixSelect.ItemIndicator>
                    </RadixSelect.Item>
                  ))}
              </RadixSelect.Group>
            ))}
          </RadixSelect.Viewport>
        </RadixSelect.Content>
      </RadixSelect.Portal>
    </RadixSelect.Root>
  );
}
