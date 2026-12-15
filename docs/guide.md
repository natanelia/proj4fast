# Developer guide

## Quick start

For a browser without a bundler, serve [dist/proj4fast.js](../dist/proj4fast.js) and [dist/worker.js](../dist/worker.js) side by side. The full module is about 95 KiB gzipped and loads the worker only when requested. For fixed-zone UTM alone, substitute [dist/utm.js](../dist/utm.js) (about 34 KiB gzipped). Both modules include their own WebAssembly and coefficient tables.

```html
<script type="module">
  import proj4, { createTransform, utmFor } from './dist/proj4fast.js'

  // For any operation supported by proj4js, use its familiar API.
  console.log(proj4('EPSG:4326', 'EPSG:3857', [103.8, 1.3]))

  // Compile once for repeated scalar or batch calls.
  const sg = createTransform('EPSG:4326', 'EPSG:32648')
  const xy = sg.forward(103.8, 1.3)  // [366494.3674, 143721.0295] metres
  console.log(sg.engine, sg.inverse(...xy))  // 'utm', approximately [103.8, 1.3]

  // If you need the natural UTM zone, select it from the point.
  console.log(utmFor(103.8, 1.3).epsg) // 32648
</script>
```

For an application with a package manager, install the GitHub archive. Pin a commit instead of `main` for reproducible builds.

```sh
npm install https://github.com/natanelia/proj4fast/archive/refs/heads/main.tar.gz
```

| Import | Use |
| --- | --- |
| `proj4fast` | ESM package with a pinned dependency on the published proj4js build |
| `proj4fast/browser` | Self-contained browser bundle with its own proj4js registry |
| `proj4fast/utm` | Lightweight UTM code without loading proj4js |

All three entries include TypeScript declarations. Register definitions and grids through the same entry that you use for conversions.

## General CRS pairs

```js
import proj4, { createTransform, defs } from 'proj4fast'

defs('LOCAL:LAMBERT', '+proj=lcc +lat_1=49 +lat_2=44 +lat_0=46.5 +lon_0=3 +x_0=700000 +y_0=6600000 +ellps=GRS80 +units=m')
const local = createTransform('EPSG:4326', 'LOCAL:LAMBERT')
const output = new Float64Array(2)
local.forward(2.3522, 48.8566, output)
const feature = local.inverse({ x: output[0], y: output[1], id: 7 })

// Interleaved XYZM. The third ordinate is ellipsoidal height here.
const ecef = createTransform('EPSG:4326', '+proj=geocent +datum=WGS84 +units=m')
const points = new Float64Array([2.35, 48.86, 35, 1, 4.84, 45.76, 173, 2])
ecef.forwardBatch(points, undefined, 4)
ecef.inverseBatch(points, undefined, 4)

// The default export is the unmodified proj4js function.
const gridRef = proj4.mgrs.forward([2.3522, 48.8566], 5)
```

`createTransform(from, to, options?)` accepts identifiers, PROJ strings, WKT, PROJJSON objects, projection definitions and proj4js projections. Compile again after changing a definition or loading a required grid.

- `forward(x, y, out?)` and `inverse(x, y, out?)` return a pair or write into a supplied array. Geographic input defaults to longitude first. Passing an array or an object as the first argument uses proj4js directly to preserve metadata and additional coordinates.
- `forwardBatch(src, dst = src, stride = 2)` and `inverseBatch` accept interleaved `Float64Array` views. Use stride 2 for XY, 3 for XYZ and 4 for XYZM. Use identical or disjoint ranges. An oversized output keeps its unused tail. The return value is the destination.
- `engine` reports the selected path, one of `utm`, `web-mercator`, `utm-web-mercator` and `proj4`. Only compatible resolved definitions and supported XY inputs are accelerated. Out-of-domain points use proj4js, as do strides 3 and 4. A failure can leave an in-place batch partially converted.
- Set `{ exact: true }` to always take the proj4js path. This requests agreement with proj4js, without increasing the source data's precision. Set `{ enforceAxis: true }` for the axis order in the definitions.
- The complete proj4js API is available as the default export and as `proj4`. The named exports `Proj`, `defs`, `nadgrid` and `mgrs` share that instance.

