export function checkViews(src, dst, stride = 2) {
  if (!(src instanceof Float64Array && dst instanceof Float64Array)) {
    throw new TypeError('Batch transforms require Float64Array views')
  }
  if (![2, 3, 4].includes(stride)) throw new RangeError('Expected a stride of 2, 3 or 4')
  if (src.length % stride || dst.length < src.length) {
    throw new RangeError('Expected complete coordinates and enough output space')
  }
  if (src.buffer === dst.buffer && src.byteOffset !== dst.byteOffset &&
      Math.abs(src.byteOffset - dst.byteOffset) < src.byteLength) {
    throw new RangeError('Use identical or disjoint ranges')
  }
}

export function checkPair(out) {
  if (!(Array.isArray(out) || (out instanceof Float64Array && out.length >= 2))) {
    throw new TypeError('Expected an Array or a Float64Array with room for a pair')
  }
}
