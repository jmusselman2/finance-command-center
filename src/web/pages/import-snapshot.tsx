/** Preview and import of a ChatGPT dashboard JSON file. It names its own accounts, so there is nothing to map. */
import { FileUp, Upload } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatLongDate, formatShortDate } from '@shared/dates/calendar';
import type { SnapshotAccountPreview, SnapshotCommitResult, SnapshotPreview } from '@shared/schemas/api';
import { CategoryChip } from '../components/category';
import { Money, UnknownValue } from '../components/money';
import { EmptyState, ErrorState } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { api, useAction, useApi } from '../lib/api';
import { useToast } from '../lib/toast';

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
/** "12 updated · 5 the same", leaving out zeros. */
const list = (parts: Array<[number, string]>) => parts.filter(([n]) => n > 0).map(([n, text]) => `${n} ${text}`).join(' · ') || 'None';

function summaryOf(preview: SnapshotPreview): Array<[string, string]> {
  const balances = (status: NonNullable<SnapshotAccountPreview['balance']>['status']) => preview.accounts.filter((a) => a.balance?.status === status).length;
  return [
    ['Balances', list([[balances('changed'), 'updated'], [balances('refreshed'), 'the same, with a newer date'], [balances('same'), 'the same'], [balances('kept'), 'kept as you have them'], [balances('unknown'), 'unknown in the file']])],
    ['Transactions', list([[preview.newCount, 'new'], [preview.duplicateCount, 'already here'], [preview.pendingSkipped, 'pending, skipped'], [preview.skippedAccountTransactions, 'in skipped accounts']])],
    ['Categories', list([[preview.categoryChanges.length, 'updated']])],
    ['Account details', list([[preview.accounts.reduce((n, a) => n + a.details.length, 0), 'updated']])],
    ['Holdings', preview.holdingsReplaced > 0 ? `Replaced in ${plural(preview.holdingsReplaced, 'account')}` : 'No changes'],
  ];
}

const STATUS_LABELS = { changed: 'Updated', refreshed: 'Newer date', same: 'Same', kept: 'Kept', unknown: 'No change' } as const;

function AccountRow({ account }: { account: SnapshotAccountPreview }) {
  const { balance } = account;
  const notes = [
    account.skipReason,
    balance?.status === 'kept' && balance.afterCents !== null ? 'The app’s balance is newer, or you changed it since the last file.' : null,
    ...account.details.map((d) => `${d.label}: ${d.before ?? 'not recorded'} → ${d.after}`),
    account.newTransactions > 0 ? plural(account.newTransactions, 'new transaction') : null,
    account.holdingsReplaced ? 'Holdings replaced' : null,
  ].filter((note) => note !== null);
  return (
    <tr className="border-t border-border align-top">
      <td className="py-2 pr-2">
        <p className="flex flex-wrap items-center gap-2 text-fg">
          {account.accountLabel ?? account.fileLabel}
          {balance ? <Badge tone={balance.status === 'changed' ? 'positive' : 'neutral'}>{STATUS_LABELS[balance.status]}</Badge> : <Badge tone="warning">Skipped</Badge>}
        </p>
        {notes.map((note) => (
          <p key={note} className="text-caption text-fg-2">
            {note}
          </p>
        ))}
      </td>
      <td className="py-2 pr-2 text-right">{!balance ? null : balance.beforeCents === null ? <UnknownValue reason="No balance is recorded in the app." /> : <Money cents={balance.beforeCents} tone="plain" />}</td>
      <td className="py-2 text-right">{!balance ? null : balance.afterCents === null ? <UnknownValue reason="The file doesn’t give a balance." /> : <Money cents={balance.afterCents} tone="plain" />}</td>
    </tr>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-body font-semibold text-fg">{title}</h3>
      <div role="region" aria-label={title} tabIndex={0} className="max-h-[480px] overflow-auto">
        {children}
      </div>
    </section>
  );
}

