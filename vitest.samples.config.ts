import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig } from 'vitest/config'
import viteConfig from './vite.config'

// The suite runs in one zone, Europe/Berlin, whatever the machine's or the runner's `TZ`;
// `MT_TEST_TZ` picks another one (`scripts/test-zones.mjs`). Set before any worker starts.
process.env.TZ = process.env.MT_TEST_TZ ?? 'Europe/Berlin'

// The local check over Pavel's real bank statements (`*.samples.spec.ts`), run with
// `npm run test:samples`. Kept out of `test:unit` and CI: the files live only in the git-ignored
// `report-samples/` of the main checkout (`MT_SAMPLES_DIR` points elsewhere). Every suite is
// skipped when that folder is absent.
//
// Merged over vite.config, not vitest.config, for the same reason as the live config: the unit
// config's `exclude` drops `*.samples.spec.ts`, and mergeConfig concatenates arrays.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Node, not jsdom: pdf.js runs here with its own worker, and no DOM is needed.
      environment: 'node',
      include: ['src/**/*.samples.spec.ts'],
      testTimeout: 300_000,
      hookTimeout: 300_000,
      root: fileURLToPath(new URL('./', import.meta.url)),
      server: {
        deps: {
          inline: ['wa-sqlite'],
        },
      },
    },
  }),
)
