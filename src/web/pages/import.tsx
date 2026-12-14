import { FileUp, History, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatShortDate } from '@shared/dates/calendar';
import type { CsvMapping, ImportPreview } from '@shared/schemas/api';
import { CategoryChip } from '../components/category';
import { Money } from '../components/money';
import { PageHeader } from '../components/page';
import { EmptyState, ErrorState } from '../components/states';
import { Badge } from '../components/ui/badge';
import { Button } from '../components/ui/button';
import { Card, CardBody, CardHeader } from '../components/ui/card';
import { Checkbox } from '../components/ui/controls';
import { Field, Input } from '../components/ui/input';
import { Select } from '../components/ui/select';
import { api, send, useAction, useApi } from '../lib/api';
import { useToast } from '../lib/toast';
import { SnapshotImportCard } from './import-snapshot';

function headersOf(text: string): string[] {
  const firstLine = text.replace(/^\uFEFF/u, '').split(/\r?\n/u)[0] ?? '';
  const result: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < firstLine.length; i += 1) {
    const ch = firstLine[i];
    if (ch === '"') {
      if (quoted && firstLine[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      result.push(field.trim());
      field = '';
    } else field += ch;
  }
  result.push(field.trim());
  return result.filter((h) => h !== '');
}

const isJson = (name: string, text: string) => /\.json$/iu.test(name) || /^\uFEFF?\s*\{/u.test(text);
const isOfx = (name: string, text: string) => /\.(ofx|qfx)$/iu.test(name) || /<OFX>/iu.test(text);

function guess(headers: readonly string[], patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    const hit = headers.find((h) => pattern.test(h));
    if (hit) return hit;
  }
  return null;
}

export function ImportPage() {
  const { notify } = useToast();
  const accounts = useApi(['accounts'], api.accounts);
  const batches = useApi(['import-batches'], api.importBatches);
  const mappings = useApi(['import-mappings'], api.importMappings);
  const [file, setFile] = useState<{ id: number; name: string; text: string } | null>(null);
  const [accountId, setAccountId] = useState<string | undefined>(undefined);
  const [mapping, setMapping] = useState<CsvMapping | null>(null);
  const [mappingName, setMappingName] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const jsonFile = file && isJson(file.name, file.text) ? file : null;
  const headers = useMemo(() => (file && !isJson(file.name, file.text) && !isOfx(file.name, file.text) ? headersOf(file.text) : []), [file]);
  const accountOptions = (accounts.data?.institutions ?? []).flatMap((i) => i.accounts).map((a) => ({ value: a.id, label: `${a.institutionName} ${a.name}${a.mask ? ` ••${a.mask}` : ''}` }));

  const onFile = async (selected: File | undefined) => {
    setPreview(null);
    setPreviewError(null);
    if (!selected) return;
    if (selected.size > 10_000_000) {
      notify('error', 'That file is larger than 10 MB.');
      return;
    }
    const text = await selected.text();
    setFile({ id: Date.now(), name: selected.name, text });
    if (isJson(selected.name, text)) setMapping(null);
    else if (!isOfx(selected.name, text)) {
      const h = headersOf(text);
      setMapping({
        dateColumn: guess(h, [/^date$/iu, /posted/iu, /date/iu]) ?? h[0] ?? '',
        descriptionColumn: guess(h, [/description/iu, /payee/iu, /merchant/iu, /name/iu, /memo/iu]) ?? h[1] ?? '',
        amountColumn: guess(h, [/^amount$/iu, /amount/iu]),
        debitColumn: guess(h, [/debit/iu, /withdrawal/iu]),
        creditColumn: guess(h, [/credit/iu, /deposit/iu]),
        dateFormat: 'MM/DD/YYYY',
        signConvention: 'inflow_positive',
        hasHeader: true,
      });
    } else setMapping(null);
  };

  const requestBody = () => ({ fileName: file?.name ?? '', content: file?.text ?? '', accountId: accountId ?? '', mapping: file && isOfx(file.name, file.text) ? null : mapping });
  const runPreview = async () => {
    setPreviewError(null);
    try {
      setPreview(await api.importPreview(requestBody()));
    } catch (error) {
      setPreview(null);
      setPreviewError(error instanceof Error ? error.message : 'Preview failed.');
    }
  };
  const commit = useAction(() => send('/api/import/commit', 'POST', requestBody()), {
    onSuccess: (r) => {
      const result = r as { added: number; duplicates: number };
      notify('success', `Imported ${result.added} new transaction${result.added === 1 ? '' : 's'}; skipped ${result.duplicates} duplicate${result.duplicates === 1 ? '' : 's'}.`);
      setPreview(null);
      setFile(null);
    },
    onError: (e) => notify('error', e.message),
  });
  const undo = useAction((id: string) => send(`/api/import/batches/${id}/undo`, 'POST'), { onSuccess: () => notify('success', 'Import undone.'), onError: (e) => notify('error', e.message) });
  const saveMapping = useAction(() => send('/api/import/mappings', 'POST', { name: mappingName, mapping }), { onSuccess: () => notify('success', 'Mapping saved.'), onError: (e) => notify('error', e.message) });
  const columnOptions = headers.map((h) => ({ value: h, label: h }));
  const optionalColumns = [{ value: '__none', label: 'None' }, ...columnOptions];
  const ready = file !== null && accountId !== undefined && (isOfx(file.name, file.text) || (mapping !== null && mapping.dateColumn !== '' && mapping.descriptionColumn !== '' && (mapping.amountColumn !== null || mapping.debitColumn !== null || mapping.creditColumn !== null)));

  return (
    <>
      <PageHeader title="Import" description="A ChatGPT dashboard JSON file, CSV with a saved column mapping, or OFX/QFX. Previewed before anything is saved; re-importing the same file adds nothing." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-5">
          <CardHeader title={jsonFile ? '1 · File' : '1 · File and account'} />
          <CardBody className="flex flex-col gap-4">
            <Field label="File" htmlFor="import-file" hint={file ? `${file.name} · ${jsonFile ? 'JSON' : isOfx(file.name, file.text) ? 'OFX/QFX' : 'CSV'}` : '.json, .csv, .ofx or .qfx up to 10 MB'}>
              <Input id="import-file" type="file" accept=".json,.csv,.ofx,.qfx,text/csv,application/json" onChange={(e) => void onFile(e.target.files?.[0])} className="h-auto py-2" />
            </Field>
            {jsonFile ? (
              <p className="text-body text-fg-2">This file covers several accounts. They’re matched by their last 4 digits.</p>
            ) : (
              <Field label="Into account" htmlFor="import-account">
                <Select id="import-account" value={accountId} onValueChange={setAccountId} options={accountOptions} placeholder="Choose an account" />
              </Field>
            )}
            {file && !isOfx(file.name, file.text) && mapping ? (
              <div className="flex flex-col gap-4 border-t border-border pt-4">
                <p className="text-body font-semibold text-fg">2 · Column mapping</p>
                {(mappings.data ?? []).length > 0 ? (
                  <Field label="Saved mapping" htmlFor="import-saved">
                    <Select id="import-saved" value={undefined} placeholder="Apply a saved mapping" onValueChange={(id) => { const m = mappings.data?.find((x) => x.id === id); if (m) setMapping(m.mapping); }} options={(mappings.data ?? []).map((m) => ({ value: m.id, label: m.name }))} />
                  </Field>
                ) : null}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Field label="Date column" htmlFor="map-date">
                    <Select id="map-date" value={mapping.dateColumn || undefined} onValueChange={(v) => setMapping({ ...mapping, dateColumn: v })} options={columnOptions} />
                  </Field>
                  <Field label="Date format" htmlFor="map-format">
                    <Select id="map-format" value={mapping.dateFormat} onValueChange={(v) => setMapping({ ...mapping, dateFormat: v as CsvMapping['dateFormat'] })} options={['MM/DD/YYYY', 'M/D/YYYY', 'YYYY-MM-DD', 'DD/MM/YYYY'].map((f) => ({ value: f, label: f }))} />
                  </Field>
                  <Field label="Description column" htmlFor="map-desc">
                    <Select id="map-desc" value={mapping.descriptionColumn || undefined} onValueChange={(v) => setMapping({ ...mapping, descriptionColumn: v })} options={columnOptions} />
                  </Field>
                  <Field label="Amount column" htmlFor="map-amount" hint="Or use separate debit/credit columns">
                    <Select id="map-amount" value={mapping.amountColumn ?? '__none'} onValueChange={(v) => setMapping({ ...mapping, amountColumn: v === '__none' ? null : v })} options={optionalColumns} />
                  </Field>
                  <Field label="Debit column" htmlFor="map-debit">
                    <Select id="map-debit" value={mapping.debitColumn ?? '__none'} onValueChange={(v) => setMapping({ ...mapping, debitColumn: v === '__none' ? null : v })} options={optionalColumns} />
                  </Field>
                  <Field label="Credit column" htmlFor="map-credit">
                    <Select id="map-credit" value={mapping.creditColumn ?? '__none'} onValueChange={(v) => setMapping({ ...mapping, creditColumn: v === '__none' ? null : v })} options={optionalColumns} />
                  </Field>
                </div>
                <Field label="In the amount column, a positive number means" htmlFor="map-sign">
                  <Select id="map-sign" value={mapping.signConvention} onValueChange={(v) => setMapping({ ...mapping, signConvention: v as CsvMapping['signConvention'] })} options={[{ value: 'inflow_positive', label: 'Money in (bank exports)' }, { value: 'outflow_positive', label: 'Money out (many card exports)' }]} />
                </Field>
                <label className="flex items-center gap-3 text-body text-fg">
                  <Checkbox checked={mapping.hasHeader} onCheckedChange={(v) => setMapping({ ...mapping, hasHeader: v })} ariaLabel="First row is a header" />
                  First row is a header
                </label>
                <div className="flex items-end gap-2">
                  <Field label="Save mapping as" htmlFor="map-name" className="flex-1">
                    <Input id="map-name" value={mappingName} onChange={(e) => setMappingName(e.target.value)} placeholder="e.g. Everyday card CSV" />
                  </Field>
                  <Button disabled={mappingName.trim() === ''} onClick={() => saveMapping.mutate(undefined)}>
                    Save
                  </Button>
                </div>
              </div>
            ) : null}
            {jsonFile ? null : (
              <div className="flex justify-end">
                <Button variant="primary" disabled={!ready} onClick={() => void runPreview()}>
                  <FileUp aria-hidden />
                  Preview
                </Button>
              </div>
            )}
          </CardBody>
        </Card>
        {jsonFile ? <SnapshotImportCard key={jsonFile.id} file={jsonFile} onImported={() => setFile(null)} className="lg:col-span-7" /> : null}
        <Card className={jsonFile ? 'hidden' : 'lg:col-span-7'}>
          <CardHeader
            title="3 · Preview"
            description={preview ? `${preview.newCount} new · ${preview.duplicateCount} duplicate${preview.duplicateCount === 1 ? '' : 's'} (skipped)${preview.errors.length > 0 ? ` · ${preview.errors.length} row error(s)` : ''}` : 'Nothing is saved until you import.'}
            actions={
              preview ? (
                <Button variant="primary" disabled={preview.newCount === 0} loading={commit.isPending} onClick={() => commit.mutate(undefined)}>
                  <Upload aria-hidden />
                  Import {preview.newCount}
                </Button>
              ) : null
            }
          />
          <CardBody>
            {previewError ? (
              <ErrorState error={new Error(previewError)} onRetry={() => void runPreview()} />
            ) : !preview ? (
              <EmptyState icon={FileUp} title="No preview yet" body="Choose a file and an account, check the mapping, then preview." />
            ) : (
              <div className="flex flex-col gap-3">
                {preview.errors.length > 0 ? (
                  <ul className="rounded-md border border-border bg-warning-soft p-3 text-body text-fg">
                    {preview.errors.slice(0, 5).map((e) => (
                      <li key={`${e.line}-${e.message}`}>
                        Line {e.line}: {e.message}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="max-h-[480px] overflow-auto">
                  <table className="w-full text-body">
                    <caption className="sr-only">Import preview</caption>
                    <thead className="sticky top-0 bg-surface">
                      <tr className="text-caption text-fg-3">
                        <th scope="col" className="py-2 text-left font-medium">Date</th>
                        <th scope="col" className="py-2 text-left font-medium">Description</th>
                        <th scope="col" className="py-2 text-left font-medium">Category</th>
                        <th scope="col" className="py-2 text-right font-medium">Amount</th>
                        <th scope="col" className="py-2 text-right font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {preview.rows.map((row) => (
                        <tr key={row.dedupeHash} className="border-t border-border">
                          <td className="py-2 pr-2 tabular text-fg-2">{formatShortDate(row.date)}</td>
                          <td className="max-w-[260px] truncate py-2 pr-2 text-fg">{row.description}</td>
                          <td className="py-2 pr-2">{row.categoryId ? <CategoryChip categoryId={row.categoryId} /> : <span className="text-fg-3">Rules apply on import</span>}</td>
                          <td className="py-2 text-right"><Money cents={row.amountCents} tone="plain" className={row.amountCents > 0 ? 'text-positive' : ''} /></td>
                          <td className="py-2 text-right">{row.duplicate ? <Badge tone="neutral">Duplicate</Badge> : <Badge tone="positive">New</Badge>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardBody>
        </Card>
        <Card className="lg:col-span-12">
          <CardHeader title="Import history" description="Each import can be undone as a batch." />
          <CardBody>
            {batches.isError ? (
              <ErrorState error={batches.error} onRetry={() => void batches.refetch()} />
            ) : (batches.data ?? []).length === 0 ? (
              <EmptyState icon={History} title="No imports yet" body="Imported files appear here with an undo button." />
            ) : (
              <ul>
                {(batches.data ?? []).map((b) => (
                  <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-border py-3 first:border-t-0">
                    <div>
                      <p className="text-body font-medium text-fg">{b.fileName}</p>
                      <p className="text-caption text-fg-3">
                        {b.accountLabel} · {b.rowCount} added · {b.duplicateCount} duplicates skipped · {formatShortDate(b.createdAt.slice(0, 10) as never)}
                      </p>
                    </div>
                    {b.status === 'undone' ? (
                      <Badge tone="neutral">Undone</Badge>
                    ) : b.canUndo ? (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          window.confirm(
                            b.format === 'json'
                              ? `Undo everything imported from ${b.fileName}? Its ${b.rowCount} transactions are removed, and balances, details, categories and holdings go back to what they were. Anything you’ve changed since stays.`
                              : `Remove the ${b.rowCount} transactions imported from ${b.fileName}?`,
                          ) && undo.mutate(b.id)
                        }
                      >
                        Undo import
                      </Button>
                    ) : (
                      <span className="text-caption text-fg-2">Undo the newer JSON file first</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
