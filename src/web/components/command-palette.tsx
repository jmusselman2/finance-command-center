import * as RadixDialog from '@radix-ui/react-dialog';
import { Command as Cmdk } from 'cmdk';
import { ClipboardCopy, FilePlus2, Link2, Moon, Plus, RefreshCw, Search, Sun } from 'lucide-react';
import { useNavigate } from 'react-router';
import { api } from '../lib/api';
import { useTheme } from '../lib/theme';
import { useToast } from '../lib/toast';
import { NAV_ITEMS } from './nav';

const itemClass = 'flex h-9 cursor-default items-center gap-3 rounded-sm px-3 text-body text-fg outline-none data-[selected=true]:bg-hover [&_svg]:size-4 [&_svg]:text-fg-2';

export function CommandPalette({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const { resolved, setPreference } = useTheme();
  const { notify } = useToast();
  const run = (fn: () => void | Promise<void>) => {
    onOpenChange(false);
    void Promise.resolve(fn()).catch((error: unknown) => notify('error', error instanceof Error ? error.message : 'Action failed.'));
  };
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-40 bg-overlay" />
        <RadixDialog.Content className="fixed top-[15vh] left-1/2 z-50 w-[calc(100vw-32px)] max-w-[560px] -translate-x-1/2 animate-in overflow-hidden rounded-lg border border-border bg-raised shadow-pop" aria-describedby={undefined}>
          <RadixDialog.Title className="sr-only">Command palette</RadixDialog.Title>
          <Cmdk label="Command palette" loop>
            <div className="flex items-center gap-3 border-b border-border px-4">
              <Search className="size-4 text-fg-3" aria-hidden />
              <Cmdk.Input placeholder="Search pages and actions…" className="h-12 flex-1 bg-transparent text-emph text-fg outline-none placeholder:text-fg-3" />
            </div>
            <Cmdk.List className="max-h-[360px] overflow-y-auto p-2">
              <Cmdk.Empty className="px-3 py-6 text-center text-body text-fg-2">No matches.</Cmdk.Empty>
              <Cmdk.Group heading="Pages" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:text-fg-3">
                {NAV_ITEMS.map((item) => (
                  <Cmdk.Item key={item.to} value={`${item.label} ${item.keywords}`} onSelect={() => run(() => void navigate(item.to))} className={itemClass}>
                    <item.icon aria-hidden />
                    {item.label}
                  </Cmdk.Item>
                ))}
              </Cmdk.Group>
              <Cmdk.Group heading="Actions" className="[&_[cmdk-group-heading]]:px-3 [&_[cmdk-group-heading]]:pt-2 [&_[cmdk-group-heading]]:pb-1 [&_[cmdk-group-heading]]:text-caption [&_[cmdk-group-heading]]:text-fg-3">
                <Cmdk.Item value="sync now refresh" onSelect={() => run(async () => { await api.sync(); notify('success', 'Sync finished.'); })} className={itemClass}>
                  <RefreshCw aria-hidden />
                  Sync now
                </Cmdk.Item>
                <Cmdk.Item value="link account plaid" onSelect={() => run(() => void navigate('/accounts?link=1'))} className={itemClass}>
                  <Link2 aria-hidden />
                  Link an account
                </Cmdk.Item>
                <Cmdk.Item value="add manual account" onSelect={() => run(() => void navigate('/accounts?new=1'))} className={itemClass}>
                  <Plus aria-hidden />
                  Add a manual account
                </Cmdk.Item>
                <Cmdk.Item value="import csv ofx file" onSelect={() => run(() => void navigate('/import'))} className={itemClass}>
                  <FilePlus2 aria-hidden />
                  Import a file
                </Cmdk.Item>
                <Cmdk.Item value="uncategorized transactions categorize" onSelect={() => run(() => void navigate('/transactions?uncategorized=1'))} className={itemClass}>
                  <Search aria-hidden />
                  Show uncategorized transactions
                </Cmdk.Item>
                <Cmdk.Item
                  value="copy weekly review markdown"
                  onSelect={() =>
                    run(async () => {
                      const { markdown } = await api.reviewMarkdown('standard');
                      await navigator.clipboard.writeText(markdown);
                      notify('success', 'Weekly review copied as Markdown.');
                    })
                  }
                  className={itemClass}
                >
                  <ClipboardCopy aria-hidden />
                  Copy weekly review as Markdown
                </Cmdk.Item>
                <Cmdk.Item value="toggle theme dark light" onSelect={() => run(() => setPreference(resolved === 'dark' ? 'light' : 'dark'))} className={itemClass}>
                  {resolved === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
                  Switch to {resolved === 'dark' ? 'light' : 'dark'} theme
                </Cmdk.Item>
              </Cmdk.Group>
            </Cmdk.List>
          </Cmdk>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
