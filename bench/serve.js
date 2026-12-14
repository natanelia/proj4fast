import { pathToFileURL } from 'node:url'
import { serveSite } from '../tools/serve-site.js'

// Serve the same built playground as Pages, with optional shared-memory
// headers and the source entry points needed by the integration tests.
export async function serve(port = 0, isolated = true) {
  const server = await serveSite(port, { benchmark: true, isolated })
  return { ...server, url: server.url + 'bench/' }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await serve(Number(process.env.PORT || 4173))).url)
}
