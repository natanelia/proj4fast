import { readFileSync } from 'node:fs'

const license = readFileSync('LICENSE', 'utf8')
const notices = readFileSync('THIRD_PARTY_NOTICES.md', 'utf8')

// Build separate entry points so the small UTM module can run on its own.
// The worker only requests the general proj4js engine when a job needs it.
const options = {
  format: 'esm', platform: 'browser', target: 'es2020',
  minify: true, clean: false, dts: false, fixedExtension: false,
  banner: { js: '/*!\n' + license + '*/' },
}

export default [
  {
    ...options, entry: { proj4fast: 'src/index.js' },
    deps: { alwaysBundle: [/^proj4\//], onlyBundle: ['proj4'] },
    banner: { js: '/*!\n' + notices + '\n' + license + '*/' },
  },
  { ...options, entry: { utm: 'src/utm.js' } },
  {
    ...options, entry: { worker: 'src/worker.js' },
    plugins: [{
      name: 'lazy-general-transform',
      resolveId(id) {
        if (id === './index.js') return { id: './proj4fast.js', external: true }
      },
    }],
  },
]
