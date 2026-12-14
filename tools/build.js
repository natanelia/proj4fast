// Generate the small embedded kernels. The runtime needs neither a fetch nor
// eval/new Function. Re-run after changing fit.py and regenerating its JSON.
import { readFile, writeFile } from 'node:fs/promises'
import wabtModule from 'wabt'

const wabt = await wabtModule()
const { shape, forward, inverse } = JSON.parse(await readFile('tools/coefficients.json'))
const stride = shape.reduce((a, b) => a + b) * 16
const bands = 2 * forward.table.length
const tableBytes = stride * bands
const unroll = 8
if (bands !== 128 || shape.join() !== '4,4,3,2' || 2 * tableBytes > 65536) {
  throw new Error('Adjust scalar evaluation, indexing and memory layout for new fit')
}

// The low seven mantissa bits are a rounded band number biased by 64.
// At this magnitude binary64 has unit spacing. Extracting the bits avoids
// converting the band number to an integer and then back to a double.
const bias = 1.5 * 2 ** 52 + 64
const local = name => '(local.get $' + name + ')'
const advance = amount => ['src', 'dst'].map(k =>
  `(local.set $${k} (i32.add (local.get $${k}) (i32.const ${amount})))`).join('\n')
const ordinate = offset => `(f64.load offset=${offset + 8} (local.get $src))`

// One point per vector. Lanes contain [east, north] throughout the polynomial.
// This avoids deinterleaving, lane gathers and special handling of odd counts.
function kernel(reverse, relaxed) {
  const madd = (a, b, c) => relaxed
    ? `(f64x2.relaxed_madd ${a} ${b} ${c})`
    : `(f64x2.add (f64x2.mul ${a} ${b}) ${c})`
  const horner = (array, variable) =>
    array.reduceRight((acc, c) => madd(acc, local(variable), c))
  let pos = reverse ? tableBytes : 0
  const rows = shape.map(n => horner(Array.from({ length: n }, () => {
    const coefficient = `(v128.load offset=${pos} (local.get $row))`
    pos += 16
    return coefficient
  }), 'a'))

  const scale = reverse ? inverse.scale : forward.scale
  const pole = `(f64.sub (f64.const ${inverse.pole2}) (f64.mul (local.get $t) (local.get $t)))`
  const factor = '(f64x2.replace_lane 0 (v128.const f64x2 1 1) (local.get $x))'
  const origin = reverse
    ? '(f64x2.replace_lane 0 (v128.const f64x2 0 0) (local.get $meridian))'
    : '(f64x2.replace_lane 1 (v128.const f64x2 500000 0) (local.get $north))'

  function latitude(y) {
    return `
      (local.set $t (f64.mul (f64.const ${scale})
        ${reverse ? `(f64.sub ${y} (local.get $north))` : y}))
      (local.set $rounded (f64.add (local.get $t) (f64.const ${bias})))
      (local.set $row (i32.mul (i32.const ${stride})
        (i32.and (i32.wrap_i64 (i64.reinterpret_f64 (local.get $rounded))) (i32.const 127))))
      (local.set $a (f64x2.splat (f64.sub (local.get $t)
        (f64.sub (local.get $rounded) (f64.const ${bias})))))`
  }

  function step(offset, reuse = false) {
    const x = `(f64.sub (f64.load offset=${offset} (local.get $src)) (local.get $x0))`
    const q = !reverse ? x : reuse ? `(f64.mul ${x} (local.get $inv))` : `(f64.div ${x} ${pole})`
    const p = horner(reuse ? rows.map((_, i) => local('c' + i)) : rows, 'b')
    return `
      ${reuse ? '' : latitude(ordinate(offset))}
      (local.set $x ${q})
      (local.set $b (f64x2.splat (f64.mul (local.get $x) (local.get $x))))
      (v128.store offset=${offset} (local.get $dst) ${madd(p, factor, local('origin'))})`
  }

  // Raster rows and regularly sampled grids often share one latitude or
  // northing. Hoist all four vector coefficients and the inverse division.
  // Every ordinate is checked before overwriting an in-place point.
  const size = unroll * 16
  const repeated = `
    (if (f64.eq ${ordinate(0)} ${ordinate(16)}) (then
      (local.set $y ${ordinate(0)})
      ${latitude(local('y'))}
      ${rows.map((r, i) => `(local.set $c${i} ${r})`).join('\n')}
      ${reverse ? `(local.set $inv (f64.div (f64.const 1) ${pole}))` : ''}
      (loop $reuse
        (br_if $tail (i32.lt_u (i32.sub (local.get $end) (local.get $src)) (i32.const ${size})))
        ${Array.from({ length: unroll }, () => `
          (br_if $main (f64.ne ${ordinate(0)} (local.get $y)))
          ${step(0, true)}
          ${advance(16)}`).join('')}
        (br $reuse))))`
  return `
  (func $${reverse ? 'inverse' : 'forward'} (export "${reverse ? 'inverse' : 'forward'}")
    (param $src i32) (param $dst i32) (param $end i32)
    (param $meridian f64) (param $north f64)
    (local $a v128) (local $b v128) (local $origin v128)
    (local $y f64) (local $inv f64) (local $c0 v128) (local $c1 v128) (local $c2 v128) (local $c3 v128)
    (local $rounded f64) (local $t f64) (local $x f64) (local $x0 f64) (local $row i32)
    (local.set $x0 ${reverse ? '(f64.const 500000)' : local('meridian')})
    (local.set $origin ${origin})
    (block $tail
      (loop $main
        (br_if $tail (i32.lt_u (i32.sub (local.get $end) (local.get $src)) (i32.const ${size})))
        ${repeated}
        ${Array.from({ length: unroll }, (_, i) => step(16*i)).join('')}
        ${advance(size)}
        (br $main)))
    (loop $one
      (if (i32.lt_u (local.get $src) (local.get $end)) (then
        ${step(0)}
        ${advance(16)}
        (br $one)))))
  `
}

