import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { knownFigure, unknownFigure } from '@shared/domain/provenance';
import { cents, formatMoney } from '@shared/money/cents';
import { calendarDate } from '@shared/dates/calendar';
import { FigureValue, Money, TodayContext, TotalNote } from '@web/components/money';
import { TooltipProvider } from '@web/components/ui/tooltip';

const render = (node: React.ReactNode) => renderToStaticMarkup(<TooltipProvider>{node}</TooltipProvider>);
const prov = (source: 'plaid' | 'manual', asOf: string, confidence: 'verified' | 'inferred' = 'verified') => ({ source, asOf: calendarDate(asOf), retrievedAt: asOf, confidence, evidenceNote: null });

describe('provenance rendering rules', () => {
  it('unknown renders "Unknown" with its reason and never $0.00', () => {
    const html = render(<FigureValue figure={unknownFigure('Not linked yet')} />);
    expect(html).toContain('Unknown');
    expect(html).toContain('Not linked yet');
    expect(html).not.toContain('$0.00');
  });
  it('linked values have no badge', () => {
    const html = render(<FigureValue figure={knownFigure(cents(123456), prov('plaid', '2026-12-13'))} />);
    expect(html).toContain('$1,234.56');
    expect(html).not.toContain('Manual');
    expect(html).not.toContain('Stale');
  });
  it('linked and imported values older than today show their date', () => {
    const at = (today: string, node: React.ReactNode) => render(<TodayContext.Provider value={calendarDate(today)}>{node}</TodayContext.Provider>);
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), prov('plaid', '2026-11-20'))} />)).toContain('Linked · as of Nov 20');
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), { ...prov('plaid', '2026-11-20'), source: 'import' })} />)).toContain('Imported · as of Nov 20');
    expect(at('2026-12-13', <FigureValue figure={knownFigure(cents(500), prov('plaid', '2026-12-13'))} />)).not.toContain('as of');
  });
  it('manual values show "Manual · as of <date>"', () => {
    const html = render(<FigureValue figure={knownFigure(cents(500), prov('manual', '2026-11-19'))} />);
    expect(html).toContain('Manual · as of Nov 19');
  });
  it('stale values show "Stale · N days"', () => {
    const html = render(<FigureValue figure={{ ...knownFigure(cents(500), prov('manual', '2026-11-19')), status: 'stale', staleDays: 24 }} />);
    expect(html).toContain('Stale · 24 days');
  });
  it('inferred values get the dotted underline', () => {
    const html = render(<FigureValue figure={{ ...knownFigure(cents(880000), prov('plaid', '2026-12-13', 'inferred')), explanation: 'Estimated' }} />);
    expect(html).toContain('underline-inferred');
  });
  it('negatives use a true minus sign and the negative color', () => {
    const html = render(<Money cents={cents(-123456)} />);
    expect(html).toContain('−$1,234.56');
    expect(html).toContain('text-negative');
    expect(formatMoney(cents(0))).toBe('$0.00');
  });
  it('totals say what they exclude', () => {
    const html = render(<TotalNote total={{ cents: cents(100), unknownCount: 3, staleCount: 1, inferredCount: 0, unknownLabels: ['Car'] }} />);
    expect(html).toContain('excludes 3 unknowns');
    expect(html).toContain('includes 1 stale');
  });
});
