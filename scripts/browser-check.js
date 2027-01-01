import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'

function fixturePdf() {
  const stream = 'BT /F1 18 Tf 72 720 Td (Folisway fixture paragraph) Tj ET'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(pdf.length)
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'
  }
  const xref = pdf.length
  pdf += 'xref\n0 6\n0000000000 65535 f \n'
  pdf += offsets.map(offset => String(offset).padStart(10, '0') + ' 00000 n \n').join('')
  return Buffer.from(pdf + 'trailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n' + xref + '\n%%EOF')
}

const origin = 'http://127.0.0.1:4381'
const output = process.env.FOLISWAY_SCREENSHOT_DIR
const downloads = await mkdtemp(join(tmpdir(), 'folisway-e2e-'))
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4381', '--strictPort'], {
  stdio: ['ignore', 'pipe', 'pipe'],
})
let browser
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('Preview server exited') }),
  ])
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || undefined })
  const context = await browser.newContext()
  const unexpected = []
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    unexpected.push(route.request().url())
    return route.abort()
  })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(origin)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.getByRole('heading', { name: 'Your library' }).waitFor()
  if (output) await page.screenshot({ path: join(output, 'library.png') })
  await page.locator('#import-files').setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: fixturePdf() })
  await page.getByText('Folisway fixture paragraph', { exact: true }).waitFor()
  await page.getByText('Original PDF', { exact: true }).click()
  await page.getByRole('button', { name: 'Show page', exact: true }).click()
  await page.locator('canvas[aria-label="Original PDF page 1"]').waitFor()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('textarea').first().fill('Updated fixture paragraph')
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.getByLabel('Theme').selectOption('dark')
  await page.evaluate(() => {
    const paragraph = document.querySelector('.paper .block p, .paper .block h2')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.getByRole('button', { name: 'Highlight selection' }).click()
  await page.locator('mark').getByText('Updated fixture paragraph').waitFor()
  page.once('dialog', dialog => dialog.accept('Fixture annotation'))
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await page.locator('.notes li').filter({ hasText: 'Fixture annotation' }).waitFor()
  await page.getByRole('button', { name: 'Save reading position' }).click()
  await page.getByText('Annotations (2)', { exact: true }).click()
  await page.getByRole('button', { name: 'Fixture annotation', exact: true }).click()
  assert.equal(await page.locator('.block:focus').count(), 1)
  if (output) await page.screenshot({ path: join(output, 'reader.png') })
  const portable = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export .fsway' }).click()
  const archive = join(downloads, 'fixture.fsway')
  await (await portable).saveAs(archive)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('button', { name: 'fixture', exact: true }).click()
  await page.getByRole('button', { name: 'Resume reading' }).click()
  assert.equal(await page.locator('.block:focus').count(), 1)
  await page.locator('mark').getByText('Updated fixture paragraph').waitFor()
  await page.locator('.notes li').filter({ hasText: 'Fixture annotation' }).waitFor()
  await page.locator('#import-files').setInputFiles(archive)
  await page.locator('#cancel-import').waitFor({ state: 'hidden' })
  await page.locator('mark').getByText('Updated fixture paragraph').waitFor()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('heading', { name: 'Your library' }).waitFor()
  assert.equal(await page.getByRole('button', { name: 'fixture', exact: true }).count(), 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'New notebook' }).click()
  await page.getByLabel('Paper').selectOption('grid')
  await page.getByRole('button', { name: 'Add writing space' }).click()
  await page.getByRole('textbox', { name: 'Writing space' }).fill('A local notebook')
  await page.getByRole('button', { name: 'Move up' }).last().click()
  await page.locator('.block').first().getByRole('textbox', { name: 'Writing space' }).waitFor()
  const surface = page.getByRole('img', { name: 'Handwriting in this writing space' })
  await surface.scrollIntoViewIfNeeded()
  const ink = await surface.boundingBox()
  await page.mouse.move(ink.x + 20, ink.y + 20)
  await page.mouse.down()
  await page.mouse.move(ink.x + 60, ink.y + 45, { steps: 5 })
  await page.mouse.up()
  await page.locator('.drawing path').waitFor()
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.getByText('A local notebook', { exact: true }).waitFor()
  assert.equal(await page.locator('.paper').getAttribute('data-paper'), 'grid')
  assert.equal(await page.locator('.drawing path').count(), 1)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (output) await page.screenshot({ path: join(output, 'mobile-notebook.png') })
  assert.deepEqual(errors, [])
  assert.deepEqual(unexpected, [])
  console.log('Browser workflow passed: PDF import, edit, highlight, comment, reopen offline, archive restore, and mobile notebook.')
} finally {
  await browser?.close()
  server.kill()
  await rm(downloads, { recursive: true, force: true })
}
