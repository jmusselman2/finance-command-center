import { describe, expect, it } from 'vitest';
import { calendarDate } from '@shared/dates/calendar';
import { certaintyCaption, certaintyFromInputs, certaintyOf, certaintyOfRate, certaintyOfTotal } from '@shared/domain/certainty';
import { cents } from '@shared/money/cents';
import { basisPoints } from '@shared/money/rates';
import type { Figure, Provenance, RateFigure, Total } from '@shared/schemas/primitives';

const provenance = (overrides: Partial<Provenance>): Provenance => ({ source: 'plaid', asOf: calendarDate('2026-12-13'), retrievedAt: '2026-12-13', confidence: 'verified', evidenceNote: null, ...overrides });
const plaid = provenance({});
const manual = provenance({ source: 'manual', confidence: 'user_confirmed' });
const manualInferred = provenance({ source: 'manual', confidence: 'inferred' });
const derived = provenance({ source: 'derived' });
const imported = provenance({ source: 'import' });

const fig = (overrides: Partial<Figure>): Figure => ({ status: 'known', cents: cents(100), explanation: null, provenance: plaid, staleDays: null, ...overrides });
const rate = (overrides: Partial<RateFigure>): RateFigure => ({ status: 'known', bps: basisPoints(740), explanation: null, provenance: plaid, staleDays: null, label: null, candidates: [], ...overrides });
const total = (overrides: Partial<Total>): Total => ({ cents: cents(100), unknownCount: 0, staleCount: 0, inferredCount: 0, unknownLabels: [], ...overrides });

describe('certainty of a figure: the weakest quality wins', () => {
  it.each([
    ['unknown beats everything', fig({ status: 'unknown', cents: null, provenance: manualInferred }), 'unknown'],
    ['stale beats inferred', fig({ status: 'stale', staleDays: 24, provenance: manualInferred }), 'stale'],
    ['inferred beats entered', fig({ provenance: manualInferred }), 'inferred'],
    ['conditional counts as inferred', fig({ provenance: provenance({ confidence: 'conditional' }) }), 'inferred'],
    ['manual is entered', fig({ provenance: manual }), 'entered'],
    ['no provenance is entered, never linked', fig({ provenance: null }), 'entered'],
    ['derived is worked out', fig({ provenance: derived }), 'worked_out'],
    ['plaid is linked', fig({ provenance: plaid }), 'linked'],
    ['import is linked', fig({ provenance: imported }), 'linked'],
  ])('%s', (_name, figure, expected) => {
    expect(certaintyOf(figure)).toBe(expected);
  });
});

describe('certainty of a rate', () => {
  it('a conflicting rate is a conflict', () => {
    expect(certaintyOfRate(rate({ status: 'conflict', bps: null }))).toBe('conflict');
  });
  it('otherwise follows the same order as a figure', () => {
    expect(certaintyOfRate(rate({ status: 'unknown', bps: null }))).toBe('unknown');
    expect(certaintyOfRate(rate({ provenance: null }))).toBe('entered');
    expect(certaintyOfRate(rate({}))).toBe('linked');
  });
});

describe('certainty of a total', () => {
  it('takes its weakest part', () => {
    expect(certaintyOfTotal(total({ staleCount: 1, inferredCount: 1 }))).toBe('stale');
    expect(certaintyOfTotal(total({ inferredCount: 1 }))).toBe('inferred');
  });
  it('excluded unknowns do not change it: they are not in the sum', () => {
    expect(certaintyOfTotal(total({ unknownCount: 3 }))).toBe('worked_out');
  });
});

describe('certainty of a computed amount', () => {
  it('is never more certain than its inputs', () => {
    expect(certaintyFromInputs(fig({}))).toBe('worked_out');
    expect(certaintyFromInputs(fig({}), fig({ provenance: manualInferred }))).toBe('inferred');
    expect(certaintyFromInputs(fig({ status: 'stale', staleDays: 4 }), fig({ provenance: manualInferred }))).toBe('stale');
    expect(certaintyFromInputs(fig({ status: 'unknown', cents: null }))).toBe('inferred');
  });
});

describe('captions', () => {
  it('say how old a stale value is', () => {
    expect(certaintyCaption(fig({ status: 'stale', staleDays: 24 }))).toBe('Stale, 24 days old');
    expect(certaintyCaption(rate({ status: 'stale', staleDays: 1 }))).toBe('Stale, 1 day old');
  });
  it('say when you entered a value, if that is known', () => {
    expect(certaintyCaption(fig({ provenance: provenance({ source: 'manual', asOf: calendarDate('2026-11-19') }) }))).toBe('Entered by you, Nov 19');
    expect(certaintyCaption(fig({ provenance: null }))).toBe('Entered by you');
  });
  it('are silent for everything else', () => {
    expect(certaintyCaption(fig({}))).toBeNull();
    expect(certaintyCaption(fig({ provenance: derived }))).toBeNull();
    expect(certaintyCaption(fig({ provenance: manualInferred }))).toBeNull();
    expect(certaintyCaption(fig({ status: 'unknown', cents: null }))).toBeNull();
  });
});
