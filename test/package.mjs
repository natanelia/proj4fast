// Install the actual npm archive away from the checkout. This catches files
// accidentally omitted from the package and types leaking from devDependencies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const output = resolve('.scratch/release')
await mkdir(output, { recursive: true })
// npm 11 returns an array and npm 12 keys the result by package name.
const [archive] = Object.values(JSON.parse(execFileSync('npm', [
  'pack', '--ignore-scripts', '--json', '--pack-destination', output,
], { encoding: 'utf8' })))
const files = archive.files.map(f => f.path)
for (const path of ['LICENSE', 'README.md', 'THIRD_PARTY_NOTICES.md', 'dist/worker.js',
  'dist/proj4fast.js', 'dist/utm.js', 'src/index.d.ts', 'src/utm.d.ts', 'src/worker.js']) {
  assert.ok(files.includes(path), 'Missing ' + path)
}
for (const path of files) {
  assert.match(path, /^(?:src\/[\w-]+(?:\.d\.ts|\.js)|dist\/(?:proj4fast|utm|worker)\.js|LICENSE|README\.md|THIRD_PARTY_NOTICES\.md|package\.json)$/)
}
const dir = await mkdtemp(join(tmpdir(), 'proj4fast-consumer-'))
const opts = { cwd: dir, stdio: 'inherit' }
try {
  await writeFile(join(dir, 'package.json'), '{"type":"module","private":true}')
  execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund',
    join(output, archive.filename)], opts)
  await copyFile('test/types.ts', join(dir, 'types.ts'))
  execFileSync(resolve('node_modules/.bin/tsc'), [
    '--noEmit', '--target', 'es2022', '--module', 'nodenext', '--strict', 'types.ts',
  ], opts)
  execFileSync(process.execPath, ['--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import proj4, { createTransform } from 'proj4fast'
    import { utm } from 'proj4fast/utm'
    import { utmFor, createBatch } from 'proj4fast/browser'
    assert.equal(proj4.version, '2.23.0')
    assert.equal(utmFor(103.8, 1.3).epsg, 32648)
    const p = createTransform('EPSG:4326', 'EPSG:32648')
    const xy = utm(48).forward(103.8, 1.3)
    assert.deepEqual(p.forward(103.8, 1.3), xy)
    const batch = await createBatch(20, { workers: 0 })
    try {
      for (let i = 0; i < batch.data.length; i += 2) batch.data.set([103.8, 1.3], i)
      await batch.forward(utmFor(103.8, 1.3))
      assert.ok(Math.hypot(batch.data[38] - xy[0], batch.data[39] - xy[1]) < 0.001)
    } finally { batch.close() }
  `], opts)
  console.log('Verified', archive.filename, archive.integrity)
} finally {
  await rm(dir, { recursive: true, force: true })
}
