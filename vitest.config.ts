import { svelte } from '@sveltejs/vite-plugin-svelte'
import { svelteTesting } from '@testing-library/svelte/vite'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [svelte(), svelteTesting()],
  test: {
    // A simulated browser takes longer to start than most test files take to
    // run. Tests that need one (components, DOM events) start with the line
    // `// @vitest-environment jsdom`.
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    // Agent worktrees under .claude/ carry their own copy of the tests.
    exclude: [...configDefaults.exclude, '.claude/**'],
  },
})
