// Binary bridge for verify.py. Each input block contains the geographic and
// independently projected arrays for the same set of points, in that order.
import { readFileSync, writeFileSync } from 'node:fs'
import { scalarBatch } from '../src/scalar.js'
import { allocate, DATA_OFFSET } from '../src/wasm.js'
import { decode } from '../src/table.js'
import { simd } from '../src/kernels.js'

const bytes = readFileSync(0)
const n = bytes.byteLength / 32
const arena = allocate(n, false)
const { data, memory } = arena
const plain = new WebAssembly.Instance(new WebAssembly.Module(decode(simd[0])), { env: { memory } })
const source = new Float64Array(bytes.buffer, bytes.byteOffset, n * 4)
const error = new Float64Array(n)
for (const inverse of [false, true]) {
  const input = source.subarray(inverse ? n * 2 : 0, inverse ? n * 4 : n * 2)
  const expected = source.subarray(inverse ? 0 : n * 2, inverse ? n * 2 : n * 4)
  for (const run of [null, plain.exports, arena.exports]) {
    data.set(input)
    if (run) {
      run[inverse ? 'inverse' : 'forward'](DATA_OFFSET, DATA_OFFSET, DATA_OFFSET + n * 16, 9, 0)
    } else {
      scalarBatch(inverse, data, data, 9, 0)
    }
    for (let i = 0; i < n; i++) {
      const dx = data[2*i] - expected[2*i]
      const dy = data[2*i+1] - expected[2*i+1]
      error[i] = Math.sqrt(dx*dx + dy*dy) * (inverse ? 112000000 : 1000)
    }
    writeFileSync(1, error)
  }
}
