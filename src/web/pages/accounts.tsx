import { zodResolver } from '@hookform/resolvers/zod';
import { AlertTriangle, Building2, CheckCircle2, Link2, Plus, RefreshCw, Wallet } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { usePlaidLink } from 'react-plaid-link';
import { useSearchParams } from 'react-router';
import type { z } from 'zod';
import { formatShortDate } from '@shared/dates/calendar';
import { centsToDecimalString, tryParseMoney } from '@shared/money/cents';
import {
  zManualAccountInput,
  type AccountSummary,
  type BalanceUpdateInput,
  type InstitutionSummary,
  type ManualAccountValues,
  type Term,
} from '@shared/schemas/api';
import { FigureValue, Money, UnknownValue } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { Checkbox } from '../components/ui/controls';
import { Dialog, Sheet } from '../components/ui/dialog';
import { Field, FormSection, Input, Textarea } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { Tooltip } from '../components/ui/tooltip';
import { api, send, useAction, useApi, useMeta } from '../lib/api';
import { cn } from '../lib/cn';
import { useToast } from '../lib/toast';

const ROLE_LABEL: Record<string, string> = {
  checking: 'Checking',
  savings: 'Savings',
  emergency: 'Emergency fund',
  cash_other: 'Cash (other)',
  credit_card: 'Credit card',
  line_of_credit: 'Line of credit',
  installment_loan: 'Installment loan',
  brokerage: 'Brokerage',
  retirement: 'Retirement',
  crypto: 'Crypto',
  education: 'Education (529)',
  asset: 'Other asset',
  liability_other: 'Other liability',
};
const ROLE_TYPE: Record<string, ManualAccountValues['type']> = {
  checking: 'depository',
  savings: 'depository',
  emergency: 'depository',
  cash_other: 'depository',
  credit_card: 'credit',
  line_of_credit: 'credit',
  installment_loan: 'loan',
  brokerage: 'investment',
  retirement: 'investment',
  crypto: 'investment',
  education: 'investment',
  asset: 'other',
  liability_other: 'loan',
};
const TERM_OPTIONS = [
  { value: 'apr', label: 'APR' },
  { value: 'purchase_apr', label: 'Purchase APR' },
  { value: 'interest_rate', label: 'Interest rate' },
  { value: 'minimum_payment', label: 'Minimum payment' },
  { value: 'scheduled_payment', label: 'Scheduled payment' },
  { value: 'actual_payment', label: 'Actual payment' },
  { value: 'due_day', label: 'Due day (1–31)' },
  { value: 'maturity_date', label: 'Maturity (date or text)' },
  { value: 'credit_limit', label: 'Credit limit' },
  { value: 'last_statement_balance', label: 'Statement balance' },
  { value: 'margin_rate', label: 'Margin rate' },
];
const CONFIDENCE_OPTIONS = [
  { value: 'verified', label: 'Verified (statement or agreement)' },
  { value: 'user_confirmed', label: 'Confirmed by me' },
  { value: 'conditional', label: 'Conditional / unverified' },
  { value: 'inferred', label: 'Inferred (estimate)' },
];

const SYNC_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function syncText(iso: string | null): string {
  return iso ? `Last synced ${SYNC_TIME.format(new Date(iso))}` : 'Not synced yet';
}

/* ───────────── Plaid Link (mounted only when the user asks) ───────────── */

function PlaidLauncher({ token, onSuccess, onExit }: { token: string; onSuccess: (publicToken: string, institutionName: string) => void; onExit: () => void }) {
  const { open, ready } = usePlaidLink({
    token,
    onSuccess: (publicToken, metadata) => (publicToken ? onSuccess(publicToken, metadata.institution?.name ?? 'Linked institution') : onExit()),
    onExit: () => onExit(),
  });
  useEffect(() => {
    if (ready) open();
  }, [ready, open]);
  return null;
}

