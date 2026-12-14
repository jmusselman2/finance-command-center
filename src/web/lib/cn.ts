import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * tailwind-merge must know the custom design tokens; otherwise it treats `text-caption`
 * (a font size) and `text-fg-2` (a color) as the same group and drops the size.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: ['caption', 'body', 'emph', 'section', 'title', 'kpi'],
      color: ['bg', 'surface', 'raised', 'hover', 'border', 'border-strong', 'fg', 'fg-2', 'fg-3', 'accent', 'accent-bg', 'accent-bg-hover', 'accent-fg', 'accent-soft', 'positive', 'positive-soft', 'negative', 'negative-soft', 'warning', 'warning-soft', 'info', 'info-soft', 'overlay'],
      radius: ['sm', 'md', 'lg', 'full'],
    },
  },
});

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
