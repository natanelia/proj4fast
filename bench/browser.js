import { chromium, firefox, webkit } from 'playwright-core'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { serve } from './serve.js'
import { report } from './run.js'
import { projections } from '../test/projections.js'

const testOnly = process.argv.includes('--test')
const engines = [firefox, webkit].filter(engine => process.argv.includes('--' + engine.name()))
if (engines.length > 1 || (engines.length && !testOnly)) {
  throw new Error('Use either --firefox or --webkit with --test. Timing reports use Chrome.')
}
const engine = engines[0] ?? chromium
const browser = await engine.launch(engine === chromium
  ? (process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
  : {})
const options = {
  count: Number(process.env.POINTS || 5000000),
  workers: process.env.WORKERS === undefined ? undefined : Number(process.env.WORKERS),
  full: process.argv.includes('--full')
}
const transforms = process.argv.includes('--transforms')
const errors = []

async function open(isolated, task) {
  const server = await serve(0, isolated)
  const page = await browser.newPage()
  page.on('pageerror', error => errors.push(error))
  page.on('console', msg => {
    if (msg.type() === 'log') console.log(msg.text())
  })
  try {
    await page.goto(server.url)
    assert.equal(await page.evaluate(() => crossOriginIsolated), isolated)
    await task(page)
  } finally {
    await page.close()
    server.close()
  }
}

async function smoke(page, modulePath = '/src/utm.js') {
  const result = await page.evaluate(async path => {
    const { utm, createBatch } = await import(path)
    const { fill } = await import('/bench/run.js')
    const batch = await createBatch(310007, { workers: 4 })
    let max = 0
    let busy = false
    let cancelled = false
    try {
      if (batch.workers !== 4 || batch.transport !== (crossOriginIsolated ? 'shared' : 'transfer')) {
        throw new Error('Unexpected transport ' + batch.transport)
      }
      const p = utm(32, 'S')
      const src = new Float64Array(batch.data.length)
      for (const inverse of [false, true]) {
        for (const grid of [false, true]) {
          fill(src, grid, inverse)
          for (let i = 1; i < src.length; i += 2) {
            // Reflect north -> south without changing easting.
            src[i] = inverse ? 10000000 - src[i] : -Math.min(src[i], 80)
          }
          const expected = src.slice()
          p[inverse ? 'inverseBatch' : 'forwardBatch'](expected)
          for (const size of [1, 65535, 65536, 65537, 262145, 310007]) {
            batch.data.set(src)
            const promise = batch[inverse ? 'inverse' : 'forward'](p, size)
            if (batch.workers && size > 65536) {
              try { await batch.forward(p) } catch { busy = true }
            }
            const view = await promise
            if (view.length !== size * 2) throw new Error('Incorrect length')
            for (let i = 0; i < src.length; i++) {
              const value = i < size * 2 ? expected[i] : src[i]
              max = Math.max(max, Math.abs(batch.data[i] - value) * (inverse ? 112000 : 1))
            }
          }
        }
      }
      if (batch.workers) {
        const job = batch.inverse(p)
        batch.close()
        try { await job } catch { cancelled = true }
      }
    } finally {
      batch.close()
    }
    return { max, busy, cancelled, transport: batch.transport, workers: batch.workers, backend: batch.backend }
  }, modulePath)
  assert.ok(result.max < 1e-7, JSON.stringify(result))
  if (result.workers) assert.ok(result.busy && result.cancelled)
  console.log('Browser smoke test passed', modulePath, result)
}

async function checkPage(page) {
  await page.locator('#lat').fill('-33.8568')
  await page.locator('#lon').fill('151.2153')
  assert.equal(await page.locator('#epsg').innerText(), 'EPSG 32756')
  const east = await page.locator('#east').inputValue()
  await page.locator('#east').fill(String(Number(east) + 1))
  assert.ok(Math.abs(Number(await page.locator('#lon').inputValue()) - 151.2153) < 0.00002)
  await page.locator('#lat').fill('85')
  assert.equal(await page.locator('#east').inputValue(), '')
  await page.locator('#custom-mode').click()
  const result = async () => (await page.locator('#result').inputValue()).split(',').map(Number)
  assert.equal((await result()).length, 2)
  await page.locator('#preset').selectOption('geocentric')
  assert.equal((await result()).length, 3)
  await page.locator('#swap').click()
  const [lon, lat, z] = await result()
  assert.ok(Math.abs(lon - 151.2153) < 1e-9 && Math.abs(lat + 33.8568) < 1e-9 && Math.abs(z - 23) < 1e-6)
  await page.locator('#preset').selectOption('lambert')
  assert.ok((await result())[0] > 600000)
  await page.locator('#target').fill('UNKNOWN:9999')
  await page.locator('#convert').click()
  assert.equal(await page.locator('#result').inputValue(), '')
  assert.ok(await page.locator('#details.error').isVisible())
  await page.locator('#preset').selectOption('singapore')
  await page.locator('#point').fill('103.8, 1.3')
  await page.locator('#convert').click()
  assert.ok(Math.abs((await result())[0] - 366494.3674) < 0.0001)
  for (const width of [320, 390, 1280]) {
    await page.setViewportSize({ width, height: 920 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.argv.includes('--preview')) {
      await page.screenshot({ path: '.scratch/custom-' + width + '.png', fullPage: true })
    }
  }
  await page.reload()
  await page.locator('#count').selectOption('50000')
  await page.locator('#run').click()
  await page.locator('#save').waitFor({ timeout: 30000 })
  assert.equal(await page.locator('#rows tr').count(), 9)
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 920 })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    if (process.argv.includes('--preview')) {
      await page.screenshot({ path: '.scratch/preview-' + width + '.png', fullPage: true })
    }
  }
  await page.route('**/src/worker.js', route => route.abort())
  const fallback = await page.evaluate(async () => {
    const { createBatch } = await import('/src/utm.js')
    const batch = await createBatch(200000)
    batch.close()
    return batch.transport
  })
  assert.equal(fallback, 'local')
  console.log('Interactive benchmark and blocked-worker fallback passed')
}

