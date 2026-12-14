import { mkdir, readFile, writeFile, copyFile, unlink } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { build } from 'esbuild'
import { marked } from 'marked'
import hljs from 'highlight.js'
import { feature } from 'topojson-client'

const output = '.scratch/site/'
const read = path => readFile(path, 'utf8')
const write = (file, data) => writeFile(output + file, data)
const copy = (src, dest = src) => copyFile(src, output + dest)
const json = async path => JSON.parse(await read(path))
const repo = 'https://github.com/natanelia/proj4fast/blob/main/'
for (const dir of ['bench', 'dist']) await mkdir(output + dir, { recursive: true })
for (const file of ['mark.svg', 'style.css', 'ui.js']) await copy('site/' + file, file)
for (const file of ['utm.js', 'proj4fast.js', 'worker.js']) await copy('dist/' + file)
for (const file of ['style.css', 'page.js']) await copy('bench/' + file)
await copy('node_modules/proj4/dist/proj4.js', 'bench/proj4.js')
await write('bench/index.html', (await read('bench/index.html'))
  .replaceAll('"/bench/', '"./').replace('"/proj4.js"', '"./proj4.js"')
  .replace('<strong>', '<a href="../" style="color:inherit;text-decoration:none"><strong>')
  .replace('</strong>', '</strong></a>'))
await write('bench/run.js', (await read('bench/run.js')).replace('../src/utm.js', '../dist/utm.js'))

const sans = 'node_modules/@fontsource-variable/manrope'
const mono = 'node_modules/@fontsource/ibm-plex-mono'
await copy(sans + '/files/manrope-latin-wght-normal.woff2', 'sans.woff2')
await copy(mono + '/files/ibm-plex-mono-latin-400-normal.woff2', 'mono.woff2')
const atlas = await json('node_modules/world-atlas/land-110m.json')
await write('land.json', JSON.stringify(feature(atlas, atlas.objects.land),
  (_, n) => typeof n === 'number' ? Math.round(n * 1000) / 1000 : n))
await build({
  stdin: {
    contents: await read('site/globe.js'),
    resolveDir: join(process.cwd(), output),
  },
  external: ['./dist/utm.js'], bundle: true, minify: true, format: 'esm', outfile: output + 'globe.js',
})
await unlink(output + 'land.json')
const geo = import.meta.resolve('d3-geo')
const array = createRequire(geo).resolve('d3-array')
const internmap = createRequire(array).resolve('internmap')
const license = entry => join(dirname(entry), '..', 'LICENSE')
const notices = ['LICENSE', 'THIRD_PARTY_NOTICES.md', sans + '/LICENSE', mono + '/LICENSE',
  'node_modules/world-atlas/LICENSE', 'node_modules/d3-geo/LICENSE', license(array), license(internmap)]
await write('licenses.txt', (await Promise.all(notices.map(read))).join('\n\n'))

const layout = await read('site/layout.html')
const page = (title, body) => layout.replace('{{title}}', title).replace('{{body}}', () => body)
const { rows } = await json('bench/results-shared.json')
const methods = { cached: 'Reused proj4js', scalar: 'Scalar calls', typed: 'Typed arrays',
  copied: 'Shared pool + copies', resident: 'Shared pool in place' }
const chart = ['forward', 'inverse'].map(dir => {
  const ms = method => rows.find(r => r.direction === dir && r.method === method).ms
  return '<div data-series="' + dir + '"' + (dir === 'inverse' ? ' hidden' : '') + '>' +
    Object.entries(methods).map(([key, title]) =>
      '<div class="bar"><span>' + title + '</span><div><i style="width:' +
      (100 * ms(key) / ms('cached')) + '%"></i></div><strong>' + ms(key).toFixed(2) +
      ' ms</strong></div>').join('') + '</div>'
}).join('')
const home = (await read('site/home.html')).replace('{{chart}}', chart)
  .replace('{{version}}', (await json('package.json')).version)
await write('index.html', page('proj4fast · Coordinate transforms for the web', home))

// Render the trusted, versioned guide at build time. Keep links to source files
// on GitHub so the static site needs no source checkout or Markdown runtime.
const links = []
marked.use({
  renderer: {
    heading({ depth, text }) {
      const id = text.toLowerCase().replaceAll(' ', '-')
      if (depth === 2) links.push('<a href="#' + id + '">' + text + '</a>')
      return '<h' + depth + ' id="' + id + '">' + text + '</h' + depth + '>'
    },
    code({ text, lang }) {
      const code = hljs.highlight(text, { language: lang }).value
      return '<div class="sample"><button class="copy">Copy</button><pre><code>' +
        code + '</code></pre></div>'
    },
  },
})
const html = marked.parse(await read('docs/guide.md')).replaceAll('href="../', 'href="' + repo)
  .replaceAll('<table>', '<div class="table"><table>').replaceAll('</table>', '</table></div>')
const docs = '<div class="wrap docs"><aside><div class="eyebrow">On this page</div>' +
  links.join('') + '</aside><article>' + html + '</article></div>'
await write('docs.html', page('Developer guide · proj4fast', docs))
