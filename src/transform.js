import proj4 from './proj4.js'
import { project, unproject } from './scalar.js'
import { utm } from './utm.js'
import { checkPair, checkViews } from './views.js'
import { batchPlan } from './batch.js'
import { workerSpec } from './plans.js'
import { transform } from './wasm.js'
import { webBatch, webPoint, inWeb, inWebZone } from './mercator.js'

const RAD = Math.PI / 180

// Only optimize canonical, unmodified projections. Comparing the resolved
// parameters also respects definitions registered under a built-in EPSG name.
const geographic = new proj4.Proj('+proj=longlat +datum=WGS84')
const web = new proj4.Proj('+proj=merc +a=6378137 +b=6378137 +nadgrids=@null')
const transverse = new proj4.Proj('+proj=utm +zone=31 +datum=WGS84')

function compatible(p, reference) {
  return p.projName === reference.projName && p.forward === reference.forward &&
    p.inverse === reference.inverse && p.init === reference.init &&
    p.a === reference.a && p.b === reference.b && p.es === reference.es &&
    p.datum?.a === reference.datum.a && p.datum.es === reference.datum.es &&
    (p.datum.datum_type === reference.datum.datum_type || p.datum.datum_type === 5) &&
    p.axis === 'enu' && !p.nadgrids && !p.from_greenwich && !p.over &&
    p.long_wrap === undefined && !p.approx && (!p.to_meter || p.to_meter === 1) &&
    p.k0 === reference.k0 && p.x0 === reference.x0 && p.lat0 === reference.lat0
}

function isWebCRS(p) {
  return compatible(p, web) && !p.long0 && !p.y0 && p.sphere
}

function select(a, b) {
  const fromWeb = isWebCRS(a)
  if (!fromWeb && !compatible(a, geographic)) return null
  if (!fromWeb && isWebCRS(b)) return { engine: 'web-mercator' }
  if (compatible(b, transverse) && Number.isInteger(b.zone) && b.zone >= 1 && b.zone <= 60 &&
      b.long0 === (6 * b.zone - 183) * RAD && (b.y0 === 0 || b.y0 === 10000000)) {
    return { engine: fromWeb ? 'utm-web-mercator' : 'utm', projection: utm(b.zone, b.y0 ? 'S' : 'N') }
  }
  return null
}

function resolve(crs) {
  if (crs instanceof proj4.Proj) return crs
  if (crs?.oProj) return crs.oProj
  return new proj4.Proj(crs)
}

// Conservative interior of the 6-degree fit. The easting bound shrinks
// toward the poles. Halve it for the two antimeridian zones so proj4js
// handles longitude wrapping. Borderline coordinates always use proj4js.
function inZone(p, inverse, x, y) {
  if (!inverse) {
    return Math.abs(x - p.meridian) <= 6 && Math.abs(x) <= 180 && y >= -80 && y <= 84
  }
  const north = y - p.falseNorthing
  const limit = (10000000 - Math.abs(north)) * (p.zone === 1 || p.zone === 60 ? 0.03125 : 0.0625)
  return north >= -8881000 && north <= 9328000 && Math.abs(x - 500000) <= limit
}

function direction(convert, plan, reverse, enforceAxis) {
  const p = plan?.projection
  const isWeb = plan?.engine === 'web-mercator'
  const composite = plan?.engine === 'utm-web-mercator'
  const supported = composite && !reverse
    ? (x, y) => inWebZone(p, x, y)
    : (x, y) => inZone(p, reverse, x, y)

  function point(x, y, out) {
    if (Array.isArray(x) || (x && typeof x === 'object')) {
      // Preserve proj4js metadata, axis and height semantics for rich points.
      return convert(x, y ?? enforceAxis)
    }
    if (out !== undefined) checkPair(out)
    if (typeof x === 'number' && typeof y === 'number') {
      if (p && supported(x, y)) {
        // The numeric pair, output and UTM domain are already checked.
        if (!composite) return reverse
          ? unproject(x, y, p.meridian, p.falseNorthing, out, 0, true)
          : project(x, y, p.meridian, p.falseNorthing, out, 0)
        if (reverse) {
          const pair = p.inverse(x, y, out)
          webPoint(false, pair[0], pair[1], pair, 0)
          return pair
        }
        out ??= [0, 0]
        webPoint(true, x, y, out, 0)
        return p.forward(out[0], out[1], out)
      }
      if (isWeb && inWeb(reverse, x, y)) {
        out ??= [0, 0]
        webPoint(reverse, x, y, out, 0)
        return out
      }
    }
    const result = convert([x, y], enforceAxis)
    if (out === undefined) return result
    out[0] = result[0]
    out[1] = result[1]
    return out
  }

  function many(src, dst = src, stride = 2) {
    checkViews(src, dst, stride)
    if (stride === 2 && isWeb && src.length >= 32) return webBatch(reverse, src, dst, convert)
    if (stride === 2 && p && !composite) {
      return transform(reverse, src, dst, p.meridian, p.falseNorthing, mixed)
    }
    return mixed(src, dst, stride)
  }

  function mixed(src, dst, stride = 2) {
    const pair = new Array(stride)
    for (let i = 0; i < src.length;) {
      const x = src[i]
      const y = src[i+1]
      if (stride === 2 && p && supported(x, y)) {
        // Run maximal valid spans. One outlier cannot force the rest of a
        // large batch onto the general projection path.
        const start = i
        do { i += 2 } while (i < src.length && supported(src[i], src[i+1]))
        const input = start === 0 && i === src.length ? src : src.subarray(start, i)
        const output = start === 0 && i === dst.length ? dst : dst.subarray(start, i)
        if (reverse) {
          p.inverseBatch(input, output)
          if (composite) webBatch(false, output, output)
        } else {
          if (composite) webBatch(true, input, output)
          p.forwardBatch(composite ? output : input, output)
        }
        continue
      }
      if (stride === 2 && isWeb && inWeb(reverse, x, y)) {
        webPoint(reverse, x, y, dst, i)
      } else {
        for (let j = 0; j < stride; j++) pair[j] = src[i+j]
        const result = convert(pair, enforceAxis)
        for (let j = 0; j < stride; j++) dst[i+j] = result[j]
      }
      i += stride
    }
    return dst
  }

  return { point, many }
}

/** Compile once per CRS pair. No global cache of mutable definitions or grids. */
export function createTransform(from, to, { exact = false, enforceAxis = false } = {}) {
  const source = resolve(from)
  const target = resolve(to)
  const converter = proj4(source, target)
  let reversed = false
  let plan = null
  // A supplied Proj object can have arbitrary mutable behavior.
  if (!exact && !enforceAxis && typeof from === 'string' && typeof to === 'string') {
    plan = select(source, target)
    if (!plan) {
      plan = select(target, source)
      reversed = !!plan
    }
  }
  const forward = direction(converter.forward, plan, reversed, enforceAxis)
  const inverse = direction(converter.inverse, plan, !reversed, enforceAxis)
  let spec
  return Object.freeze({
    engine: plan?.engine ?? 'proj4',
    forward: forward.point, inverse: inverse.point,
    forwardBatch: forward.many, inverseBatch: inverse.many,
    [batchPlan]() {
      if (spec === undefined) {
        spec = typeof from === 'string' && typeof to === 'string'
          ? workerSpec(source, target, exact, enforceAxis) : null
        if (spec && plan?.engine === 'utm') {
          const { meridian, falseNorthing } = plan.projection
          spec.utm = { meridian, north: falseNorthing, reversed }
        }
      }
      return spec
    }
  })
}
