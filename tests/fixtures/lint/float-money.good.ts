// Fixture for tests/unit/money-lint.test.ts. Must produce zero reports.
import { addCents, cents, negCents, subCents, type Cents } from '../../../src/shared/money/cents';

export function good(a: Cents, b: Cents, count: number): Cents {
  const sum = addCents(a, b);
  const diff = subCents(sum, cents(1));
  const index = count + 1; // plain numbers are fine
  return index > 2 ? negCents(diff) : diff;
}
