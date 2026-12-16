import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge must know the custom design tokens; otherwise it treats `text-caption`
 * (a font size) and `text-fg-2` (a color) as the same group and drops the size.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'body', 'emph', 'section', 'title', 'kpi', 'hero'],
      color: ['bg', 'surface', 'raised', 'hover', 'water', 'held', 'held-fg', 'flag', 'flag-soft', 'border-strong', 'fg', 'fg-2', 'accent', 'accent-bg', 'accent-bg-hover', 'accent-fg', 'overlay'],
      radius: ['sm', 'full'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
