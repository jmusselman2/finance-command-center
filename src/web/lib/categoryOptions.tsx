import type { Category } from '@shared/schemas/api';
import { categoryColor, CategoryIcon } from '../components/category';
import type { SelectOption } from '../components/ui/select';

export function categoryOptions(categories: readonly Category[], options: { includeUncategorized?: boolean; includeAll?: boolean } = {}): SelectOption[] {
  const result: SelectOption[] = [];
  if (options.includeAll) result.push({ value: '__all', label: 'All categories' });
  if (options.includeUncategorized) result.push({ value: 'uncategorized', label: 'Uncategorized' });
  const order = (c: Category) => (c.treatment === 'expense' ? 0 : c.treatment === 'income' ? 1 : 2);
  for (const category of [...categories].filter((c) => !c.archived).sort((a, b) => order(a) - order(b))) {
    result.push({
      value: category.id,
      label: category.name,
      group: category.treatment === 'expense' ? category.groupName : category.treatment === 'income' ? 'Income' : 'Transfers (not spending)',
      icon: (
        <span style={{ color: categoryColor(category) }} className="flex">
          <CategoryIcon icon={category.icon} />
        </span>
      ),
    });
  }
  return result;
}
