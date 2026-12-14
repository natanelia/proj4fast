import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'

const license = await readFile('LICENSE', 'utf8')
const options = {
  banner: { js: '/*!\n' + license + '*/' },
  bundle: true, format: 'esm', minify: true, outdir: 'dist',
  platform: 'browser', target: 'es2020', legalComments: 'inline',
  // Preserve embedded newlines in upstream error messages as escapes.
  supported: { 'template-literal': false },
  // Use the official release bundle, including its version and projection set.
  mainFields: ['main', 'module']
}

// Keep the full proj4js runtime out of the UTM worker's startup path.
await build({
  ...options, entryPoints: { utm: 'src/utm.js', worker: 'src/worker.js' },
  plugins: [{
    name: 'lazy-general-transform',
    setup(builder) {
      builder.onResolve({ filter: /^\.\/index\.js$/ }, () => ({
        path: './proj4fast.js', external: true
      }))
    }
  }]
})
const notices = await readFile('THIRD_PARTY_NOTICES.md', 'utf8')
const result = await build({ ...options, entryPoints: { proj4fast: 'src/index.js' }, write: false })
await writeFile('dist/proj4fast.js', '/*!\n' + notices + '*/\n' + result.outputFiles[0].text)
