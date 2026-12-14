import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const mime = {
  js: 'text/javascript', html: 'text/html', css: 'text/css',
  svg: 'image/svg+xml', woff2: 'font/woff2', txt: 'text/plain',
}

export async function serveSite(port = 0, { benchmark = false, isolated = false } = {}) {
  const server = createServer(async (req, res) => {
    const path = req.url.split('?')[0].replace(/\/$/, '/index.html')
    if (benchmark && path === '/index.html') {
      return res.writeHead(302, { Location: '/proj4fast/bench/' }).end()
    }
    const module = benchmark && /^\/(?:src|dist|bench)\/[\w.-]+\.js$/.test(path)
    const file = /^\/proj4fast\/((?:(?:bench|dist)\/)?[\w-]+\.(\w+))$/.exec(path)
    if (!module && (!file || !Object.hasOwn(mime, file[2]))) return res.writeHead(404).end()
    try {
      const data = await readFile(module ? '.' + path : '.scratch/site/' + file[1])
      if (isolated) {
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin')
        res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp')
      }
      res.writeHead(200, { 'Content-Type': module ? mime.js : mime[file[2]] }).end(data)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  return { url: 'http://127.0.0.1:' + server.address().port + '/proj4fast/', close: () => server.close() }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log((await serveSite(Number(process.env.PORT || 4174))).url)
}
