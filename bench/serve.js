import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

// Only expose the browser modules and the benchmark, on loopback.
export async function serve(port = 0, isolated = true) {
  const server = createServer(async (req, res) => {
    let path = req.url.split('?')[0]
    if (path === '/') path = '/bench/index.html'
    if (path === '/proj4.js') path = '/node_modules/proj4/dist/proj4.js'
    else if (!/^\/(?:src|dist|bench)\/[\w.-]+\.(?:js|css|html)$/.test(path)) {
      res.writeHead(404).end()
      return
    }
    try {
      const bytes = await readFile(new URL('..' + path, import.meta.url))
      const ext = path.split('.').pop()
      if (isolated) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
      }
      res.setHeader('Content-Type', { js: 'text/javascript', html: 'text/html', css: 'text/css' }[ext])
      res.end(bytes)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  return { url: 'http://127.0.0.1:' + server.address().port, close: () => server.close() }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await serve(Number(process.env.PORT || 4173))).url)
}
