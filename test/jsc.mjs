// Optional second-engine check with the JavaScriptCore command-line shell.
// Run from the project root with jsc -m test/jsc.mjs.
import { utm, createBatch } from '../dist/proj4fast.js'

const controls = JSON.parse(read('test/controls.json'))
for (const [zone, hemisphere, lon, lat, x, y] of controls) {
  const p = utm(zone, hemisphere)
  const [e, n] = p.forward(lon, lat)
  const [a, b] = p.inverse(x, y)
  if (!(Math.hypot(x - e, y - n) < .0001 && Math.hypot(a - lon, b - lat) * 112000 < .0001)) {
    throw new Error('Control point mismatch in zone ' + zone + hemisphere)
  }
}

let seed = 270762
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}

const p = utm(32)
const batch = await createBatch(5000000)
const src = new Float64Array(batch.data.length)
for (let i = 0; i < src.length; i += 2) {
  src[i] = 3 + random() * 12
  src[i+1] = random() * 164 - 80
}
batch.data.set(src)
await batch.forward(p)
const pair = new Float64Array(2)
let difference = 0
for (let i = 0; i < src.length; i += 2) {
  p.forward(src[i], src[i+1], pair)
  difference = Math.max(difference, Math.hypot(pair[0] - batch.data[i], pair[1] - batch.data[i+1]))
}
if (!(difference < 1e-7)) throw new Error('Scalar and batch results differ by ' + difference + ' m')

await batch.inverse(p)
let error = 0
for (let i = 0; i < src.length; i += 2) {
  error = Math.max(error, Math.hypot(src[i] - batch.data[i], src[i+1] - batch.data[i+1]) * 112000000)
}
batch.close()
if (!(error < 1)) throw new Error('Round trip error exceeded 1 mm')
print(batch.backend, controls.length, 'controls passed. Maximum round trip error in mm', error)
