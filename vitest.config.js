import { defineConfig } from 'vite-plus'

export default defineConfig({
  test: { include: ['test/oracles/*.property.test.mjs'], testTimeout: 60000 },
})
