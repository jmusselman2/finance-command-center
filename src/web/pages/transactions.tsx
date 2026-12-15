import { useVirtualizer } from '@tanstack/react-virtual';
import { createColumnHelper, rowSelectionFeature, tableFeatures, useTable, type RowSelectionState } from '@tanstack/react-table';
import { ArrowLeftRight, Bookmark, Clock, Filter, Receipt, Scissors, Search, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatShortDate } from '@shared/dates/calendar';
import { absCents, cents, centsToDecimalString, formatMoney, subCents, sumCents, tryParseMoney, type Cents } from '@shared/money/cents';
import { zTransactionFilters, type TransactionFilters, type TransactionRow } from '@shared/schemas/api';
import { CategoryChip, useCategoryLookup } from '../components/category';
import { Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState, TableSkeleton } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { Checkbox, Switch } from '../components/ui/controls';
import { Sheet } from '../components/ui/dialog';
import { DropdownContent, DropdownItem, DropdownMenu, DropdownSeparator, DropdownTrigger } from '../components/ui/dropdown';
import { Field, Input, Textarea } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { Tooltip } from '../components/ui/tooltip';
import { api, send, useAction, useApi } from '../lib/api';
import { categoryOptions } from '../lib/categoryOptions';
import { cn } from '../lib/cn';
import { useToast } from '../lib/toast';

const DEFAULT_FILTERS: TransactionFilters = zTransactionFilters.parse({});
const features = tableFeatures({ rowSelectionFeature });
const helper = createColumnHelper<typeof features, TransactionRow>();
const columns = helper.columns([helper.accessor('id', { header: 'id' })]);
const GRID = 'grid-cols-[40px_96px_minmax(220px,1fr)_200px_minmax(140px,220px)_128px]';
const GRID_MD = 'md:grid-cols-[40px_96px_minmax(220px,1fr)_200px_minmax(140px,220px)_128px]';

function filtersFromParams(params: URLSearchParams): TransactionFilters {
  return {
    ...DEFAULT_FILTERS,
    uncategorizedOnly: params.get('uncategorized') === '1',
    categoryIds: params.get('category') ? [params.get('category') ?? ''] : [],
    accountIds: params.get('account') ? [params.get('account') ?? ''] : [],
    from: (params.get('from') as TransactionFilters['from']) ?? null,
    to: (params.get('to') as TransactionFilters['to']) ?? null,
    search: params.get('q') ?? '',
    irregularReviewOnly: params.get('irregular-review') === '1',
  };
}

function RowBadges({ row }: { row: TransactionRow }) {
  return (
    <>
      {row.pending ? (
        <Badge tone="outline">
          <Clock aria-hidden />
          Pending
        </Badge>
      ) : null}
      {row.isSplitParent ? (
        <Badge tone="neutral">
          <Scissors aria-hidden />
          Split
        </Badge>
      ) : null}
      {row.transferMatchId ? (
        <Badge tone="info">
          <ArrowLeftRight aria-hidden />
          Transfer
        </Badge>
      ) : null}
      {row.unusual ? (
        <Badge tone="warning">
          <Sparkles aria-hidden />
          Unusual
        </Badge>
      ) : null}
      {row.irregularReviewPending ? <Badge tone="warning">Irregular · check</Badge> : row.irregular ? <Badge tone="neutral">Irregular</Badge> : null}
    </>
  );
}

