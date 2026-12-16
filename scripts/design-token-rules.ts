/**
 * Class names that may not appear in the web app. Tailwind silently ignores a class whose token
 * does not exist, so a retired name would lose its styling without any error.
 */
const RETIRED_COLORS = 'fg-3|border|accent-soft|(?:positive|negative|warning|info)(?:-soft)?';

const RULES: readonly RegExp[] = [
  // Spacing stays on the 4px grid: 4/8/12/16/24/32/48 → 1/2/3/4/6/8/12.
  /\b(?:-)?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-(?:5|7|9|10|11|14|16|20|24|0\.5|1\.5|2\.5|3\.5|px)\b/gu,
  /\btext-\[\d+(?:px|rem)\]/gu,
  // Weights are 400/500/600. The 300 weight exists only inside the hero token.
  /\bfont-(?:thin|extralight|light|bold|extrabold|black)\b/gu,
  new RegExp(`\\b(?:text|bg|border|ring|fill|stroke|divide|outline)-(?:${RETIRED_COLORS})(?![-\\w])`, 'gu'),
  new RegExp(`var\\(--(?:${RETIRED_COLORS}|shadow)\\)`, 'gu'),
  /\b(?:shadow-card|rounded-md|rounded-lg|underline-inferred)\b/gu,
];

/** Every banned class or variable in the text, in the order they appear. */
export function findDesignProblems(source: string): string[] {
  return RULES.flatMap((rule) => [...source.matchAll(rule)])
    .sort((a, b) => a.index - b.index)
    .map((match) => match[0]);
}
