import {
  ArrowLeftRight,
  Briefcase,
  Car,
  CircleDashed,
  Coins,
  CreditCard,
  GraduationCap,
  HandHeart,
  HeartPulse,
  Home,
  Landmark,
  Percent,
  PiggyBank,
  Plane,
  Repeat,
  Shield,
  ShoppingBag,
  ShoppingBasket,
  Tag,
  Utensils,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { useMemo } from 'react';
import type { Category } from '@shared/schemas/api';
import { useCategories } from '../lib/api';
import { cn } from '../lib/cn';

const ICONS: Record<string, LucideIcon> = {
  home: Home,
  zap: Zap,
  'shopping-basket': ShoppingBasket,
  utensils: Utensils,
  car: Car,
  shield: Shield,
  repeat: Repeat,
  'shopping-bag': ShoppingBag,
  'heart-pulse': HeartPulse,
  'hand-heart': HandHeart,
  'graduation-cap': GraduationCap,
  plane: Plane,
  percent: Percent,
  'circle-dashed': CircleDashed,
  briefcase: Briefcase,
  'piggy-bank': PiggyBank,
  coins: Coins,
  'arrow-left-right': ArrowLeftRight,
  'credit-card': CreditCard,
  landmark: Landmark,
  tag: Tag,
};

export const ICON_NAMES = Object.keys(ICONS);

export function categoryColor(category: Pick<Category, 'colorIndex'> | undefined): string {
  if (!category || category.colorIndex === null) return 'var(--fg-2)';
  return `var(--cat-${category.colorIndex})`;
}

export function CategoryIcon({ icon, className }: { icon: string; className?: string }) {
  const Icon = ICONS[icon] ?? Tag;
  return <Icon className={cn('size-4', className)} aria-hidden />;
}

export function useCategoryLookup() {
  const query = useCategories();
  return useMemo(() => {
    const map = new Map((query.data ?? []).map((c) => [c.id, c]));
    return { map, list: query.data ?? [], get: (id: string | null | undefined) => (id ? map.get(id) : undefined), isLoading: query.isLoading };
  }, [query.data, query.isLoading]);
}

/** Category hues belong to charts that compare categories. Everywhere else the icon is neutral. */
export function CategoryIconTile({ icon }: { icon: string }) {
  return (
    <span className="flex size-6 shrink-0 items-center justify-center text-fg-2">
      <CategoryIcon icon={icon} />
    </span>
  );
}

export function CategoryChip({ categoryId, className, showName = true }: { categoryId: string | null; className?: string; showName?: boolean }) {
  const { get } = useCategoryLookup();
  const category = get(categoryId);
  if (!category) {
    return (
      <span className={cn('inline-flex min-w-0 items-center gap-2 text-fg-2', className)}>
        <span className="flex size-6 shrink-0 items-center justify-center">
          <CircleDashed className="size-4" aria-hidden />
        </span>
        {showName ? <span className="truncate">Uncategorized</span> : null}
      </span>
    );
  }
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-2', className)}>
      <CategoryIconTile icon={category.icon} />
      {showName ? <span className="truncate text-fg">{category.name}</span> : null}
    </span>
  );
}

export function CategoryDot({ categoryId }: { categoryId: string }) {
  const { get } = useCategoryLookup();
  return <span className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: categoryColor(get(categoryId)) }} aria-hidden />;
}
