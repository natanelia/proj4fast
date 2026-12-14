import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import reference from 'proj4'
import * as source from 'proj4fast'
import * as browser from 'proj4fast/browser'
import { projections } from './projections.js'

const geographic = 'EPSG:4326'
const wkt = 'GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]]'
const projjson = {
  type: 'GeographicCRS',
  name: 'WGS 84',
  datum: {
    type: 'GeodeticReferenceFrame', name: 'World Geodetic System 1984',
    ellipsoid: { name: 'WGS 84', semi_major_axis: 6378137, inverse_flattening: 298.257223563 }
  },
  coordinate_system: {
    subtype: 'ellipsoidal',
    axis: [
      { name: 'Longitude', abbreviation: 'Lon', direction: 'east', unit: 'degree' },
      { name: 'Latitude', abbreviation: 'Lat', direction: 'north', unit: 'degree' }
    ]
  }
}

const xy = point => [point[0], point[1]]
function near(actual, expected, scale = 1) {
  assert.ok(Math.hypot(actual[0] - expected[0], actual[1] - expected[1]) * scale < 0.0001,
    [xy(actual), xy(expected)].join(' vs '))
}

// A two-by-two NTv2 subgrid spanning 0..1° N, 0..1° W.
function ntv2() {
  const view = new DataView(new ArrayBuffer(352 + 4 * 16))
  for (const [offset, value] of [[8, 11], [24, 11], [40, 1], [344, 4]]) {
    view.setInt32(offset, value, true)
  }
  for (const offset of [264, 296, 312, 328]) view.setFloat64(offset, 3600, true)
  for (let i = 352; i < view.byteLength; i += 16) {
    view.setFloat32(i, 1, true)
    view.setFloat32(i + 4, -2, true)
  }
  return view.buffer
}

// A GeoTIFF reader with the same two displacement bands, in arcseconds.
const tiff = {
  async getImageCount() { return 1 },
  async getImage() {
    return {
      fileDirectory: { getValue: () => [1, 1, 0] },
      async readRasters() { return [new Float32Array(4).fill(1), new Float32Array(4).fill(2)] },
      getBoundingBox: () => [-1, 0, 0, 1],
      getWidth: () => 2,
      getHeight: () => 2
    }
  }
}

test('the fixtures cover the entire projection registry shipped by proj4js', () => {
  const modules = ['longlat', 'merc']
  const list = readFileSync(new URL('../node_modules/proj4/projs.js', import.meta.url), 'utf8')
  for (const match of list.matchAll(/import (\w+) from/g)) modules.push(match[1])
  assert.deepEqual(projections.map(p => p.name).sort(), modules.sort())
})

