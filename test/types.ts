import { createBatch, utm, utmFor, zoneFor } from 'proj4fast'
import type { EastingNorthing, LongitudeLatitude, UTM } from 'proj4fast'

const projection: UTM = utm(zoneFor(103.8, 1.3))
const planar: EastingNorthing = projection.forward(103.8, 1.3)
const point: LongitudeLatitude = projection.inverse(...planar)
const single = new Float64Array(2)
const reusing: typeof single = utmFor(...point).forward(...point, single)
const array: number[] = projection.inverse(500000, 0, [])
const batch = await createBatch(5_000_000, { workers: 4 })
projection.forwardBatch(batch.data, batch.data)
await batch.inverse(projection, 50)
projection.inverseBatch(single)
batch.close()
// @ts-expect-error hemisphere strings are explicit
utm(48, false)
// @ts-expect-error f32 cannot preserve the promised accuracy
projection.forwardBatch(new Float32Array(2))

import proj4, { createTransform, defs, Proj, mgrs, nadgrid } from 'proj4fast'
import { utm as slim } from 'proj4fast/utm'
import { createTransform as browserTransform } from 'proj4fast/browser'

const xyz = proj4('EPSG:4326', '+proj=geocent +datum=WGS84', [0, 0, 0])
const east = proj4('EPSG:3857', {x: 1, y: 2}).x
defs('LOCAL', '+proj=utm +zone=48 +datum=WGS84')
const transform = createTransform('EPSG:4326', new Proj('LOCAL'))
transform.forward(1, 2, single)
transform.forward({x: 1, y: 2, m: 10}).m
transform.inverseBatch(single, undefined, 3)
const mixed = browserTransform('EPSG:3857', 'EPSG:32648')
await batch.forward(mixed)
const location = mgrs.toPoint(mgrs.forward([103, 1], 5))
const id = slim(32).epsg
nadgrid('example', new ArrayBuffer(8))
// @ts-expect-error only XY, XYZ and XYZM strides are supported
transform.forwardBatch(single, single, 5)
