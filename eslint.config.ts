import { globalIgnores } from 'eslint/config'
import { fileURLToPath } from 'node:url'
import { configureVueProject, defineConfigWithVueTs, vueTsConfigs } from '@vue/eslint-config-typescript'
import pluginVue from 'eslint-plugin-vue'
import pluginPlaywright from 'eslint-plugin-playwright'
import pluginVitest from '@vitest/eslint-plugin'
import pluginOxlint from 'eslint-plugin-oxlint'
import skipFormatting from 'eslint-config-prettier/flat'

// The Vue config globs every `.vue` file under `rootDir` and its own ignore list does not prune
// the walk (its patterns are made absolute, the glob's entries are relative), so with the default
// root it walks and reads every worktree under `.claude/` (tens of thousands of files, then an
// out-of-memory crash). All `.vue` files live in `src/`, so the root is `src/`.
configureVueProject({
  scriptLangs: ['ts'],
  rootDir: fileURLToPath(new URL('./src', import.meta.url)),
})

export default defineConfigWithVueTs(
  {
    name: 'app/files-to-lint',
    files: ['**/*.{vue,ts,mts,tsx}'],
  },

  globalIgnores(['**/dist/**', '**/dist-ssr/**', '**/coverage/**', '**/.claude/**', '**/docs/claude-setup/**']),
  // wa-sqlite's VFS, vendored with one fix (src/db/vfs/, MTKR-388): kept as upstream wrote it, so
  // `--fix` never rewrites it. `.oxlintrc.json` ignores it too.
  globalIgnores(['src/db/vfs/*.js']),

  ...pluginVue.configs['flat/essential'],
  vueTsConfigs.recommended,

  {
    ...pluginPlaywright.configs['flat/recommended'],
    files: ['e2e/**/*.{test,spec}.{js,ts,jsx,tsx}'],
  },

  {
    ...pluginVitest.configs.recommended,
    files: ['src/**/__tests__/*', 'scripts/__tests__/*'],
    rules: {
      ...pluginVitest.configs.recommended.rules,
      // Vitest supports `expect(value, message)`; allow the message argument.
      'vitest/valid-expect': ['error', { maxArgs: 2 }],
      // Helpers named expect… (expectPeriod, expectBase, expectCsvRoundTrip) assert too.
      'vitest/expect-expect': ['error', { assertFunctionNames: ['expect', 'expect*'] }],
    },
  },

  ...pluginOxlint.buildFromOxlintConfigFile('.oxlintrc.json'),

  skipFormatting,
)
