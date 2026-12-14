import { encoded } from './mercator-table.js'
import { decode } from './table.js'

const RADIUS = 6378137
const RAD = Math.PI / 180
const DEG = 180 / Math.PI
const LIMIT = RADIUS * Math.PI
const NORTH = RADIUS * Math.asinh(Math.tan(84 * RAD))
const SOUTH = RADIUS * Math.asinh(Math.tan(-80 * RAD))

// Odd functions of the second coordinate. Mirror the coefficients once
// at startup to avoid branching on sign for every point in a mixed batch.
const packed = new DataView(decode(encoded).buffer)
function mirror(start, n) {
  const out = new Float64Array(n * 16)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 8; j++) {
      const c = packed.getFloat64(64 * (start + i) + 8 * j, true)
      out[8 * (n + i) + j] = c
      out[8 * (n - 1 - i) + j] = j & 1 ? -c : c
    }
  }
  return out
}
const forward = mirror(0, 128)
const inverse = mirror(128, 32)

function evaluate(table, t, bias) {
  const i = Math.floor(t)
  const a = t - (i + 0.5)
  const k = (i + bias) << 3
  return ((((((table[k] * a + table[k+1]) * a + table[k+2]) * a + table[k+3])
    * a + table[k+4]) * a + table[k+5]) * a + table[k+6]) * a + table[k+7]
}

// Guard the intermediate geographic coordinates for a Web Mercator -> UTM
// composite before writing either output, including in-place transforms.
export function inWebZone(p, x, y) {
  return Math.abs(x) <= LIMIT && Math.abs(x / RADIUS * DEG - p.meridian) <= 6 &&
    y >= SOUTH && y <= NORTH
}

export function inWeb(reverse, x, y) {
  return reverse
    ? Math.abs(x) <= LIMIT && Number.isFinite(y)
    : Math.abs(x) <= 180 && Math.abs(y) < 89.99999999
}

export function webPoint(reverse, x, y, out, i) {
  if (reverse) {
    out[i] = x / RADIUS * DEG
    out[i+1] = (Math.PI / 2 - 2 * Math.atan(Math.exp(-y / RADIUS))) * DEG
  } else {
    out[i] = RADIUS * (x * RAD)
    out[i+1] = RADIUS * Math.log(Math.tan(Math.PI / 4 + 0.5 * (y * RAD)))
  }
}

// The polynomial tables cover the square Web Mercator map. Proj4js still
// handles wrapping longitude, the poles, and projected values off the map.
export function webBatch(reverse, src, dst, fallback) {
  const scale = reverse ? DEG / RADIUS : RAD * RADIUS
  const width = reverse ? LIMIT : 180
  const height = reverse ? LIMIT : 85.0511287798066
  const table = reverse ? inverse : forward
  const slope = reverse ? 1 / 640000 : 1.5
  const bias = reverse ? 32 : 128
  for (let i = 0; i < src.length; i += 2) {
    const x = src[i], y = src[i+1]
    if (Math.abs(x) <= width && Math.abs(y) <= height) {
      dst[i] = x * scale
      dst[i+1] = evaluate(table, y * slope, bias)
    } else if (fallback) {
      const result = fallback([x, y])
      dst[i] = result[0]
      dst[i+1] = result[1]
    } else {
      // A UTM inverse can land a few ulps beyond the antimeridian.
      webPoint(reverse, x, y, dst, i)
    }
  }
  return dst
}