export function TransactionsPage() {
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<TransactionFilters>(() => filtersFromParams(params));
  const [searchText, setSearchText] = useState(filters.search);
  const query = useApi(['transactions', filters], () => api.transactions(filters), { placeholderData: (previous) => previous });
  const views = useApi(['views'], api.views);
  const accounts = useApi(['accounts'], api.accounts);
  const { list: categories, get: getCategory } = useCategoryLookup();
  const { notify } = useToast();
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [activeIndex, setActiveIndex] = useState(0);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(params.get('focus'));
  const [showFilters, setShowFilters] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => query.data?.rows ?? [], [query.data]);

  useEffect(() => {
    const handle = window.setTimeout(() => setFilters((f) => (f.search === searchText ? f : { ...f, search: searchText })), 200);
    return () => window.clearTimeout(handle);
  }, [searchText]);

  const table = useTable({
    features,
    columns,
    data: rows,
    getRowId: (row) => row.id,
    enableRowSelection: (row) => !row.original.isSplitParent,
    state: { rowSelection },
    onRowSelectionChange: setRowSelection,
  });
  const selectedIds = Object.keys(rowSelection).filter((id) => rowSelection[id]);

  const virtualizer = useVirtualizer({ count: rows.length, getScrollElement: () => scrollRef.current, estimateSize: () => 48, overscan: 12 });

  const setCategory = useAction((input: { id: string; categoryId: string | null }) => send(`/api/transactions/${input.id}`, 'PATCH', { categoryId: input.categoryId }), {
    onError: (error) => notify('error', error.message),
  });
  const bulk = useAction((input: { ids: string[]; categoryId: string | null }) => send('/api/transactions/bulk-category', 'POST', input), {
    onSuccess: () => {
      setRowSelection({});
      notify('success', 'Categories updated.');
    },
    onError: (error) => notify('error', error.message),
  });
  const match = useAction((ids: string[]) => send('/api/transfers', 'POST', { transactionIds: ids }), {
    onSuccess: () => {
      setRowSelection({});
      notify('success', 'Matched as a transfer. These no longer count as income or spending.');
    },
    onError: (error) => notify('error', error.message),
  });
  const saveView = useAction((name: string) => send('/api/views', 'POST', { name, filters }), { onSuccess: () => notify('success', 'View saved.') });
  const deleteView = useAction((id: string) => send(`/api/views/${id}`, 'DELETE'));

  const moveActive = useCallback(
    (delta: number) => {
      setActiveIndex((index) => {
        const next = Math.max(0, Math.min(rows.length - 1, index + delta));
        virtualizer.scrollToIndex(next, { align: 'auto' });
        return next;
      });
    },
    [rows.length, virtualizer],
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable || target.getAttribute('role') === 'combobox');
      if (event.key === '/' && !typing) {
        event.preventDefault();
        searchRef.current?.focus();
        return;
      }
      if (typing || event.ctrlKey || event.metaKey || event.altKey || document.querySelector('[role="dialog"], [role="listbox"]')) return;
      const active = rows[activeIndex];
      if (event.key === 'j') moveActive(1);
      else if (event.key === 'k') moveActive(-1);
      else if (event.key === 'c' && active && !active.isSplitParent) {
        event.preventDefault();
        setEditingCategoryId(active.id);
      } else if (event.key === 'e' && active) {
        event.preventDefault();
        setDetailId(active.id);
      } else if (event.key === 'x' && active && !active.isSplitParent) {
        setRowSelection((s) => {
          const next = { ...s };
          if (next[active.id]) delete next[active.id];
          else next[active.id] = true;
          return next;
        });
      } else return;
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, activeIndex, moveActive]);

  useEffect(() => {
    const focus = params.get('focus');
    if (focus && rows.length > 0) {
      const index = rows.findIndex((r) => r.id === focus);
      if (index >= 0) {
        setActiveIndex(index);
        virtualizer.scrollToIndex(index, { align: 'center' });
      }
    }
  }, [params, rows, virtualizer]);

  const updateFilters = (patch: Partial<TransactionFilters>) => {
    setFilters((f) => ({ ...f, ...patch }));
    setActiveIndex(0);
    if (params.toString() !== '') setParams({}, { replace: true });
  };
  const activeFilterCount =
    (filters.from ? 1 : 0) +
    (filters.to ? 1 : 0) +
    filters.accountIds.length +
    filters.categoryIds.length +
    (filters.minAmount ? 1 : 0) +
    (filters.maxAmount ? 1 : 0) +
    (filters.uncategorizedOnly ? 1 : 0) +
    (filters.showTransfers ? 0 : 1) +
    (filters.pendingOnly ? 1 : 0) +
    (filters.irregularReviewOnly ? 1 : 0);
  const accountOptions = (accounts.data?.institutions ?? []).flatMap((i) => i.accounts).map((a) => ({ value: a.id, label: `${a.institutionName} ${a.name}${a.mask ? ` ••${a.mask}` : ''}` }));
  const catOptions = categoryOptions(categories);
  const detail = rows.find((r) => r.id === detailId) ?? null;
  const selectedRows = rows.filter((r) => selectedIds.includes(r.id));
  const selectedNet = sumCents(selectedRows.map((r) => r.amountCents));

  return (
    <>
      <PageHeader
        title="Transactions"
        description={
          query.data ? (
            <span>
              {query.data.totalCount.toLocaleString('en-US')} shown · net <Money cents={query.data.netCents} />
              <span className="hidden md:inline"> · <kbd className="text-caption">/</kbd> search, <kbd className="text-caption">j</kbd>/<kbd className="text-caption">k</kbd> move, <kbd className="text-caption">c</kbd> category, <kbd className="text-caption">e</kbd> edit, <kbd className="text-caption">x</kbd> select</span>
            </span>
          ) : (
            ' '
          )
        }
        actions={
          <>
            <DropdownMenu>
              <DropdownTrigger asChild>
                <Button size="sm">
                  <Bookmark aria-hidden />
                  Views
                </Button>
              </DropdownTrigger>
              <DropdownContent>
                {(views.data ?? []).length === 0 ? <p className="px-2 py-2 text-caption text-fg-3">No saved views yet.</p> : null}
                {(views.data ?? []).map((view) => (
                  <DropdownItem key={view.id} onSelect={() => updateFilters(view.filters)}>
                    {view.name}
                  </DropdownItem>
                ))}
                <DropdownSeparator />
                <DropdownItem
                  onSelect={() => {
                    const name = window.prompt('Name this view');
                    if (name?.trim()) saveView.mutate(name.trim());
                  }}
                >
                  Save current filters…
                </DropdownItem>
                {(views.data ?? []).map((view) => (
                  <DropdownItem key={`del-${view.id}`} destructive onSelect={() => deleteView.mutate(view.id)}>
                    Delete “{view.name}”
                  </DropdownItem>
                ))}
              </DropdownContent>
            </DropdownMenu>
          </>
        }
      />
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-4">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-3" aria-hidden />
            <Input ref={searchRef} value={searchText} onChange={(e) => setSearchText(e.target.value)} placeholder="Search merchant, notes, tags or amount" className="pl-8" aria-label="Search transactions" />
          </div>
          <Button size="md" variant={showFilters || activeFilterCount > 0 ? 'secondary' : 'ghost'} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters}>
            <Filter aria-hidden />
            Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
          </Button>
          <div className="flex items-center gap-2">
            <Switch id="uncat" checked={filters.uncategorizedOnly} onCheckedChange={(v) => updateFilters({ uncategorizedOnly: v })} />
            <label htmlFor="uncat" className="text-body text-fg-2">
              Uncategorized
            </label>
          </div>
          {activeFilterCount > 0 || filters.search ? (
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setSearchText('');
                updateFilters(DEFAULT_FILTERS);
              }}
            >
              <X aria-hidden />
              Reset
            </Button>
          ) : null}
        </div>
        {filters.irregularReviewOnly ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
            <p className="text-body text-fg-2">Irregular-income flags to check. Open each one to keep the flag or mark it as regular income.</p>
            <Button variant="ghost" size="md" onClick={() => updateFilters({ irregularReviewOnly: false })}>
              <X aria-hidden />
              Show all
            </Button>
          </div>
        ) : null}
        {showFilters ? (
          <div className="grid grid-cols-1 gap-4 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="From" htmlFor="f-from">
              <Input id="f-from" type="date" value={filters.from ?? ''} onChange={(e) => updateFilters({ from: (e.target.value || null) as TransactionFilters['from'] })} />
            </Field>
            <Field label="To" htmlFor="f-to">
              <Input id="f-to" type="date" value={filters.to ?? ''} onChange={(e) => updateFilters({ to: (e.target.value || null) as TransactionFilters['to'] })} />
            </Field>
            <Field label="Account" htmlFor="f-account">
              <Select id="f-account" value={filters.accountIds[0] ?? '__all'} onValueChange={(v) => updateFilters({ accountIds: v === '__all' ? [] : [v] })} options={[{ value: '__all', label: 'All accounts' }, ...accountOptions]} />
            </Field>
            <Field label="Category" htmlFor="f-category">
              <Select id="f-category" value={filters.categoryIds[0] ?? '__all'} onValueChange={(v) => updateFilters({ categoryIds: v === '__all' ? [] : [v] })} options={categoryOptions(categories, { includeAll: true, includeUncategorized: true })} />
            </Field>
            <Field label="Min amount" htmlFor="f-min" {...(filters.minAmount && tryParseMoney(filters.minAmount) === null ? { error: 'Enter an amount like 25.00' } : {})}>
              <Input id="f-min" inputMode="decimal" value={filters.minAmount} onChange={(e) => updateFilters({ minAmount: e.target.value })} placeholder="0.00" />
            </Field>
            <Field label="Max amount" htmlFor="f-max" {...(filters.maxAmount && tryParseMoney(filters.maxAmount) === null ? { error: 'Enter an amount like 500.00' } : {})}>
              <Input id="f-max" inputMode="decimal" value={filters.maxAmount} onChange={(e) => updateFilters({ maxAmount: e.target.value })} placeholder="Any" />
            </Field>
            <div className="flex items-center gap-2 sm:pt-8">
              <Switch id="f-transfers" checked={filters.showTransfers} onCheckedChange={(v) => updateFilters({ showTransfers: v })} />
              <label htmlFor="f-transfers" className="text-body text-fg-2">
                Show transfers
              </label>
            </div>
            <div className="flex items-center gap-2 sm:pt-8">
              <Switch id="f-pending" checked={filters.pendingOnly} onCheckedChange={(v) => updateFilters({ pendingOnly: v })} />
              <label htmlFor="f-pending" className="text-body text-fg-2">
                Pending only
              </label>
            </div>
          </div>
        ) : null}
        {selectedIds.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border bg-accent-soft px-4 py-2" role="region" aria-label="Bulk actions">
            <span className="text-body font-medium text-fg">
              {selectedIds.length} selected · net <Money cents={selectedNet} />
            </span>
            <div className="w-56">
              <Select value={undefined} placeholder="Set category…" onValueChange={(v) => bulk.mutate({ ids: selectedIds, categoryId: v === 'uncategorized' ? null : v })} options={categoryOptions(categories, { includeUncategorized: true })} ariaLabel="Set category for selected" />
            </div>
            <Tooltip content="Mark as one transfer between your own accounts (one-to-many allowed). The amounts must net to $0.00.">
              <Button size="sm" disabled={selectedIds.length < 2 || selectedNet !== 0} onClick={() => match.mutate(selectedIds)}>
                <ArrowLeftRight aria-hidden />
                Match as transfer
              </Button>
            </Tooltip>
            <Button size="sm" variant="ghost" onClick={() => setRowSelection({})}>
              Clear
            </Button>
          </div>
        ) : null}
        {query.isPending ? (
          <TableSkeleton rows={10} />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState
            icon={Receipt}
            title={activeFilterCount > 0 || filters.search ? 'No transactions match' : 'No transactions yet'}
            body={activeFilterCount > 0 || filters.search ? 'Try removing a filter or searching for something else.' : 'Link an account or import a CSV/OFX file to see transactions here.'}
            action={
              activeFilterCount > 0 || filters.search ? (
                <Button
                  onClick={() => {
                    setSearchText('');
                    updateFilters(DEFAULT_FILTERS);
                  }}
                >
                  Clear filters
                </Button>
              ) : (
                <Button asChild variant="primary">
                  <a href="/accounts">Link an account</a>
                </Button>
              )
            }
          />
        ) : (
          <div role="table" aria-label="Transactions" aria-rowcount={rows.length}>
            <div role="rowgroup" className="hidden md:block">
              <div role="row" className={cn('grid items-center gap-3 border-b border-border px-4 py-2 text-caption font-medium text-fg-3', GRID)}>
                <div role="columnheader">
                  <Checkbox
                    checked={table.getIsAllRowsSelected() ? true : selectedIds.length > 0 ? 'indeterminate' : false}
                    onCheckedChange={(v) => table.toggleAllRowsSelected(v)}
                    ariaLabel="Select all shown transactions"
                  />
                </div>
                <div role="columnheader">Date</div>
                <div role="columnheader">Merchant</div>
                <div role="columnheader">Category</div>
                <div role="columnheader">Account</div>
                <div role="columnheader" className="text-right">
                  Amount
                </div>
              </div>
            </div>
            <div ref={scrollRef} role="rowgroup" className="h-[calc(100vh-300px)] min-h-[360px] overflow-y-auto">
              <div style={{ height: virtualizer.getTotalSize(), position: 'relative' }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const row = rows[item.index];
                  const tableRow = row ? table.getRowModel().rowsById[row.id] : undefined;
                  if (!row) return null;
                  const isActive = item.index === activeIndex;
                  const isChild = row.parentId !== null;
                  const category = getCategory(row.categoryId);
                  return (
                    <div
                      key={row.id}
                      role="row"
                      aria-selected={rowSelection[row.id] === true}
                      data-index={item.index}
                      onClick={() => setActiveIndex(item.index)}
                      onDoubleClick={() => setDetailId(row.id)}
                      className={cn(
                        'absolute inset-x-0 border-b border-border px-4 transition-ui',
                        'flex flex-col justify-center gap-1 md:grid md:items-center md:gap-3',
                        GRID_MD,
                        isActive ? 'bg-hover' : 'hover:bg-hover',
                        rowSelection[row.id] && 'bg-accent-soft',
                      )}
                      style={{ top: 0, height: item.size, transform: `translateY(${item.start}px)` }}
                    >
                      <div role="cell" className="hidden md:block">
                        {row.isSplitParent ? null : <Checkbox checked={tableRow?.getIsSelected() ?? false} onCheckedChange={(v) => tableRow?.toggleSelected(v)} ariaLabel={`Select ${row.merchantName} ${formatMoney(row.amountCents)}`} />}
                      </div>
                      <div role="cell" className="hidden text-body text-fg-2 tabular md:block">
                        {isChild ? '' : formatShortDate(row.date)}
                      </div>
                      <div role="cell" className={cn('flex min-w-0 items-center gap-3', isChild && 'md:pl-8')}>
                        <CategoryChip categoryId={row.isSplitParent ? null : row.categoryId} showName={false} />
                        <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setDetailId(row.id)}>
                          <span className="flex min-w-0 items-center gap-2">
                            <span className={cn('truncate text-body font-medium', row.pending ? 'text-fg-2' : 'text-fg')}>{isChild ? row.description : row.merchantName}</span>
                            <span className="hidden gap-1 sm:flex">
                              <RowBadges row={row} />
                            </span>
                          </span>
                          <span className="block truncate text-caption text-fg-3 md:hidden">
                            {formatShortDate(row.date)} · {category?.name ?? (row.isSplitParent ? 'Split' : 'Uncategorized')} · {row.accountLabel}
                          </span>
                        </button>
                        <span className="text-body md:hidden">
                          <Money cents={row.amountCents} className={row.amountCents > 0 ? 'text-positive' : ''} tone="plain" />
                        </span>
                      </div>
                      <div role="cell" className="hidden min-w-0 md:block">
                        {row.isSplitParent ? (
                          <span className="text-body text-fg-3">See split parts</span>
                        ) : (
                          <Select
                            value={row.categoryId ?? 'uncategorized'}
                            onValueChange={(v) => setCategory.mutate({ id: row.id, categoryId: v === 'uncategorized' ? null : v })}
                            options={categoryOptions(categories, { includeUncategorized: true })}
                            ariaLabel={`Category for ${row.merchantName}`}
                            open={editingCategoryId === row.id}
                            onOpenChange={(open) => setEditingCategoryId(open ? row.id : null)}
                            triggerClassName="h-8 border-transparent bg-transparent px-2 hover:border-border"
                            returnFocus={false}
                          />
                        )}
                      </div>
                      <div role="cell" className="hidden truncate text-body text-fg-2 md:block">
                        {row.accountLabel}
                      </div>
                      <div role="cell" className="hidden text-right text-body md:block">
                        <Money cents={row.amountCents} tone="plain" className={cn(row.amountCents > 0 && 'text-positive', row.pending && 'text-fg-2')} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </Card>
      <TransactionSheet row={detail} allRows={rows} onClose={() => setDetailId(null)} categoryOptionsList={catOptions} />
    </>
  );
}

function TransactionSheet({ row, allRows, onClose, categoryOptionsList }: { row: TransactionRow | null; allRows: readonly TransactionRow[]; onClose: () => void; categoryOptionsList: ReturnType<typeof categoryOptions> }) {
  const { notify } = useToast();
  const [notes, setNotes] = useState('');
  const [tags, setTags] = useState('');
  const [merchant, setMerchant] = useState('');
  const [parts, setParts] = useState<Array<{ amount: string; categoryId: string; notes: string }>>([]);
  const [ruleCategory, setRuleCategory] = useState<string | undefined>(undefined);
  useEffect(() => {
    if (!row) return;
    setNotes(row.notes ?? '');
    setTags(row.tags.join(', '));
    setMerchant(row.merchantName);
    setParts([]);
    setRuleCategory(row.categoryId ?? undefined);
  }, [row]);
  const patch = useAction((body: object) => send(`/api/transactions/${row?.id ?? ''}`, 'PATCH', body), { onSuccess: () => notify('success', 'Saved.'), onError: (e) => notify('error', e.message) });
  const split = useAction((body: object) => send(`/api/transactions/${row?.id ?? ''}/split`, 'POST', body), {
    onSuccess: () => {
      setParts([]);
      notify('success', 'Split saved.');
    },
    onError: (e) => notify('error', e.message),
  });
  const unsplit = useAction(() => send(`/api/transactions/${row?.id ?? ''}/split`, 'DELETE'), { onSuccess: () => notify('success', 'Split removed.') });
  const unmatch = useAction(() => send(`/api/transfers/${row?.transferMatchId ?? ''}`, 'DELETE'), { onSuccess: () => notify('success', 'Transfer match removed.') });
  const rule = useAction((body: object) => send('/api/rules', 'POST', body), {
    onSuccess: (result) => notify('success', `Rule saved. ${(result as { applied: number }).applied} transaction(s) updated.`),
    onError: (e) => notify('error', e.message),
  });
  if (!row) return <Sheet open={false} onOpenChange={() => onClose()} title="Transaction"><span /></Sheet>;
  const children = allRows.filter((r) => r.parentId === row.id);
  const matched = row.transferMatchId ? allRows.filter((r) => r.transferMatchId === row.transferMatchId && r.id !== row.id) : [];
  const partAmounts = parts.map((p) => tryParseMoney(p.amount));
  const partsValid = partAmounts.every((a) => a !== null);
  const partsTotal = partsValid ? sumCents(partAmounts.map((a) => (a === null ? cents(0) : absCents(a)))) : null;
  const remaining: Cents | null = partsTotal === null ? null : subCents(absCents(row.amountCents), absCents(partsTotal));
  return (
    <Sheet open={row !== null} onOpenChange={(open) => !open && onClose()} title={row.merchantName} description={`${formatShortDate(row.date)} · ${row.accountLabel}`}>
      <div className="flex flex-col gap-6">
        <div className="flex items-baseline justify-between">
          <Money cents={row.amountCents} tone="plain" className={cn('text-section font-semibold', row.amountCents > 0 && 'text-positive')} />
          <div className="flex flex-wrap justify-end gap-1">
            <RowBadges row={row} />
          </div>
        </div>
        <p className="text-caption text-fg-3">Bank description: {row.description}</p>
        {row.isSplitParent ? null : (
          <Field label="Category" htmlFor="sheet-category">
            <Select id="sheet-category" value={row.categoryId ?? 'uncategorized'} onValueChange={(v) => patch.mutate({ categoryId: v === 'uncategorized' ? null : v })} options={[{ value: 'uncategorized', label: 'Uncategorized' }, ...categoryOptionsList]} />
          </Field>
        )}
        {row.irregularReviewPending ? (
          <p className="text-caption text-fg-3">Flagged irregular before the app recorded who set a flag, so it may have been set automatically. Irregular deposits are left out of typical income and payday detection.</p>
        ) : null}
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            patch.mutate({ notes: notes.trim() === '' ? null : notes, tags: tags.split(',').map((t) => t.trim()).filter((t) => t !== ''), merchantName: merchant.trim() || row.merchantName });
          }}
        >
          <Field label="Merchant name" htmlFor="sheet-merchant">
            <Input id="sheet-merchant" value={merchant} onChange={(e) => setMerchant(e.target.value)} />
          </Field>
          <Field label="Tags" htmlFor="sheet-tags" hint="Comma-separated">
            <Input id="sheet-tags" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="tax, reimbursable" />
          </Field>
          <Field label="Notes" htmlFor="sheet-notes">
            <Textarea id="sheet-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            {row.unusual ? (
              <Button type="button" onClick={() => patch.mutate({ reviewed: true })}>
                Mark reviewed
              </Button>
            ) : null}
            {row.irregularReviewPending ? (
              <Button type="button" onClick={() => patch.mutate({ irregular: true })}>
                Keep as irregular
              </Button>
            ) : null}
            {row.irregularReviewPending || (row.amountCents > 0 && row.treatment === 'income') ? (
              <Button type="button" onClick={() => patch.mutate({ irregular: !row.irregular })}>
                {row.irregular ? 'Mark as regular income' : 'Mark as irregular'}
              </Button>
            ) : null}
            <Button type="submit" variant="primary" loading={patch.isPending}>
              Save
            </Button>
          </div>
        </form>

        {matched.length > 0 ? (
          <section className="flex flex-col gap-2 border-t border-border pt-4">
            <h3 className="text-body font-semibold text-fg">Matched transfer</h3>
            <p className="text-caption text-fg-3">Transfers between your own accounts are never income or spending.</p>
            {matched.map((m) => (
              <div key={m.id} className="flex items-center justify-between text-body">
                <span className="text-fg-2">
                  {formatShortDate(m.date)} · {m.accountLabel}
                </span>
                <Money cents={m.amountCents} tone="plain" />
              </div>
            ))}
            <div className="flex justify-end">
              <Button size="sm" variant="ghost" onClick={() => unmatch.mutate(undefined)}>
                Unmatch
              </Button>
            </div>
          </section>
        ) : null}

        {!row.isSplitParent && row.parentId === null && !row.transferMatchId ? (
          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="text-body font-semibold text-fg">Always categorize this merchant</h3>
            <div className="flex gap-2">
              <div className="flex-1">
                <Select value={ruleCategory} onValueChange={setRuleCategory} options={categoryOptionsList} placeholder="Choose a category" ariaLabel="Rule category" />
              </div>
              <Button disabled={!ruleCategory} loading={rule.isPending} onClick={() => rule.mutate({ matchType: 'contains', pattern: row.merchantName, categoryId: ruleCategory, applyToExisting: true })}>
                Create rule
              </Button>
            </div>
            <p className="text-caption text-fg-3">Applies to “{row.merchantName}” now and on every future sync. Your manual edits are never overwritten.</p>
          </section>
        ) : null}

        {row.parentId === null && !row.transferMatchId ? (
          <section className="flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-body font-semibold text-fg">Split</h3>
              {row.isSplitParent ? (
                <Button size="sm" variant="ghost" onClick={() => unsplit.mutate(undefined)}>
                  Remove split
                </Button>
              ) : parts.length === 0 ? (
                <Button
                  size="sm"
                  onClick={() =>
                    setParts([
                      { amount: centsToDecimalString(absCents(row.amountCents)), categoryId: row.categoryId ?? '', notes: '' },
                      { amount: '0.00', categoryId: '', notes: '' },
                    ])
                  }
                >
                  <Scissors aria-hidden />
                  Split transaction
                </Button>
              ) : null}
            </div>
            {children.map((child) => (
              <div key={child.id} className="flex items-center justify-between gap-2 text-body">
                <CategoryChip categoryId={child.categoryId} />
                <Money cents={child.amountCents} tone="plain" />
              </div>
            ))}
            {parts.length > 0 ? (
              <form
                className="flex flex-col gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  split.mutate({ parts });
                }}
              >
                {parts.map((part, index) => (
                  <div key={index} className="grid grid-cols-[1fr_120px_auto] items-end gap-2">
                    <Select value={part.categoryId || undefined} onValueChange={(v) => setParts((p) => p.map((x, i) => (i === index ? { ...x, categoryId: v } : x)))} options={categoryOptionsList} placeholder="Category" ariaLabel={`Category for part ${index + 1}`} />
                    <Input value={part.amount} onChange={(e) => setParts((p) => p.map((x, i) => (i === index ? { ...x, amount: e.target.value } : x)))} inputMode="decimal" aria-label={`Amount for part ${index + 1}`} className="text-right tabular" aria-invalid={partAmounts[index] === null} />
                    <Button type="button" variant="ghost" size="icon" aria-label={`Remove part ${index + 1}`} disabled={parts.length <= 2} onClick={() => setParts((p) => p.filter((_, i) => i !== index))}>
                      <X aria-hidden />
                    </Button>
                  </div>
                ))}
                <div className="flex items-center justify-between text-body">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setParts((p) => [...p, { amount: '0.00', categoryId: '', notes: '' }])}>
                    Add part
                  </Button>
                  <span className={cn('tabular', remaining !== null && remaining !== 0 ? 'text-warning' : 'text-fg-2')}>{remaining === null ? 'Check the amounts' : remaining === 0 ? 'Parts add up exactly' : `${formatMoney(remaining)} left to assign`}</span>
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setParts([])}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" disabled={remaining !== 0 || parts.some((p) => p.categoryId === '')} loading={split.isPending}>
                    Save split
                  </Button>
                </div>
              </form>
            ) : null}
          </section>
        ) : null}
      </div>
    </Sheet>
  );
}
