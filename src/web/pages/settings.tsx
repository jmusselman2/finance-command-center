import { Database, Download, Plus, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { cents, centsToDecimalString, parseMoney, tryParseMoney, type Cents } from '@shared/money/cents';
import { basisPointsToPercent, percentToBasisPointsNumber } from '@shared/money/rates';
import { zHouseholdConfig } from '@shared/schemas/household';
import type { AppSettings, Category, CategoryInput } from '@shared/schemas/api';
import { categoryColor, CategoryChip, CategoryIcon, ICON_NAMES, useCategoryLookup } from '../components/category';
import { PageHeader } from '../components/page';
import { ErrorState, PageSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { SegmentedControl, SwitchRow } from '../components/ui/controls';
import { Dialog } from '../components/ui/dialog';
import { Field, Input, Textarea } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { api, send, useAction, useApi, useMeta } from '../lib/api';
import { categoryOptions } from '../lib/categoryOptions';
import { cn } from '../lib/cn';
import { useTheme, type ThemePreference } from '../lib/theme';
import { useToast } from '../lib/toast';

function NumberField({ id, label, value, onChange, suffix, hint, min, max }: { id: string; label: string; value: number; onChange: (v: number) => void; suffix?: string; hint?: string; min: number; max: number }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const n = Number(text);
  const invalid = !/^\d+(\.\d)?$/u.test(text) || n < min || n > max;
  return (
    <Field label={label} htmlFor={id} {...(invalid ? { error: `Enter ${min}–${max}` } : hint ? { hint } : {})}>
      <div className="flex items-center gap-2">
        <Input
          id={id}
          value={text}
          inputMode="decimal"
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (/^\d+(\.\d)?$/u.test(e.target.value) && v >= min && v <= max) onChange(v);
          }}
          aria-invalid={invalid}
          className="w-24 text-right tabular"
        />
        {suffix ? <span className="text-body text-fg-2">{suffix}</span> : null}
      </div>
    </Field>
  );
}

function MoneyField({ id, label, value, onChange }: { id: string; label: string; value: Cents; onChange: (v: Cents) => void }) {
  const [text, setText] = useState(centsToDecimalString(value));
  useEffect(() => setText(centsToDecimalString(value)), [value]);
  const parsed = tryParseMoney(text);
  const invalid = parsed === null || parsed < parseMoney('10');
  return (
    <Field label={label} htmlFor={id} {...(invalid ? { error: 'Enter at least $10.00' } : {})}>
      <Input
        id={id}
        value={text}
        inputMode="decimal"
        onChange={(e) => {
          setText(e.target.value);
          const next = tryParseMoney(e.target.value);
          if (next !== null && next >= parseMoney('10')) onChange(next);
        }}
        aria-invalid={invalid}
        className="w-32 text-right tabular"
      />
    </Field>
  );
}

