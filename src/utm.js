import { checkViews, checkPair } from './views.js'
import { project, unproject } from './scalar.js'
import { transform } from './wasm.js'

export { createBatch } from './batch.js'

const cache = new Array(120)
// Inverting a point on a limit can overshoot by a fraction of a millimetre.
// Keep such results usable as inputs to the next conversion.
const epsilon = 1e-8

// Compute the regular zone from integer degrees, avoiding rounding to the
// eastern side when adding 180 to a longitude just west of a boundary.
export function zoneFor(lon, lat) {
  if (!(typeof lon === 'number' && Math.abs(lon) <= 180 + epsilon &&
        typeof lat === 'number' && lat >= -80 - epsilon && lat <= 84 + epsilon)) {
    throw new RangeError('Expected longitude in [-180, 180] and latitude in [-80, 84]')
  }
  if (lat >= 56 && lat < 64 && lon >= 3 && lon < 12) return 32
  if (lat >= 72 && lon >= 0 && lon < 42) {
    return lon < 9 ? 31 : lon < 21 ? 33 : lon < 33 ? 35 : 37
  }
  return lon >= 180 ? 60 : Math.max(1, 31 + Math.floor(Math.floor(lon) / 6))
}

export function utmFor(lon, lat) {
  return utm(zoneFor(lon, lat), lat < 0 ? 'S' : 'N')
}

function outsideUTM() {
  throw new RangeError('Point outside the supported UTM extent')
}

class UTM {
  constructor(zone, hemisphere) {
    this.zone = zone
    this.hemisphere = hemisphere
    this.meridian = 6 * zone - 183
    this.falseNorthing = hemisphere === 'S' ? 10000000 : 0
    this.epsg = (hemisphere === 'S' ? 32700 : 32600) + zone
    Object.freeze(this)
  }

  forward(lon, lat, out) {
    if (!(typeof lon === 'number' && Math.abs(lon - this.meridian) <= 6 + epsilon &&
          typeof lat === 'number' && lat >= -80 - epsilon && lat <= 84 + epsilon)) {
      throw new RangeError('Expected latitude in [-80, 84] and longitude within 6° of the central meridian')
    }
    if (out !== undefined) checkPair(out)
    return project(lon, lat, this.meridian, this.falseNorthing, out, 0)
  }

  inverse(easting, northing, out) {
    // A coarse box excludes the inverse singularity before evaluation.
    if (!(typeof easting === 'number' && Math.abs(easting - 500000) < 680000 &&
          typeof northing === 'number' && Math.abs(northing - this.falseNorthing) < 9400000)) {
      outsideUTM()
    }
    if (out !== undefined) checkPair(out)
    return unproject(easting, northing, this.meridian, this.falseNorthing, out, 0, true)
  }

  forwardBatch(input, output = input) {
    checkViews(input, output)
    return transform(false, input, output, this.meridian, this.falseNorthing)
  }

  inverseBatch(input, output = input) {
    checkViews(input, output)
    return transform(true, input, output, this.meridian, this.falseNorthing)
  }
}

export function utm(zone, hemisphere = 'N') {
  if (!Number.isInteger(zone) || zone < 1 || zone > 60) {
    throw new RangeError('UTM zone must be an integer from 1 to 60')
  }
  if (hemisphere !== 'N' && hemisphere !== 'S') {
    throw new RangeError('Hemisphere must be N or S')
  }
  const key = zone - 1 + (hemisphere === 'S' ? 60 : 0)
  return cache[key] ??= new UTM(zone, hemisphere)
}
