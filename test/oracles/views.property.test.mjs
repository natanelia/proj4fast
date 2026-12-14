// A batch writes exactly its destination prefix. Even a one-element overlap
// must fail before a write. Exercise both directions and preserve sentinels.
import { oracleProperty, differs, pass } from '@tanstack/oracles'
import proj4 from 'proj4/dist/proj4-src.js'
import fc from 'fast-check'
import { createTransform, utm } from '../../src/index.js'

const identity = createTransform('EPSG:4326', 'EPSG:4326')
const shapes = {
  inplace: [0, 0, 4, 6, 2], adjacent: [0, 4, 4, 4, 2], reverse: [4, 0, 4, 6, 2],
  partial: [0, 3, 4, 4, 2], preceding: [3, 0, 4, 4, 2], short: [2, 6, 4, 3, 2],
  incomplete: [0, 6, 5, 6, 3], empty: [2, 2, 0, 0, 4], badStride: [0, 0, 4, 4, 1],
}
const small = fc.integer({ min: 0, max: 16 })
const initial = () => Array.from({ length: 32 }, (_, i) => i + 0.25)
const verdict = (_, trace, expected) => differs('result', 'write', trace[0]?.value, expected) ?? pass
const fault = {
  name: 'lost output', law: 'write',
  corrupt: () => [{ checkpoint: 'result', value: null }],
}
oracleProperty({
  id: 'batch-storage',
  owns: ['src/views.js#checkViews'],
  law: {
    statement: 'Only whole records fit. Successful calls return the destination and touch only its prefix. Invalid views fail before writing.',
    authority: 'README, Typed arrays and General CRS pairs',
    limits: 'Identity transform, same-buffer offsets in elements, lengths through 16, Float32 and Float64.',
  },
  histories: {
    arbitrary: fc.record({
      shape: fc.tuple(small, small, small, small, fc.integer({ min: 0, max: 5 })),
      type: fc.constantFrom('double', 'double', 'singleSource', 'singleTarget'),
      inverse: fc.boolean(),
    }),
    states: Object.keys(shapes),
    constructed: Object.entries(shapes).map(([name, shape]) => ({
      name, enters: [name], build: h => ({ ...h, shape, type: 'double' }),
    })),
    runs: 250, fixedSeeds: [4096],
  },
  reached: ({ shape, type }) => Object.keys(shapes).filter(key =>
    type === 'double' && shapes[key].every((n, i) => n === shape[i])),
  model({ shape: [a, b, n, capacity, stride], type, inverse }) {
    const data = initial()
    const target = new Set(data.slice(b, b + n).map((_, i) => b + i))
    const source = data.slice(a, a + n)
    const overlaps = a !== b && source.some((_, i) => target.has(a + i))
    if (type !== 'double') return ['TypeError', data]
    if (stride < 2 || stride > 4 || !Number.isInteger(n / stride) || n > capacity || overlaps) {
      return ['RangeError', data]
    }
    // Even an identity CRS can round XY through radians. Model each record separately.
    const ref = proj4('EPSG:4326', 'EPSG:4326')
    for (let i = 0; i < n; i += stride) {
      const point = source.slice(i, i + stride)
      data.splice(b + i, stride, ...(inverse ? ref.inverse(point) : ref.forward(point)))
    }
    return [true, data]
  },
  driver({ shape: [a, b, n, capacity, stride], type, inverse }, observe) {
    const data = new Float64Array(initial())
    const src = type === 'singleSource' ? new Float32Array(n) : data.subarray(a, a + n)
    const dst = type === 'singleTarget' ? new Float32Array(capacity) : data.subarray(b, b + capacity)
    let result
    try {
      const run = inverse ? identity.inverseBatch : identity.forwardBatch
      result = run(src, dst, stride) === dst
    } catch (err) { result = err.name }
    observe('result', [result, [...data]])
  },
  check: verdict,
  calibrations: [{ ...fault, history: { constructed: 'adjacent' } }],
})

// Scalar output can grow an ordinary array but never a typed array.
oracleProperty({
  id: 'pair-storage',
  owns: ['src/views.js#checkPair'],
  law: {
    statement: 'Arrays and Float64 pairs are reusable. Other outputs raise TypeError.',
    authority: 'README, Dedicated UTM API',
    limits: 'Central meridian at the equator, writable arrays and selected invalid types.',
  },
  histories: {
    enumerated: ['Array', 'Float64Array', 'Float32Array', 'object', 'null']
      .flatMap(type => [0, 1, 2, 3].map(length => ({ type, length }))),
  },
  model({ type, length }) {
    const ok = type === 'Array' || (type === 'Float64Array' && length > 1)
    return ok ? [true, length > 2 ? [500000, 0, 7] : [500000, 0]] : 'TypeError'
  },
  driver({ type, length }, observe) {
    const out = type === 'object' ? { length } : type === 'null' ? null : new globalThis[type](length).fill(7)
    let result
    try { result = [utm(31).forward(3, 0, out) === out, [...out]] }
    catch (err) { result = err.name }
    observe('result', result)
  },
  check: verdict,
  calibrations: [{ ...fault, history: { enumerated: 1 } }],
})
