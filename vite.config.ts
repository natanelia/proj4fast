import { defineConfig } from 'vite-plus'
import { readFileSync } from 'node:fs'
import { feature } from 'topojson-client'
import pack from './tools/bundle.js'

export default defineConfig({
  pack,
  publicDir: false,
  plugins: [{
    name: 'atlas-land',
    resolveId(id) { if (id === 'virtual:land') return '\0virtual:land' },
    load(id) {
      if (id !== '\0virtual:land') return
      const atlas = JSON.parse(readFileSync('node_modules/world-atlas/land-110m.json', 'utf8'))
      const land = feature(atlas, atlas.objects.land)
      return 'export default ' + JSON.stringify(land,
        (_, n) => typeof n === 'number' ? Math.round(n * 1000) / 1000 : n)
    },
  }],
  build: {
    outDir: '.scratch/site', emptyOutDir: true, minify: true,
    lib: { entry: 'site/globe.js', formats: ['es'], fileName: () => 'globe.js' },
    rolldownOptions: { external: ['./dist/utm.js'] },
  },
  fmt: { singleQuote: true, semi: false },
  lint: {
    ignorePatterns: ['dist/**', 'src/kernels.js', 'src/coefficients.js', 'src/mercator-table.js'],
    // The kernels and tests allocate arrays with a known capacity.
    rules: { 'unicorn/no-new-array': 'off' },
    overrides: [
      { files: ['test/types.ts'], rules: { 'no-unused-vars': 'off', 'no-unused-expressions': 'off' } },
    ],
  },
})
