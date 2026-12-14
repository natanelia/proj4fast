// Shared workers claim the next available range with an atomic cursor.
// On ordinary pages, each worker owns a small Wasm scratch buffer and
// returns the same transferable ArrayBuffer it received.
let run, cursor, tile, offset, sharedBuffer, general, utm

self.onmessage = async ({ data }) => {
  try {
    if (data.module) {
      const memory = data.memory ?? new WebAssembly.Memory({ initial: 2, maximum: 2 })
      run = new WebAssembly.Instance(data.module, { env: { memory } }).exports
      if (data.memory) {
        sharedBuffer = memory.buffer
        cursor = new Int32Array(memory.buffer, data.cursor, 1)
      } else {
        offset = data.offset
        new Float64Array(memory.buffer, 0, data.coefficients.length).set(data.coefficients)
        tile = new Float64Array(memory.buffer, offset)
      }
      self.postMessage(null)
      return
    }

    if (data.prepare) {
      try {
        const { createTransform } = await import('./index.js')
        const { from, to, exact, enforceAxis } = data.prepare
        general = createTransform(from, to, { exact, enforceAxis })
        utm = general.engine === 'utm' ? data.prepare.utm : null
        self.postMessage({ prepared: true })
      } catch {
        self.postMessage({ prepared: false })
      }
      return
    }

    const { end, chunk } = data
    const checked = data.general && utm
    const { meridian, north } = checked || data
    const inverse = checked ? data.inverse !== utm.reversed : data.inverse
    const convert = checked ? (inverse ? run.inverseChecked : run.forwardChecked)
      : (inverse ? run.inverse : run.forward)
    const fallback = data.general && (data.inverse ? general.inverseBatch : general.forwardBatch)
    if (cursor) {
      for (;;) {
        const start = Atomics.add(cursor, 0, chunk) >>> 0
        if (start >= end) break
        const stop = Math.min(end, start + chunk)
        if (!fallback) convert(start, start, stop, meridian, north)
        else if (!checked || !convert(start, start, stop, meridian, north)) {
          fallback(new Float64Array(sharedBuffer, start, (stop - start) / 8))
        }
      }
      self.postMessage(null)
    } else {
      const { buffer, length, start } = data
      const points = new Float64Array(buffer, 0, length)
      if (fallback && !checked) fallback(points)
      else for (let i = 0; i < length; i += tile.length) {
        const part = points.subarray(i, i + tile.length)
        tile.set(part)
        const ok = convert(offset, offset, offset + part.byteLength, meridian, north)
        if (checked && !ok) {
          fallback(part)
          continue
        }
        points.set(part.length === tile.length ? tile : tile.subarray(0, part.length), i)
      }
      self.postMessage({ buffer, length, start }, [buffer])
    }
  } catch (error) {
    self.postMessage({ error: String(error) })
  }
}