async function checkProjections(page) {
  let workerImports = 0
  const imports = async route => { workerImports++; await route.continue() }
  await page.route('**/dist/proj4fast.js', imports)
  await page.evaluate(async fixtures => {
    const { createTransform, createBatch, default: bundled } = await import('/dist/proj4fast.js')
    for (const { definition, point, name } of fixtures) {
      const expected = globalThis.proj4('EPSG:4326', definition)
      const transform = createTransform('EPSG:4326', definition, { exact: true })
      for (const key of ['forward', 'inverse']) {
        const input = key === 'forward' ? point : expected.forward(point)
        const output = expected[key](input)
        const data = new Float64Array(input)
        const fromArray = transform[key + 'Batch'](data, undefined, point.length)
        const result = bundled('EPSG:4326', definition)[key](input)
        if (output.some((x, i) => !Number.isFinite(x) || x !== result[i] || x !== fromArray[i])) {
          throw new Error('Projection mismatch in ' + name + ' ' + key)
        }
      }
    }
    const batch = await createBatch(158921, { workers: 3 })
    try {
      const p = createTransform('EPSG:32756', 'EPSG:4326')
      const data = batch.data
      for (let i = 0; i < data.length; i += 2) {
        data[i] = 151.2153 + i * 1e-7
        data[i+1] = -33.8568
      }
      const input = data.slice()
      await batch.inverse(p)
      await batch.forward(p)
      for (let i = 0; i < data.length; i++) {
        if (!(Math.abs(input[i] - data[i]) < 2e-9)) throw new Error('Reversed CRS worker routing')
      }
      data[0] = 78
      const forward = createTransform('EPSG:4326', 'EPSG:32756')
      const first = bundled('EPSG:32756', [data[0], data[1]])
      await batch.forward(forward)
      if (data[0] !== first[0] || data[1] !== first[1]) throw new Error('Mixed batch fallback')
      const custom = '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +ellps=GRS80'
      bundled.defs('EXAMPLE:LAMBERT', custom)
      const lambert = createTransform('EPSG:4326', 'EXAMPLE:LAMBERT')
      const sample = globalThis.proj4(custom, [3.5, 48])
      for (let i = 0; i < data.length; i += 2) {
        data[i] = 3.5
        data[i+1] = 48
      }
      await batch.forward(lambert, 158920)
      if (data[0] !== sample[0] || data[1] !== sample[1] || data.at(-1) !== 48) {
        throw new Error('Registered projection or partial count')
      }
      await batch.inverse(lambert, 158920)
      for (let i = 0; i < data.length; i += 2) {
        if (!(Math.abs(data[i] - 3.5) < 1e-8 && Math.abs(data[i+1] - 48) < 1e-8)) {
          throw new Error('Lambert round trip')
        }
      }
    } finally {
      batch.close()
    }
  }, projections)
  await page.unroute('**/dist/proj4fast.js', imports)
  assert.ok(workerImports > 0, 'The worker should have loaded the full module')
  // In a fresh pool, in-domain UTM must work without the general module.
  // Block it for mixed UTM and other plans to exercise both fallback paths.
  let blocked = 0
  const block = route => { blocked++; return route.abort() }
  await page.route('**/dist/proj4fast.js', block)
  await page.evaluate(async () => {
    const { createTransform, createBatch } = await import('/dist/proj4fast.js')
    const pool = await createBatch(70003, { workers: 2 })
    try {
      if (pool.workers !== 2) throw new Error('Expected a fresh worker pool')
      const p = createTransform('EPSG:4326', 'EPSG:32632')
      pool.data.fill(9)
      await pool.forward(p)
      if (pool.data[0] !== 500000) throw new Error('In-domain UTM result')
    } finally {
      pool.close()
    }
  })
  assert.equal(blocked, 0, 'In-domain UTM should not import the general library')
  await page.evaluate(async () => {
    const { createTransform, createBatch } = await import('/dist/proj4fast.js')
    const batch = await createBatch(131089, { workers: 2, workerURL: '/dist/worker.js' })
    try {
      if (!batch.workers) throw new Error('Failed to load custom worker URL')
      const utm = createTransform('EPSG:32632', 'EPSG:4326')
      const { data } = batch
      for (const inverse of [true, false]) {
        for (let i = 0; i < data.length; i += 2) {
          data[i] = inverse ? 9 + (i % 113) / 100 : 500000 + i % 3000
          data[i+1] = inverse ? 40 + (i % 79) / 1000 : 4500000 + i % 8000
        }
        const dir = inverse ? 'inverse' : 'forward'
        // Cover untouched prefixes, mixed tiles and partial transfers.
        for (const index of [7, 9, 4096, 8190, 8191, 8192, 65535, 65537, 131083]) {
          data[index*2] = inverse ? 17 : 1170000
        }
        const expected = data.slice()
        utm[dir + 'Batch'](expected.subarray(0, -6))
        await batch[dir](utm, data.length / 2 - 3)
        for (let i = 0; i < data.length; i++) {
          if (!(Math.abs(data[i] - expected[i]) < (inverse ? 1e-7 : 1e-12))) {
            throw new Error('Blocked UTM fallback at ' + i)
          }
        }
      }
      const p = createTransform('EPSG:4326', 'EPSG:3857')
      batch.data.fill(2)
      const expected = batch.data.slice()
      p.forwardBatch(expected)
      await batch.forward(p)
      if (!batch.data.every((x, i) => x === expected[i])) throw new Error('Blocked module fallback')
    } finally {
      batch.close()
    }
  })
  assert.ok(blocked > 0, 'Expected a blocked worker import')
  await page.unroute('**/dist/proj4fast.js', block)
  console.log('Browser projection registry and compiled batch tests passed')
}