### CRS definitions and grids

Coverage matches [proj4js](https://github.com/proj4js/proj4js), including its built-in definitions and projection extensions. For other EPSG identifiers, provide a definition or register it with `defs`. The package does not download an EPSG database or datum grids. Supply the files required by your operation and load them **before** compiling the CRS pair.

```js
import { nadgrid } from 'proj4fast'

const response = await fetch('/grids/local.gsb')
if (!response.ok) throw new Error('Grid download failed')
nadgrid('local.gsb', await response.arrayBuffer())
// Use +nadgrids=local.gsb in the applicable definition.
```

For GeoTIFF grids, pass a GeoTIFF reader instance to `nadgrid` and await the returned object's `ready` promise. Install the optional reader in your own app if needed. Native PROJ features outside proj4js, including pipelines that proj4js cannot parse, are outside this library's scope.

## Dedicated UTM API

```js
import { utm, utmFor, zoneFor } from './dist/utm.js'

const sg = utm(48, 'N')                 // EPSG 32648
const [e, n] = sg.forward(103.8, 1.3)   // 366494.3674, 143721.0295 m
const [lon, lat] = sg.inverse(e, n)     // 103.8, 1.3 degrees

const sydney = utmFor(151.2153, -33.8568)
console.log(sydney.zone, sydney.hemisphere, sydney.epsg) // 56, S, 32756
console.log(zoneFor(4, 60))                            // 32

const out = new Float64Array(2)
sydney.forward(151.2153, -33.8568, out) // writes and returns out
```

- **Geographic** pairs are always `[longitude, latitude]` in degrees. **UTM** pairs are `[easting, northing]` in metres. Keep zone and hemisphere with your data for the inverse.
- `utm(zone, hemisphere = 'N')` reuses an immutable projection. The hemisphere specifies the false northing, 0 m for `'N'` or 10,000,000 m for `'S'`. Select the appropriate convention for your data.
- `utmFor(lon, lat)` and `zoneFor(lon, lat)` handle the Norway and Svalbard exceptions. The equator selects north. −180° selects zone 1 and +180° selects zone 60. This library includes the 84°N boundary in its UTM domain.
- Supported latitudes are −80° to 84°. Use longitudes within **6° of the chosen central meridian** (`6 * zone - 183`). Fixed-zone calls use longitude directly, so unwrap it around that meridian if crossing the antimeridian. The standard zone is usually only ±3° wide.
- Scalar calls check the domain with a small round-off allowance and throw on invalid inputs. Both accept an optional output array.

### Typed arrays

Use consecutive pairs in a `Float64Array`. Group points by zone and hemisphere first. **Dedicated UTM batches skip per-point range checks.** Inputs must be finite and inside the supported domain. Outside this domain the approximation can give plausible but wrong results. Use `createTransform` for automatic fallback.

```js
import { utm } from './dist/utm.js'

const p = utm(48)
const coordinates = new Float64Array([103.8, 1.3, 103.9, 1.4])
const metres = new Float64Array(coordinates.length)

p.forwardBatch(coordinates, metres) // separate output
p.inverseBatch(metres)              // transform in place
```

Both methods return the destination. The default is to overwrite the input. Views must have identical starting addresses or be disjoint. A larger output retains its unused tail. A reusable 32 KiB scratch tile keeps temporary space constant for ordinary arrays.

## Large or repeated batches

For the highest throughput, allocate a batch once and write directly into `batch.data`. Pass either a dedicated UTM projection or a compiled transform. The worker pool takes XY pairs.

```js
import { createBatch, utm } from './dist/utm.js'

const p = utm(48)
const batch = await createBatch(5_000_000)
try {
  const points = batch.data // 10 million doubles, 80 MB
  for (let i = 0; i < points.length; i += 2) {
    points[i] = 102 + 6 * Math.random()
    points[i + 1] = 84 * Math.random()
  }

  await batch.forward(p)
  console.log(points[0], points[1])  // easting, northing
  await batch.inverse(p)
  console.log(points[0], points[1])  // longitude, latitude
} finally {
  batch.close()
}
```

- Pass an optional **point count** as the second argument to `batch.forward` or `batch.inverse` to process a prefix. The promise resolves to the transformed view. It aliases the same storage. Await completion before accessing the data or submitting another job.
- With existing data use `batch.data.set(input)`, then `await batch.forward(p, input.length / 2)`. Use the returned view directly or copy the result with `output.set(view)`. Use the view's own `byteOffset` and `byteLength`. Its underlying buffer may also contain the Wasm tables.
- `batch.backend`, `batch.transport` and `batch.workers` report the selected implementation. Worker creation is amortized over repeated calls. For one short job use the synchronous typed-array API.
- `createBatch(count, { workers: 0 })` keeps execution on the calling thread. Otherwise worker count defaults to the browser's hardware concurrency capped at 12, scaled down for small arrays. Up to 65,536 points run locally. Call `close()` when finished to stop the workers. Closing during a job rejects its promise and can leave a partially updated buffer.
- Workers can run checked WGS84/UTM pairs from `createTransform` without loading proj4js. A worker loads the full engine when it encounters an outlier or needs a different projection. If that import is blocked, the calling thread processes the untouched ranges. The pool checks that both definitions can be reconstructed from their PROJ strings. Grids, custom projection functions, supplied projection objects and other registry-dependent definitions stay on the calling thread. Large local conversions yield between chunks.

### Browser setup

No special headers are needed for ordinary usage. Dedicated module workers transfer reusable chunks on normal pages. For zero-copy shared memory, serve in a secure context with cross-origin isolation. For example, the included development server sends these response headers.

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

Make sure your other embedded resources support those headers before enabling them. The library checks [crossOriginIsolated](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated). If workers are unavailable, it uses local SIMD. If WebAssembly compilation or SIMD is unavailable, it uses JavaScript.

Bundlers can rewrite the worker URL. If yours does not copy worker assets, serve the files from `dist/` together under a static path and pass `{ workerURL: '/static/worker.js' }` to `createBatch`. The worker uses a relative import of `proj4fast.js` for general conversions. Fixed-zone UTM only needs `worker.js` alongside `utm.js`.

## Performance

### How close is UTM to the memory limit?

Five million interleaved Float64 pairs occupy 80 MB. Even an in-place conversion reads and writes 160 MB in total. The [browser benchmark](../bench/ceiling.js) times a control that negates both doubles in every pair. It uses the same worker scheduling and transport as the projection. This measures the cost of a simple pass on that device. Browser scheduling, caches, power limits and other applications all affect it.

The [shared-memory run](../bench/ceiling-shared.json) used Chrome 158 on an Apple M3 Pro with 11 workers, relaxed SIMD and zone 32N. Each cell shows **forward / inverse** median milliseconds for 5 million points. The previous build was `98ce8ab`. Dedicated UTM assumes valid input. The checked column uses `createTransform` and includes its domain checks.

| Input | Memory pass | Previous UTM | Current UTM | Checked UTM | Reused proj4js |
| --- | ---: | ---: | ---: | ---: | ---: |
| Random | 1.415 / 1.315 | 2.345 / 2.835 | 2.355 / 2.475 | 2.675 / 3.260 | 961.530 / 770.190 |
| Cluster | 1.375 / 1.420 | 2.355 / 2.665 | 1.685 / 2.090 | 2.050 / 2.680 | 962.290 / 760.450 |
| Grid | 1.295 / 1.270 | 1.330 / 1.295 | 1.305 / 1.310 | 1.465 / 1.550 | 915.275 / 762.325 |

A cluster stays within a single latitude or northing band. Compared with the previous build, its throughput improved by 40% forward and 28% inverse. Random forward and both grid directions changed by less than 2%. Grid throughput reached 99% and 97% of the memory pass. Random points reached 60% and 53%. A 1,000× speedup over a cached proj4js converter on these random inputs would require 0.962 ms forward and 0.770 ms inverse, both below the measured memory pass.

The [ordinary-page run](../bench/ceiling-transfer.json) includes worker transfers. Random UTM took 4.9 / 4.0 ms against a 4.3 / 3.5 ms memory pass. Some grid timings varied by a few tenths of a millisecond in either direction. Use the transport you will deploy when measuring your own workload.

Random inputs span 6°–12° E and 0°–84° N. The cluster narrows the latitude to 40.50°–40.92° N. Grid rows share a latitude or northing for 2,500 points. Random and clustered inverse tests start from proj4js outputs. Each optimized path runs five warmups and 21 timed trials in rotating order, with one pool active at a time. Reused proj4js runs one warmup and three timed trials. Each path checks every final output against the reference outside the timed section. Pool creation and input restoration are excluded.

### Earlier full API measurements

These tables preserve the earlier run for comparison, including setup and copying costs. The homepage chart uses the shared-memory measurements above. The current checked UTM path loads the general engine lazily.

Headless Chrome 158 on an Apple M3 Pro, 11 workers, relaxed SIMD, proj4js 2.23.0. The full run used 5,000,000 random points in zone 32N for **every** row in both directions. Values are medians after warmup, with output written for every point. Throughput is hardware and browser dependent.

| Path | Forward | Inverse | Speedup vs reused proj4js, forward / inverse |
| --- | ---: | ---: | ---: |
| proj4js, construct per call | 12,747.48 ms | 12,319.70 ms | — |
| proj4js, reuse projection | 978.82 ms | 796.02 ms | 1× / 1× |
| Scalar calls, return a pair | 95.69 ms | 78.32 ms | 10.2× / 10.2× |
| Scalar calls, reuse output | 114.95 ms | 112.77 ms | 8.5× / 7.1× |
| Synchronous typed arrays | 15.72 ms | 16.03 ms | 62.3× / 49.7× |
| Shared batch, copy in and out | 7.15 ms | 7.63 ms | 136.9× / 104.3× |
| Shared batch, data in place | **2.68 ms** | **2.80 ms** | **365.2× / 284.3×** |

The scalar path averaged **19.14 ns forward and 15.66 ns inverse** per call in this loop. These are warm throughput measurements. Worker setup took 24.74 ms once in this run. Against proj4js constructing a new projection for each point, in-place batches were 4,757× and 4,400× faster. Against a cached projection, the 1,000× goal remains unmet.

Regular grids with 2,500 points per common latitude or northing used a separate test and baseline. They took 1.46 ms forward and 1.76 ms inverse, 645× and 440× faster than reused proj4js on the same grids.

On a [separate run without cross-origin isolation](../bench/results-transfer.json), the same 5 million random points took **7.40 ms forward and 5.30 ms inverse** in the reusable transfer pool. This includes moving chunks between threads. Loading the batch from another array and copying its result back out increased those times to 10.60 and 10.50 ms. Pool setup took 28.80 ms.

[Raw shared-memory results](../bench/results-shared.json) include individual timing samples. The test uses three trials for each full proj4js baseline, seven for scalar calls, nine for typed arrays and copied batches and fifteen for in-place batches. It checks a sample of outputs against proj4js after each measurement. The independent accuracy test below covers the whole validation dataset.

### Earlier compiled transform measurements

The [compiled transform run](../bench/transforms-shared.json) measures `createTransform` on five million points per row, using the same machine and a separate Chrome session. All times below are medians in milliseconds. Each cell gives **forward / inverse**. The worker pool had 11 workers with shared memory. Data was already in its buffer.

| CRS pair | Cached proj4js | Synchronous typed arrays | Warm worker pool | Workers vs cached |
| --- | ---: | ---: | ---: | ---: |
| WGS84 ↔ UTM 32N | 987.85 / 786.89 | 18.05 / 20.40 | 4.97 / 5.65 | 199× / 139× |
| WGS84 ↔ Web Mercator | 342.56 / 394.16 | 36.50 / 36.32 | 7.71 / 6.29 | 44× / 63× |
| UTM 32N ↔ Web Mercator | 1,045.27 / 1,338.23 | 58.83 / 86.49 | 11.16 / 19.64 | 94× / 68× |
| WGS84 ↔ Lambert conformal conic | 850.73 / 2,566.18 | 651.66 / 2,259.90 | 103.44 / 314.56 | 8.2× / 8.2× |

Each method writes every output. The benchmark compares every result with proj4js after timing, checks a 1 mm limit, and uses proj4js coordinates as the inverse input. It excludes one warmup from the median, then runs three baseline trials and five trials per optimized path. The raw file records the first call separately. Creating the pool took 25.54 ms. The first compiled UTM worker call took 65.94 ms including the workers' first import of the general engine. For short or infrequent requests, prefer the scalar or synchronous API.

## How it works

1. At build time, [tools/fit.py](../tools/fit.py) evaluates the [sixth-order Krüger equations](https://proj.org/en/stable/operations/projections/tmerc.html) for WGS84 at 55 decimal digits of working precision. It uses a tensor Chebyshev transform over latitude bands of 1.35° or northing bands of 150 km. The [UTM parameters](https://proj.org/en/stable/operations/projections/utm.html) are built in.
2. The easting offset is odd in longitude offset and the northing is even. Factoring out the odd term makes the remaining polynomials share a basis. For the inverse, scaling easting by a quadratic that vanishes at both poles removes the rapidly growing longitude derivative from the fitted function.
3. Each band retains 13 coefficient pairs in four rows of length 4, 4, 3 and 2. The runtime mirrors the positive-latitude table once. Each point then needs only a table lookup and arithmetic, with no trigonometry or iterative inversion.
4. The Wasm kernel pairs the two output coordinates in a single `f64x2` vector, so arbitrary interleaved points need no lane gathers. It extracts the rounded band ID from binary64 mantissa bits and uses fused multiply-add where available. Consecutive points at identical latitude or northing share the four inner polynomial evaluations. When points have different ordinates within a band, the kernel reuses all 13 coefficient pairs. Every point is checked before reuse, and half-band ties use the usual nearest-even lookup. The JavaScript implementation uses the same fit.
5. With shared memory, workers claim 8,192-point chunks from an atomic cursor to balance fast and slow cores. On ordinary pages, workers exchange 65,536-point transfer buffers and use smaller local Wasm tiles.
6. The checked UTM kernel tests eight points at a time, converts the valid prefix, then stops before the first outlier. JavaScript handles the exception and resumes SIMD on the remaining input. [Web Mercator](../tools/fit_mercator.py) uses degree-seven polynomials across bands of ⅔° or 640 km. The combined path runs the inverse and forward stages in the same output buffer.

## Development and browser demo

Use Node 24.15+ and pnpm 12.29. The build uses Vite+ for browser bundles, the site, linting and Vitest. The benchmark and default browser tests use an installed Chrome. Set `CHROME_PATH` to use another Chromium executable.

```sh
pnpm install --frozen-lockfile
pnpm check                    # rebuild, type-check, run Node and oracle tests
pnpm test:browser
pnpm test:oracles             # fixed and fresh generated histories
pnpm test:package    # install the npm tarball in a clean TypeScript project
pnpm release:check   # run all pre-release checks
pnpm test:stress              # 25× the oracle campaign budget
pnpm test:gaps                # mutation report for the UTM API and buffer checks
pnpm test:site                # Chrome smoke tests against the Pages build
pnpm site:serve               # preview the docs at /proj4fast/
pnpm serve                    # open http://127.0.0.1:4173
pnpm bench                    # Node, local execution
pnpm bench:browser            # Chrome, sampled baselines
pnpm bench:browser --full     # five million points for every implementation
pnpm bench:browser --transfer # simulate a non-isolated site
pnpm bench:browser --transforms --full  # compiled CRS pairs
pnpm bench:browser --ceiling  # compare resident transforms with a SIMD memory pass
BASE_REV=98ce8ab pnpm bench:browser --ceiling --record  # also time a trusted local Git revision
```

To run the same integration suite on the other browser engines, install the matching Playwright test binaries.

```sh
pnpm exec playwright-core install firefox webkit
pnpm test:browser --firefox
pnpm test:browser --webkit
```

Set `POINTS` and `WORKERS` to tune the browser runner. The interactive page defaults to smaller proj4js samples and reports nanoseconds per point. Use `--full` for equal-sized trials. The benchmark compares identical inputs and outputs, excluding data generation, setup and accuracy checks from the timed sections.

The [compatibility suite](../test/compatibility.test.js) covers all 38 projection modules in the pinned proj4js release, forward and inverse, through both the package and the browser build. It also checks custom definitions, grid shifts, axis order, XYZM, error cases and tile boundaries. Browser tests cover both transports, worker failures and the interactive converter. The optional `jsc -m test/jsc.mjs` check runs the browser bundle in the JavaScriptCore shell.

## Property tests

The [TanStack Oracles](https://github.com/TanStack/oracles) suites use fast-check to generate inputs and shrink failures. Every law has a reference model, a stated domain and a deliberately corrupted observation to verify that the check detects errors.

- [Coordinates](../test/oracles/coordinates.property.test.mjs) compare scalar and 17-point batches with proj4js transverse Mercator and the spherical Mercator formula. Inverse tests start with reference outputs so a matching pair of bugs cannot cancel. These checks use a 1 mm threshold. The native PROJ sweep below applies tighter limits.
- [Zone selection](../test/oracles/zones.property.test.mjs) uses an independent table of east boundaries, including Norway, Svalbard and both dateline endpoints.
- [Storage](../test/oracles/views.property.test.mjs) models writes by record and checks invalid inputs, partial overlaps and unused space. [Domain checks](../test/oracles/domain.property.test.mjs) cover invalid calls and the rounding guard. The gap command mutates `src/utm.js` and `src/views.js`. Inspect the final gap count in its report. A zero exit status only means the analysis finished.
- Additional [fast-check properties](../test/batches.test.js) vary tile boundaries, fallback positions and XYZM records across the 38 projection fixtures. Run them with `pnpm test`.

For a failure, run the replay command printed by TanStack from the project root. Keep its property, unit, seed and path together. Save a minimal counterexample as a regression case before changing a generator. For the Node properties, pass the reported `seed` and `path` back in the failing `fc.assert` options.

## Accuracy

The optional full validation uses Python 3.12 with the packages in [tools/requirements.txt](../tools/requirements.txt).

```sh
python3 -m pip install -r tools/requirements.txt
python3 tools/verify.py       # independent PROJ sweep
python3 tools/verify_mercator.py # Web Mercator and combined paths
python3 tools/fit.py          # regenerate coefficients if changing the fit
python3 tools/fit_mercator.py
pnpm build                    # regenerate embedded tables, Wasm and dist/
```

The dedicated UTM sweep uses a dense 12° × 164° rectangle, seeded random points and exact/near ties on both sets of band edges. It checks 5,484,415 points per direction for scalar JavaScript, standard SIMD and the automatically selected backend. The inverse uses independently projected inputs. Its error metric multiplies Euclidean angular error in degrees by 112,000 m/degree, conservatively counting longitude error even at high latitude. The test fails at 0.1 mm.

| Against PROJ 9.8.1 | Maximum observed | RMS |
| --- | ---: | ---: |
| Forward | 0.0694442 mm | 0.0232941 mm |
| Inverse | 0.0400084 mm | 0.0155245 mm |

These empirical maxima apply to the sampled points. The normal test suite also includes native PROJ controls across all 120 zone and hemisphere combinations. Different arithmetic backends can differ by a few final floating-point bits.

The Web Mercator sweep checks scalar and typed-array paths with random data, map edges, off-map values and band boundaries. The composite test covers the northern and southern hemispheres and zones on either side of the antimeridian.

| Against PROJ 9.8.1 | Points | Maximum observed |
| --- | ---: | ---: |
| WGS84 → Web Mercator | 1,025,510 | 0.002459 mm |
| Web Mercator → WGS84 | 1,006,502 | 0.000013 mm |
| UTM → Web Mercator | 1,320,072 | 0.112355 mm |
| Web Mercator → UTM | 1,320,072 | 0.068264 mm |

These measurements describe numerical projection error. Real-world position accuracy depends on the survey, datum, epoch and any required grid files.
