# proj4fast

Fast coordinate transforms for browsers and Node.js. Convert one point, a typed array, or millions of points in a reusable worker pool. Get optimized **WGS84 ↔ UTM ↔ Web Mercator** paths and the full **proj4js 2.23.0** API for other projections.

[Website](https://natanelia.github.io/proj4fast/) · [Interactive converter](https://natanelia.github.io/proj4fast/bench/) · [Developer guide](docs/guide.md) · [Benchmarks](docs/guide.md#performance) · [MIT](LICENSE)

## Install

```sh
npm install https://github.com/natanelia/proj4fast/archive/refs/heads/main.tar.gz
```

For reproducible builds, replace `refs/heads/main` with a commit SHA. The package ships ESM and TypeScript declarations. Without a bundler, serve [dist/](dist/) together and import from `./dist/proj4fast.js`.

## Quick start

Geographic pairs use **[longitude, latitude] in degrees**. Keep the UTM zone and hemisphere with projected coordinates.

```js
import { createTransform, utmFor } from 'proj4fast'

const sg = utmFor(103.8, 1.3)
const xy = sg.forward(103.8, 1.3)    // [366494.3674, 143721.0295] metres
console.log(sg.epsg, sg.inverse(...xy)) // 32648, ≈ [103.8, 1.3]

const map = createTransform('EPSG:4326', 'EPSG:3857')
const points = new Float64Array([103.8, 1.3, 103.9, 1.4])
const metres = map.forwardBatch(points, new Float64Array(points.length))
map.inverseBatch(metres) // omitting the destination updates the array in place
```

| If you need | Start with |
| --- | --- |
| Automatic UTM zone selection | [`utmFor(lon, lat)` or `zoneFor(lon, lat)`](docs/guide.md#dedicated-utm-api) |
| A known zone and hemisphere | [`utm(48, 'N')`](docs/guide.md#dedicated-utm-api) from `proj4fast/utm` |
| Repeated conversions with automatic fallback | [`createTransform(from, to)`](docs/guide.md#general-crs-pairs) |
| Custom definitions, WKT, PROJJSON or grids | [`import proj4, { defs, nadgrid } from 'proj4fast'`](docs/guide.md#crs-definitions-and-grids) |
| Repeated large XY batches | [`await createBatch(pointCount)`](docs/guide.md#large-or-repeated-batches) |

## Dedicated UTM API

`utm(zone, hemisphere = 'N')` covers zones 1–60. `utmFor` handles Norway and Svalbard, chooses north on the equator and maps −180° to zone 1 and +180° to zone 60. Pass an optional output array or a `Float64Array` with space for two values to scalar calls.

**Dedicated UTM batches skip per-point checks.** Group by zone and hemisphere, with finite latitudes from −80° to 84° and longitudes within 6° of the central meridian (`6 * zone - 183`). Use `createTransform` for mixed inputs.

## General CRS pairs

Compile once per pair. Use `{ exact: true }` for proj4js behavior, or `{ enforceAxis: true }` to follow axis definitions. Register any missing definitions and grids before compiling. Coverage follows proj4js. The package does not include every EPSG definition or download grids.

### Typed arrays

Use complete `Float64Array` records. The third batch argument sets the stride for compiled transforms (2 for XY, 3 for XYZ, 4 for XYZM). Dedicated UTM takes XY only. Batch methods return the destination, leave unused space untouched and reject partial overlaps. Use disjoint views or the same starting address.

## Performance

Five million points in UTM zone 32N, measured in Chrome 158 on an Apple M3 Pro. The warm pool used 11 workers, shared memory, relaxed SIMD and preloaded data. Times exclude pool setup and copies into and out of the pool.

| Input | Forward | Inverse | Speedup vs reused proj4js, forward / inverse |
| --- | ---: | ---: | ---: |
| Random across the zone | 2.355 ms | 2.475 ms | 408× / 311× |
| Nearby points with varying latitudes | 1.685 ms | 2.090 ms | 571× / 364× |
| Grid with 2,500 points per row | 1.305 ms | 1.310 ms | 701× / 582× |

For comparison, reading and negating both coordinates on the same grid took 1.295 ms and 1.270 ms. Random points still spend more time evaluating the projection. See the [methodology](docs/guide.md#performance), [raw timings](bench/ceiling-shared.json) and [browser setup](docs/guide.md#browser-setup). Run `pnpm bench:browser --ceiling` to measure your own machine.

## Accuracy

An independent PROJ 9.8.1 sweep over 5,484,415 points per direction and backend measured at most **0.06945 mm forward** and **0.04001 mm inverse** numerical error for dedicated UTM. These are sampled results. Survey accuracy depends on the input data, datum, epoch and grids. [All error measurements and reproduction steps](docs/guide.md#accuracy)

## Development and browser demo

Use Node 24.15+, pnpm 12.29 and Chrome. The build uses Vite+ for browser bundles, the site, linting and Vitest. Set `CHROME_PATH` for another Chromium executable.

```sh
pnpm install --frozen-lockfile
pnpm check           # build, types, Node tests and TanStack Oracles
pnpm test:package    # install the npm tarball in a clean TypeScript project
pnpm release:check   # run all pre-release checks
pnpm test:stress     # 25× generated oracle runs
pnpm test:gaps       # mutation analysis of UTM and buffer validation
pnpm test:browser    # worker and browser integration
pnpm test:site       # documentation and interactive examples
pnpm site:serve      # preview the documentation
pnpm serve           # interactive benchmarks and CRS converter
```

[Property testing and failure replay](docs/guide.md#property-tests) · [Browser benchmarks](docs/guide.md#development-and-browser-demo) · [Third-party notices](THIRD_PARTY_NOTICES.md)