function useLinkFlow() {
  const { notify } = useToast();
  const [token, setToken] = useState<{ value: string; institutionId: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const exchange = useAction((input: { publicToken: string; institutionName: string }) => send('/api/plaid/exchange', 'POST', input), {
    onSuccess: () => notify('success', 'Linked and synced.'),
    onError: (e) => notify('error', e.message),
  });
  const relinked = useAction((id: string) => send(`/api/plaid/relinked/${id}`, 'POST'), { onSuccess: () => notify('success', 'Re-linked and synced.'), onError: (e) => notify('error', e.message) });
  const start = async (institutionId: string | null) => {
    setBusy(true);
    try {
      const { linkToken } = await api.linkToken(institutionId);
      setToken({ value: linkToken, institutionId });
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Could not start Plaid Link.');
      setBusy(false);
    }
  };
  const element = token ? (
    <PlaidLauncher
      token={token.value}
      onSuccess={(publicToken, institutionName) => {
        if (token.institutionId) relinked.mutate(token.institutionId);
        else exchange.mutate({ publicToken, institutionName });
        setToken(null);
        setBusy(false);
      }}
      onExit={() => {
        setToken(null);
        setBusy(false);
      }}
    />
  ) : null;
  return { start, element, busy: busy || exchange.isPending || relinked.isPending };
}

/* ───────────── Forms ───────────── */

type AccountFormValues = z.input<typeof zManualAccountInput>;

function AccountForm({ open, onOpenChange, account }: { open: boolean; onOpenChange: (open: boolean) => void; account: AccountSummary | null }) {
  const { notify } = useToast();
  const form = useForm<AccountFormValues, unknown, ManualAccountValues>({
    resolver: zodResolver(zManualAccountInput),
    values: account
      ? { institutionName: account.institutionName, name: account.name, mask: account.mask ?? '', type: account.type, role: account.role, notes: account.notes ?? '', includeInSafeToSpend: account.includeInSafeToSpend, includeInEmergencyReserve: account.includeInEmergencyReserve }
      : { institutionName: '', name: '', mask: '', type: 'depository', role: 'checking', notes: '', includeInSafeToSpend: false, includeInEmergencyReserve: false },
  });
  const save = useAction((values: ManualAccountValues) => (account ? send(`/api/accounts/${account.id}`, 'PUT', { ...values, mask: values.mask ?? '', notes: values.notes ?? '' }) : send('/api/accounts', 'POST', { ...values, mask: values.mask ?? '', notes: values.notes ?? '' })), {
    onSuccess: () => {
      notify('success', account ? 'Account updated.' : 'Manual account added. Enter its balance next.');
      onOpenChange(false);
    },
    onError: (e) => notify('error', e.message),
  });
  const role = form.watch('role');
  const linked = account !== null && !account.isManual;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={account ? 'Edit account' : 'Add a manual account'}
      description={linked ? 'Linked accounts keep their name from the provider; you can change how they are used.' : 'For accounts Plaid cannot reach yet. You can link it later; the manual copy will be merged, not double-counted.'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="account-form" loading={save.isPending}>
            {account ? 'Save' : 'Add account'}
          </Button>
        </>
      }
    >
      <form id="account-form" className="flex flex-col gap-6" onSubmit={form.handleSubmit((values) => save.mutate(values))}>
        <FormSection title="Account">
          <Field label="Institution" htmlFor="acc-inst" error={form.formState.errors.institutionName?.message}>
            <Input id="acc-inst" disabled={linked} {...form.register('institutionName')} placeholder="e.g. Lakeshore Bank" autoFocus={!linked} />
          </Field>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_120px]">
            <Field label="Name" htmlFor="acc-name" error={form.formState.errors.name?.message}>
              <Input id="acc-name" disabled={linked} {...form.register('name')} placeholder="e.g. Auto Loan" />
            </Field>
            <Field label="Last 4" htmlFor="acc-mask" error={form.formState.errors.mask?.message}>
              <Input id="acc-mask" disabled={linked} inputMode="numeric" maxLength={4} {...form.register('mask')} placeholder="1234" className="tabular" />
            </Field>
          </div>
          <Field label="Kind" htmlFor="acc-role">
            <Select
              id="acc-role"
              value={role}
              onValueChange={(value) => {
                form.setValue('role', value as ManualAccountValues['role']);
                if (!linked) form.setValue('type', ROLE_TYPE[value] ?? 'other');
              }}
              options={Object.entries(ROLE_LABEL).map(([value, label]) => ({ value, label }))}
            />
          </Field>
        </FormSection>
        <FormSection title="How it’s used">
          <label className="flex items-start gap-3 text-body text-fg">
            <Checkbox checked={form.watch('includeInSafeToSpend')} onCheckedChange={(v) => form.setValue('includeInSafeToSpend', v)} ariaLabel="Count toward Safe to spend" />
            <span>
              Count toward Safe to spend
              <span className="block text-caption text-fg-2">Cash you spend from between paydays.</span>
            </span>
          </label>
          <label className="flex items-start gap-3 text-body text-fg">
            <Checkbox checked={form.watch('includeInEmergencyReserve')} onCheckedChange={(v) => form.setValue('includeInEmergencyReserve', v)} ariaLabel="Holds the emergency reserve" />
            <span>
              Holds the emergency reserve
              <span className="block text-caption text-fg-2">Crypto never counts, even if checked.</span>
            </span>
          </label>
          <Field label="Notes" htmlFor="acc-notes">
            <Textarea id="acc-notes" {...form.register('notes')} />
          </Field>
        </FormSection>
      </form>
    </Dialog>
  );
}

