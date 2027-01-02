import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

const root = join(import.meta.dirname, '..');
const src = join(root, 'src');
const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));

// The DOM and Node are already compile errors in src (see tsconfig.json). These are plain JS,
// so the compiler allows them. Trig, exp, log and pow may differ between JS engines.
const FORBIDDEN =
  /\bMath\.(random|sin|cos|tan|asin|acos|atan2?|exp|log(2|10|1p)?|pow|cbrt|hypot)\b|\bDate\b|\bperformance\b|\bcrypto\b|\bIntl\b|\*\*[^/]/;

const withoutComments = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

test('there are source files to check', () => expect(files.length).toBeGreaterThan(0));

test.each(files)('%s is deterministic and imports only sim files', (file) => {
  const code = withoutComments(readFileSync(join(src, file), 'utf8'));
  expect(code).not.toMatch(FORBIDDEN);
  for (const [, specifier] of code.matchAll(/(?<!['"])\b(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)) {
    expect(specifier).toMatch(/^\.\//);
  }
});

test('the package has no runtime dependencies', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  expect(pkg.dependencies ?? {}).toEqual({});
});
