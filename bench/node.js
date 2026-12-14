import proj4 from 'proj4'
import { benchmark, report } from './run.js'

const count = Number(process.env.POINTS || 5000000)
report(await benchmark(proj4, { count, full: process.argv.includes('--full') }))