function BalanceForm({ account, open, onOpenChange }: { account: AccountSummary; open: boolean; onOpenChange: (open: boolean) => void }) {
  const meta = useMeta();
  const { notify } = useToast();
  // A brand-new account (no balance recorded yet) defaults to entering an amount.
  const [known, setKnown] = useState(account.balance.cents !== null || account.balance.provenance === null);
  const [amount, setAmount] = useState(account.balance.cents === null ? '' : centsToDecimalString(account.balance.cents));
  const [asOf, setAsOf] = useState(meta.data?.today ?? '');
  const [evidence, setEvidence] = useState('');
  const [confidence, setConfidence] = useState<BalanceUpdateInput['confidence']>('user_confirmed');
  const [reason, setReason] = useState(account.balance.explanation ?? '');
  useEffect(() => {
    if (open) setAsOf(meta.data?.today ?? '');
  }, [open, meta.data?.today]);
  const save = useAction(() => send(`/api/accounts/${account.id}/balance`, 'POST', { known, amount, asOf, evidenceNote: evidence, confidence, unknownReason: reason }), {
    onSuccess: () => {
      notify('success', 'Balance updated.');
      onOpenChange(false);
    },
    onError: (e) => notify('error', e.message),
  });
  const amountError = known && (amount.trim() === '' || tryParseMoney(amount) === null) ? 'Enter an amount like 1,234.56' : undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={`Update balance · ${account.name}`}
      description={account.side === 'liability' ? 'Enter the amount owed as a positive number.' : 'Enter the current value.'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="balance-form" loading={save.isPending} disabled={(known && amountError !== undefined) || (!known && reason.trim() === '')}>
            Save balance
          </Button>
        </>
      }
    >
      <form
        id="balance-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <label className="flex items-center gap-3 text-body text-fg">
          <Checkbox checked={!known} onCheckedChange={(v) => setKnown(!v)} ariaLabel="Balance is unknown" />
          The balance is unknown right now
        </label>
        {known ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label={account.side === 'liability' ? 'Amount owed' : 'Balance'} htmlFor="bal-amount" error={amount !== '' ? amountError : undefined}>
              <Input id="bal-amount" value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="text-right tabular" autoFocus />
            </Field>
            <Field label="As of" htmlFor="bal-asof">
              <Input id="bal-asof" type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
            </Field>
          </div>
        ) : (
          <Field label="Why is it unknown?" htmlFor="bal-reason">
            <Input id="bal-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Haven’t checked the statement yet" autoFocus />
          </Field>
        )}
        <Field label="Evidence" htmlFor="bal-evidence" hint="What this is based on, e.g. “Nov statement screenshot”">
          <Input id="bal-evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} />
        </Field>
        <Field label="Confidence" htmlFor="bal-confidence">
          <Select id="bal-confidence" value={confidence} onValueChange={(v) => setConfidence(v as BalanceUpdateInput['confidence'])} options={CONFIDENCE_OPTIONS} />
        </Field>
      </form>
    </Dialog>
  );
}

