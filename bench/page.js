import { createTransform, utm, utmFor } from '../dist/proj4fast.js'
import { benchmark } from './run.js'

const el = id => document.getElementById(id)
const value = id => el(id).valueAsNumber
const format = value => value.toLocaleString('en-US')

function update(inverse) {
  const note = el('notice')
  try {
    let projection
    if (inverse) {
      projection = utm(value('zone'), el('hem').value)
      const [lon, lat] = projection.inverse(value('east'), value('north'))
      el('lon').value = lon.toFixed(10)
      el('lat').value = lat.toFixed(10)
    } else {
      const lon = value('lon')
      const lat = value('lat')
      projection = utmFor(lon, lat)
      const [east, north] = projection.forward(lon, lat)
      el('east').value = east.toFixed(5)
      el('north').value = north.toFixed(5)
      el('zone').value = projection.zone
      el('hem').value = projection.hemisphere
    }
    el('epsg').textContent = 'EPSG ' + projection.epsg
    note.className = ''
    note.textContent = 'Zone ' + projection.zone + projection.hemisphere +
      ' · Central meridian ' + projection.meridian + '° · Metres from the WGS84 projection'
  } catch (error) {
    note.className = 'error'
    note.textContent = error.message
    el('epsg').textContent = ''
    for (const id of inverse ? ['lon', 'lat'] : ['east', 'north']) el(id).value = ''
  }
}

for (const name of ['lon', 'lat', 'east', 'north', 'zone', 'hem']) {
  el(name).addEventListener('input', () => update(!['lon', 'lat'].includes(name)))
}
update(false)

function setMode(custom) {
  el('auto').hidden = custom
  el('custom').hidden = !custom
  el('custom-mode').setAttribute('aria-pressed', String(custom))
  el('auto-mode').setAttribute('aria-pressed', String(!custom))
}
el('auto-mode').onclick = () => setMode(false)
el('custom-mode').onclick = () => setMode(true)

const presets = {
  mercator: ['EPSG:3857', '103.8198, 1.3521'],
  singapore: ['EPSG:32648', '103.8198, 1.3521'],
  lambert: ['+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m', '2.3522, 48.8566'],
  geocentric: ['+proj=geocent +datum=WGS84 +units=m', '151.2153, -33.8568, 23']
}
function readCRS(id) {
  const text = el(id).value.trim()
  if (text.startsWith('{')) return JSON.parse(text)
  if (/^epsg:\d+$/i.test(text)) return text.toUpperCase()
  return text
}

function convert() {
  const message = el('details')
  try {
    const point = el('point').value.trim().split(/\s*,\s*|\s+/).map(v => v === '' ? NaN : Number(v))
    if (point.length < 2 || point.length > 4 || !point.every(Number.isFinite)) {
      throw new Error('Enter two to four finite numbers separated by commas or spaces.')
    }
    const transform = createTransform(readCRS('source'), readCRS('target'))
    const output = point.length === 2 ? transform.forward(...point) : transform.forward(point)
    if (!output.every(Number.isFinite)) throw new Error('No finite result for this coordinate. Check the CRS and values.')
    el('result').value = output.join(', ')
    message.className = ''
    const engine = point.length === 2 ? transform.engine : 'proj4'
    message.textContent = 'Transform · ' + ({
      utm: 'WGS84 UTM', 'web-mercator': 'Web Mercator',
      'utm-web-mercator': 'UTM and Web Mercator', proj4: 'proj4js'
    })[engine]
  } catch (error) {
    el('result').value = ''
    message.className = 'error'
    message.textContent = error.message || String(error)
  }
}
el('custom').onsubmit = event => {
  event.preventDefault()
  convert()
}
for (const id of ['source', 'target', 'point']) {
  el(id).oninput = () => {
    el('result').value = ''
    el('details').textContent = ''
    if (id !== 'point') el('preset').value = 'custom'
  }
}
el('preset').onchange = () => {
  const preset = presets[el('preset').value]
  if (!preset) return
  el('source').value = 'EPSG:4326'
  el('target').value = preset[0]
  el('point').value = preset[1]
  convert()
}
el('swap').onclick = () => {
  if (!el('result').value) convert()
  if (!el('result').value) return
  const from = el('source').value
  el('source').value = el('target').value
  el('target').value = from
  el('point').value = el('result').value
  el('preset').value = 'custom'
  convert()
}
convert()

const labels = {
  fresh: 'proj4 · new projection',
  cached: 'proj4 · reused projection',
  scalar: 'Single point',
  into: 'Single point · reused output',
  typed: 'Typed array · synchronous',
  copied: 'Batch · including both copies',
  resident: 'Batch · data in place',
  gridCached: 'Grid · reused proj4',
  grid: 'Grid · data in place'
}

const rows = new Map()
const status = el('status')
el('run').onclick = async () => {
  const count = Number(el('count').value)
  el('run').disabled = el('count').disabled = true
  el('save').hidden = true
  el('results').hidden = false
  el('rows').replaceChildren()
  rows.clear()
  for (const id of ['forward', 'inverse', 'setup']) el(id).textContent = '…'
  status.className = ''
  status.textContent = 'Preparing ' + format(count) + ' points…'
  const baseline = {}
  try {
    const results = await benchmark(window.proj4, {
      count,
      onProgress({ direction, method, meta, row }) {
        status.textContent = 'Measuring ' + direction + ' · ' + labels[method]
        el('setup').textContent = meta.setupMs.toFixed(2) + ' ms'
        if (!row) return
        if (method === 'resident') el(direction).textContent = row.ms.toFixed(3) + ' ms'
        if (!rows.has(method)) {
          const tr = el('rows').insertRow()
          tr.dataset.method = method
          for (const value of [labels[method], format(row.n), '…', '…']) tr.insertCell().textContent = value
          rows.set(method, tr)
        }
        const td = rows.get(method).cells[direction === 'forward' ? 2 : 3]
        td.textContent = row.ns.toFixed(2) + ' ns'
        if (method === 'cached' || method === 'gridCached') baseline[direction] = row.ns
        else if (method !== 'fresh') {
          const ratio = document.createElement('span')
          ratio.textContent = (baseline[direction] / row.ns).toFixed(1) + '×'
          td.append(ratio)
        }
      }
    })
    const { backend, workers, transport, proj4 } = results.meta
    status.textContent = [format(count) + ' points', backend, workers + ' workers',
      transport, 'proj4js ' + proj4].join(' · ')
    if (el('save').href.startsWith('blob:')) URL.revokeObjectURL(el('save').href)
    el('save').href = URL.createObjectURL(new Blob([JSON.stringify(results, null, 2)], { type: 'application/json' }))
    el('save').hidden = false
  } catch (error) {
    status.className = 'error'
    status.textContent = error.message
  } finally {
    el('run').disabled = el('count').disabled = false
  }
}
