import { allocate, DATA_OFFSET, getModule, transform } from './wasm.js'
import { finishChecked } from './checked.js'
import { coefficients, cursorOffset } from './table.js'

// A compiled transform supplies a portable description when it can be
// reconstructed faithfully in a worker's separate projection registry.
export const batchPlan = Symbol('batchPlan')

const MAX_POINTS = (32768 - 1) * 4096
const TRANSFER_POINTS = 65536
const SHARED_POINTS = 8192

function startWorker(init, workers, workerURL) {
  return new Promise((resolve, reject) => {
    const worker = workerURL === undefined
      ? new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
      : new Worker(workerURL, { type: 'module' })
    workers.push(worker)
    worker.onerror = event => {
      event.preventDefault()
      reject(new Error(event.message || 'Failed to start projection worker'))
    }
    worker.onmessageerror = () => reject(new Error('Worker initialization failed'))
    worker.onmessage = ({ data }) => {
      if (data?.error) reject(new Error(data.error))
      else resolve()
    }
    worker.postMessage(init)
  })
}

function makeBatch(count, arena, workers, backend) {
  const data = arena?.data ?? new Float64Array(2 * count)
  const shared = workers.length > 0 && !!arena
  const cursor = shared ? new Int32Array(data.buffer, cursorOffset, 1) : null
  const dispatch = []
  let closed = false
  let busy = false
  let pending = null
  let prepared = null

  function close(error = new Error('Batch closed')) {
    closed = true
    for (const worker of workers) worker.terminate()
    dispatch.length = 0
    workers.length = 0
    pending?.reject(error)
    pending = null
  }

  // A transferable is either in the worker or back on this thread. Never
  // touch a detached buffer. Chunk lengths and offsets here count doubles.
  function send(worker, buffer) {
    const start = pending.next
    const length = Math.min(pending.view.length - start, TRANSFER_POINTS * 2)
    pending.next += length
    new Float64Array(buffer).set(data.subarray(start, start + length))
    worker.postMessage({ ...pending.job, buffer, start, length }, [buffer])
  }

  for (const worker of workers) {
    let buffer = shared ? null : new ArrayBuffer(TRANSFER_POINTS * 16)
    worker.onerror = event => close(new Error(event.message || 'Projection worker failed'))
    worker.onmessageerror = () => close(new Error('Invalid worker message'))
    worker.onmessage = ({ data: reply }) => {
      if (reply?.error) return close(new Error(reply.error))
      if (!pending) return
      if (pending.preparing) {
        pending.ok &&= reply?.prepared === true
        if (--pending.remaining === 0) {
          pending.resolve(pending.ok)
          pending = null
        }
        return
      }
      try {
        if (!shared) {
          buffer = reply.buffer
          data.set(new Float64Array(buffer, 0, reply.length), reply.start)
        }
        // A blocked lazy import leaves only these suffixes unconverted.
        // Each range belongs to this worker and is back in our buffer.
        if (reply?.deferred) {
          for (const [first, last] of reply.deferred) {
            pending.fallback(data.subarray(first, last))
          }
        }
        if (!shared && pending.next < pending.view.length) return send(worker, buffer)
      } catch (error) {
        return close(error)
      }
      if (--pending.remaining === 0) {
        pending.resolve(pending.view)
        pending = null
      }
    }
    dispatch.push(() => shared ? worker.postMessage(pending.job) : send(worker, buffer))
  }

  // General projections must load on every worker before the first write.
  // Checked UTM only needs its small plan until a point falls outside it.
  async function prepare(spec) {
    if (prepared === spec) return true
    prepared = null
    const ok = await new Promise((resolve, reject) => {
      pending = { resolve, reject, remaining: workers.length, ok: true, preparing: true }
      try {
        for (const worker of workers) worker.postMessage({ prepare: spec })
      } catch (error) {
        close(error)
      }
    })
    if (ok) prepared = spec
    return ok
  }

  async function local(view, projection, inverse, utm) {
    const convert = inverse ? projection.inverseBatch : projection.forwardBatch
    // A compiled UTM plan can operate directly in the local Wasm arena.
    // Keep the usual yield and cancellation points for long jobs.
    function tile(part) {
      if (!arena || !utm) return convert.call(projection, part)
      const { meridian, north, reversed } = utm
      const run = inverse !== reversed ? arena.exports.inverseChecked : arena.exports.forwardChecked
      const start = part.byteOffset
      const stop = start + part.byteLength
      const next = run(start, start, stop, meridian, north) >>> 0
      if (next !== stop) finishChecked(run, part.buffer, next, stop, meridian, north, convert)
      return part
    }
    if (view.length <= TRANSFER_POINTS * 2) return tile(view)
    // Grids and private extensions can only be evaluated in their own
    // registry. Give the event loop a chance to paint or cancel between tiles.
    const step = 32768 * 2
    for (let i = 0; i < view.length; i += step) {
      if (i > 0) {
        if (globalThis.scheduler?.yield) await globalThis.scheduler.yield()
        else await new Promise(resolve => setTimeout(resolve, 0))
      }
      if (closed) throw new Error('Batch closed')
      tile(view.subarray(i, i + step))
    }
    return view
  }

  async function run(inverse, projection, size) {
    const view = size === count ? data : data.subarray(0, 2 * size)
    const { meridian, falseNorthing: north } = projection ?? {}
    const end = DATA_OFFSET + size * 16
    const general = typeof projection?.engine === 'string' &&
      typeof projection.forwardBatch === 'function' && typeof projection.inverseBatch === 'function'
    if (general) {
      const spec = projection.engine === 'utm' || (workers.length && size > TRANSFER_POINTS)
        ? projection[batchPlan]?.() : null
      if (!spec || !workers.length || size <= TRANSFER_POINTS || !await prepare(spec)) {
        return local(view, projection, inverse, spec?.utm)
      }
      if (closed) throw new Error('Batch closed')
    } else if (!Number.isInteger(projection?.zone) || projection.zone < 1 || projection.zone > 60 ||
               meridian !== 6 * projection.zone - 183 || (north !== 0 && north !== 10000000)) {
      throw new TypeError('Expected a projection returned by utm() or createTransform()')
    } else if (!workers.length || size <= TRANSFER_POINTS) {
      if (!arena) return transform(inverse, view, view, meridian, north)
      const run = inverse ? arena.exports.inverse : arena.exports.forward
      run(DATA_OFFSET, DATA_OFFSET, end, meridian, north)
      return view
    }

    const active = Math.min(workers.length, Math.ceil(size / (shared ? 32768 : TRANSFER_POINTS)))
    if (shared) Atomics.store(cursor, 0, DATA_OFFSET)
    return new Promise((resolve, reject) => {
      const job = { inverse, meridian, north, end, chunk: SHARED_POINTS * 16, general }
      const fallback = general && (inverse ? projection.inverseBatch : projection.forwardBatch)
      pending = { resolve, reject, remaining: active, view, job, next: 0, fallback }
      try {
        for (let i = 0; i < active; i++) dispatch[i]()
      } catch (error) {
        close(error)
      }
    })
  }

  async function convert(inverse, projection, size) {
    if (closed) throw new Error('Batch closed')
    if (busy) throw new Error('A conversion is already running')
    if (!Number.isInteger(size) || size < 0 || size > count) {
      throw new RangeError('Point count exceeds batch capacity')
    }
    busy = true
    try {
      return await run(inverse, projection, size)
    } finally {
      busy = false
    }
  }

  return Object.freeze({
    data, backend,
    transport: !workers.length ? 'local' : shared ? 'shared' : 'transfer',
    workers: workers.length,
    forward: (projection, size = count) => convert(false, projection, size),
    inverse: (projection, size = count) => convert(true, projection, size),
    close: () => close()
  })
}