function TermRow({ term, inConflict }: { term: Term; inConflict: boolean }) {
  const { notify } = useToast();
  const prefer = useAction(() => send(`/api/terms/${term.id}/prefer`, 'POST'), { onSuccess: () => notify('success', 'Conflict resolved. The other value is kept as superseded.') });
  const remove = useAction(() => send(`/api/terms/${term.id}`, 'DELETE'));
  const reactivate = useAction(() => send(`/api/terms/${term.id}/reactivate`, 'POST'));
  return (
    <li className={cn('flex items-start justify-between gap-3 py-3 ', term.status === 'superseded' && 'opacity-60')}>
      <div className="min-w-0">
        <p className="text-body text-fg">
          <span className="font-medium">{term.keyLabel}</span> <span className="tabular">{term.display}</span>
        </p>
        <p className="text-caption text-fg-2">
          {term.label ? `${term.label} · ` : ''}
          {term.provenance.source === 'plaid' ? 'Linked' : 'Manual'}, {term.provenance.confidence.replace('_', ' ')}, as of {formatShortDate(term.provenance.asOf)}
          {term.provenance.evidenceNote ? ` · ${term.provenance.evidenceNote}` : ''}
          {term.status === 'superseded' ? ' · superseded' : ''}
        </p>
        {term.stale ? <p className="text-caption text-fg-2">Stale, {term.staleDays} day{term.staleDays === 1 ? '' : 's'} old</p> : null}
      </div>
      <div className="flex shrink-0 gap-1">
        {inConflict && term.status === 'active' ? (
          <Button size="sm" variant="primary" onClick={() => prefer.mutate(undefined)}>
            Use this
          </Button>
        ) : null}
        {term.status === 'superseded' ? (
          <Button size="sm" variant="ghost" onClick={() => reactivate.mutate(undefined)}>
            Reopen
          </Button>
        ) : null}
        {term.provenance.source === 'manual' ? (
          <Button size="sm" variant="ghost" onClick={() => window.confirm(`Delete ${term.keyLabel} ${term.display}? This cannot be undone.`) && remove.mutate(undefined)}>
            Delete
          </Button>
        ) : null}
      </div>
    </li>
  );
}

function AddTerm({ accountId }: { accountId: string }) {
  const meta = useMeta();
  const { notify } = useToast();
  const [key, setKey] = useState('apr');
  const [value, setValue] = useState('');
  const [label, setLabel] = useState('');
  const [evidence, setEvidence] = useState('');
  const [confidence, setConfidence] = useState('user_confirmed');
  const add = useAction(() => send(`/api/accounts/${accountId}/terms`, 'POST', { key, value, label, asOf: meta.data?.today, confidence, evidenceNote: evidence }), {
    onSuccess: () => {
      setValue('');
      setLabel('');
      setEvidence('');
      notify('success', 'Term added.');
    },
    onError: (e) => notify('error', e.message),
  });
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (value.trim() !== '') add.mutate(undefined);
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Term" htmlFor="term-key">
          <Select id="term-key" value={key} onValueChange={setKey} options={TERM_OPTIONS} />
        </Field>
        <Field label="Value" htmlFor="term-value" hint="Rates like 7.40 · money like 618.75 · dates YYYY-MM-DD">
          <Input id="term-value" value={value} onChange={(e) => setValue(e.target.value)} className="tabular" />
        </Field>
        <Field label="Label (optional)" htmlFor="term-label">
          <Input id="term-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Disclosure" />
        </Field>
        <Field label="Evidence" htmlFor="term-evidence">
          <Input id="term-evidence" value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="e.g. Loan agreement p.2" />
        </Field>
      </div>
      <Field label="Confidence" htmlFor="term-confidence">
        <Select id="term-confidence" value={confidence} onValueChange={setConfidence} options={CONFIDENCE_OPTIONS} />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" variant="primary" disabled={value.trim() === ''} loading={add.isPending}>
          Add term
        </Button>
      </div>
    </form>
  );
}

