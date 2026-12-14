// Binary bridge for the independent Web Mercator and composite accuracy test.
import { readFileSync, writeFileSync } from 'node:fs'
import { createTransform } from '../dist/proj4fast.js'

const [from, to] = process.argv.slice(2)
const projection = createTransform('EPSG:' + from, 'EPSG:' + to)
if (projection.engine === 'proj4') throw new Error('Specialized transform was not selected')
const bytes = readFileSync(0)
const n = bytes.byteLength / 32
const input = new Float64Array(bytes.buffer, bytes.byteOffset, n * 2)
const expected = new Float64Array(bytes.buffer, bytes.byteOffset + n * 16, n * 2)
const errors = new Float64Array(n)
const out = new Float64Array(2)
function error(i, x, y) {
  return Math.hypot(x - expected[2*i], y - expected[2*i+1]) * (to === '4326' ? 112000000 : 1000)
}
for (let i = 0; i < n; i++) {
  projection.forward(input[2*i], input[2*i+1], out)
  errors[i] = error(i, out[0], out[1])
}
writeFileSync(1, errors)
projection.forwardBatch(input)
for (let i = 0; i < n; i++) errors[i] = error(i, input[2*i], input[2*i+1])
writeFileSync(1, errors)
