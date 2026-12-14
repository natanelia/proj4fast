import assert from 'node:assert/strict'
import { test } from 'node:test'
import { build } from 'esbuild'
import reference from 'proj4'

test('a browser bundler using default resolution gets the published proj4js release', async () => {
  const { outputFiles } = await build({
    stdin: {
      contents: "export { default, defs, createTransform } from 'proj4fast'",
      resolveDir: process.cwd()
    },
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'es2020'
  })
  const { default: proj4, createTransform, defs } = await import(
    'data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64')
  )
  assert.equal(proj4.version, reference.version)
  assert.equal(proj4.defs, defs)
  defs('TEST:32N', '+proj=utm +zone=32 +datum=WGS84')
  assert.equal(createTransform('EPSG:4326', 'TEST:32N').engine, 'utm')
  assert.deepEqual(proj4('TEST:32N', [9, 42]), reference('EPSG:32632', [9, 42]))
})
