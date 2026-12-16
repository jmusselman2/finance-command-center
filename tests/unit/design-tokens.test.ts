import { describe, expect, it } from 'vitest';
import { findDesignProblems } from '../../scripts/design-token-rules';

describe('design token rules', () => {
  it.each([
    'text-fg-3',
    'hover:text-positive',
    'bg-warning-soft',
    'border-info',
    'bg-accent-soft',
    'border-border',
    'bg-border',
    'shadow-card',
    'rounded-md',
    'rounded-lg',
    'var(--fg-3)',
    'var(--negative-soft)',
    'var(--border)',
    'underline-inferred',
    'font-light',
    'p-5',
    'text-[13px]',
  ])('rejects %s', (name) => {
    expect(findDesignProblems(`<p className="${name}">`)).toHaveLength(1);
  });
  it.each(['text-fg-2', 'border-border-strong', 'var(--border-strong)', 'rounded-sm', 'rounded-full', 'bg-flag-soft', 'text-hero', 'shadow-pop', 'line-inferred', 'gap-12'])('allows %s', (name) => {
    expect(findDesignProblems(`<p className="${name}">`)).toEqual([]);
  });
  it('reports every problem in a file', () => {
    expect(findDesignProblems('<p className="text-fg-3 rounded-md">')).toEqual(['text-fg-3', 'rounded-md']);
  });
});
