// The scalar API rejects invalid domains. For example, "3" and 3 are
// distinct inputs. Pair and batch validation must also run in both directions.
import { oracleProperty, differs, pass } from '@tanstack/oracles'
import { utm, utmFor, zoneFor } from '../../src/utm.js'

const invalid = [
  ['utm', 0], ['utm', 61], ['utm', 1.5], ['utm', '1'], ['utm', 31, 's'],
  ['utm', 31, null], ['utm', 31, 'X'],
  ...['zoneFor', 'utmFor'].flatMap(op => [
    [op, 181, 0], [op, -181, 0], [op, 0, 85], [op, 0, -81],
    [op, '0', 0], [op, 0, '0'], [op, null, 0], [op, 0, null],
  ]),
  ['forward', -3.1, 0], ['forward', 9.1, 0], ['forward', 3, 84.1], ['forward', 3, -80.1],
  ['forward', '3', 0], ['forward', 3, '0'], ['forward', null, 0], ['forward', 3, null],
  ['inverse', '500000', 0], ['inverse', 500000, '0'], ['inverse', 500000, null],
  // Inside the coarse reject box but outside the actual projection fit.
  ['inverse', 1170000, 0], ['inverse', 500000, 9380000],
  ['inverse', -180000, 0], ['inverse', 1180000, 0],
  ['inverse', 500000, 9400000], ['inverse', 500000, -9400000],
  ['inverse', 500000, 30000000], ['inverse', 100000000, 0],
  ['forwardBatch'], ['inverseBatch'], ['outputForward'], ['outputInverse'],
]
function run([op, x, y]) {
  if (op === 'utm') return utm(x, y)
  if (op === 'zoneFor') return zoneFor(x, y)
  if (op === 'utmFor') return utmFor(x, y)
  const p = utm(31)
  if (op === 'outputForward') return p.forward(3, 0, new Float64Array(1))
  if (op === 'outputInverse') return p.inverse(500000, 0, new Float64Array(1))
  if (op.endsWith('Batch')) return p[op](new Float64Array(3))
  return p[op](x, y)
}

oracleProperty({
  id: 'utm-rejections',
  owns: ['src/utm.js'],
  law: {
    statement: 'Invalid UTM inputs raise RangeError. An undersized scalar output raises TypeError.',
    authority: 'README, Dedicated UTM API and Typed arrays',
    limits: 'Selected malformed calls away from the small scalar rounding allowance.',
  },
  histories: { enumerated: invalid },
  model: ([op]) => op.startsWith('output') ? 'TypeError' : 'RangeError',
  driver(call, observe) {
    let result = 'returned'
    try { run(call) } catch (err) { result = err.name }
    observe('call', result)
  },
  check: (_, trace, expected) => differs('call', 'reject', trace[0]?.value, expected) ?? pass,
  calibrations: [{
    name: 'accepted invalid call', law: 'reject', history: { enumerated: 1 },
    corrupt: () => [{ checkpoint: 'call', value: 'returned' }],
  }],
})

// Regression coverage of the current rounding guard, kept separate from the
// public geographic domain. These extra fractions of a degree are not an
// invitation to project out-of-zone data.
oracleProperty({
  id: 'utm-rounding-guard',
  owns: ['src/utm.js#zoneFor', 'src/utm.js#UTM.forward'],
  law: {
    statement: 'At the inclusive rounding allowance, scalar selection and forward calls still succeed.',
    authority: 'Developer guide, Dedicated UTM API. Regression fixtures for the current 1e-8 degree allowance.',
    limits: 'Six exact edges. This does not extend the accuracy claim.',
  },
  histories: {
    enumerated: [
      ['zone', 180.00000001, 0], ['zone', 0, -80.00000001], ['zone', 0, 84.00000001],
      ['forward', -3.00000001, 0], ['forward', 3, -80.00000001], ['forward', 3, 84.00000001],
    ],
  },
  model: () => true,
  driver([op, x, y], observe) {
    let accepted
    try {
      accepted = op === 'zone' ? Number.isInteger(zoneFor(x, y)) : utm(31).forward(x, y).every(Number.isFinite)
    } catch { accepted = false }
    observe('accepted', accepted)
  },
  check: (_, trace, expected) => differs('accepted', 'allowance', trace[0]?.value, expected) ?? pass,
  calibrations: [{
    name: 'lost endpoint', law: 'allowance', history: { enumerated: 1 },
    corrupt: () => [{ checkpoint: 'accepted', value: false }],
  }],
})