for (const [entry, api] of [['package', source], ['browser', browser]]) {
  const { createTransform, defs, Proj, proj4, nadgrid, mgrs } = api
  test(entry + ' exposes all proj4js helpers and shares its definition registry', () => {
    assert.equal(api.default, proj4)
    assert.equal(proj4.version, reference.version)
    assert.deepEqual(Object.keys(proj4).sort(), Object.keys(reference).sort())
    for (const key of ['defs', 'Proj', 'nadgrid', 'mgrs']) assert.equal(api[key], proj4[key])
    const location = [103.8, 1.3]
    assert.equal(mgrs.forward(location, 5), reference.mgrs.forward(location, 5))
    assert.deepEqual(mgrs.toPoint(mgrs.forward(location)), reference.mgrs.toPoint(reference.mgrs.forward(location)))
    defs('TEST:SG', '+proj=utm +zone=48 +datum=WGS84')
    assert.deepEqual(proj4('TEST:SG', location), reference('EPSG:32648', location))
    const c = createTransform(geographic, 'TEST:SG')
    assert.equal(c.engine, 'utm')
    defs('TEST:SG', '+proj=utm +zone=48 +datum=WGS84 +units=us-ft')
    const changed = createTransform(geographic, 'TEST:SG')
    assert.equal(changed.engine, 'proj4')
    near(c.forward(...location), reference('EPSG:32648', location))
    assert.deepEqual(changed.forward(...location), proj4('TEST:SG', location))
    assert.deepEqual(createTransform(new Proj(geographic), proj4('TEST:SG')).forward(location),
      proj4('TEST:SG', location))
  })

  test(entry + ' matches all ' + projections.length + ' projections in both directions', () => {
    for (const { name, definition, point } of projections) {
      const ref = reference(geographic, definition)
      const dest = ref.forward(point)
      const back = ref.inverse(dest)
      assert.ok(dest.every(Number.isFinite) && back.every(Number.isFinite), name)
      assert.deepEqual(proj4(geographic, definition, point), dest, name)
      assert.deepEqual(proj4(definition, geographic, dest), back, name)
      const exact = createTransform(geographic, definition, { exact: true })
      assert.equal(exact.engine, 'proj4')
      const c = createTransform(geographic, definition)
      for (const [key, input, expected] of [['forward', point, dest], ['inverse', dest, back]]) {
        assert.deepEqual(c[key](input), expected, name)
        assert.deepEqual(exact[key](...xy(input)), ref[key](xy(input)), name)
        const data = Float64Array.from([...input, ...input])
        const output = new Float64Array(data.length + 1).fill(42)
        assert.equal(exact[key + 'Batch'](data, output, input.length), output)
        assert.deepEqual([...output], [...expected, ...expected, 42], name)
        assert.equal(c[key + 'Batch'](data, undefined, input.length), data)
        if (c.engine === 'utm') near(data, expected, key === 'inverse' ? 112000 : 1)
        else assert.deepEqual([...data], [...expected, ...expected], name)
      }
    }
  })

  test(entry + ' supports WKT, PROJJSON, projected pairs, heights, measures and axes', () => {
    const geocentric = '+proj=geocent +datum=WGS84 +units=m'
    for (const [from, to, point, enforceAxis = false] of [
      [wkt, 'EPSG:3857', [2, 47]],
      [projjson, geocentric, [8, 45, 381, 9]],
      ['EPSG:32648', 'EPSG:3857', [360000, 150000, 45]],
      ['EPSG:3857', 'EPSG:32756', [16800000, -4010000, 73, 9]],
      ['+proj=longlat +ellps=airy +towgs84=446,-125,542,0.15,0.25,0.84,-20', geographic, [1, 51, 10]],
      ['+proj=longlat +datum=WGS84 +axis=neu', 'EPSG:3857', [47, 5, 42], true],
      [geographic, '+proj=utm +zone=48 +datum=WGS84 +axis=wsd', [103.8, 1.3, 345, 6], true],
      ['EPSG:32632', geocentric, [439012, 5289012, 43, 74]]
    ]) {
      const ref = reference(structuredClone(from), to)
      const c = createTransform(structuredClone(from), to, { enforceAxis })
      const projected = ref.forward(point, enforceAxis)
      assert.ok(projected.every(Number.isFinite))
      const object = { x: point[0], y: point[1], z: 4, m: 3, id: 'feature' }
      assert.deepEqual(c.forward(object), ref.forward(object, enforceAxis))
      assert.deepEqual(c.forward(point), projected)
      const values = Float64Array.from(point)
      c.forwardBatch(values, values, point.length)
      assert.deepEqual([...values], projected)
      c.inverseBatch(values, undefined, point.length)
      assert.deepEqual([...values], ref.inverse(projected, enforceAxis))
    }
  })

  test(entry + ' applies NTv2 and GeoTIFF displacements from the same registry', async () => {
    assert.equal(nadgrid('test.gsb', ntv2()).header.nSubgrids, 1)
    assert.equal((await nadgrid('test.tif', tiff).ready).header.nSubgrids, 1)
    for (const grid of ['test.gsb', 'test.tif']) {
      const from = '+proj=longlat +ellps=WGS84 +nadgrids=' + grid
      const c = createTransform(from, geographic)
      assert.equal(c.engine, 'proj4')
      const lon = -0.5, lat = 0.5
      const shifted = c.forward(lon, lat)
      near(shifted, [lon + 2/3600, lat + 1/3600], 112000)
      near(c.inverse(...shifted), [lon, lat], 112000)
    }
  })

  test(entry + ' selects all 120 UTM definitions and handles mixed extents and reversed pairs', async () => {
    const batch = await api.createBatch(128, { workers: 0 })
    try {
      for (let zone = 1; zone <= 60; zone++) {
        for (const south of [false, true]) {
          const id = 'EPSG:' + ((south ? 32700 : 32600) + zone)
          const p = createTransform(geographic, id)
          const reverse = createTransform(id, geographic)
          const ref = reference(geographic, id)
          assert.equal(p.engine, 'utm')
          assert.equal(reverse.engine, 'utm')
          const lon = zone * 6 - 183, lat = south ? -22 : 50
          const metres = ref.forward([lon + 1, lat])
          const out = new Float64Array(2)
          assert.equal(p.forward(lon + 1, lat, out), out)
          near(out, metres)
          near(reverse.forward(...metres), [lon + 1, lat], 112000)
          near(p.inverse(...metres), [lon + 1, lat], 112000)
          batch.data.set([lon + 1, lat])
          near(await batch.inverse(reverse, 1), metres)
          near(await batch.forward(reverse, 1), [lon + 1, lat], 112000)
          const data = Float64Array.from([lon, lat, lon + 12, lat, lon - 1, lat, lon, 85])
          const result = p.forwardBatch(data, new Float64Array(data.length))
          for (let i = 0; i < data.length; i += 2) {
            const expected = ref.forward([data[i], data[i+1]])
            if (i === 2 || i === 6) assert.deepEqual(xy(result.subarray(i)), expected)
            else near(result.subarray(i), expected)
          }
        }
      }
    } finally {
      batch.close()
    }
  })

  test(entry + ' preserves Web Mercator edge cases and respects custom projection parameters', () => {
    const web = createTransform(geographic, 'EPSG:3857')
    const ref = reference(geographic, 'EPSG:3857')
    assert.equal(web.engine, 'web-mercator')
    for (const point of [[0, 0], [180, 30], [-180, 80], [207, 12], [-70, -89], [5, 90], [5, 91]]) {
      assert.deepEqual(web.forward(...point), ref.forward(point))
    }
    for (const point of [[0, 0], [-20037508, 20037508], [21000000, 27000000]]) {
      assert.deepEqual(web.inverse(...point), ref.inverse(point))
    }
    for (const def of [
      '+proj=utm +zone=32 +datum=WGS84 +approx',
      '+proj=utm +zone=32 +datum=WGS84 +axis=neu',
      '+proj=utm +zone=32 +datum=NAD83',
      '+proj=utm +zone=32 +ellps=WGS84 +towgs84=4,5,6',
      '+proj=utm +zone=32 +ellps=WGS84 +pm=paris',
      '+proj=merc +a=6378137 +b=6378137 +lon_0=1',
      '+proj=merc +a=6378137 +b=6378137 +k=0.5',
      '+proj=merc +a=6378137 +b=6378137 +x_0=1'
    ]) {
      const c = createTransform(geographic, def)
      assert.equal(c.engine, 'proj4', def)
      assert.deepEqual(c.forward(9, 40), reference(geographic, def, [9, 40]), def)
    }
    assert.throws(() => createTransform(geographic, 'UNKNOWN:42'))
    assert.throws(() => web.forward(NaN, 90))
    assert.throws(() => web.inverseBatch(new Float32Array(2)), TypeError)
    assert.throws(() => web.forwardBatch(new Float64Array(2), undefined, 3), RangeError)
    assert.throws(() => web.forwardBatch(new Float64Array(4), undefined, 1), RangeError)
    assert.throws(() => web.forward(1, 2, new Float64Array(1)), TypeError)
  })
}