function PreferencesCard({ settings }: { settings: AppSettings }) {
  const { notify } = useToast();
  const [draft, setDraft] = useState(settings);
  useEffect(() => setDraft(settings), [settings]);
  const save = useAction(() => send('/api/settings', 'PUT', draft), { onSuccess: () => notify('success', 'Settings saved.'), onError: (e) => notify('error', e.message) });
  const dirty = JSON.stringify(draft) !== JSON.stringify(settings);
  const set = <K extends keyof AppSettings>(key: K, value: AppSettings[K]) => setDraft((d) => ({ ...d, [key]: value }));
  return (
    <Card>
      <CardHeader title="Thresholds" description="When values count as stale, what reaches Needs attention, and when the weekly review gets a detailed variant." />
      <CardBody>
        <form
          className="flex flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            save.mutate(undefined);
          }}
        >
          <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <legend className="mb-4 text-body font-semibold text-fg">Staleness</legend>
            <NumberField id="st-linked" label="Linked balances" suffix="days" min={1} max={60} value={draft.staleness.linkedBalanceDays} onChange={(v) => set('staleness', { ...draft.staleness, linkedBalanceDays: Math.round(v) })} />
            <NumberField id="st-manual" label="Manual balances" suffix="days" min={1} max={365} value={draft.staleness.manualBalanceDays} onChange={(v) => set('staleness', { ...draft.staleness, manualBalanceDays: Math.round(v) })} />
            <NumberField id="st-terms" label="Manual terms" suffix="days" min={1} max={730} value={draft.staleness.manualTermDays} onChange={(v) => set('staleness', { ...draft.staleness, manualTermDays: Math.round(v) })} />
          </fieldset>
          <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <legend className="mb-4 text-body font-semibold text-fg">Needs attention</legend>
            <NumberField id="at-budget" label="Budget warning at" suffix="% used" min={50} max={100} value={basisPointsToPercent(draft.attention.budgetWarnBps)} onChange={(v) => set('attention', { ...draft.attention, budgetWarnBps: percentToBasisPointsNumber(v) })} />
            <NumberField id="at-days" label="…with more than" suffix="days left" min={0} max={28} value={draft.attention.budgetMinDaysLeft} onChange={(v) => set('attention', { ...draft.attention, budgetMinDaysLeft: Math.round(v) })} />
            <NumberField id="at-unusual" label="Unusual charge at" suffix="× merchant median" min={1.5} max={10} value={draft.attention.unusualMultipleTenths / 10} onChange={(v) => set('attention', { ...draft.attention, unusualMultipleTenths: Math.round(v * 10) })} />
          </fieldset>
          <fieldset className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <legend className="mb-4 text-body font-semibold text-fg">Weekly review</legend>
            <Field label="Week starts on" htmlFor="rv-start">
              <Select id="rv-start" value={String(draft.review.weekStartDay)} onValueChange={(v) => set('review', { ...draft.review, weekStartDay: Number(v) })} options={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => ({ value: String(i), label: d }))} />
            </Field>
            <NumberField id="rv-spend" label="Detailed if spending differs by" suffix="%" min={5} max={200} value={basisPointsToPercent(draft.review.detailedSpendingChangeBps)} onChange={(v) => set('review', { ...draft.review, detailedSpendingChangeBps: percentToBasisPointsNumber(v) })} />
            <MoneyField id="rv-balance" label="…or any balance moves by" value={cents(draft.review.detailedBalanceChangeCents)} onChange={(v) => set('review', { ...draft.review, detailedBalanceChangeCents: v })} />
            <MoneyField id="rv-debt" label="…or debt moves by" value={cents(draft.review.detailedDebtChangeCents)} onChange={(v) => set('review', { ...draft.review, detailedDebtChangeCents: v })} />
          </fieldset>
          <SwitchRow
            id="sts-emergency"
            label="Show the emergency reserve gap next to Safe to spend"
            description="How far your dedicated reserve accounts are from the target. It is shown separately and never subtracted."
            checked={draft.safeToSpend.includeEmergencyReserve}
            onCheckedChange={(v) => set('safeToSpend', { includeEmergencyReserve: v })}
          />
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={!dirty} onClick={() => setDraft(settings)}>
              Discard
            </Button>
            <Button type="submit" variant="primary" disabled={!dirty} loading={save.isPending}>
              Save thresholds
            </Button>
          </div>
        </form>
      </CardBody>
    </Card>
  );
}

