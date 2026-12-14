import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { serveSite } from '../tools/serve-site.js'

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
  await page.click('[data-dir=inverse]')
  assert.match(await page.innerText('#chart'), /796.02 ms/)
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
