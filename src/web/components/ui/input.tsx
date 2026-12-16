import { forwardRef, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn';

const fieldClasses =
  'w-full rounded-sm border border-border-strong bg-surface px-3 text-body text-fg transition-ui placeholder:text-fg-2 hover:border-accent disabled:opacity-60 aria-[invalid=true]:border-flag';

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(fieldClasses, 'h-9', className)} {...props} />
));
Input.displayName = 'Input';

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(({ className, ...props }, ref) => (
  <textarea ref={ref} className={cn(fieldClasses, 'min-h-24 py-2', className)} {...props} />
));
Textarea.displayName = 'Textarea';

export function Field({ label, htmlFor, error, hint, children, className }: { label: string; htmlFor: string; error?: string | undefined; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <label htmlFor={htmlFor} className="text-body font-medium text-fg">
        {label}
      </label>
      {children}
      {error ? (
        <p className="text-caption text-flag" role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="text-caption text-fg-2">{hint}</p>
      ) : null}
    </div>
  );
}

export function FormSection({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-4 text-body font-semibold text-fg">
        {title}
        {description ? <span className="mt-1 block text-caption font-normal text-fg-2">{description}</span> : null}
      </legend>
      {children}
    </fieldset>
  );
}
