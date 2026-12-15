import { finishChecked, SIMD_POINTS } from './checked.js'
import { fma, simd } from './kernels.js'
import { coefficients, decode } from './table.js'
import { scalarBatch } from './scalar.js'

export const DATA_OFFSET = 65536
const modules = []

// Lazy initialization keeps single point calls independent of WebAssembly.
// The standard SIMD build also works where relaxed SIMD is unavailable.
export function getModule(shared) {
  const index = shared ? 1 : 0
  if (modules[index] !== undefined) return modules[index]
  if (typeof WebAssembly !== 'undefined') {
    for (const [base64, flags] of [fma, simd]) {
      const bytes = decode(base64)
      if (shared) bytes[flags] |= 2
      try {
        if (WebAssembly.validate(bytes)) {
          const module = new WebAssembly.Module(bytes)
          return modules[index] = { module, backend: base64 === fma[0] ? 'relaxed-simd' : 'simd' }
        }
      } catch {
        // CSP can prohibit compilation even when validation succeeds.
      }
    }
  }
  return modules[index] = null
}

export function allocate(count, shared) {
  const compiled = getModule(shared)
  if (!compiled) return null
  const pages = 1 + Math.ceil(count / 4096)
  const memory = new WebAssembly.Memory({ initial: pages, maximum: pages, shared })
  new Float64Array(memory.buffer, 0, coefficients.length).set(coefficients)
  const instance = new WebAssembly.Instance(compiled.module, { env: { memory } })
  const data = new Float64Array(memory.buffer, DATA_OFFSET, count * 2)
  return { ...compiled, memory, data, exports: instance.exports }
}

// Tile ordinary typed arrays through a reusable cache-sized Wasm buffer.
const TILE = 2048
let scratch
// A fixed crossover avoids changing rounding behavior after warmup.
export function transform(inverse, src, dst, meridian, north, fallback) {
  if (src.length < SIMD_POINTS * 2) {
    if (fallback) return fallback(src, dst)
    return scalarBatch(inverse, src, dst, meridian, north)
  }
  if (scratch === undefined) scratch = allocate(TILE, false)
  if (!scratch && fallback) return fallback(src, dst)
  if (!scratch) return scalarBatch(inverse, src, dst, meridian, north)
  const { data, exports } = scratch
  const run = fallback ? (inverse ? exports.inverseChecked : exports.forwardChecked)
    : (inverse ? exports.inverse : exports.forward)
  if (src.length <= data.length) {
    data.set(src)
    const end = DATA_OFFSET + src.byteLength
    const next = run(DATA_OFFSET, DATA_OFFSET, end, meridian, north)
    if (fallback && next !== end) finishChecked(run, data.buffer, next, end, meridian, north, fallback)
    dst.set(data.subarray(0, src.length))
    return dst
  }
  for (let i = 0; i < src.length; i += data.length) {
    const part = src.subarray(i, i + data.length)
    data.set(part)
    const end = DATA_OFFSET + part.byteLength
    const next = run(DATA_OFFSET, DATA_OFFSET, end, meridian, north)
    if (fallback && next !== end) finishChecked(run, data.buffer, next, end, meridian, north, fallback)
    dst.set(part.length === data.length ? data : data.subarray(0, part.length), i)
  }
  return dst
}
