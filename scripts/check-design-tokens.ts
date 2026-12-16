/** Design-token guard: fails on any class name listed in design-token-rules.ts. `npm run lint:design`. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { findDesignProblems } from './design-token-rules';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.(tsx?|css)$/u.test(name) ? [path] : [];
  });
}

const problems = files('src/web').flatMap((file) =>
  readFileSync(file, 'utf8')
    .split('\n')
    .flatMap((line, index) => findDesignProblems(line).map((problem) => `${file}:${index + 1} ${problem}`)),
);
if (problems.length > 0) {
  console.error(`Design token violations:\n${problems.join('\n')}`);
  process.exit(1);
}
console.log('Design tokens OK: spacing, type and colors use the system only.');