// Validate an entire cache tile before the first write. The caller can run
// the ordinary mixed-domain path on the original input if one point fails.
// Keep these bounds in sync with inZone in src/transform.js.
function checked(reverse) {
  const name = reverse ? 'inverse' : 'forward'
  const setup = reverse ? `
    (local.set $factor (select (f64.const 0.03125) (f64.const 0.0625)
      (f64.eq (f64.abs (local.get $meridian)) (f64.const 177))))` : `
    (local.set $lo (f64x2.replace_lane 0 (v128.const f64x2 0 -80)
      (f64.max (f64.const -180) (f64.sub (local.get $meridian) (f64.const 6)))))
    (local.set $hi (f64x2.replace_lane 0 (v128.const f64x2 0 84)
      (f64.min (f64.const 180) (f64.add (local.get $meridian) (f64.const 6)))))`
  const valid = reverse ? `
      (local.set $y (f64.sub (f64.load offset=8 (local.get $i)) (local.get $north)))
      (br_if $invalid (i32.eqz (i32.and
        (i32.and (f64.ge (local.get $y) (f64.const -8881000))
                 (f64.le (local.get $y) (f64.const 9328000)))
        (f64.le (f64.abs (f64.sub (f64.load (local.get $i)) (f64.const 500000)))
                (f64.mul (f64.sub (f64.const 10000000) (f64.abs (local.get $y)))
                         (local.get $factor))))))` : `
      (local.set $p (v128.load (local.get $i)))
      (br_if $invalid (i32.eqz (i64x2.all_true (v128.and
        (f64x2.ge (local.get $p) (local.get $lo))
        (f64x2.le (local.get $p) (local.get $hi))))))`
  return `
  (func (export "${name}Checked")
    (param $src i32) (param $dst i32) (param $end i32)
    (param $meridian f64) (param $north f64) (result i32)
    (local $i i32) (local $p v128) (local $lo v128) (local $hi v128)
    (local $y f64) (local $factor f64)
    (local.set $i (local.get $src))
    ${setup}
    (block $invalid
      (loop $check
        (if (i32.lt_u (local.get $i) (local.get $end)) (then
          ${valid}
          (local.set $i (i32.add (local.get $i) (i32.const 16)))
          (br $check))))
      (call $${name} (local.get $src) (local.get $dst) (local.get $end)
        (local.get $meridian) (local.get $north))
      (return (i32.const 1)))
    (i32.const 0))`
}

function compile(shared, relaxed) {
  const wat = `(module (import "env" "memory" (memory 1 32768 ${shared ? 'shared' : ''}))
    ${kernel(false, relaxed)} ${kernel(true, relaxed)}
    ${checked(false)} ${checked(true)})`
  const features = { threads: shared, relaxed_simd: relaxed }
  const module = wabt.parseWat('utm.wat', wat, features)
  module.validate(features)
  const binary = Buffer.from(module.toBinary({}).buffer)
  module.destroy()
  return binary
}

const generated = '// Generated by tools/build.js. Do not edit by hand.\n'
let wasm = generated
for (const [name, relaxed] of [['fma', true], ['simd', false]]) {
  const bytes = compile(false, relaxed)
  const shared = compile(true, relaxed)
  // The memory import flags are the only difference between the variants.
  const flags = bytes.findIndex((v, i) => v !== shared[i])
  const check = Buffer.from(bytes)
  check[flags] |= 2
  if (!check.equals(shared)) throw new Error('Unexpected shared module encoding')
  wasm += `export const ${name} = ['${bytes.toString('base64')}', ${flags}]\n`
}
await writeFile('src/kernels.js', wasm)

const bytes = Buffer.alloc(tableBytes)
let i = 0
for (const { table } of [forward, inverse]) {
  for (const row of table) {
    for (const v of row) i = bytes.writeDoubleLE(v, i)
  }
}
const signs = shape.flatMap(n => Array.from({ length: n }, (_, j) =>
  j % 2 ? [-1, 1] : [1, -1]).flat())
await writeFile('src/coefficients.js', generated +
  `export const scaleLat = ${forward.scale}\nexport const scaleNorth = ${inverse.scale}\n` +
  `export const pole2 = ${inverse.pole2}\nexport const signs = [${signs}]\n` +
  `export const encoded = '${bytes.toString('base64')}'\n`)

// Web Mercator is only part of the full build. Eight doubles per row
// cover 2/3 of a degree forward or 640 km in the inverse.
const mercator = JSON.parse(await readFile('tools/mercator.json'))
const webTable = Buffer.alloc((128 + 32) * 8 * 8)
let offset = 0
for (const [rows, count] of [[mercator.forward, 128], [mercator.inverse, 32]]) {
  if (rows.length !== count || rows.some(row => row.length !== 8)) {
    throw new Error('Unexpected Web Mercator table shape')
  }
  for (const v of rows.flat()) offset = webTable.writeDoubleLE(v, offset)
}
await writeFile('src/mercator-table.js', generated +
  "export const encoded = '" + webTable.toString('base64') + "'\n")
