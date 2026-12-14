/**
 * Design-token guard: spacing on the 4px grid (4/8/12/16/24/32/48 → 1/2/3/4/6/8/12),
 * no arbitrary font sizes, weights limited to 400/500/600. `npm run lint:design`.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const OFF_GRID = /\b(?:-)?(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-(?:5|7|9|10|11|14|16|20|24|0\.5|1\.5|2\.5|3\.5|px)\b/gu;
const ARBITRARY_TEXT = /\btext-\[\d+(?:px|rem)\]/gu;
const WEIGHTS = /\bfont-(?:thin|extralight|light|bold|extrabold|black)\b/gu;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css)$/u.test(name) ? [path] : [];
  });
}

const problems: string[] = [];
for (const file of files('src/web')) {
  const lines = readFileSync(file, 'utf8').split('\n');
  lines.forEach((line, index) => {
    for (const pattern of [OFF_GRID, ARBITRARY_TEXT, WEIGHTS]) {
      for (const match of line.matchAll(pattern)) problems.push(`${file}:${index + 1} ${match[0]}`);
    }
  });
}
if (problems.length > 0) {
  console.error(`Design token violations:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('Design tokens OK: spacing on the 4px grid, type scale and weights only.');
