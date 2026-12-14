import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { marked } from 'marked'
import hljs from 'highlight.js'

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
await write('bench/run.js', (await read('bench/run.js')).replace('../src/utm.js', '../dist/utm.js'))

const sans = 'node_modules/@fontsource-variable/manrope'
const mono = 'node_modules/@fontsource/ibm-plex-mono'
await copy(sans + '/files/manrope-latin-wght-normal.woff2', 'sans.woff2')
await copy(mono + '/files/ibm-plex-mono-latin-400-normal.woff2', 'mono.woff2')
const geo = import.meta.resolve('d3-geo')
const array = createRequire(geo).resolve('d3-array')
const internmap = createRequire(array).resolve('internmap')
const license = entry => join(dirname(entry), '..', 'LICENSE')
const notices = ['LICENSE', 'THIRD_PARTY_NOTICES.md', sans + '/LICENSE', mono + '/LICENSE',
  'node_modules/world-atlas/LICENSE', 'node_modules/d3-geo/LICENSE', license(array), license(internmap)]
await write('licenses.txt', (await Promise.all(notices.map(read))).join('\n\n'))

const layout = await read('site/layout.html')
function page(title, body, { root = './', head = '' } = {}) {
  return layout.replaceAll('{{root}}', root).replace('{{head}}', head)
    .replace('{{title}}', title).replace('{{body}}', () => body)
}

await write('bench/index.html', page('Playground · proj4fast', await read('bench/index.html'), {
  root: '../',
  head: `<link rel="stylesheet" href="./style.css">
  <script src="./proj4.js"></script>
  <script type="module" src="./page.js"></script>`,
}))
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
