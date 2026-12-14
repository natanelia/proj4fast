// Use the release's component types so importing proj4fast doesn't force
// every TypeScript consumer to install the optional GeoTIFF reader.
import type { TemplateCoordinates, Converter } from 'proj4/dist/lib/core.js'
export type { TemplateCoordinates, Converter, InterfaceCoordinates, PROJJSONDefinition } from 'proj4/dist/lib/core.js'
export type { ProjectionDefinition } from 'proj4/dist/lib/defs.js'
export * from './utm.js'

export const defs: typeof import('proj4/dist/lib/defs.js').default
export const Proj: typeof import('proj4/dist/lib/Proj.js').default
export const mgrs: {
  forward(point: [number, number], accuracy?: number): string
  inverse(grid: string): [number, number, number, number]
  toPoint(grid: string): [number, number]
}
export interface Grid {
  header: { nSubgrids: number }
  subgrids: Array<{ ll: number[], del: number[], lim: number[], cvs: number[][] }>
}
export function nadgrid(key: string, data: ArrayBuffer, options?: { includeErrorFields?: boolean }): Grid
export function nadgrid(key: string, data: {
  getImageCount(): Promise<number>
  getImage(index: number): Promise<unknown>
}): { ready: Promise<Grid> }

export const proj4: typeof import('proj4/dist/lib/core.js').default & {
  version: string
  defaultDatum: string
  WGS84: InstanceType<typeof Proj>
  Proj: typeof Proj
  Point: typeof import('proj4/dist/lib/Point.js').default
  toPoint: typeof import('proj4/dist/lib/common/toPoint.js').default
  defs: typeof defs
  nadgrid: typeof nadgrid
  transform: typeof import('proj4/dist/lib/transform.js').default
  mgrs: typeof mgrs
}
export default proj4

export type CRS = ConstructorParameters<typeof Proj>[0] | InstanceType<typeof Proj> | (Converter & { oProj: InstanceType<typeof Proj> })
export interface TransformOptions {
  /** Disable specialized kernels even for recognized definitions. */
  exact?: boolean
  /** Respect the axis order recorded in each definition. */
  enforceAxis?: boolean
}

interface PointTransform {
  (x: number, y: number): [number, number]
  <T extends number[] | Float64Array>(x: number, y: number, output: T): T
  <T extends TemplateCoordinates>(point: T, enforceAxis?: boolean): T
}

interface TypedTransform {
  <T extends Float64Array>(input: T, output?: undefined, stride?: 2 | 3 | 4): T
  <T extends Float64Array>(input: Float64Array, output: T, stride?: 2 | 3 | 4): T
}

export interface Transform {
  readonly engine: 'utm' | 'web-mercator' | 'utm-web-mercator' | 'proj4'
  readonly forward: PointTransform
  readonly inverse: PointTransform
  readonly forwardBatch: TypedTransform
  readonly inverseBatch: TypedTransform
}

export function createTransform(from: CRS, to: CRS, options?: TransformOptions): Transform
