import { CheckCircle2, CircleAlert, Sparkles, TriangleAlert } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import type { AttentionItem } from '@shared/schemas/api';
import { cn } from '../../lib/cn';
import { EmptyState } from '../states';
import { Button } from '../ui/button';
import { CardBody, CardHeader } from '../ui/card';

const SEVERITY_ICON = { high: CircleAlert, medium: TriangleAlert, low: Sparkles } as const;
const SEVERITY_LABEL = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' } as const;
const VISIBLE = 6;

function Row({ item }: { item: AttentionItem }) {
  const Icon = SEVERITY_ICON[item.severity];
  const high = item.severity === 'high';
  return (
    <li className="grid grid-cols-[auto_1fr] items-start gap-x-3 sm:flex">
      <span className={cn('flex h-6 items-center', high ? 'text-flag' : 'text-fg-2')}>
        <Icon className="size-4" aria-hidden />
        <span className="sr-only">{SEVERITY_LABEL[item.severity]}:</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body font-medium text-fg">{item.title}</p>
        <p className="text-body text-fg-2">{item.reason}</p>
      </div>
      <div className="col-start-2 mt-2 sm:mt-0">
        <Button asChild size="sm" variant={high ? 'urgent' : 'secondary'}>
          <Link to={item.action.href} aria-label={`${item.action.label}: ${item.title}`}>
            {item.action.label}
          </Link>
        </Button>
      </div>
    </li>
  );
}

export function NeedsAttention({ items }: { items: readonly AttentionItem[] }) {
  const [expanded, setExpanded] = useState(false);
  const headingId = useId();
  const visible = expanded ? items : items.slice(0, VISIBLE);
  return (
    <section aria-labelledby={headingId}>
      <CardHeader id={headingId} title={<>Needs attention{items.length > 0 ? <span className="text-body font-normal text-fg-2">{` ${items.length} item${items.length === 1 ? '' : 's'}, most important first`}</span> : null}</>} />
      <CardBody className="pt-3">
        {items.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="Nothing needs your attention" body="Balances are fresh, bills are covered and nothing looks unusual. Check back after the next sync." />
        ) : (
          <ol className="flex flex-col gap-6">
            {visible.map((item) => (
              <Row key={item.id} item={item} />
            ))}
          </ol>
        )}
        {items.length > VISIBLE ? (
          <Button variant="ghost" size="sm" className="mt-4" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? 'Show fewer' : `Show ${items.length - VISIBLE} more (lower priority)`}
          </Button>
        ) : null}
      </CardBody>
    </section>
  );
}
