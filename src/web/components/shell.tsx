import * as RadixDialog from '@radix-ui/react-dialog';
import { Command, Menu, Moon, RefreshCw, Sun, SunMoon, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router';
import { api, useAction, useMeta } from '../lib/api';
import { cn } from '../lib/cn';
import { useTheme } from '../lib/theme';
import { useToast } from '../lib/toast';
import { CommandPalette } from './command-palette';
import { NAV_GROUPS } from './nav';
import { Badge } from './ui/badge';
import { Button } from './ui/button';
import { Tooltip } from './ui/tooltip';

function Brand() {
  return (
    <div className="flex h-14 items-center gap-3 px-4">
      <span className="flex size-8 items-center justify-center rounded-md bg-accent-bg text-accent-fg" aria-hidden>
        <svg viewBox="0 0 32 32" className="size-5">
          <path d="M8 21.5 14 15l4 3.5 6-7" fill="none" stroke="currentColor" strokeWidth="2.75" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <div className="leading-tight">
        <p className="text-body font-semibold text-fg">Command Center</p>
        <p className="text-caption text-fg-3">Personal finance</p>
      </div>
    </div>
  );
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-6 px-3 pb-6">
      {NAV_GROUPS.map((group) => (
        <div key={group.label}>
          <p className="px-3 pb-2 text-caption font-medium text-fg-3">{group.label}</p>
          <ul className="flex flex-col gap-1">
            {group.items.map((item) => (
              <li key={item.to}>
                <NavLink
                  to={item.to}
                  end={item.to === '/'}
                  {...(onNavigate ? { onClick: onNavigate } : {})}
                  className={({ isActive }) =>
                    cn('flex h-9 items-center gap-3 rounded-md px-3 text-body font-medium transition-ui', isActive ? 'bg-accent-soft text-accent' : 'text-fg-2 hover:bg-hover hover:text-fg')
                  }
                >
                  <item.icon className="size-5" aria-hidden />
                  {item.label}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function ThemeButton() {
  const { preference, setPreference } = useTheme();
  const next = preference === 'system' ? 'light' : preference === 'light' ? 'dark' : 'system';
  const Icon = preference === 'system' ? SunMoon : preference === 'light' ? Sun : Moon;
  const label = `Theme: ${preference}. Switch to ${next}.`;
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" onClick={() => setPreference(next)} aria-label={label}>
        <Icon aria-hidden />
      </Button>
    </Tooltip>
  );
}

function syncLabel(iso: string | null): string {
  if (!iso) return 'Never synced';
  const minutes = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (minutes < 1) return 'Synced just now';
  if (minutes < 60) return `Synced ${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `Synced ${hours} h ago`;
  return `Synced ${Math.round(hours / 24)} days ago`;
}

function SyncStatus() {
  const meta = useMeta();
  const { notify } = useToast();
  const sync = useAction(() => api.sync(), {
    onSuccess: (result) => {
      const institutions = (result as { institutions: Array<{ ok: boolean; name: string; message: string | null }> }).institutions;
      const failed = institutions.filter((i) => !i.ok);
      if (institutions.length === 0) notify('success', 'Nothing to sync yet. Link an account in Accounts & Sync.');
      else if (failed.length > 0) notify('error', failed.map((f) => `${f.name}: ${f.message ?? 'failed'}`).join(' · '));
      else notify('success', `Synced ${institutions.length} institution${institutions.length === 1 ? '' : 's'}.`);
    },
    onError: (error) => notify('error', error.message),
  });
  if (!meta.data) return <div className="h-9 w-32" aria-hidden />;
  if (meta.data.demoData) {
    return (
      <Tooltip content="You are looking at synthetic demo data. Clear it in Settings when you link your accounts.">
        <Badge tone="info" tabIndex={0}>
          Demo data
        </Badge>
      </Tooltip>
    );
  }
  return (
    <div className="flex items-center gap-2">
      <span className="hidden text-caption text-fg-3 lg:inline">{meta.data.plaid.configured ? syncLabel(meta.data.lastSyncAt) : 'Plaid not configured'}</span>
      <Tooltip content="Sync all linked institutions">
        <Button variant="ghost" size="icon" onClick={() => sync.mutate(undefined)} loading={sync.isPending} aria-label="Sync now" disabled={!meta.data.plaid.configured}>
          {sync.isPending ? null : <RefreshCw aria-hidden />}
        </Button>
      </Tooltip>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setDrawerOpen(false), [location.pathname]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  return (
    <div className="flex min-h-screen bg-bg">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-raised focus:px-3 focus:py-2">
        Skip to content
      </a>
      <aside className="hidden w-60 shrink-0 border-r border-border bg-surface md:block">
        <div className="sticky top-0 flex h-screen flex-col">
          <Brand />
          <div className="flex-1 overflow-y-auto pt-2">
            <NavList />
          </div>
        </div>
      </aside>
      <RadixDialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay className="fixed inset-0 z-40 bg-overlay md:hidden" />
          <RadixDialog.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] animate-in flex-col border-r border-border bg-surface md:hidden" aria-describedby={undefined}>
            <RadixDialog.Title className="sr-only">Navigation</RadixDialog.Title>
            <div className="flex items-center justify-between pr-2">
              <Brand />
              <RadixDialog.Close className="rounded-md p-2 text-fg-2 hover:bg-hover" aria-label="Close navigation">
                <X className="size-5" aria-hidden />
              </RadixDialog.Close>
            </div>
            <div className="flex-1 overflow-y-auto pt-2">
              <NavList onNavigate={() => setDrawerOpen(false)} />
            </div>
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>
      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-border bg-bg/90 px-4 backdrop-blur md:px-8">
          <Button variant="ghost" size="icon" className="md:hidden" onClick={() => setDrawerOpen(true)} aria-label="Open navigation">
            <Menu aria-hidden />
          </Button>
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-md border border-border bg-surface px-3 text-body text-fg-3 transition-ui hover:border-border-strong sm:max-w-[360px]"
            aria-keyshortcuts="Control+K"
          >
            <Command className="size-4 shrink-0" aria-hidden />
            <span className="truncate">Jump to a page or action…</span>
            <kbd className="ml-auto hidden rounded-sm border border-border px-2 text-caption text-fg-3 sm:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-2">
            <SyncStatus />
            <ThemeButton />
          </div>
        </header>
        <main id="main" className="mx-auto w-full max-w-[1440px] px-4 py-6 md:px-8 md:py-8">
          {children}
        </main>
      </div>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