test('mixed Web Mercator spans, composite transforms and overlapping writes', () => {
  const points = []
  for (let i = 0; i < 4000; i++) {
    // Spread special cases far enough apart to exercise the large kernels.
    points.push([9 + ((i*17) % 119) / 10 - 5.9, (i*21 % 1640) / 10 - 80])
  }
  for (const i of [1, 19, 95, 127, 200, 1904, 3501]) points[i] = [39, 44]
  points.push([9, 85], [-3, -84], [10, 86], [-179, 14])
  for (const api of [source, browser]) {
    for (const [from, to] of [[geographic, 'EPSG:3857'], ['EPSG:32632', 'EPSG:3857']]) {
      const c = api.createTransform(from, to)
      assert.equal(c.engine, from === geographic ? 'web-mercator' : 'utm-web-mercator')
      const toFrom = reference(geographic, from)
      const toTarget = reference(geographic, to)
      const ref = reference(from, to)
      for (const direction of ['forward', 'inverse']) {
        const project = direction === 'forward' ? toFrom : toTarget
        const src = Float64Array.from(points.flatMap(p => project.forward(p)))
        const output = new Float64Array(src.length + 6).fill(-1)
        const convert = c[direction + 'Batch']
        convert(src, output)
        const inPlace = src.slice()
        convert(inPlace)
        assert.deepEqual(output.subarray(0, src.length), inPlace)
        assert.deepEqual([...output.subarray(src.length)], new Array(6).fill(-1))
        for (let i = 0; i < src.length; i += 2) {
          const pair = [src[i], src[i+1]]
          const expected = ref[direction](pair)
          const multiplier = direction === 'inverse' && from === geographic ? 112000 : 1
          for (const result of [c[direction](...pair), inPlace.subarray(i, i+2)]) {
            assert.ok(Math.hypot(result[0] - expected[0], result[1] - expected[1]) * multiplier < 0.0005)
          }
        }
      }
    }
    const web = api.createTransform(geographic, 'EPSG:3857')
    const input = new Float64Array(64)
    input.set([181, 0, -180, 90, 180, -90, 1, 89])
    const expected = input.slice(0, 8)
    web.forwardBatch(expected)
    web.forwardBatch(input)
    assert.deepEqual(input.slice(0, 8), expected)
  }
})

