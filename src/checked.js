// Keep fallback runs below the Wasm crossover. A valid subspan of a
// mixed run must never re-enter the same scratch tile.
export const SIMD_POINTS = 16

// The kernel stops *before* the first unsupported point. Fall back on
// one pair at a time for sparse outliers. Consecutive failures use small
// mixed runs to amortize the cost of crossing back into JavaScript.
// Byte offsets returned from Wasm can have bit 31 set at maximum capacity.
export function finishChecked(run, buffer, next, end, meridian, north, fallback) {
  let block = 16
  for (let pos = next >>> 0; pos < end;) {
    const size = Math.min(block, end - pos)
    const part = new Float64Array(buffer, pos, size / 8)
    fallback(part, part)
    pos += size
    if (pos === end) break
    const stop = run(pos, pos, end, meridian, north) >>> 0
    block = stop === pos ? (SIMD_POINTS - 1) * 16 : 16
    pos = stop
  }
}