function CategoryDialog({ category, open, onOpenChange }: { category: Category | null; open: boolean; onOpenChange: (o: boolean) => void }) {
  const { notify } = useToast();
  const [draft, setDraft] = useState<CategoryInput>({ name: '', groupName: '', treatment: 'expense', colorIndex: 0, icon: 'tag', isEssential: false });
  useEffect(() => {
    setDraft(category ? { name: category.name, groupName: category.groupName, treatment: category.treatment, colorIndex: category.colorIndex, icon: category.icon, isEssential: category.isEssential } : { name: '', groupName: '', treatment: 'expense', colorIndex: 0, icon: 'tag', isEssential: false });
  }, [category, open]);
  const save = useAction(() => (category ? send(`/api/categories/${category.id}`, 'PUT', draft) : send('/api/categories', 'POST', draft)), {
    onSuccess: () => {
      notify('success', 'Category saved.');
      onOpenChange(false);
    },
    onError: (e) => notify('error', e.message),
  });
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={category ? 'Edit category' : 'New category'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button variant="primary" type="submit" form="category-form" loading={save.isPending} disabled={draft.name.trim() === '' || draft.groupName.trim() === ''}>
            Save
          </Button>
        </>
      }
    >
      <form
        id="category-form"
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate(undefined);
        }}
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="cat-name">
            <Input id="cat-name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} autoFocus />
          </Field>
          <Field label="Group" htmlFor="cat-group">
            <Input id="cat-group" value={draft.groupName} onChange={(e) => setDraft({ ...draft, groupName: e.target.value })} />
          </Field>
        </div>
        <Field label="Counts as" htmlFor="cat-treatment">
          <Select id="cat-treatment" value={draft.treatment} onValueChange={(v) => setDraft({ ...draft, treatment: v as CategoryInput['treatment'] })} options={[{ value: 'expense', label: 'Spending' }, { value: 'income', label: 'Income' }, { value: 'transfer', label: 'Transfer (neither)' }]} disabled={category?.isSystem === true} />
        </Field>
        <div>
          <p className="mb-2 text-body font-medium text-fg">Color</p>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Category color">
            {Array.from({ length: 14 }, (_, i) => (
              <button key={i} type="button" role="radio" aria-checked={draft.colorIndex === i} aria-label={`Color ${i + 1}`} onClick={() => setDraft({ ...draft, colorIndex: i })} className={cn('size-6 rounded-full border-2 transition-ui', draft.colorIndex === i ? 'border-fg' : 'border-transparent')} style={{ backgroundColor: `var(--cat-${i})` }} />
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-body font-medium text-fg">Icon</p>
          <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Category icon">
            {ICON_NAMES.map((icon) => (
              <button key={icon} type="button" role="radio" aria-checked={draft.icon === icon} aria-label={icon} onClick={() => setDraft({ ...draft, icon })} className={cn('flex size-8 items-center justify-center rounded-md border transition-ui', draft.icon === icon ? 'border-accent bg-accent-soft text-accent' : 'border-border text-fg-2 hover:bg-hover')}>
                <CategoryIcon icon={icon} />
              </button>
            ))}
          </div>
        </div>
        <SwitchRow id="cat-essential" label="Essential" description="Counts toward essential monthly expenses (emergency reserve)." checked={draft.isEssential} onCheckedChange={(v) => setDraft({ ...draft, isEssential: v })} />
      </form>
    </Dialog>
  );
}

function CategoriesCard() {
  const { list } = useCategoryLookup();
  const [editing, setEditing] = useState<Category | null>(null);
  const [open, setOpen] = useState(false);
  const archive = useAction((input: { id: string; archived: boolean }) => send(`/api/categories/${input.id}/archive`, 'POST', { archived: input.archived }));
  return (
    <Card>
      <CardHeader
        title="Categories"
        description="Each category keeps one color everywhere: chips, charts and legends."
        actions={
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setOpen(true);
            }}
          >
            <Plus aria-hidden />
            Category
          </Button>
        }
      />
      <CardBody>
        <ul className="grid grid-cols-1 gap-x-8 md:grid-cols-2">
          {list.map((category) => (
            <li key={category.id} className={cn('flex items-center justify-between gap-3 border-t border-border py-2', category.archived && 'opacity-60')}>
              <span className="flex min-w-0 items-center gap-2">
                <CategoryChip categoryId={category.id} />
                <span className="truncate text-caption text-fg-3">
                  {category.groupName}
                  {category.isEssential ? ' · essential' : ''}
                  {category.treatment !== 'expense' ? ` · ${category.treatment}` : ''}
                </span>
              </span>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditing(category);
                    setOpen(true);
                  }}
                >
                  Edit
                </Button>
                {category.isSystem ? null : (
                  <Button size="sm" variant="ghost" onClick={() => archive.mutate({ id: category.id, archived: !category.archived })}>
                    {category.archived ? 'Restore' : 'Archive'}
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      </CardBody>
      <CategoryDialog category={editing} open={open} onOpenChange={setOpen} />
    </Card>
  );
}

function RulesCard() {
  const rules = useApi(['rules'], api.rules);
  const { list, get } = useCategoryLookup();
  const { notify } = useToast();
  const [pattern, setPattern] = useState('');
  const [matchType, setMatchType] = useState<'contains' | 'equals'>('contains');
  const [categoryId, setCategoryId] = useState<string | undefined>(undefined);
  const add = useAction(() => send('/api/rules', 'POST', { pattern, matchType, categoryId, applyToExisting: true }), {
    onSuccess: (r) => {
      notify('success', `Rule added. ${(r as { applied: number }).applied} transaction(s) updated.`);
      setPattern('');
    },
    onError: (e) => notify('error', e.message),
  });
  const remove = useAction((id: string) => send(`/api/rules/${id}`, 'DELETE'));
  return (
    <Card>
      <CardHeader title="Merchant rules" description="“Always categorize X as Y.” Rules run on every sync and import and never override a category you set by hand." />
      <CardBody className="flex flex-col gap-4">
        <form
          className="grid grid-cols-1 items-end gap-3 md:grid-cols-[140px_1fr_220px_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (pattern.trim().length >= 2 && categoryId) add.mutate(undefined);
          }}
        >
          <Field label="Match" htmlFor="rule-type">
            <Select id="rule-type" value={matchType} onValueChange={(v) => setMatchType(v as 'contains' | 'equals')} options={[{ value: 'contains', label: 'Contains' }, { value: 'equals', label: 'Is exactly' }]} />
          </Field>
          <Field label="Merchant text" htmlFor="rule-pattern">
            <Input id="rule-pattern" value={pattern} onChange={(e) => setPattern(e.target.value)} placeholder="e.g. Costco" />
          </Field>
          <Field label="Category" htmlFor="rule-category">
            <Select id="rule-category" value={categoryId} onValueChange={setCategoryId} options={categoryOptions(list)} placeholder="Choose" />
          </Field>
          <Button type="submit" variant="primary" disabled={pattern.trim().length < 2 || !categoryId} loading={add.isPending}>
            Add rule
          </Button>
        </form>
        {(rules.data ?? []).length === 0 ? (
          <p className="text-body text-fg-2">No rules yet. You can also create one from any transaction.</p>
        ) : (
          <ul>
            {(rules.data ?? []).map((rule) => (
              <li key={rule.id} className="flex items-center justify-between gap-3 border-t border-border py-2 text-body first:border-t-0">
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="text-fg-2">{rule.matchType === 'contains' ? 'Contains' : 'Is'}</span>
                  <span className="font-medium text-fg">“{rule.pattern}”</span>
                  <span className="text-fg-3">→</span>
                  <span style={{ color: categoryColor(get(rule.categoryId)) }}>{get(rule.categoryId)?.name ?? rule.categoryId}</span>
                </span>
                <Button size="icon-sm" variant="ghost" aria-label={`Delete rule ${rule.pattern}`} onClick={() => remove.mutate(rule.id)}>
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}

function HouseholdCard() {
  const household = useApi(['household'], api.household);
  const meta = useMeta();
  const { notify } = useToast();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (household.data) setText(JSON.stringify(household.data.config, null, 2));
  }, [household.data]);
  const save = useAction((config: unknown) => send('/api/household', 'PUT', config), { onSuccess: () => notify('success', 'Household configuration saved.'), onError: (e) => setError(e.message) });
  const reload = useAction(() => send('/api/household/reload', 'POST'), { onSuccess: () => notify('success', 'Reloaded from config/household.local.json.'), onError: (e) => notify('error', e.message) });
  const validate = (): unknown => {
    try {
      const parsed: unknown = JSON.parse(text);
      const result = zHouseholdConfig.safeParse(parsed);
      if (!result.success) {
        setError(result.error.issues.slice(0, 4).map((i) => `${i.path.join('.')}: ${i.message}`).join(' · '));
        return null;
      }
      setError(null);
      return parsed;
    } catch (e) {
      setError(e instanceof Error ? `Not valid JSON: ${e.message}` : 'Not valid JSON.');
      return null;
    }
  };
  return (
    <Card>
      <CardHeader
        title="Household configuration"
        description={
          <span>
            Accounts (last 4 only), paycheck split, debts and terms, commitments, giving, goals. Loaded from{' '}
            <code className="font-mono text-caption">{household.data?.source === 'local' ? 'config/household.local.json' : 'config/household.example.json'}</code>
            {meta.data?.demoData ? ' (demo uses the example with fake values)' : ''}. Amounts are integer cents; rates are basis points.
          </span>
        }
        actions={
          <Button size="sm" variant="ghost" onClick={() => reload.mutate(undefined)} disabled={meta.data?.demoData === true}>
            Reload from file
          </Button>
        }
      />
      <CardBody className="flex flex-col gap-3">
        {household.isError ? <ErrorState error={household.error} onRetry={() => void household.refetch()} /> : null}
        <label htmlFor="household-json" className="sr-only">
          Household configuration JSON
        </label>
        <Textarea id="household-json" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} className="h-[360px] font-mono text-caption leading-5" aria-invalid={error !== null} />
        {error ? (
          <p className="text-body text-negative" role="alert">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button onClick={() => (validate() ? notify('success', 'Configuration is valid.') : undefined)}>Validate</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              const config = validate();
              if (config) save.mutate(config);
            }}
          >
            Save configuration
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function DataCard() {
  const meta = useMeta();
  const available = useApi(['demo-available'], api.demoAvailable);
  const { notify } = useToast();
  const clear = useAction(() => send('/api/demo/clear', 'POST'), { onSuccess: () => notify('success', 'Demo data cleared. Your household configuration is loaded; link accounts or enter balances next.') });
  const load = useAction(() => send('/api/demo/load', 'POST'), { onSuccess: () => notify('success', 'Demo data loaded.'), onError: (e) => notify('error', e.message) });
  const [restoring, setRestoring] = useState(false);
  const restore = async (file: File | undefined) => {
    if (!file) return;
    if (!window.confirm(`Replace ALL current data with ${file.name}? A safety copy of the current database is kept next to it.`)) return;
    setRestoring(true);
    try {
      const response = await fetch('/api/restore', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: await file.arrayBuffer() });
      const body = (await response.json()) as { error?: string; warning?: string };
      if (!response.ok) throw new Error(body.error ?? 'Restore failed.');
      // A warning stays on screen until the reload, with time to read it.
      const reloadInMs = body.warning ? 8000 : 800;
      notify('success', body.warning ? `${body.warning} Reloading…` : 'Backup restored. Reloading…', body.warning ? reloadInMs : undefined);
      window.setTimeout(() => window.location.reload(), reloadInMs);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Restore failed.');
    } finally {
      setRestoring(false);
    }
  };
  return (
    <Card>
      <CardHeader title="Data" description="Everything stays on this computer. Exports never include Plaid access tokens." />
      <CardBody className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="flex items-center gap-2 text-body font-medium text-fg">
              Demo data {meta.data?.demoData ? <Badge tone="info">On</Badge> : <Badge tone="neutral">Off</Badge>}
            </p>
            <p className="text-caption text-fg-3">Synthetic accounts with fake names, last 4s and amounts, safe for screenshots.</p>
          </div>
          {meta.data?.demoData ? (
            <Button variant="danger" loading={clear.isPending} onClick={() => window.confirm('Clear all demo data? Your household configuration will be set up in its place.') && clear.mutate(undefined)}>
              Clear demo data
            </Button>
          ) : (
            <Button loading={load.isPending} disabled={available.data?.available !== true} onClick={() => window.confirm('Replace your manual setup with demo data?') && load.mutate(undefined)}>
              Load demo data
            </Button>
          )}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          <Button asChild>
            <a href="/api/export/json" download>
              <Download aria-hidden />
              Export JSON
            </a>
          </Button>
          <Button asChild>
            <a href="/api/export/transactions.csv" download>
              <Download aria-hidden />
              Transactions CSV
            </a>
          </Button>
          <Button asChild>
            <a href="/api/export/accounts.csv" download>
              <Download aria-hidden />
              Accounts CSV
            </a>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <Button asChild variant="primary">
            <a href="/api/backup" download>
              <Database aria-hidden />
              Download SQLite backup
            </a>
          </Button>
          <label className={cn('inline-flex h-9 cursor-pointer items-center gap-2 rounded-md border border-border bg-surface px-4 text-body font-medium text-fg transition-ui hover:bg-hover', restoring && 'opacity-50')}>
            <Upload className="size-4" aria-hidden />
            Restore from backup…
            <input type="file" accept=".sqlite,.db,application/octet-stream" className="sr-only" onChange={(e) => void restore(e.target.files?.[0])} disabled={restoring} />
          </label>
        </div>
      </CardBody>
    </Card>
  );
}

export function SettingsPage() {
  const settings = useApi(['settings'], api.settings);
  const { preference, setPreference } = useTheme();
  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex flex-col gap-6">
        <Card>
          <CardHeader title="Appearance" />
          <CardBody className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="text-body font-medium text-fg">Theme</p>
              <p className="text-caption text-fg-3">System follows Windows’ light/dark setting.</p>
            </div>
            <SegmentedControl<ThemePreference>
              ariaLabel="Theme"
              value={preference}
              onValueChange={setPreference}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          </CardBody>
        </Card>
        {settings.isPending ? <PageSkeleton panels={1} /> : settings.isError || !settings.data ? <Card><ErrorState error={settings.error} onRetry={() => void settings.refetch()} /></Card> : <PreferencesCard settings={settings.data} />}
        <CategoriesCard />
        <RulesCard />
        <HouseholdCard />
        <DataCard />
      </div>
    </>
  );
}
