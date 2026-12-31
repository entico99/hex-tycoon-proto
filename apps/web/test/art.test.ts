import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { RESEARCH, RESOURCES, STRUCTURES } from '@hex/sim';
import { expect, test } from 'vitest';
import { ART, THUMBS } from '../src/art.ts';
import { buildingIcon, goodsIcon, techIcon } from '../src/icons.ts';

/** Every address of a file in here, however deep. */
const files = (value: unknown): string[] =>
  (typeof value === 'string' ? (value.startsWith('art/') ? [value] : [])
    : value && typeof value === 'object' ? Object.values(value).flatMap(files) : []);

test('every picture that the manifest names exists', () => {
  const named = files([ART, THUMBS]);
  expect(named.length).toBeGreaterThan(0);
  expect(named.filter((f) => !existsSync(fileURLToPath(new URL(`../public/${f}`, import.meta.url))))).toEqual([]);
});

test('every building, good and technology on a button has a picture or a shape', () => {
  for (const { id } of STRUCTURES) expect(buildingIcon(id)).toMatch(/^(art\/|data:image\/svg)/);
  for (const { id } of RESOURCES) expect(goodsIcon(id)).toBeDefined();
  for (const tech of RESEARCH) expect(techIcon(tech)).toBeDefined();
});
