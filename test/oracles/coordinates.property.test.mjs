// A point 6° from the central meridian at 84°N still owes sub-mm accuracy.
// Feed inverse calls reference coordinates. A matching pair of opposite bugs
// would pass a round trip. Exercise JS, typed-array and compiled entry points.
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import proj4 from 'proj4/dist/proj4-src.js'
import { createTransform, utm } from '../../src/index.js'

const rad = Math.PI / 180
const radius = 6378137
const cases = {
  north: [33, 6, 84], south: [1, -3, -80], equator: [60, 3, 0],
  west: [38, -6, 12], central: [48, 0, 1.3], mixed: [52, 6.001, -45],
}
const range = (min, max) => fc.oneof(
  fc.double({ min, max, noNaN: true }),
  fc.integer({ min: min * 1e6, max: max * 1e6 }).map(n => n / 1e6, x => Math.round(x * 1e6)),
)
function plan([zone, delta, lat]) {
  const hemi = lat < 0 ? 'S' : 'N'
  const code = 'EPSG:' + ((lat < 0 ? 32700 : 32600) + zone)
  const ref = proj4('EPSG:4326', code)
  // The dedicated API permits unwrapped longitude. Use canonical inputs here
  // so the same data can also be passed to Web Mercator.
  const lon = Math.max(-180, Math.min(180, zone * 6 - 183 + delta))
  const ll = [lon, lat]
  const xy = ref.forward(ll.slice())
  const web = [radius * lon * rad, radius * Math.asinh(Math.tan(lat * rad))]
  const rows = [
    ['utm', 'EPSG:4326', code, ll, xy],
    ['web', 'EPSG:4326', 'EPSG:3857', ll, web],
    ['cross', 'EPSG:3857', code, web, xy],
  ]
  if (Math.abs(delta) <= 6) rows.push(['direct', null, code, ll, xy])
  return { zone, hemi, rows }
}

// For angular outputs use a conservative local length per degree and the
// shortest longitude difference, including equivalent antimeridian endpoints.
function metres([x, y], [a, b], angular) {
  if (!angular) return Math.hypot(x - a, y - b)
  const d = Math.abs(x - a)
  return 112000 * Math.hypot(Math.min(d, Math.abs(d - 360)) * Math.cos(b * rad), y - b)
}

oracleProperty({
  id: 'coordinate-accuracy',
  owns: ['src/utm.js', 'src/transform.js', 'src/mercator.js', 'src/wasm.js', 'src/scalar.js'],
  law: {
    statement: 'Forward and inverse XY differ by less than 1 mm from independent reference coordinates.',
    authority: 'README, Accuracy and Dedicated UTM API',
    limits: 'WGS84, canonical longitudes, latitude −80 to 84, offsets up to 7° (direct UTM up to 6°).',
  },
  histories: {
    arbitrary: fc.tuple(fc.integer({ min: 1, max: 60 }), range(-7, 7), range(-80, 84)),
    runs: 250, fixedSeeds: [3857, 32760],
    states: Object.keys(cases),
    constructed: Object.entries(cases).map(([name, point]) => ({
      name, enters: [name], build: () => point,
    })),
  },
  resolve: plan,
  reached: ({ zone, rows }) => Object.keys(cases).filter(k => {
    const [z, d, y] = cases[k]
    return z === zone && rows[0][3][0] === z * 6 - 183 + d && rows[0][3][1] === y
  }),
  model: ({ rows }) => rows.flatMap(([name, from, , input, output]) => [
    [name + ' forward', output, false], [name + ' inverse', input, from !== 'EPSG:3857'],
  ]),
  driver({ zone, hemi, rows }, observe) {
    for (const [name, from, code, input, output] of rows) {
      for (const [dir, point] of [['forward', input], ['inverse', output]]) {
        const buffer = new Float64Array(34)
        for (let i = 0; i < buffer.length; i += 2) buffer.set(point, i)
        let result
        try {
          const p = from ? createTransform(from, code) : utm(zone, hemi)
          const scalar = p[dir](...point)
          const dst = p[dir + 'Batch'](buffer)
          result = dst === buffer ? [...scalar, ...buffer] : 'wrong destination'
        } catch (err) { result = err.name }
        observe(name + ' ' + dir, result)
      }
    }
  },
  check(_, trace, expected) {
    for (const [i, [label, target, angular]] of expected.entries()) {
      const row = trace[i]
      if (row?.checkpoint !== label || !Array.isArray(row.value) || row.value.length !== 36) {
        return violation(label, 'expected 18 successful conversions, received ' + row?.value)
      }
      for (let j = 0; j < 36; j += 2) {
        const point = row.value.slice(j, j + 2)
        const error = metres(point, target, angular)
        if (!(error < 0.001)) return violation(label, 'pair ' + j / 2 + ' missed by ' + error + ' m',
          'millimetre', { actual: point, expected: target })
      }
    }
    return pass
  },
  calibrations: [{
    name: 'two millimetres east in final lane', law: 'millimetre', history: { constructed: 'central' },
    corrupt(trace) {
      const copy = structuredClone(trace)
      copy[0].value[34] += 0.002
      return copy
    },
  }],
})
