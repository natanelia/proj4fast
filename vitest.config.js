import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['test/oracles/*.property.test.mjs'], testTimeout: 60000 },
})
