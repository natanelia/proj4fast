import { scaleLat, scaleNorth, pole2 } from './coefficients.js'
import { forwardRows, inverseRows } from './table.js'

// Match Wasm nearest-even rounding exactly at band edges.
const bias = 1.5 * 2 ** 52
function index(t) {
  return (t + (bias + 64)) - bias
}

// Same paired Horner evaluation as the SIMD kernel. a is local latitude
// within a band, x is relative longitude or pole-normalized easting.
function evaluate(c, a, x, x0, y0, out, i, checkInverse) {
  const b = x * x
  const e0 = ((c[6] * a + c[4]) * a + c[2]) * a + c[0]
  const e1 = ((c[14] * a + c[12]) * a + c[10]) * a + c[8]
  const e2 = (c[20] * a + c[18]) * a + c[16]
  const e3 = c[24] * a + c[22]
  const n0 = ((c[7] * a + c[5]) * a + c[3]) * a + c[1]
  const n1 = ((c[15] * a + c[13]) * a + c[11]) * a + c[9]
  const n2 = (c[21] * a + c[19]) * a + c[17]
  const n3 = c[25] * a + c[23]
  const east = x0 + x * (((e3 * b + e2) * b + e1) * b + e0)
  const north = y0 + (((n3 * b + n2) * b + n1) * b + n0)
  return store(east, north, out, i, checkInverse, x0)
}

function store(east, north, out, i, checkInverse, x0) {
  // Permit round-off at the domain boundary, including a forward round trip.
  if (checkInverse && !(Math.abs(east - x0) <= 6.00000002 &&
      north >= -80.00000002 && north <= 84.00000002)) {
    throw new RangeError('Point outside the supported UTM extent')
  }
  if (out === undefined) return [east, north]
  // Keep Array and Float64Array stores at independent inline cache sites.
  if (Array.isArray(out)) {
    out[0] = east
    out[1] = north
  } else {
    out[i] = east
    out[i + 1] = north
  }
  return out
}

export function project(lon, lat, meridian, north, out, i) {
  const t = lat * scaleLat
  const band = index(t)
  return evaluate(forwardRows[band & 127], t - (band - 64), lon - meridian, 500000, north, out, i, false)
}

export function unproject(e, n, meridian, north, out, i, checked) {
  const t = (n - north) * scaleNorth
  const band = index(t)
  const x = (e - 500000) / (pole2 - t * t)
  return evaluate(inverseRows[band & 127], t - (band - 64), x, meridian, 0, out, i, checked)
}

export function scalarBatch(inverse, src, dst, meridian, north) {
  if (inverse) {
    for (let i = 0; i < src.length; i += 2) {
      unproject(src[i], src[i + 1], meridian, north, dst, i, false)
    }
  } else {
    for (let i = 0; i < src.length; i += 2) {
      project(src[i], src[i + 1], meridian, north, dst, i)
    }
  }
  return dst
}
