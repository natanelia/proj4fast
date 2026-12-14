// A point belongs to the first half-open band containing it. At 60°N,
// 3°E belongs to zone 32, while the float immediately west belongs to 31.
// Check the public selection and its EPSG code against a table of boundaries.
import { oracleProperty, differs, pass } from '@tanstack/oracles'
import fc from 'fast-check'
import { zoneFor, utmFor, utm } from '../../src/utm.js'

const east = Array.from({ length: 60 }, (_, i) => -174 + i * 6)
const exceptions = [
  [56, 64, 3, 12, 32],
  [72, 85, 0, 9, 31], [72, 85, 9, 21, 33],
  [72, 85, 21, 33, 35], [72, 85, 33, 42, 37],
]
function model({ lon, lat }) {
  const band = exceptions.find(([s, n, w, e]) => s <= lat && lat < n && w <= lon && lon < e)
  const zone = band?.[4] ?? (lon === 180 ? 60 : 1 + east.findIndex(edge => lon < edge))
  return [zone, zone, lat < 0 ? 'S' : 'N', (lat < 0 ? 32700 : 32600) + zone, true, true]
}
const landmarks = {
  justNorth: [4, 64], justEast: [12, 60], dateline: [180, 0],
  entry: [0, 72], inner: [9, 72], outer: [33, 72], exit: [42, 72],
  norway: [3, 56], svalbard: [21, 72], west: [-180, -80], east: [180, 84],
  equator: [0, 0], rounding: [-Number.MIN_VALUE, 0],
}
const edge = (min, max, values) => fc.oneof(
  fc.double({ min, max, noNaN: true }),
  fc.integer({ min: min * 1e6, max: max * 1e6 }).map(n => n / 1e6, x => Math.round(x * 1e6)),
  fc.constantFrom(...values.flatMap(x => [x, x - 1e-12, x + 1e-12]).filter(x => x >= min && x <= max)),
)

oracleProperty({
  id: 'zone-selection',
  owns: ['src/utm.js#zoneFor', 'src/utm.js#utmFor'],
  law: {
    statement: 'Zone, hemisphere and EPSG follow geographic bands. Repeated selections return the same frozen projection.',
    authority: 'README, Dedicated UTM API',
    limits: 'Finite coordinates within the documented global UTM domain.',
  },
  histories: {
    arbitrary: fc.record({
      lon: edge(-180, 180, [-180, ...east, 3, 9, 21, 33, -Number.MIN_VALUE]),
      lat: edge(-80, 84, [-80, 0, 56, 64, 72, 84]),
    }),
    states: Object.keys(landmarks),
    constructed: Object.entries(landmarks).map(([name, [lon, lat]]) => ({
      name, enters: [name], build: () => ({ lon, lat }),
    })),
    runs: 500, fixedSeeds: [32631],
  },
  reached: ({ lon, lat }) => Object.keys(landmarks).filter(k =>
    landmarks[k][0] === lon && landmarks[k][1] === lat),
  model,
  driver({ lon, lat }, observe) {
    let result
    try {
      const p = utmFor(lon, lat)
      result = [zoneFor(lon, lat), p.zone, p.hemisphere, p.epsg,
        Object.isFrozen(p), p === utm(p.zone, p.hemisphere)]
    } catch (err) { result = err.name }
    observe('selection', result)
  },
  check: (_, trace, expected) => differs('selection', 'band', trace[0]?.value, expected) ?? pass,
  calibrations: [{
    name: 'wrong hemisphere code', law: 'band', history: { constructed: 'west' },
    corrupt: () => [{ checkpoint: 'selection', value: [1, 1, 'S', 32601, true, true] }],
  }],
})
