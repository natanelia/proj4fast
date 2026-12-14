import proj4 from './proj4.js'

// Workers have an independent proj4js registry. Only ship a PROJ string
// when it reconstructs the same built-in projection and requires no grid,
// user code or custom intermediate datum. Other plans stay on this thread.
const names = [
  'longlat', 'merc', 'tmerc', 'Fast_Transverse_Mercator', 'etmerc', 'utm',
  'sterea', 'stere', 'somerc', 'omerc', 'lcc', 'krovak', 'cass', 'laea',
  'aea', 'gnom', 'cea', 'labrd', 'eqc', 'poly', 'nzmg', 'mill', 'sinu',
  'eck6', 'moll', 'eqdc', 'vandg', 'aeqd', 'ortho', 'qsc', 'robin',
  'geocent', 'tpers', 'geos', 'eqearth', 'bonne', 'col_urban'
]
const builtins = new Set(names.map(name => proj4.Proj.projections.get(name).init))

function reproducible(p) {
  if (!p.projStr?.startsWith('+') || p.nadgrids || !builtins.has(p.init) ||
      ![4, 5].includes(p.datum?.datum_type)) return false
  const fresh = new proj4.Proj(p.projStr)
  // Parsing a named definition twice may fill the default lat1 after lat0.
  if (p.lat1 === 0 && fresh.lat1 === undefined && fresh.lat0 === 0) fresh.lat1 = 0
  for (const key of new Set([...Object.keys(p), ...Object.keys(fresh)])) {
    if (Object.is(p[key], fresh[key])) continue
    if (p[key] === null || typeof p[key] !== 'object' ||
        JSON.stringify(p[key]) !== JSON.stringify(fresh[key])) return false
  }
  return true
}

export function workerSpec(source, target, exact, enforceAxis) {
  try {
    if (reproducible(source) && reproducible(target)) {
      return { from: source.projStr, to: target.projStr, exact, enforceAxis }
    }
  } catch {
    // e.g. a custom definition with a stale projStr or circular metadata
  }
  return null
}