function PreviewBody({ preview }: { preview: SnapshotPreview }) {
  return (
    <div className="flex flex-col gap-6">
      {preview.older || preview.warnings.length > 0 ? (
        <ul className="flex flex-col gap-2 rounded-md border border-border bg-warning-soft p-3 text-body text-fg">
          {preview.older ? <li>You’ve already imported a newer file, so this one only adds missing transactions and balance history.</li> : null}
          {preview.warnings.map((warning) => (
            <li key={warning}>{warning}</li>
          ))}
        </ul>
      ) : null}
      <dl className="grid grid-cols-1 gap-2 text-body sm:grid-cols-[auto_1fr] sm:gap-x-6">
        {summaryOf(preview).map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-fg-2">{label}</dt>
            <dd className="text-fg">{value}</dd>
          </div>
        ))}
      </dl>
      <Section title="Accounts">
        <table className="w-full text-body">
          <caption className="sr-only">Accounts in this file</caption>
          <thead className="sticky top-0 bg-surface">
            <tr className="text-caption text-fg-2">
              <th scope="col" className="py-2 text-left font-medium">Account</th>
              <th scope="col" className="py-2 pr-2 text-right font-medium">In the app</th>
              <th scope="col" className="py-2 text-right font-medium">In the file</th>
            </tr>
          </thead>
          <tbody>
            {preview.accounts.map((account, index) => (
              <AccountRow key={`${index}-${account.fileLabel}`} account={account} />
            ))}
          </tbody>
        </table>
      </Section>
      {preview.categoryChanges.length > 0 ? (
        <Section title="Category updates">
          <ul className="text-body">
            {preview.categoryChanges.map((change) => (
              <li key={change.transactionId} className="flex flex-wrap items-center gap-2 border-t border-border py-2">
                <span className="tabular text-fg-2">{formatShortDate(change.date)}</span>
                <span className="text-fg">{change.description}</span>
                <Money cents={change.amountCents} tone="plain" />
                <span className="ml-auto flex items-center gap-2">
                  {change.beforeCategoryId ? <CategoryChip categoryId={change.beforeCategoryId} /> : <span className="text-fg-2">Uncategorized</span>}
                  <span aria-hidden>→</span>
                  <span className="sr-only">becomes</span>
                  <CategoryChip categoryId={change.afterCategoryId} />
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {preview.newTransactions.length > 0 ? (
        <Section title="New transactions">
          <table className="w-full text-body">
            <caption className="sr-only">New transactions in this file</caption>
            <thead className="sticky top-0 bg-surface">
              <tr className="text-caption text-fg-2">
                <th scope="col" className="py-2 text-left font-medium">Date</th>
                <th scope="col" className="py-2 text-left font-medium">Description</th>
                <th scope="col" className="py-2 text-left font-medium">Category</th>
                <th scope="col" className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {preview.newTransactions.map((row) => (
                <tr key={row.key} className="border-t border-border align-top">
                  <td className="py-2 pr-2 tabular whitespace-nowrap text-fg-2">{formatShortDate(row.date)}</td>
                  <td className="py-2 pr-2">
                    <p className="text-fg">{row.description}</p>
                    <p className="text-caption text-fg-2">{row.accountLabel}</p>
                  </td>
                  <td className="py-2 pr-2">{row.categoryId ? <CategoryChip categoryId={row.categoryId} /> : <span className="text-fg-2">Uncategorized</span>}</td>
                  <td className="py-2 text-right"><Money cents={row.amountCents} tone="plain" className={row.amountCents > 0 ? 'text-positive' : ''} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      ) : null}
    </div>
  );
}

export function SnapshotImportCard({ file, onImported, className }: { file: { id: number; name: string; text: string }; onImported: () => void; className?: string }) {
  const { notify } = useToast();
  const body = { fileName: file.name, content: file.text };
  // A query, so undoing an import on this page refreshes the preview too.
  const preview = useApi(['snapshot-preview', String(file.id)], () => api.snapshotPreview(body), { retry: false });
  const commit = useAction(() => api.snapshotCommit(body), {
    onSuccess: (r) => {
      const result = r as SnapshotCommitResult;
      notify('success', `Imported ${file.name}: ${plural(result.added, 'new transaction')}, ${plural(result.balances, 'balance')} updated.`);
      onImported();
    },
    onError: (e) => notify('error', e.message),
  });
  const data = preview.data;
  return (
    <Card className={className}>
      <CardHeader
        title="2 · Preview"
        description={data ? (data.hasChanges ? `Snapshot from ${formatLongDate(data.snapshotDate)}. Nothing is saved until you import.` : `Snapshot from ${formatLongDate(data.snapshotDate)}. The app already has everything in this file.`) : 'Nothing is saved until you import.'}
        actions={
          data ? (
            <Button variant="primary" disabled={!data.hasChanges} loading={commit.isPending} onClick={() => commit.mutate(undefined)}>
              <Upload aria-hidden />
              Import file
            </Button>
          ) : null
        }
      />
      <CardBody>{preview.isError ? <ErrorState error={preview.error} onRetry={() => void preview.refetch()} /> : data ? <PreviewBody preview={data} /> : <EmptyState icon={FileUp} title="Reading the file" body="Comparing it with what the app already has." />}</CardBody>
    </Card>
  );
}
