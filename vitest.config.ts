import { defineConfig } from 'vitest/config';

// Everything here runs in plain Node. No jsdom, so a DOM dependency fails loudly.
const project = (name: string, root: string) => ({
  test: { name, root, environment: 'node' as const, include: ['test/**/*.test.ts'] },
});

export default defineConfig({
  test: {
    projects: [
      project('sim', 'packages/sim'),
      project('render', 'packages/render'),
      project('web', 'apps/web'),
    ],
  },
});