function AccountSheet({ accountId, onClose, onEdit, onBalance }: { accountId: string | null; onClose: () => void; onEdit: (a: AccountSummary) => void; onBalance: (a: AccountSummary) => void }) {
  const query = useApi(['account', accountId], () => api.account(accountId ?? ''), { enabled: accountId !== null });
  const { notify } = useToast();
  const retire = useAction(() => send(`/api/accounts/${accountId ?? ''}/retire`, 'POST'), { onSuccess: () => { notify('success', 'Account retired. It no longer counts in totals.'); onClose(); } });
  const remove = useAction(() => send(`/api/accounts/${accountId ?? ''}`, 'DELETE'), { onSuccess: () => { notify('success', 'Account deleted.'); onClose(); }, onError: (e) => notify('error', e.message) });
  const detail = query.data;
  const conflictKeys = new Set((detail?.conflicts ?? []).map((c) => c.key));
  return (
    <Sheet open={accountId !== null} onOpenChange={(open) => !open && onClose()} title={detail ? `${detail.account.name}${detail.account.mask ? ` ••${detail.account.mask}` : ''}` : 'Account'} description={detail ? `${detail.account.institutionName} · ${ROLE_LABEL[detail.account.role] ?? detail.account.role} · ${detail.account.isManual ? 'Manual' : 'Linked'}` : undefined}>
      {query.isPending ? (
        <PageSkeleton panels={1} />
      ) : query.isError || !detail ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex items-start justify-between gap-4">
            <FigureValue figure={detail.account.balance} badge="below" className="items-start text-section font-semibold" />
            <div className="flex gap-2">
              {detail.account.isManual ? (
                <Button size="sm" variant="primary" onClick={() => onBalance(detail.account)}>
                  Update balance
                </Button>
              ) : null}
              <Button size="sm" onClick={() => onEdit(detail.account)}>
                Edit
              </Button>
            </div>
          </div>
          {detail.account.balance.status === 'unknown' ? <p className="text-body text-fg-2">{detail.account.balance.explanation}</p> : null}
          {detail.conflicts.length > 0 ? (
            <div className="bg-hover p-4">
              <p className="flex items-center gap-2 text-body font-medium text-fg">
                <AlertTriangle className="size-4 text-flag" aria-hidden />
                {detail.conflicts.map((c) => c.keyLabel).join(', ')} conflict
              </p>
              <p className="mt-1 text-body text-fg-2">Sources disagree. Pick the value that matches your agreement; the other is kept as superseded and can be reopened.</p>
            </div>
          ) : null}
          <section>
            <h3 className="text-body font-semibold text-fg">Terms</h3>
            {detail.terms.length === 0 ? <p className="mt-2 text-body text-fg-2">No terms recorded.</p> : (
              <ul className="mt-2">
                {detail.terms
                  .slice()
                  .sort((a, b) => (conflictKeys.has(b.key) ? 1 : 0) - (conflictKeys.has(a.key) ? 1 : 0))
                  .map((term) => (
                    <TermRow key={term.id} term={term} inConflict={conflictKeys.has(term.key)} />
                  ))}
              </ul>
            )}
          </section>
          <section className="pt-4">
            <h3 className="mb-3 text-body font-semibold text-fg">Add a term</h3>
            <AddTerm accountId={detail.account.id} />
          </section>
          {detail.balanceHistory.length > 0 ? (
            <section className="pt-4">
              <h3 className="text-body font-semibold text-fg">Recent balance history</h3>
              <ul className="mt-2 flex flex-col">
                {detail.balanceHistory
                  .slice(-8)
                  .reverse()
                  .map((h) => (
                    <li key={h.date} className="flex justify-between py-1 text-body">
                      <span className="text-fg-2">
                        {formatShortDate(h.date)}, {h.date.slice(0, 4)} · {h.source === 'plaid' ? 'linked' : h.source}
                      </span>
                      {h.cents === null ? <UnknownValue reason="No balance was recorded on this date." /> : <Money cents={h.cents} />}
                    </li>
                  ))}
              </ul>
            </section>
          ) : null}
          <section className="flex flex-wrap justify-end gap-2 pt-4">
            {detail.account.isManual ? (
              <Button variant="danger" onClick={() => window.confirm(`Delete ${detail.account.name}? Its balance history and terms are removed. This cannot be undone.`) && remove.mutate(undefined)}>
                Delete
              </Button>
            ) : null}
            <Button variant="danger" onClick={() => window.confirm(`Retire ${detail.account.name}? It stops counting in totals but its history is kept.`) && retire.mutate(undefined)}>
              Retire
            </Button>
          </section>
        </div>
      )}
    </Sheet>
  );
}

