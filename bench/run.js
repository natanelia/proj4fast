import { utm, createBatch } from '../src/utm.js'

const definition = '+proj=utm +zone=32 +ellps=WGS84 +units=m +no_defs'
const p = utm(32)
const now = () => performance.now()
const yieldFrame = () => new Promise(resolve => setTimeout(resolve, 10))

// Use identical deterministic data for each implementation and timing run.
// The random sample spans the full normal-width northern zone. Grid inputs
// have constant second coordinates for 2,500 points at a time.
export function fill(source, grid = false, inverse = false) {
  let seed = 1234567
  function uniform() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < source.length; i += 2) {
    if (grid) {
      const col = (i % 5000) / 5000
      const row = Math.floor(i / 5000) / Math.ceil(source.length / 5000)
      source[i] = inverse ? 375000 + col * 250000 : 6 + col * 6
      source[i+1] = inverse ? 1000000 + row * 6000000 : row * 84
    } else {
      source[i] = 6 + uniform()*6
      source[i+1] = uniform()*84
    }
  }
  if (inverse && !grid) p.forwardBatch(source)
}

function scalarLoops(proj4, cached, src, dst) {
  const out = new Float64Array(2)
  return {
    forward: {
      fresh(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = proj4('WGS84', definition, [src[i], src[i+1]])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      cached(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = cached.forward([src[i], src[i+1]])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      scalar(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = p.forward(src[i], src[i+1])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      into(n) {
        for (let i = 0; i < 2*n; i += 2) {
          p.forward(src[i], src[i+1], out)
          dst[i] = out[0]
          dst[i+1] = out[1]
        }
      }
    },
    inverse: {
      fresh(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = proj4(definition, 'WGS84', [src[i], src[i+1]])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      cached(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = cached.inverse([src[i], src[i+1]])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      scalar(n) {
        for (let i = 0; i < 2*n; i += 2) {
          const pair = p.inverse(src[i], src[i+1])
          dst[i] = pair[0]
          dst[i+1] = pair[1]
        }
      },
      into(n) {
        for (let i = 0; i < 2*n; i += 2) {
          p.inverse(src[i], src[i+1], out)
          dst[i] = out[0]
          dst[i+1] = out[1]
        }
      }
    }
  }
}

const median = times => [...times].sort((a, b) => a-b)[times.length >> 1]

export async function benchmark(proj4, {
  count = 5000000, workers, full = false, onProgress = () => {}
} = {}) {
  const source = new Float64Array(count*2)
  const target = new Float64Array(count*2)
  const cached = proj4('WGS84', definition)
  const loops = scalarLoops(proj4, cached, source, target)
  const rows = []
  const start = now()
  const batch = await createBatch(count, { workers })
  const setupMs = now() - start
  const meta = { count, proj4: proj4.version, backend: batch.backend, workers: batch.workers, transport: batch.transport, setupMs }
  try {
    for (const inverse of [false, true]) {
      const direction = inverse ? 'inverse' : 'forward'
      fill(source, false, inverse)
      const ops = loops[direction]
      const refs = []
      function reference() {
        refs.length = 0
        for (let i = 0; i < count; i += Math.max(1, Math.floor(count / 1000))) {
          refs.push([i*2, ...cached[direction]([source[i*2], source[i*2+1]])])
        }
      }
      reference()
      async function measure(method, n, repetitions, run, prepare, view = target) {
        onProgress({ direction, method, meta })
        await yieldFrame()
        const times = []
        for (let i = 0; i < repetitions; i++) {
          prepare?.()
          const t = now()
          await run(n)
          times.push(now()-t)
        }
        let errorMm = 0
        for (const [i, x, y] of refs) {
          if (i >= n*2) break
          errorMm = Math.max(errorMm, Math.hypot(view[i]-x, view[i+1]-y) * (inverse ? 112000000 : 1000))
        }
        if (!(errorMm < 0.1)) throw new Error(method + ' failed accuracy check, ' + errorMm + ' mm')
        const ms = median(times)
        const row = { direction, method, n, ms, ns: ms * 1e6 / n, errorMm, times }
        rows.push(row)
        onProgress({ direction, method, meta, row })
      }

      // Only setup is amortized. Use public APIs, always write both outputs,
      // and warm every path. Small sample baselines are explicitly labelled.
      const warm = Math.min(20000, count)
      for (const loop of Object.values(ops)) loop(warm)
      const staged = () => inverse ? p.inverseBatch(source, target) : p.forwardBatch(source, target)
      staged()
      const prepare = () => batch.data.set(source)
      const resident = () => batch[direction](p)
      const copied = async () => {
        prepare()
        await resident()
        target.set(batch.data)
      }
      for (let i = 0; i < 3; i++) await copied()
      await measure('fresh', full ? count : Math.min(count, 50000), full ? 3 : 5, ops.fresh)
      await measure('cached', full ? count : Math.min(count, 250000), full ? 3 : 5, ops.cached)
      for (const name of ['scalar','into']) await measure(name, full ? count : Math.min(count, 500000), 7, ops[name])
      await measure('typed', count, 9, staged)
      await measure('copied', count, 9, copied)
      await measure('resident', count, 15, resident, prepare, batch.data)
      fill(source, true, inverse)
      reference()
      await measure('gridCached', full ? count : Math.min(count, 250000), full ? 3 : 5, ops.cached)
      await measure('grid', count, 15, resident, prepare, batch.data)
    }
    return { meta, rows }
  } finally {
    batch.close()
  }
}

export function report({meta, rows}) {
  console.log(meta)
  console.table(rows.map(({direction,method,n,ms,ns,errorMm}) => {
    const relative = name => (rows.find(r => r.method === name && r.direction === direction).ns / ns).toFixed(1)
    const grid = method.startsWith('grid')
    return { direction, method, n, ms: ms.toFixed(3), 'ns/point': ns.toFixed(3),
      'vs cached': relative(grid ? 'gridCached' : 'cached'),
      'vs fresh': grid ? '—' : relative('fresh'), 'sample max mm': errorMm.toFixed(5) }
  }))
}
