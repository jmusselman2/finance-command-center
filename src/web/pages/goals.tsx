import { Plus, Target, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { formatLongDate, formatShortDate } from '@shared/dates/calendar';
import { formatMoney, tryParseMoney } from '@shared/money/cents';
import { zGoalInput, type GoalDto, type GoalInput } from '@shared/schemas/api';
import { FigureValue, Money } from '../components/money';
import { Caption, PageHeader, StatRow } from '../components/page';
import { EmptyState, ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { ProgressBar } from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import { Field, Input, Textarea } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { api, send, useAction, useApi, useMeta } from '../lib/api';
import { useToast } from '../lib/toast';

const STATUS = {
  on_track: { label: 'On track', tone: 'positive' },
  behind: { label: 'Behind', tone: 'warning' },
  complete: { label: 'Complete', tone: 'positive' },
  needs_target: { label: 'Needs a target', tone: 'neutral' },
  assumed: { label: 'Assumed, not verified', tone: 'warning' },
  unknown: { label: 'Unknown', tone: 'neutral' },
} as const;

function GoalForm({ open, onOpenChange, goal }: { open: boolean; onOpenChange: (open: boolean) => void; goal: GoalDto | null }) {
  const { notify } = useToast();
  const form = useForm<z.input<typeof zGoalInput>, unknown, GoalInput>({
    resolver: zodResolver(zGoalInput),
    values: goal
      ? { name: goal.name, kind: goal.kind === 'emergency_reserve' ? 'savings' : goal.kind, target: goal.target.cents === null ? '' : formatMoney(goal.target.cents).replace(/[$,]/gu, ''), targetDate: goal.targetDate ?? '', linkedAccountIds: [], notes: goal.notes ?? '' }
      : { name: '', kind: 'savings', target: '', targetDate: '', linkedAccountIds: [], notes: '' },
  });
  const save = useAction((input: GoalInput) => (goal ? send(`/api/goals/${goal.id}`, 'PUT', input) : send('/api/goals', 'POST', input)), {
    onSuccess: () => {
      notify('success', goal ? 'Goal updated.' : 'Goal added.');
      onOpenChange(false);
    },
    onError: (e) => notify('error', e.message),
  });
  const targetError = form.watch('target') !== '' && tryParseMoney(form.watch('target')) === null ? 'Enter an amount like 5,000.00' : undefined;
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={goal ? 'Edit goal' : 'New goal'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="goal-form" loading={save.isPending}>
            {goal ? 'Save' : 'Add goal'}
          </Button>
        </>
      }
    >
      <form id="goal-form" className="flex flex-col gap-4" onSubmit={form.handleSubmit((values) => (targetError ? undefined : save.mutate(values)))}>
        <Field label="Name" htmlFor="goal-name" error={form.formState.errors.name?.message}>
          <Input id="goal-name" {...form.register('name')} autoFocus />
        </Field>
        {goal ? null : (
          <Field label="Kind" htmlFor="goal-kind">
            <Select id="goal-kind" value={form.watch('kind')} onValueChange={(v) => form.setValue('kind', v as GoalInput['kind'])} options={[{ value: 'savings', label: 'Savings' }, { value: 'sinking_fund', label: 'Planned expense' }, { value: 'debt_payoff', label: 'Pay off a debt' }]} />
          </Field>
        )}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Target amount" htmlFor="goal-target" error={targetError} hint="Leave blank if not decided yet">
            <Input id="goal-target" inputMode="decimal" {...form.register('target')} className="tabular" />
          </Field>
          <Field label="Target date" htmlFor="goal-date" error={form.formState.errors.targetDate?.message}>
            <Input id="goal-date" type="date" {...form.register('targetDate')} />
          </Field>
        </div>
        <Field label="Notes" htmlFor="goal-notes">
          <Textarea id="goal-notes" {...form.register('notes')} />
        </Field>
      </form>
    </Dialog>
  );
}

function ContributionForm({ goal, onDone }: { goal: GoalDto; onDone: () => void }) {
  const meta = useMeta();
  const { notify } = useToast();
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(meta.data?.today ?? '');
  const add = useAction(() => send(`/api/goals/${goal.id}/contributions`, 'POST', { date, amount, note: '' }), {
    onSuccess: () => {
      notify('success', 'Contribution recorded.');
      setAmount('');
      onDone();
    },
    onError: (e) => notify('error', e.message),
  });
  const invalid = amount !== '' && tryParseMoney(amount) === null;
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (!invalid && amount !== '') add.mutate(undefined);
      }}
    >
      <Field label="Amount" htmlFor={`c-amt-${goal.id}`} error={invalid ? 'Enter an amount' : undefined}>
        <Input id={`c-amt-${goal.id}`} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" className="w-32 text-right tabular" />
      </Field>
      <Field label="Date" htmlFor={`c-date-${goal.id}`}>
        <Input id={`c-date-${goal.id}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-40" />
      </Field>
      <Button type="submit" variant="primary" loading={add.isPending} disabled={amount === '' || invalid}>
        Add
      </Button>
    </form>
  );
}

function GoalCard({ goal, onEdit }: { goal: GoalDto; onEdit: () => void }) {
  const status = STATUS[goal.status];
  const [contributing, setContributing] = useState(false);
  const { notify } = useToast();
  const remove = useAction(() => send(`/api/goals/${goal.id}`, 'DELETE'), { onSuccess: () => notify('success', 'Goal deleted.') });
  return (
    <Card className="flex flex-col p-6">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-emph font-semibold text-fg">{goal.name}</h2>
          <p className="text-caption text-fg-3">{goal.targetDate ? `By ${formatLongDate(goal.targetDate)}` : 'No deadline'}{goal.links.length > 0 ? ` · ${goal.links.join(', ')}` : ''}</p>
        </div>
        <Badge tone={status.tone}>{status.label}</Badge>
      </div>
      <div className="mt-4 flex items-baseline justify-between gap-2">
        <FigureValue figure={goal.current} className="text-section font-semibold" />
        <span className="text-body text-fg-2">
          {goal.kind === 'debt_payoff' ? 'left to pay' : <>of <FigureValue figure={goal.target} badge="none" /></>}
        </span>
      </div>
      {goal.progressBps === null ? null : <ProgressBar className="mt-3" valueBps={goal.progressBps} label={`${goal.name} progress`} tone={goal.status === 'behind' ? 'warning' : 'accent'} />}
      <p className="mt-2 text-body text-fg-2">{goal.statusDetail}</p>
      <dl className="mt-4 flex flex-col">
        {goal.requiredMonthly !== null ? <StatRow label="Needed per month" value={<Money cents={goal.requiredMonthly} tone="plain" />} /> : null}
        {goal.currentPace !== null ? <StatRow label={goal.kind === 'debt_payoff' ? 'Recent paydown per month' : goal.kind === 'sinking_fund' ? 'Planned per month' : 'Current pace per month'} value={<Money cents={goal.currentPace} tone="plain" />} /> : null}
        {goal.projectedCompletion ? <StatRow label={goal.kind === 'sinking_fund' ? 'Due' : 'Projected completion'} value={<span className="tabular">{goal.projectedCompletion}</span>} /> : null}
        {goal.strongTarget !== null ? <StatRow label="Strong (4 months)" value={<Money cents={goal.strongTarget} tone="plain" />} /> : null}
      </dl>
      {goal.notes ? <Caption className="mt-2">{goal.notes}</Caption> : null}
      {goal.contributions.length > 0 ? (
        <ul className="mt-4 flex flex-col gap-1 border-t border-border pt-3">
          {goal.contributions.slice(0, 3).map((c) => (
            <li key={c.id} className="flex justify-between text-caption text-fg-2">
              <span>{formatShortDate(c.date)}</span>
              <Money cents={c.amount} tone="plain" />
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto flex flex-wrap justify-end gap-2 pt-4">
        {goal.kind === 'savings' || goal.kind === 'sinking_fund' ? (
          <Button size="sm" variant="ghost" onClick={() => setContributing((c) => !c)}>
            Record contribution
          </Button>
        ) : null}
        {goal.kind !== 'emergency_reserve' ? (
          <Button size="sm" onClick={onEdit}>
            Edit
          </Button>
        ) : null}
        {goal.kind !== 'emergency_reserve' ? (
          <Button size="icon-sm" variant="ghost" aria-label={`Delete ${goal.name}`} onClick={() => window.confirm(`Delete “${goal.name}”? This cannot be undone.`) && remove.mutate(undefined)}>
            <Trash2 aria-hidden />
          </Button>
        ) : null}
      </div>
      {contributing ? (
        <div className="mt-4 border-t border-border pt-4">
          <ContributionForm goal={goal} onDone={() => setContributing(false)} />
        </div>
      ) : null}
    </Card>
  );
}

export function GoalsPage() {
  const query = useApi(['goals'], api.goals);
  const [editing, setEditing] = useState<GoalDto | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const data = query.data;
  return (
    <>
      <PageHeader
        title="Goals"
        description="Required monthly amount, status and projected completion at your current pace."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus aria-hidden />
            New goal
          </Button>
        }
      />
      {query.isPending ? (
        <PageSkeleton panels={2} />
      ) : query.isError || !data ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : (
        <div className="flex flex-col gap-6">
          {data.goals.length === 0 ? (
            <Card>
              <EmptyState icon={Target} title="No goals yet" body="Add an emergency reserve, a payoff deadline or a planned expense." action={<Button variant="primary" onClick={() => setFormOpen(true)}>New goal</Button>} />
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.goals.map((goal) => (
                <GoalCard
                  key={goal.id}
                  goal={goal}
                  onEdit={() => {
                    setEditing(goal);
                    setFormOpen(true);
                  }}
                />
              ))}
            </div>
          )}
          <Card>
            <CardHeader title="Essential monthly expenses" description="Used for the emergency reserve target and Safe to spend." actions={<FigureValue figure={data.essentialMonthly} className="text-emph font-semibold" />} />
            <CardBody>
              <dl className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
                {data.essentialBreakdown.map((line) => (
                  <StatRow key={line.label} label={line.label} hint={line.basis} value={<Money cents={line.amount} tone="plain" />} />
                ))}
              </dl>
            </CardBody>
          </Card>
        </div>
      )}
      <GoalForm open={formOpen} onOpenChange={setFormOpen} goal={editing} />
    </>
  );
}