/* ───────────── Page ───────────── */

function AccountRow({ account, onOpen, onBalance }: { account: AccountSummary; onOpen: () => void; onBalance: () => void }) {
  return (
    <li className="grid grid-cols-[1fr_auto] items-center gap-2 py-3 sm:grid-cols-[1fr_auto_auto] sm:gap-4">
      <button type="button" onClick={onOpen} className="col-span-2 min-w-0 text-left sm:col-span-1">
        <p className="flex flex-wrap items-center gap-2 text-body font-medium text-fg">
          <span className="truncate">
            {account.name}
            {account.mask ? <span className="text-fg-2"> ••{account.mask}</span> : null}
          </span>
          {account.supersededBy ? <Badge>Merged into linked</Badge> : null}
        </p>
        <p className="text-caption text-fg-2">
          {ROLE_LABEL[account.role] ?? account.role}
          {account.includeInSafeToSpend ? ' · Safe to spend' : ''}
          {account.includeInEmergencyReserve ? ' · Emergency reserve' : ''}
        </p>
      </button>
      <div className="sm:text-right">
        <FigureValue figure={account.balance} />
      </div>
      <div className="flex justify-end gap-2">
        {account.isManual && !account.supersededBy ? (
          <Button size="sm" onClick={onBalance}>
            Update
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Details
        </Button>
      </div>
    </li>
  );
}

function InstitutionCard({ institution, onOpen, onBalance, onRelink, plaidReady }: { institution: InstitutionSummary; onOpen: (a: AccountSummary) => void; onBalance: (a: AccountSummary) => void; onRelink: (id: string) => void; plaidReady: boolean }) {
  const { notify } = useToast();
  const sync = useAction(() => send(`/api/sync/${institution.id ?? ''}`, 'POST'), {
    onSuccess: (r) => {
      const result = (r as { institutions: Array<{ ok: boolean; message: string | null }> }).institutions[0];
      if (result?.ok) notify('success', `${institution.name} synced.`);
      else notify('error', result?.message ?? 'Sync failed.');
    },
    onError: (e) => notify('error', e.message),
  });
  const refresh = useAction(() => send(`/api/sync/${institution.id ?? ''}/balances`, 'POST'), { onSuccess: () => notify('success', 'Balances refreshed.'), onError: (e) => notify('error', e.message) });
  const needsRelink = institution.status === 'relink_required';
  const manual = institution.provider === 'manual';
  return (
    <Card>
      <CardHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {institution.name}
            {manual ? <Badge>Manual</Badge> : institution.provider === 'demo' ? <Badge>Demo</Badge> : needsRelink ? <Badge tone="flag">Needs sign-in</Badge> : institution.status === 'error' ? <Badge tone="flag">Sync error</Badge> : <Badge>Linked</Badge>}
          </span>
        }
        description={manual ? (institution.accounts.some((a) => a.linkPrompt) ? 'Not linked yet. Link it to keep the balance current automatically.' : 'Manual') : institution.statusMessage ?? syncText(institution.lastSuccessfulSyncAt)}
        actions={
          manual ? (
            institution.accounts.some((a) => a.linkPrompt) ? (
              <Tooltip content={plaidReady ? 'Opens Plaid Link. The manual copy is merged automatically when the last 4 match.' : 'Add Plaid keys to .env.local first (see README).'}>
                <span>
                  <Button size="sm" onClick={() => onRelink('')} disabled={!plaidReady}>
                    <Link2 aria-hidden />
                    Link this account
                  </Button>
                </span>
              </Tooltip>
            ) : null
          ) : institution.provider === 'plaid' && institution.id ? (
            <>
              {needsRelink ? (
                <Button size="sm" variant="primary" onClick={() => onRelink(institution.id ?? '')}>
                  Re-link
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="ghost" onClick={() => refresh.mutate(undefined)} loading={refresh.isPending}>
                    Refresh balances
                  </Button>
                  <Button size="sm" onClick={() => sync.mutate(undefined)} loading={sync.isPending}>
                    {sync.isPending ? null : <RefreshCw aria-hidden />}
                    Sync
                  </Button>
                </>
              )}
            </>
          ) : null
        }
      />
      <CardBody>
        <ul>
          {institution.accounts.map((account) => (
            <AccountRow key={account.id} account={account} onOpen={() => onOpen(account)} onBalance={() => onBalance(account)} />
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}

export function AccountsPage() {
  const meta = useMeta();
  const query = useApi(['accounts'], api.accounts);
  const [params, setParams] = useSearchParams();
  const [sheetId, setSheetId] = useState<string | null>(params.get('account'));
  const [formOpen, setFormOpen] = useState(params.get('new') === '1');
  const [editing, setEditing] = useState<AccountSummary | null>(null);
  const [balanceFor, setBalanceFor] = useState<AccountSummary | null>(null);
  const link = useLinkFlow();
  const { notify } = useToast();
  const plaidReady = meta.data?.plaid.configured === true;
  const sandboxItem = useAction(() => send('/api/plaid/sandbox-item', 'POST'), { onSuccess: () => notify('success', 'Sandbox bank linked and synced.'), onError: (e) => notify('error', e.message) });
  const retire = useAction((id: string) => send(`/api/accounts/${id}/retire`, 'POST'), { onSuccess: () => notify('success', 'Manual copy retired. The merge is complete.') });
  const unsupersede = useAction((id: string) => send(`/api/accounts/${id}/unsupersede`, 'POST'), { onSuccess: () => notify('success', 'Kept as separate accounts.') });
  useEffect(() => {
    if (params.get('link') === '1' && plaidReady) {
      void link.start(null);
      setParams({}, { replace: true });
    }
  }, [params, plaidReady, link, setParams]);
  const data = query.data;
  return (
    <>
      <PageHeader
        title="Accounts & Sync"
        description="Every account with where its numbers come from. Linked balances refresh on sync; manual ones carry an as-of date and evidence."
        actions={
          <>
            {plaidReady && meta.data?.plaid.environment === 'sandbox' ? (
              <Tooltip content="Creates a Plaid Sandbox test bank without the Link UI (First Platypus Bank, user_good).">
                <Button onClick={() => sandboxItem.mutate(undefined)} loading={sandboxItem.isPending}>
                  Add Sandbox bank
                </Button>
              </Tooltip>
            ) : null}
            <Button
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
            >
              <Plus aria-hidden />
              Manual account
            </Button>
            <Tooltip content={plaidReady ? `Plaid ${meta.data?.plaid.environment ?? ''}` : 'Add PLAID_CLIENT_ID and PLAID_SECRET to .env.local, then restart. See README → Plaid.'}>
              <span>
                <Button variant="primary" onClick={() => void link.start(null)} disabled={!plaidReady} loading={link.busy}>
                  <Link2 aria-hidden />
                  Link account
                </Button>
              </span>
            </Tooltip>
          </>
        }
      />
      {link.element}
      {query.isPending ? (
        <PageSkeleton panels={3} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : (
        <div className="flex w-full max-w-[960px] flex-col gap-12">
          {meta.data?.demoData || !plaidReady || data.mergeSuggestions.length > 0 ? (
            <div className="flex flex-col gap-3">
              {meta.data?.demoData ? (
                <div className="flex flex-wrap items-center justify-between gap-3 bg-hover px-4 py-3 text-body text-fg">
                  <span>These are demo accounts with fake names and amounts. Clear demo data in Settings when you are ready to use your own.</span>
                </div>
              ) : null}
              {!plaidReady ? (
                <div className="flex items-start gap-3 bg-hover px-4 py-3 text-body text-fg-2">
                  <Building2 className="size-4 shrink-0 text-fg-2" aria-hidden />
                  <span>Plaid isn’t configured, so linking is off. Add your keys to <code className="font-mono text-caption">.env.local</code> and restart (README → “Plaid keys”). Manual accounts and imports work without it.</span>
                </div>
              ) : null}
              {data.mergeSuggestions.map((m) => (
                <div key={m.manualAccountId} className="flex flex-wrap items-center justify-between gap-3 bg-hover px-4 py-3">
                  <p className="flex items-center gap-2 text-body text-fg">
                    <CheckCircle2 className="size-4 text-accent" aria-hidden />
                    <span>
                      <span className="font-medium">{m.manualLabel}</span> now arrives linked as {m.linkedLabel}. The manual copy is already excluded from totals.
                    </span>
                  </p>
                  <div className="flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => retire.mutate(m.manualAccountId)}>
                      Retire manual copy
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => unsupersede.mutate(m.manualAccountId)}>
                      Not the same account
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {data.institutions.length === 0 ? (
            <Card>
              <EmptyState icon={Wallet} title="No accounts yet" body="Link an institution with Plaid, add a manual account, or import a file." action={<Button variant="primary" onClick={() => setFormOpen(true)}>Add a manual account</Button>} />
            </Card>
          ) : (
            data.institutions.map((institution) => (
              <InstitutionCard
                key={`${institution.id ?? 'manual'}-${institution.name}`}
                institution={institution}
                plaidReady={plaidReady}
                onOpen={(a) => setSheetId(a.id)}
                onBalance={(a) => setBalanceFor(a)}
                onRelink={(id) => void link.start(id === '' ? null : id)}
              />
            ))
          )}
          {data.retired.length > 0 ? (
            <Card>
              <CardHeader title="Retired" description="Kept for history; not counted anywhere." />
              <CardBody>
                <ul>
                  {data.retired.map((a) => (
                    <AccountRow key={a.id} account={a} onOpen={() => setSheetId(a.id)} onBalance={() => setBalanceFor(a)} />
                  ))}
                </ul>
              </CardBody>
            </Card>
          ) : null}
        </div>
      )}
      <AccountSheet
        accountId={sheetId}
        onClose={() => {
          setSheetId(null);
          if (params.get('account')) setParams({}, { replace: true });
        }}
        onEdit={(a) => {
          setEditing(a);
          setFormOpen(true);
        }}
        onBalance={(a) => setBalanceFor(a)}
      />
      <AccountForm
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open && params.get('new')) setParams({}, { replace: true });
        }}
        account={editing}
      />
      {balanceFor ? <BalanceForm key={balanceFor.id} account={balanceFor} open onOpenChange={(open) => !open && setBalanceFor(null)} /> : null}
    </>
  );
}
