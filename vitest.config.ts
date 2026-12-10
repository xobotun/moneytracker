import { fileURLToPath } from 'node:url'
import { mergeConfig, defineConfig, configDefaults } from 'vitest/config'
import viteConfig from './vite.config'

// The suite runs in one zone, Europe/Berlin, whatever the machine's or the runner's `TZ`;
// `MT_TEST_TZ` picks another one (`scripts/test-zones.mjs`). Set before any worker starts.
process.env.TZ = process.env.MT_TEST_TZ ?? 'Europe/Berlin'

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'jsdom',
      setupFiles: ['./vitest.setup.ts'],
      // .claude/worktrees: other branches checked out by agents, not this one's tests.
      exclude: [...configDefaults.exclude, 'e2e/**', '**/*.live.spec.ts', '**/*.samples.spec.ts', '.claude/worktrees/**'],
      root: fileURLToPath(new URL('./', import.meta.url)),
      server: {
        deps: {
          inline: ['wa-sqlite'],
        },
      },
    },
  }),
)