export async function createBatch(count, options = {}) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_POINTS) {
    throw new RangeError('Expected a positive capacity of at most ' + MAX_POINTS + ' points')
  }
  const requested = options.workers ?? Math.min(12, globalThis.navigator?.hardwareConcurrency || 4)
  if (!Number.isInteger(requested) || requested < 0 || requested > 64) {
    throw new RangeError('workers must be an integer from 0 to 64')
  }
  const concurrent = requested > 0 && count > TRANSFER_POINTS && typeof Worker === 'function'
  const shared = !!(concurrent && globalThis.crossOriginIsolated &&
    typeof SharedArrayBuffer === 'function' && getModule(true))
  const compiled = getModule(shared)
  if (!concurrent || !compiled) {
    return makeBatch(count, allocate(count, false), [], compiled?.backend ?? 'js')
  }

  const arena = shared ? allocate(count, true) : null
  const init = shared ? { module: compiled.module, memory: arena.memory, cursor: cursorOffset, offset: DATA_OFFSET }
    : { module: compiled.module, coefficients, offset: DATA_OFFSET }
  const workers = []
  const n = Math.min(requested, Math.ceil(count / (shared ? 32768 : TRANSFER_POINTS)))
  let timer
  try {
    await Promise.race([
      Promise.all(Array.from({ length: n }, () => startWorker(init, workers, options.workerURL))),
      new Promise((_, reject) => { timer = setTimeout(reject, 10000) })
    ])
    return makeBatch(count, arena, workers, compiled.backend)
  } catch {
    // CSP and bundlers may prevent module workers. Keep the local SIMD path.
    for (const worker of workers) worker.terminate()
    return makeBatch(count, arena ?? allocate(count, false), [], compiled.backend)
  } finally {
    clearTimeout(timer)
  }
}
