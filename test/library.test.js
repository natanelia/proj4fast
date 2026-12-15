import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createBatch, utm, utmFor, zoneFor } from '../src/index.js'

const controls = JSON.parse(readFileSync(new URL('controls.json', import.meta.url)))
const error = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const degrees = 112000
const max = 0.0001

test('independent PROJ controls, all 60 zones and both hemispheres', () => {
  const out = new Float64Array(2)
  for (const [zone, hem, lon, lat, x, y] of controls) {
    const p = utm(zone, hem)
    assert.equal(p.epsg, (hem === 'N' ? 32600 : 32700) + zone)
    assert.equal(p.forward(lon, lat, out), out)
    assert.ok(error(out, [x, y]) < max)
    assert.ok(error(p.forward(lon, lat), [x, y]) < max)
    assert.equal(p.inverse(x, y, out), out)
    assert.ok(error(out, [lon, lat]) * degrees < max)
    assert.ok(error(p.inverse(x, y), [lon, lat]) * degrees < max)
    assert.ok(error(p.inverse(...p.forward(lon, lat)), [lon, lat]) * degrees < .001)
  }
})

test('zone cache, boundaries, both dateline conventions, Norway and Svalbard', () => {
  assert.equal(utmFor(103.8, 1.3), utm(48))
  assert.equal(utmFor(151, -33), utm(56, 'S'))
  assert.equal(utmFor(0, 0).hemisphere, 'N')
  assert.equal(utmFor(-180, -80).zone, 1)
  assert.equal(utmFor(180, 84).zone, 60)
  assert.equal(zoneFor(-Number.MIN_VALUE, 0), 30)
  for (let z = 1; z <= 60; z++) {
    const west = z * 6 - 186
    assert.equal(zoneFor(west, 1), z)
    assert.equal(zoneFor(west + 6 - 1e-10, -45), z)
    const p = utm(z)
    assert.deepEqual(p.forward(p.meridian, 0), [500000, 0])
    assert.deepEqual(utm(z, 'S').forward(p.meridian, 0), [500000, 10000000])
    assert.deepEqual(p.inverse(500000, 0), [p.meridian, 0])
  }
  for (const [lon, lat, zone] of [
    [2.9999, 56, 31], [3, 56, 32], [3, 64, 31], [12, 63, 33],
    [8.9, 72, 31], [9, 72, 33], [21, 80, 35], [33, 84, 37],
    [42, 83, 38], [21, 71, 34], [-.01, 72, 30]
  ]) assert.equal(zoneFor(lon, lat), zone)
})

function sample(n, grid, inverse = false) {
  const data = new Float64Array(n * 2)
  for (let i = 0; i < n; i++) {
    // Vary run lengths across the unroll, worker chunk and tile sizes.
    const row = grid ? Math.floor(i / grid) : i
    data[2*i] = inverse ? 475000 + (i*7919) % 50000 : 3 + (i*23 % 121)/10
    data[2*i+1] = inverse ? 1200000 + (row*104729) % 8000000 : -(row*21 % 801)/10
  }
  return data
}

function check(p, inverse, input, output) {
  const pair = new Float64Array(2)
  for (let i = 0; i < input.length; i += 2) {
    p[inverse ? 'inverse' : 'forward'](input[i], input[i+1], pair)
    const difference = Math.hypot(pair[0] - output[i], pair[1] - output[i+1])
    assert.ok(difference * (inverse ? degrees : 1) < 1e-7)
  }
}

test('in-place, disjoint, tails, irregular repeated ordinates and tiled arrays', () => {
  const p = utm(32, 'S')
  for (const inverse of [false, true]) {
    const run = inverse ? 'inverseBatch' : 'forwardBatch'
    for (const n of [0, 1, 7, 8, 9, 15, 16, 17, 255, 256, 257, 4095, 4096, 4097, 8197]) {
      for (const grid of [0, 2, 7, 8, 15, 257, 5000]) {
        const src = sample(n, grid, inverse)
        const dst = new Float64Array(n*2 + 2).fill(-1)
        assert.equal(p[run](src, dst), dst)
        check(p, inverse, src, dst)
        assert.equal(dst[n*2], -1)
        const alias = src.slice()
        assert.equal(p[run](alias), alias)
        assert.deepEqual(alias, dst.subarray(0, n*2))
      }
    }
  }
})

test('a clustered run can change bands or hit a half-band tie in any lane', () => {
  for (const hemisphere of ['N', 'S']) {
    const p = utm(32, hemisphere)
    for (const inverse of [false, true]) {
      const run = inverse ? 'inverseBatch' : 'forwardBatch'
      const scale = inverse ? 150000 : 1.35
      const offset = inverse ? p.falseNorthing : 0
      for (const sign of [1, -1]) {
        for (const split of [1, 2, 3, 4, 5, 6, 7, 15, 16, 17, 63, 2047, 2048, 2049]) {
          const src = new Float64Array(2 * 2071)
          for (let i = 0; i < src.length / 2; i++) {
            src[2*i] = inverse ? 470000 + i * 10 : 6 + i / 500
            const band = i === split ? 29.5 : i === split + 1 ? 28 : 29 + (i % 127) / 500
            src[2*i+1] = offset + sign * band * scale
          }
          const dst = p[run](src.slice())
          check(p, inverse, src, dst)
        }
      }
    }
  }
})