try {
  console.log(engine.name(), browser.version())
  const isolated = !process.argv.includes('--transfer')
  await open(!isolated, async page => {
    await smoke(page)
    if (testOnly) {
      await smoke(page, '/dist/proj4fast.js')
      await smoke(page, '/dist/utm.js')
      await checkProjections(page)
    }
  })
  await open(isolated, async page => {
    if (!testOnly && process.argv.includes('--ceiling')) {
      const { ceiling } = await import('./ceiling.js')
      const result = await ceiling(page, options)
      result.meta.chrome = browser.version()
      console.log(result.meta)
      if (process.argv.includes('--record')) {
        await writeFile('bench/ceiling-' + result.meta.transport + '.json', JSON.stringify(result, null, 2) + '\n')
      }
      return
    }
    await smoke(page)
    if (testOnly) {
      await smoke(page, '/dist/proj4fast.js')
      await smoke(page, '/dist/utm.js')
      await checkProjections(page)
      return checkPage(page)
    }
    if (transforms) {
      const result = await page.evaluate(async options => {
        const { runTransforms } = await import('/bench/transforms.js')
        return runTransforms(options)
      }, { ...options, count: Number(process.env.POINTS || (options.full ? 5000000 : 250000)) })
      result.meta.chrome = browser.version()
      if (process.argv.includes('--record')) {
        await writeFile('bench/transforms-' + result.meta.transport + '.json', JSON.stringify(result, null, 2) + '\n')
      }
      return
    }
    const result = await page.evaluate(async options => {
      const { benchmark } = await import('/bench/run.js')
      const out = await benchmark(globalThis.proj4, {
        ...options, onProgress({ row }) {
          if (row) console.log(row.direction, row.method, row.ms.toFixed(3) + ' ms')
        }
      })
      out.meta.hardwareConcurrency = navigator.hardwareConcurrency
      out.meta.userAgent = navigator.userAgent
      return out
    }, options)
    result.meta.chrome = browser.version()
    report(result)
    if (process.argv.includes('--record')) await writeFile('bench/results-' + result.meta.transport + '.json', JSON.stringify(result, null, 2)+'\n')
  })
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
