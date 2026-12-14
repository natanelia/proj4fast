// Benchmark the public, self-contained browser entry with identical Float64
// input, output and checks for each path. Keep the reference independent.
import { createTransform, createBatch } from '../dist/proj4fast.js'

const cases = [
  ['UTM 32N', 'EPSG:4326', 'EPSG:32632'],
  ['Web Mercator', 'EPSG:4326', 'EPSG:3857'],
  ['UTM 32N to Web Mercator', 'EPSG:32632', 'EPSG:3857'],
  ['Lambert conformal conic', 'EPSG:4326',
    '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m']
]
const now = () => performance.now()

export async function runTransforms({ count, workers, full }) {
  const proj4 = globalThis.proj4
  const t = now()
  const pool = await createBatch(count, { workers })
  const meta = {
    count, workers: pool.workers, transport: pool.transport, backend: pool.backend,
    setupMs: now() - t, proj4: proj4.version, hardwareConcurrency: navigator.hardwareConcurrency
  }
  const rows = []
  const input = new Float64Array(2 * count)
  const output = new Float64Array(input.length)
  const expected = new Float64Array(input.length)
  function fill(name, from) {
    let seed = 270762
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2**32
    const project = from === 'EPSG:4326' ? null : proj4('EPSG:4326', from)
    for (let i = 0; i < input.length; i += 2) {
      const x = name === 'Web Mercator' ? 360 * random() - 180
        : name.startsWith('Lambert') ? 12 * random() - 5 : 6 * random() + 6
      const y = name === 'Web Mercator' ? 170 * random() - 85
        : name.startsWith('Lambert') ? 9 * random() + 42 : 84 * random()
      if (project) {
        const projected = project.forward([x, y])
        input[i] = projected[0]
        input[i+1] = projected[1]
      } else {
        input[i] = x
        input[i+1] = y
      }
    }
  }
  try {
    for (const [name, from, to] of cases) {
      fill(name, from)
      const transform = createTransform(from, to)
      const ref = proj4(from, to)
      for (const direction of ['forward', 'inverse']) {
        const cached = ref[direction]
        const typed = transform[direction + 'Batch']
        const factor = direction === 'inverse' && from === 'EPSG:4326' ? 112000000 : 1000
        for (const method of ['cached', 'typed', 'resident']) {
          const times = []
          const data = method === 'resident' ? pool.data : output
          const attempts = full ? (method === 'cached' ? 3 : 5) : 3
          let maxErrorMm = 0, firstMs
          for (let trial = -1; trial < attempts; trial++) {
            if (method === 'resident') pool.data.set(input)
            const start = now()
            if (method === 'cached') {
              for (let i = 0; i < input.length; i += 2) {
                const point = cached([input[i], input[i+1]])
                output[i] = point[0]
                output[i+1] = point[1]
              }
            } else if (method === 'typed') typed(input, output)
            else await pool[direction](transform)
            const ms = now() - start
            if (trial === -1) firstMs = ms
            else times.push(ms)
            if (method === 'cached') expected.set(output)
            else {
              for (let i = 0; i < input.length; i += 2) {
                const dx = expected[i] - data[i], dy = expected[i+1] - data[i+1]
                maxErrorMm = Math.max(maxErrorMm, Math.sqrt(dx*dx + dy*dy) * factor)
              }
            }
            if (!(maxErrorMm < 1)) throw new Error(name + ' ' + method + ': ' + maxErrorMm + ' mm')
          }
          const ms = times.slice().sort((a,b) => a-b)[times.length >> 1]
          rows.push({ name, engine: transform.engine, direction, method, ms, firstMs, times, maxErrorMm })
          console.log(name, direction, method, ms.toFixed(3) + ' ms', maxErrorMm.toFixed(6) + ' mm')
        }
        // Feed the independent baseline's outputs into the inverse.
        input.set(expected)
      }
    }
    return { meta, rows }
  } finally {
    pool.close()
  }
}
