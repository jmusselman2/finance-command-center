import { CheckCircle2, CircleAlert, X } from 'lucide-react';
import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { cn } from './cn';

interface Toast {
  id: number;
  tone: 'success' | 'error';
  message: string;
}

/** `durationMs` keeps a toast up longer than the default, e.g. until a page reload it announces. */
const ToastContext = createContext<{ notify: (tone: Toast['tone'], message: string, durationMs?: number) => void } | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((t) => t.id !== id)), []);
  const notify = useCallback(
    (tone: Toast['tone'], message: string, durationMs?: number) => {
      const id = Date.now() + Math.random();
      setToasts((list) => [...list.slice(-2), { id, tone, message }]);
      window.setTimeout(() => dismiss(id), durationMs ?? (tone === 'error' ? 7000 : 3500));
    },
    [dismiss],
  );
  const value = useMemo(() => ({ notify }), [notify]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[360px] max-w-[calc(100vw-32px)] flex-col gap-2" role="region" aria-label="Notifications" aria-live="polite">
        {toasts.map((toast) => (
          <div key={toast.id} className="pointer-events-auto flex animate-in items-start gap-3 rounded-lg border border-border bg-raised p-3 shadow-pop">
            {toast.tone === 'success' ? <span className="flex h-5 items-center"><CheckCircle2 className="size-4 shrink-0 text-positive" aria-hidden /></span> : <span className="flex h-5 items-center"><CircleAlert className="size-4 shrink-0 text-negative" aria-hidden /></span>}
            <p className={cn('flex-1 text-body text-fg')}>{toast.message}</p>
            <button type="button" onClick={() => dismiss(toast.id)} className="rounded-sm text-fg-3 transition-ui hover:text-fg" aria-label="Dismiss notification">
              <X className="size-4" aria-hidden />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast outside ToastProvider');
  return context;
}
