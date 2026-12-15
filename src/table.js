import { encoded, signs } from './coefficients.js'

export function decode(text) {
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(text)
  const str = atob(text)
  const bytes = new Uint8Array(str.length)
  for (let i = 0; i < str.length; i++) bytes[i] = str.charCodeAt(i)
  return bytes
}

// Only ship positive latitudes. Easting is even and northing is odd in
// latitude, so mirroring is a sign flip on alternating coefficients.
const packed = new DataView(decode(encoded).buffer)
// Use compact number arrays for scalar calls. Pad only the Wasm copy so
// its band index is a shift. Reserve the end of the unused -64 band
// for the shared cursor, away from live coefficients and the input.
const stride = 32
export const cursorOffset = stride * Float64Array.BYTES_PER_ELEMENT - Int32Array.BYTES_PER_ELEMENT
export const coefficients = new Float64Array(2 * 128 * stride)
function unpack(direction) {
  const rows = []
  for (let i = -64; i < 64; i++) {
    const offset = (direction * 128 + 64 + i) * stride
    const row = []
    const start = (direction * 64 + Math.abs(i)) * signs.length
    for (let j = 0; j < signs.length; j++) {
      row.push(i === -64 ? NaN : packed.getFloat64(8 * (start + j), true) * (i < 0 ? signs[j] : 1))
    }
    coefficients.set(row, offset)
    rows.push(row)
  }
  return rows
}
export const forwardRows = unpack(0)
export const inverseRows = unpack(1)
