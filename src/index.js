// The default export is the complete, unmodified proj4js API. The named
// exports share that instance's registry, grids and projection extensions.
import proj4 from './proj4.js'

export default proj4
export { proj4 }
export const { defs, nadgrid, Proj, mgrs } = proj4
export { createTransform } from './transform.js'
export { utm, utmFor, zoneFor, createBatch } from './utm.js'
