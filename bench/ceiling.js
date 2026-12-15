// A matched memory-traffic reference. Substitute a sign flip for UTM in
// the source worker pool, keeping its transport, chunks and dispatch code.
// The measured projections use the normal unmodified distribution bundles.
import { execFileSync } from 'node:child_process'
import wabtModule from 'wabt'

async function streamKernel() {
  const wabt = await wabtModule()
  const negate = offset => `(v128.store offset=${offset} (local.get $i)
    (f64x2.neg (v128.load offset=${offset} (local.get $i))))`
  function compile(shared) {
    const wat = `(module (import "env" "memory" (memory 1 32768 ${shared ? 'shared' : ''}))
      (func (export "forward") (param $i i32) (param i32) (param $end i32) (param f64 f64)
        (block $tail (loop $bulk
          (br_if $tail (i32.lt_u (i32.sub (local.get $end) (local.get $i)) (i32.const 128)))
          ${Array.from({ length: 8 }, (_, k) => negate(k * 16)).join('\n')}
          (local.set $i (i32.add (local.get $i) (i32.const 128)))
          (br $bulk)))
        (loop $one (if (i32.lt_u (local.get $i) (local.get $end)) (then
          ${negate(0)}
          (local.set $i (i32.add (local.get $i) (i32.const 16)))
          (br $one))))))`
    const module = wabt.parseWat('stream.wat', wat, { threads: shared })
    const bytes = Buffer.from(module.toBinary({}).buffer)
    module.destroy()
    return bytes
  }
  const bytes = compile(false)
  const shared = compile(true)
  const flag = bytes.findIndex((byte, i) => byte !== shared[i])
  return `export const simd = ['${bytes.toString('base64')}', ${flag}], fma = simd`
}

export async function ceiling(page, options) {
  const body = await streamKernel()
  await page.route('**/src/kernels.js', route => route.fulfill({ contentType: 'text/javascript', body }))
  let baseline
  if (process.env.BASE_REV) {
    const git = (...args) => execFileSync('git', args, { encoding: 'utf8' })
    baseline = git('rev-parse', '--verify', '--end-of-options', process.env.BASE_REV + '^{commit}').trim()
    const headers = await page.evaluate(() => crossOriginIsolated)
      ? { 'Cross-Origin-Embedder-Policy': 'require-corp', 'Cross-Origin-Opener-Policy': 'same-origin' } : {}
    for (const file of ['proj4fast.js', 'worker.js']) {
      const js = git('show', baseline + ':dist/' + file)
      await page.route('**/baseline/' + file, route => route.fulfill({ contentType: 'text/javascript', body: js, headers }))
    }
  }
  return page.evaluate(async ({ count, workers, baseline }) => {
    const { fill } = await import('./run.js')
    const stream = await import('/src/utm.js')
    const current = await import('/dist/proj4fast.js')
    const versions = baseline ? [await import('/baseline/proj4fast.js'), current] : [current]
    const reference = globalThis.proj4('EPSG:4326', 'EPSG:32632')
    const input = new Float64Array(count * 2)
    const expected = new Float64Array(input.length)
    const targets = []
    const rows = []
    const median = a => [...a].sort((x, y) => x - y)[a.length >> 1]
    const timer = () => performance.now()
    const repetitions = 21
    try {
      for (const lib of [stream, ...versions]) {
        const pool = await lib.createBatch(count, { workers })
        targets.push({ pool, name: lib === stream ? 'stream' : lib === current ? 'current' : 'baseline',
          utm: lib.utm(32), checked: lib.createTransform?.('EPSG:4326', 'EPSG:32632') })
      }
      const { backend, transport, workers: active } = targets.at(-1).pool
      if (backend === 'js' || targets.some(({ pool }) => pool.transport !== transport || pool.workers !== active)) {
        throw new Error('Expected matching SIMD pools, got ' + targets.map(({ name, pool }) =>
          [name, pool.backend, pool.transport, pool.workers].join('/')).join(', '))
      }
      const meta = { count, backend, transport, workers: active, baseline, repetitions,
        hardwareConcurrency: navigator.hardwareConcurrency, proj4: globalThis.proj4.version }
      for (const direction of ['forward', 'inverse']) {
        const inverse = direction === 'inverse'
        for (const layout of ['random', 'cluster', 'grid']) {
          fill(input, layout === 'grid', layout === 'grid' && inverse)
          if (layout === 'cluster') {
            for (let i = 1; i < input.length; i += 2) input[i] = 40.5 + input[i] * 0.005
          }
          // Use independent proj4js coordinates for inverse input.
          if (layout !== 'grid' && inverse) {
            for (let i = 0; i < input.length; i += 2) {
              const xy = reference.forward([input[i], input[i+1]])
              input[i] = xy[0]
              input[i+1] = xy[1]
            }
          }
          const cached = []
          const ref = reference[direction]
          for (let trial = -1; trial < 3; trial++) {
            const t = timer()
            for (let i = 0; i < input.length; i += 2) {
              const pair = ref([input[i], input[i+1]])
              expected[i] = pair[0]
              expected[i+1] = pair[1]
            }
            if (trial >= 0) cached.push(timer() - t)
          }
          const jobs = targets.flatMap(target => {
            const methods = target.name === 'stream' ? ['stream'] : ['utm', 'checked']
            return methods.map(method => ({ target, method, times: [] }))
          })
          // Rotate the starting job and reverse order on alternating trials.
          // Restoring the same input, sampling the
          // clock and checking results never overlap another active pool.
          for (let trial = -5; trial < repetitions; trial++) {
            for (let j = 0; j < jobs.length; j++) {
              const job = jobs[(trial + 5 + (trial % 2 ? jobs.length - j : j)) % jobs.length]
              const { target, method } = job
              const { pool } = target
              const control = method === 'stream'
              const run = control ? pool.forward : pool[direction]
              const projection = control ? target.utm : target[method]
              pool.data.set(input)
              const t = timer()
              await run(projection)
              const ms = timer() - t
              if (trial >= 0) job.times.push(ms)
              if (trial === repetitions - 1) {
                let error = 0
                for (let i = 0; i < input.length; i += 2) {
                  const dx = pool.data[i] - (control ? -input[i] : expected[i])
                  const dy = pool.data[i+1] - (control ? -input[i+1] : expected[i+1])
                  error = Math.max(error, dx*dx + dy*dy)
                }
                job.maxErrorMm = Math.sqrt(error) * (inverse ? 112000000 : 1000)
                if (!(control ? error === 0 : job.maxErrorMm < 0.1)) {
                  throw new Error('Invalid ' + target.name + ' result in ' + layout + ' ' + direction)
                }
              }
            }
          }
          const results = jobs.map(({ target, method, times, maxErrorMm }) => ({
            version: target.name, method, ms: median(times), times, maxErrorMm
          }))
          rows.push({ layout, direction, cachedMs: median(cached), cached, results })
          console.log(direction, layout, 'proj4js', median(cached).toFixed(3),
            ...results.map(r => (r.method === 'stream' ? 'stream' : r.version + '/' + r.method) +
              ' ' + r.ms.toFixed(3)))
        }
      }
      return { meta, rows }
    } finally {
      for (const { pool } of targets) pool.close()
    }
  }, { ...options, baseline })
}
