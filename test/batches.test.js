import test from 'node:test'
import assert from 'node:assert/strict'
import fc from 'fast-check'
import proj4 from 'proj4/dist/proj4-src.js'
import { createTransform } from '../src/index.js'
import { projections } from './projections.js'

test('mixed spans preserve order, source and guards across tile boundaries', () => {
  const crs = 'EPSG:32632'
  const ref = proj4('EPSG:4326', crs)
  const fast = createTransform('EPSG:4326', crs)
  const shape = fc.record({
    size: fc.constantFrom(0, 1, 15, 16, 17, 4095, 4096, 4097, 8201),
    offset: fc.integer({ min: 0, max: 7 }),
    split: fc.integer({ min: 0, max: 4096 }),
    lat: fc.integer({ min: -79, max: 82 }),
    inverse: fc.boolean(), inPlace: fc.boolean(),
  })
  fc.assert(fc.property(shape, ({ size, offset, split, lat, inverse, inPlace }) => {
    const data = new Float64Array(2 * size + offset + 3).fill(-12345)
    const src = data.subarray(offset, offset + 2 * size)
    const expected = new Float64Array(src.length)
    for (let i = 0; i < size; i++) {
      // Force fallback at or near tile boundaries, with a distinct value in every lane.
      const ll = [i === split || i % 4096 === 4095 ? 17 : 7 + i / 2500, lat + i / 10000]
      const xy = ref.forward(ll.slice())
      src.set(inverse ? xy : ll, 2 * i)
      expected.set(inverse ? ll : xy, 2 * i)
    }
    const before = data.slice()
    const result = inPlace ? data : new Float64Array(data.length).fill(-12345)
    const dst = result.subarray(offset)
    const run = inverse ? fast.inverseBatch : fast.forwardBatch
    assert.equal(run(src, dst), dst)
    if (!inPlace) assert.deepEqual(data, before)
    assert.deepEqual(result.slice(0, offset), before.slice(0, offset))
    assert.deepEqual(result.slice(-3), before.slice(-3))
    for (let i = 0; i < expected.length; i += 2) {
      const error = Math.hypot(dst[i] - expected[i], dst[i + 1] - expected[i + 1])
      assert.ok(error * (inverse ? 112000 : 1) < 0.001, 'error at record ' + i / 2)
    }
  }), { seed: 4097, numRuns: 100 })
})

test('generated XYZM batches match per-point proj4js in every registered module', () => {
  for (const { name, definition, point } of projections) {
    const ref = proj4('EPSG:4326', definition)
    const fast = createTransform('EPSG:4326', definition)
    const delta = fc.integer({ min: -1000, max: 1000 })
    fc.assert(fc.property(fc.array(fc.tuple(delta, delta, delta, delta), { minLength: 1, maxLength: 16 }),
      fc.boolean(), (rows, inverse) => {
        const input = rows.map(([x, y, z, m]) =>
          [point[0] + x / 1e5, point[1] + y / 1e5, z, m])
        const projected = input.map(row => ref.forward(row.slice()))
        const expected = inverse ? projected.map(row => ref.inverse(row.slice())) : projected
        const data = new Float64Array((inverse ? projected : input).flat())
        const run = inverse ? fast.inverseBatch : fast.forwardBatch
        assert.deepEqual(run(data, undefined, 4), new Float64Array(expected.flat()), name)
      }), { seed: 4326, numRuns: 30 })
  }
})
