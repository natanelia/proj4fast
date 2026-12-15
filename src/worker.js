import { finishChecked } from './checked.js'

// Shared workers claim the next available range with an atomic cursor.
// On ordinary pages, each worker owns a small Wasm scratch buffer and
// returns the same transferable ArrayBuffer it received.
let run, cursor, tile, offset, sharedBuffer, plan, general

async function loadPlan() {
  try {
    const { createTransform } = await import('./index.js')
    const { from, to, exact, enforceAxis } = plan
    general = createTransform(from, to, { exact, enforceAxis })
  } catch {
    general = null
  }
  return !!general
}

self.onmessage = async ({ data }) => {
  try {
    if (data.module) {
      const memory = data.memory ?? new WebAssembly.Memory({ initial: 2, maximum: 2 })
      run = new WebAssembly.Instance(data.module, { env: { memory } }).exports
      offset = data.offset
      if (data.memory) {
        sharedBuffer = memory.buffer
        cursor = new Int32Array(memory.buffer, data.cursor, 1)
      } else {
        new Float64Array(memory.buffer, 0, data.coefficients.length).set(data.coefficients)
        tile = new Float64Array(memory.buffer, offset)
      }
      self.postMessage(null)
      return
    }

    if (data.prepare) {
      plan = data.prepare
      general = undefined
      self.postMessage({ prepared: !!plan.utm || await loadPlan() })
      return
    }

    const { end, chunk } = data
    const checked = data.general && plan.utm
    const { meridian, north } = checked || data
    const inverse = checked ? data.inverse !== checked.reversed : data.inverse
    const convert = checked ? (inverse ? run.inverseChecked : run.forwardChecked)
      : (inverse ? run.inverse : run.forward)
    const fallback = data.general && !checked && (data.inverse ? general.inverseBatch : general.forwardBatch)
    let deferred
    // A normal UTM batch never imports the general engine. On pages
    // blocking that import, send untouched suffixes back in double indices.
    async function exception(buffer, next, stop, first) {
      if (general === undefined) await loadPlan()
      if (general) {
        const mixed = data.inverse ? general.inverseBatch : general.forwardBatch
        finishChecked(convert, buffer, next, stop, meridian, north, mixed)
      } else {
        deferred ??= []
        deferred.push([first, first + (stop - next) / 8])
      }
    }

    if (cursor) {
      for (;;) {
        const start = Atomics.add(cursor, 0, chunk) >>> 0
        if (start >= end) break
        const stop = Math.min(end, start + chunk)
        if (fallback) fallback(new Float64Array(sharedBuffer, start, (stop - start) / 8))
        else {
          const next = convert(start, start, stop, meridian, north) >>> 0
          if (checked && next !== stop) await exception(sharedBuffer, next, stop, (next - offset) / 8)
        }
      }
      self.postMessage(deferred ? { deferred } : null)
    } else {
      const { buffer, length, start } = data
      const points = new Float64Array(buffer, 0, length)
      if (fallback) fallback(points)
      else for (let i = 0; i < length; i += tile.length) {
        const part = points.subarray(i, i + tile.length)
        tile.set(part)
        const stop = offset + part.byteLength
        const next = convert(offset, offset, stop, meridian, north)
        if (checked && next !== stop) {
          await exception(tile.buffer, next, stop, start + i + (next - offset) / 8)
        }
        points.set(part.length === tile.length ? tile : tile.subarray(0, part.length), i)
      }
      self.postMessage({ buffer, length, start, deferred }, [buffer])
    }
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
