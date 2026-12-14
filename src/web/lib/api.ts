/**
 * Typed API client. Every response is parsed with its shared Zod schema.
 */
import { useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { z } from 'zod';
import {
  zAccountDetail,
  zAccountsResponse,
  zAppSettings,
  zBudgetsResponse,
  zCashFlowResponse,
  zCategory,
  zDebtResponse,
  zGivingResponse,
  zGoalsResponse,
  zImportBatch,
  zImportMapping,
  zImportPreview,
  zInvestmentsResponse,
  zMerchantRule,
  zMeta,
  zNetWorthResponse,
  zOverview,
  zPayoffResponse,
  zRecurringResponse,
  zSavedView,
  zSnapshotCommitResult,
  zSnapshotPreview,
  zSyncResult,
  zTransactionsResponse,
  zWeeklyReview,
  type PayoffRequest,
  type SnapshotRequest,
  type TransactionFilters,
} from '@shared/schemas/api';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function request<T extends z.ZodType>(path: string, schema: T, init?: RequestInit): Promise<z.output<T>> {
  let response: Response;
  try {
    response = await fetch(path, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) } });
  } catch {
    throw new ApiError('Cannot reach the local server. Is it running?', 0);
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = text === '' ? null : JSON.parse(text);
  } catch {
    throw new ApiError(`Unexpected response from ${path}.`, response.status);
  }
  if (!response.ok) {
    const message = (body as { error?: string } | null)?.error ?? `Request failed (${response.status}).`;
    throw new ApiError(message, response.status);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    console.error(`Response from ${path} did not match its schema`, parsed.error.issues);
    throw new ApiError(`The server sent data in an unexpected shape (${path}).`, response.status);
  }
  return parsed.data;
}

const zAny = z.unknown();
const zOkish = z.object({}).passthrough();

export function send(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', body?: unknown): Promise<unknown> {
  return request(path, zAny, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}

export const api = {
  meta: () => request('/api/meta', zMeta),
  overview: () => request('/api/overview', zOverview),
  review: () => request('/api/review', zWeeklyReview),
  reviewMarkdown: (variant: 'standard' | 'detailed') => request(`/api/review/markdown?variant=${variant}`, z.object({ markdown: z.string() })),
  accounts: () => request('/api/accounts', zAccountsResponse),
  account: (id: string) => request(`/api/accounts/${id}`, zAccountDetail),
  transactions: (filters: Partial<TransactionFilters>) => request('/api/transactions/query', zTransactionsResponse, { method: 'POST', body: JSON.stringify(filters) }),
  categories: () => request('/api/categories', z.array(zCategory)),
  rules: () => request('/api/rules', z.array(zMerchantRule)),
  views: () => request('/api/views', z.array(zSavedView)),
  cashflow: (month: string | null) => request(`/api/cashflow${month ? `?month=${month}` : ''}`, zCashFlowResponse),
  budgets: (month: string | null) => request(`/api/budgets${month ? `?month=${month}` : ''}`, zBudgetsResponse),
  recurring: () => request('/api/recurring', zRecurringResponse),
  debt: () => request('/api/debt', zDebtResponse),
  payoff: (body: PayoffRequest) => request('/api/debt/payoff', zPayoffResponse, { method: 'POST', body: JSON.stringify(body) }),
  investments: () => request('/api/investments', zInvestmentsResponse),
  networth: (mode: 'net' | 'gross') => request(`/api/networth?mode=${mode}`, zNetWorthResponse),
  goals: () => request('/api/goals', zGoalsResponse),
  giving: () => request('/api/giving', zGivingResponse),
  settings: () => request('/api/settings', zAppSettings),
  household: () => request('/api/household', z.object({ config: z.unknown(), source: z.string() })),
  importPreview: (body: unknown) => request('/api/import/preview', zImportPreview, { method: 'POST', body: JSON.stringify(body) }),
  snapshotPreview: (body: SnapshotRequest) => request('/api/import/snapshot/preview', zSnapshotPreview, { method: 'POST', body: JSON.stringify(body) }),
  snapshotCommit: (body: SnapshotRequest) => request('/api/import/snapshot/commit', zSnapshotCommitResult, { method: 'POST', body: JSON.stringify(body) }),
  importBatches: () => request('/api/import/batches', z.array(zImportBatch)),
  importMappings: () => request('/api/import/mappings', z.array(zImportMapping)),
  sync: () => request('/api/sync', zSyncResult, { method: 'POST' }),
  demoAvailable: () => request('/api/demo/available', z.object({ available: z.boolean() })),
  linkToken: (institutionId: string | null) => request('/api/plaid/link-token', z.object({ linkToken: z.string() }), { method: 'POST', body: JSON.stringify({ institutionId }) }),
  ok: zOkish,
};

type QueryKey = readonly unknown[];

export function useApi<T>(key: QueryKey, fn: () => Promise<T>, options?: Omit<UseQueryOptions<T, ApiError>, 'queryKey' | 'queryFn'>) {
  return useQuery<T, ApiError>({ queryKey: key, queryFn: fn, ...options });
}

/** Mutation that refreshes every query afterwards (data is local and small). */
export function useAction<TInput>(fn: (input: TInput) => Promise<unknown>, options?: { onSuccess?: (result: unknown) => void; onError?: (error: ApiError) => void }) {
  const client = useQueryClient();
  return useMutation<unknown, ApiError, TInput>({
    mutationFn: fn,
    onSuccess: async (result) => {
      await client.invalidateQueries();
      options?.onSuccess?.(result);
    },
    ...(options?.onError ? { onError: options.onError } : {}),
  });
}

export const useMeta = () => useApi(['meta'], api.meta, { staleTime: 30_000 });
export const useCategories = () => useApi(['categories'], api.categories, { staleTime: 60_000 });