test('ordered tracks reuse successive bands across sign changes and ties', async () => {
  const p = utm(32)
  const pool = await createBatch(12001, { workers: 0 })
  try {
    for (const inverse of [false, true]) {
      const { data } = pool
      for (let i = 0; i < data.length / 2; i++) {
        const t = (i - 6000) / 128
        data[2 * i] = inverse ? 503000 : 9.05
        data[2 * i + 1] = t * (inverse ? 150000 : 1.35)
      }
      const source = data.slice()
      await pool[inverse ? 'inverse' : 'forward'](p)
      check(p, inverse, source, data)
    }
  } finally {
    pool.close()
  }
})

test('exact half-band ties agree across scalar and batch paths', () => {
  const p = utm(32)
  for (const inverse of [false, true]) {
    const src = new Float64Array(10000)
    for (let i = 0; i < src.length; i += 2) {
      src[i] = inverse ? 510000 : 15
      src[i+1] = ((i % 119) - 58.5) * (inverse ? 150000 : 1.35)
    }
    check(p, inverse, src, p[inverse ? 'inverseBatch' : 'forwardBatch'](src, src.slice()))
  }
})

test('reusable zero-copy buffers, partial counts and shutdown', async () => {
  const p = utm(32, 'S')
  const batch = await createBatch(9001, { workers: 0 })
  try {
    for (const grid of [0, 1, 256, 9001]) {
      const src = sample(9001, grid)
      batch.data.set(src)
      assert.equal(await batch.forward(p), batch.data)
      check(p, false, src, batch.data)
      const tail = batch.data.slice(-2)
      const partial = await batch.inverse(p, 9000)
      assert.equal(partial.length, 18000)
      assert.deepEqual(batch.data.slice(-2), tail)
      for (let i = 0; i < partial.length; i++) {
        assert.ok(Math.abs(partial[i] - src[i]) * degrees < 0.001)
      }
      assert.equal((await batch.inverse(p, 0)).length, 0)
    }
    await assert.rejects(batch.forward(p, 9002), RangeError)
    await assert.rejects(batch.inverse(p, -1), RangeError)
    await assert.rejects(batch.forward({}), TypeError)
  } finally {
    batch.close()
  }
  await assert.rejects(batch.forward(p), /closed/)
  batch.close()
})

test('inverse results on domain edges can be projected again', () => {
  const p = utm(32)
  for (let i = 0; i <= 500; i++) {
    const latitude = -80 + 164 * i / 500
    const longitude = 3 + 12 * i / 500
    for (const [lon, lat] of [[3,latitude], [15,latitude], [longitude,-80], [longitude,84]]) {
      const xy = p.forward(lon, lat)
      assert.ok(error(p.forward(...p.inverse(...xy)), xy) < 0.001)
    }
    for (const edge of [-180, 180]) {
      const zone = utmFor(edge, latitude)
      assert.equal(utmFor(...zone.inverse(...zone.forward(edge, latitude))).zone, zone.zone)
    }
  }
})

test('invalid inputs and unsafe partial overlap are rejected', async () => {
  for (const z of [0, 61, 1.5, NaN, '10']) assert.throws(() => utm(z), RangeError)
  assert.throws(() => utm(30, true), RangeError)
  for (const pos of [[181,0], [-181,0], [0,85], [0,-81], [null,0], [0,NaN]]) {
    assert.throws(() => utmFor(...pos), RangeError)
  }
  const p = utm(32)
  for (const pos of [[16, 0], [9, -81], [9, 85], [NaN, 40], [9, Infinity]]) {
    assert.throws(() => p.forward(...pos), RangeError)
  }
  for (const xy of [[500000, 10000000], [NaN, 0], [900000, 9300000], [500000, -9200000]]) {
    assert.throws(() => p.inverse(...xy), RangeError)
  }
  assert.throws(() => p.forward(9, 0, new Float32Array(2)), TypeError)
  assert.throws(() => p.inverse(500000, 0, new Float64Array(1)), TypeError)
  const samples = new Float64Array(12)
  assert.throws(() => p.forwardBatch(samples.subarray(1)), RangeError)
  assert.throws(() => p.forwardBatch(new Float32Array(6)), TypeError)
  assert.throws(() => p.inverseBatch(samples, samples.subarray(2)), RangeError)
  assert.throws(() => p.inverseBatch(samples.subarray(0,8), samples.subarray(2)), RangeError)
  p.forwardBatch(samples.subarray(0,6), samples.subarray(6))
  for (const n of [0, 0.5, 2**30]) await assert.rejects(createBatch(n), RangeError)
  await assert.rejects(createBatch(50, { workers: -1 }), RangeError)
})

test('no-WebAssembly environments still support all APIs', () => {
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict'
    globalThis.WebAssembly = undefined
    const {utm, createBatch} = await import('./src/index.js')
    const b = await createBatch(4097)
    assert.equal(b.backend, 'js')
    const p = utm(31)
    const src = b.data.slice().fill(2)
    b.data.set(src)
    await b.forward(p)
    p.forwardBatch(src)
    assert.deepEqual(b.data, src)
    await b.inverse(p)
    for (const v of b.data) assert.ok(Math.abs(v - 2) < 1e-8)
    b.close()
  `])
})
