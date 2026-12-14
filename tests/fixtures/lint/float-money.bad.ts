// Fixture for tests/unit/money-lint.test.ts. Every marked line must be reported.
import { cents, type Cents } from '../../../src/shared/money/cents';

export function bad(a: Cents, b: Cents, dollars: number): number {
  const sum = a + b; // arithmetic
  let total: number = a;
  total += b; // compound assignment
  const negative = -a; // unary minus
  const fromDollars = dollars * 100; // dollar literal
  const parsed = parseFloat('12.34'); // parseFloat
  const shown = a.toFixed(2); // toFixed
  return sum + total + negative + fromDollars + parsed + shown.length;
}

export const ok = cents(5);
