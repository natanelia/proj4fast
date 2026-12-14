export type Hemisphere = 'N' | 'S'
export type LongitudeLatitude = [longitude: number, latitude: number]
export type EastingNorthing = [easting: number, northing: number]

/** A reusable WGS84 UTM projection with a fixed central meridian. */
export interface UTM {
  readonly zone: number
  readonly hemisphere: Hemisphere
  readonly meridian: number
  readonly falseNorthing: 0 | 10000000
  readonly epsg: number

  /** Degrees in longitude-first order to UTM metres. */
  forward(longitude: number, latitude: number): EastingNorthing
  forward<T extends number[] | Float64Array>(longitude: number, latitude: number, out: T): T
  /** UTM metres to longitude and latitude in degrees. */
  inverse(easting: number, northing: number): LongitudeLatitude
  inverse<T extends number[] | Float64Array>(easting: number, northing: number, out: T): T

  /** Unchecked interleaved pairs in a single zone. Mutates input if output is omitted. */
  forwardBatch<T extends Float64Array>(input: T): T
  forwardBatch<T extends Float64Array>(input: Float64Array, output: T): T
  /** Unchecked interleaved pairs in a single zone. Mutates input if output is omitted. */
  inverseBatch<T extends Float64Array>(input: T): T
  inverseBatch<T extends Float64Array>(input: Float64Array, output: T): T
}

/** Return a cached projection. Hemisphere defaults to the northern convention. */
export function utm(zone: number, hemisphere?: Hemisphere): UTM
/** Select a zone including Norway and Svalbard exceptions. */
export function zoneFor(longitude: number, latitude: number): number
/** Select a zone and hemisphere for a single geographic point. */
export function utmFor(longitude: number, latitude: number): UTM

export interface BatchProjection {
  readonly engine: string
  forwardBatch(input: Float64Array): Float64Array
  inverseBatch(input: Float64Array): Float64Array
}

export interface Batch {
  /** Fill with interleaved pairs. Do not access until the conversion resolves. */
  readonly data: Float64Array
  readonly backend: 'js' | 'simd' | 'relaxed-simd'
  readonly transport: 'local' | 'transfer' | 'shared'
  readonly workers: number
  /** Transform the first count pairs in place, defaulting to the entire buffer. */
  forward(projection: UTM | BatchProjection, count?: number): Promise<Float64Array>
  /** Transform the first count pairs in place, defaulting to the entire buffer. */
  inverse(projection: UTM | BatchProjection, count?: number): Promise<Float64Array>
  /** Terminate workers and reject any pending conversion. */
  close(): void
}

/** Allocate reusable space for capacity points. Set workers to 0 for local execution. */
export function createBatch(capacity: number, options?: {
  workers?: number
  /** Override the module worker's location when deploying a bundled app. */
  workerURL?: string | URL
}): Promise<Batch>
