import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { serveSite } from '../tools/serve-site.js'

const benchmark = JSON.parse(await readFile('bench/ceiling-shared.json', 'utf8'))
const browser = await chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' })
const server = await serveSite()
const page = await browser.newPage({ reducedMotion: 'reduce' })
const errors = []
page.on('pageerror', err => errors.push(err.message))
page.on('response', res => { if (!res.ok()) errors.push(res.status() + ' ' + res.url()) })
page.setDefaultTimeout(5000)

async function layout(screen) {
  await page.evaluate(() => document.fonts.ready)
  for (const width of [1440, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 950 })
    if (process.env.SCREENSHOTS) await page.screenshot({ path: '.scratch/' + screen + width + '.png' })
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    assert.ok(overflow <= 1, screen + ' overflows at ' + width + ' by ' + overflow)
  }
}

async function checkChart(direction) {
  const series = page.locator('#chart [data-series]:visible')
  assert.equal(await series.getAttribute('data-series'), direction)
  assert.equal(await series.locator('.bar').count(), 3)
  for (const layout of ['random', 'cluster', 'grid']) {
    const row = benchmark.rows.find(r => r.direction === direction && r.layout === layout)
    const { ms } = row.results.find(r => r.version === 'current' && r.method === 'utm')
    const time = ms.toFixed(3) + ' ms'
    const speedup = Math.round(row.cachedMs / ms) + '×'
    const bar = series.locator(`[data-layout="${layout}"]`)
    assert.equal(await bar.locator('strong').textContent(), time)
    assert.equal(await bar.locator('small').textContent(), 'proj4js ' + row.cachedMs.toFixed(3) + ' ms')
    assert.equal(await bar.locator('b').textContent(), speedup)
    if (direction === 'forward' && layout === 'random') {
      assert.deepEqual(await page.locator('.stats a[href="#performance"] strong').allTextContents(),
        [time, speedup])
    }
  }
}

try {
  await page.goto(server.url)
  await layout('home')
  assert.match(await page.innerText('#output'), /32648[\s\S]*366494.3674/)
  await page.click('#next')
  assert.match(await page.innerText('#output'), /32756/)
  await page.click('#prev')
  assert.equal(await page.innerText('#city'), 'Singapore')
  await page.fill('#lat', '85')
  assert.equal(await page.innerText('#output'), '')
  await page.fill('#lat', '60')
  await page.fill('#lon', '4')
  assert.match(await page.innerText('#output'), /32632/)
  await checkChart('forward')
  await page.click('[data-dir=inverse]')
  await checkChart('inverse')
  await page.click('nav a[href="./docs.html"]')
  await layout('docs')
  assert.deepEqual(await page.evaluate(() => Array.from(document.querySelectorAll('aside a'))
    .filter(a => !document.querySelector(a.hash)).map(a => a.hash)), [])
  await page.click('aside a[href="#accuracy"]')
  assert.match(page.url(), /#accuracy$/)
  await page.click('nav a[href="./bench/"]')
  await page.waitForFunction(() => document.getElementById('epsg')?.textContent.includes('32648'))
  await layout('playground')
  assert.equal(await page.locator('header .brand img').getAttribute('src'), '../mark.svg')
  await page.click('#custom-mode')
  await page.selectOption('#preset', 'singapore')
  assert.match(await page.inputValue('#result'), /^368700/)
  await layout('custom')
  await page.click('footer a[href="../docs.html#property-tests"]')
  assert.equal(page.url(), server.url + 'docs.html#property-tests')
  await page.click('header .brand')
  assert.equal(page.url(), server.url)
  assert.deepEqual(errors, [])
  console.log('Site passed under /proj4fast/ at 320, 390, 768 and 1440 px.')
} finally {
  server.close()
  await browser.close()
}