test('local compiled batches process a prefix, yield, reject concurrent work and support cancellation', async () => {
  const batch = await source.createBatch(70001, { workers: 0 })
  const c = source.createTransform('EPSG:4326', '+proj=robin +datum=WGS84')
  batch.data.fill(3)
  const job = batch.forward(c, 70000)
  await assert.rejects(batch.inverse(c), /already running/)
  const result = await job
  assert.equal(result.length, 140000)
  assert.deepEqual([...batch.data.subarray(-2)], [3, 3])
  assert.deepEqual([...batch.data.subarray(0, 2)], c.forward(3, 3))
  await assert.rejects(batch.forward({ meridian: 9, falseNorthing: 0 }), TypeError)
  const cancel = batch.inverse(c, 70000)
  batch.close()
  await assert.rejects(cancel, /closed/)
})

test('registered projection implementations and redefined EPSG aliases retain their own behavior', () => {
  const { proj4, createTransform, defs } = browser
  const original = defs('EPSG:32631')
  try {
    proj4.Proj.projections.add({
      names: ['test_scale'],
      init() {},
      forward(p) { return { x: p.x * 100, y: p.y * 50 } },
      inverse(p) { return { x: p.x / 100, y: p.y / 50 } }
    })
    defs('EPSG:32631', '+proj=test_scale +datum=WGS84')
    const c = createTransform(geographic, 'EPSG:32631')
    assert.equal(c.engine, 'proj4')
    const xy = c.forward(4, 45)
    assert.deepEqual(xy, proj4('EPSG:32631', [4, 45]))
    near(c.inverse(...xy), [4, 45], 112000)
  } finally {
    defs('EPSG:32631', original)
  }
  assert.equal(createTransform(geographic, 'EPSG:32631').engine, 'utm')
})

test('checked Wasm tiles handle outliers at boundaries without double conversion', () => {
  for (const code of [32601, 32732, 32660]) {
    const central = 6 * (code % 100) - 183
    const c = source.createTransform(geographic, 'EPSG:' + code)
    const ref = reference(geographic, 'EPSG:' + code)
    const input = new Float64Array(2 * 16389)
    for (let i = 0; i < input.length; i += 2) {
      input[i] = central + 1
      input[i+1] = code === 32732 ? -7 : 5
    }
    const special = [0, 4095, 4096, 8191, 8192, 8193, 16388]
    for (const i of special) {
      input[2*i] = central + (code === 32601 ? -8 : 8)
      if (i === 8193) input[2*i+1] = -81
    }
    const dst = input.slice()
    c.forwardBatch(dst)
    const outputs = c.forwardBatch(input, new Float64Array(input.length))
    assert.deepEqual(dst, outputs)
    for (const i of special) {
      const pair = xy(input.subarray(2*i))
      assert.deepEqual(xy(outputs.subarray(2*i)), ref.forward(pair))
    }
    c.inverseBatch(dst)
    for (const i of special) {
      assert.deepEqual(xy(dst.subarray(2*i)), ref.inverse(xy(outputs.subarray(2*i))))
    }
    for (let i = 0; i < input.length; i += 2) {
      if (special.includes(i/2)) continue
      near(dst.subarray(i), input.subarray(i), 100000)
    }
    const invalid = input.slice(18000, 20000)
    invalid[invalid.length-1] = NaN
    assert.throws(() => c.forwardBatch(invalid))
  }
})
