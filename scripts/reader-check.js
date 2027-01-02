import assert from 'node:assert/strict'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

const origin = 'http://127.0.0.1:4388'
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4388', '--strictPort'])
let browser
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Reader preview did not start') })])
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || process.env.FOLISWAY_CHROMIUM_EXECUTABLE })
  const page = await browser.newPage({ reducedMotion: 'reduce' })
  page.setDefaultTimeout(8000)
  await page.goto(origin)
  const text = Array.from({ length: 30 }, (_, index) =>
    'Passage ' + (index + 1) + '. ' + 'Stable position matters when the page geometry changes. '.repeat(15)).join('\n\n')
  await page.locator('#import-files').setInputFiles({
    name: 'Reader settings.txt', mimeType: 'text/plain', buffer: Buffer.from(text),
  })
  await page.getByRole('heading', { name: 'Reader settings' }).waitFor()
  await page.getByRole('button', { name: 'Show reading ruler' }).click()
  await page.locator('.reading-ruler').waitFor()
  await page.getByRole('slider', { name: 'Ruler position' }).press('ArrowRight')
  assert.equal(await page.locator('.reading-ruler').evaluate(node => node.style.top), '49vh')
  await page.getByRole('button', { name: 'Hide reading ruler' }).click()
  await page.getByRole('button', { name: 'Start auto-scroll' }).click()
  await page.waitForFunction(() => window.scrollY > 10)
  await page.getByRole('button', { name: 'Stop auto-scroll' }).click()
  await page.getByRole('button', { name: 'Start auto-scroll' }).waitFor()
  await page.getByLabel('Reading layout').selectOption('page')
  await page.getByRole('button', { name: 'Next page' }).click()
  await page.getByRole('button', { name: 'Next page' }).click()
  const id = await page.locator('.reading-sheet:visible .block').first().getAttribute('id')
  await page.locator('#' + id).evaluate(node => { node.dataset.identityProbe = 'retained' })
  await page.getByLabel('Theme').selectOption('dark')
  assert.equal(await page.locator('#' + id).getAttribute('data-identity-probe'), 'retained')
  await page.getByLabel('Text size').selectOption('23')
  await page.locator('#' + id).waitFor()
  await page.getByLabel('Reading profile').selectOption('research')
  assert.equal(await page.locator('.reading-sheet:visible').getAttribute('data-profile'), 'research')
  await page.getByRole('button', { name: 'Enable page transitions' }).click()
  assert.equal(await page.locator('.reading-sheet:visible').evaluate(node => getComputedStyle(node).animationName), 'none')
  await page.getByRole('button', { name: 'Keyboard shortcuts' }).click()
  await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('dialog', { name: 'Keyboard shortcuts' }).count(), 0)
  console.log('Chromium verified reading ruler, auto-scroll, stable block across typography reflow, profiles, reduced motion and keyboard help.')
} finally {
  await browser?.close()
  server.kill()
}
