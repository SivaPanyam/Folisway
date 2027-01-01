import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright'
import axe from 'axe-core'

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
  page.setDefaultTimeout(10000)
  const errors = []
  const consoleErrors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  async function audit(label) {
    await page.evaluate(axe.source)
    const violations = await page.evaluate(async () => (await window.axe.run()).violations.map(result => ({
      id: result.id, nodes: result.nodes.map(node => node.target),
    })))
    assert.deepEqual(violations, [], label + ' accessibility')
  }
  await page.goto(origin)
  await page.evaluate(async () => { await navigator.serviceWorker.ready })
  await page.getByRole('heading', { name: 'Your library' }).waitFor()
  await audit('Library')
  if (output) await page.screenshot({ path: join(output, 'library.png') })
  await page.locator('#import-files').setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: fixturePdf() })
  await page.getByText('Folisway fixture paragraph', { exact: true }).waitFor()
  await page.getByText('Original PDF', { exact: true }).click()
  await page.getByRole('button', { name: 'Show page', exact: true }).click()
  await page.locator('canvas[aria-label="Original PDF page 1"]').waitFor()
  await page.getByRole('button', { name: 'Compare original' }).click()
  await page.getByRole('button', { name: 'Show page', exact: true }).click()
  await page.locator('.comparison canvas').waitFor()
  await page.getByRole('button', { name: 'Close comparison' }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('textarea').first().fill('Updated fixture paragraph')
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).waitFor()
  await page.getByLabel('Theme').selectOption('dark')
  await page.getByRole('button', { name: 'Theme Studio' }).click()
  await page.getByRole('dialog', { name: 'Theme Studio' }).getByRole('button', { name: 'Apply theme' }).click()
  await page.locator('.paper[data-theme="custom"]').waitFor()
  await page.getByText('Updated fixture paragraph', { exact: true }).waitFor()
  await page.evaluate(() => {
    const paragraph = document.querySelector('.paper .block p, .paper .block h2')
    const range = document.createRange()
    range.selectNodeContents(paragraph)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.getByRole('button', { name: 'Highlight selection' }).click()
  await page.locator('mark').filter({ hasText: 'Updated fixture paragraph' }).waitFor().catch(async error => {
    throw new Error('Highlight did not render. Activity: ' + await page.locator('#status').textContent(), { cause: error })
  })
  page.once('dialog', dialog => dialog.accept('Fixture annotation'))
  await page.getByRole('button', { name: 'Comment', exact: true }).click()
  await page.locator('.notes li').filter({ hasText: 'Fixture annotation' }).waitFor()
  await page.getByRole('button', { name: 'Save reading position' }).click()
  await page.getByText('Annotations (2)', { exact: true }).click()
  await page.getByRole('button', { name: 'Fixture annotation', exact: true }).click()
  assert.equal(await page.locator('.block:focus').count(), 1)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = page.locator('textarea').first()
  await editor.focus()
  await editor.press('Home')
  await page.keyboard.insertText('Preface ')
  await expectValue(page, 'Preface Updated fixture paragraph')
  await page.getByRole('button', { name: 'Undo edit' }).click()
  await expectValue(page, 'Updated fixture paragraph')
  await page.getByRole('button', { name: 'Redo edit' }).click()
  await expectValue(page, 'Preface Updated fixture paragraph')
  await editor.evaluate(node => node.setSelectionRange(16, 16))
  await page.getByRole('button', { name: 'Split at cursor' }).click()
  await page.locator('textarea').nth(1).waitFor()
  await page.getByRole('button', { name: 'Merge with next' }).click()
  await page.locator('textarea').nth(1).waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  assert.equal(await page.locator('mark').allTextContents().then(text => text.join('')), 'Updated fixture paragraph')
  await audit('Reader')
  if (output) await page.screenshot({ path: join(output, 'reader.png') })
  const portable = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export .fsway' }).click()
  const archive = join(downloads, 'fixture.fsway')
  await (await portable).saveAs(archive)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'fixture', exact: true }).click()
  await page.getByRole('button', { name: 'Resume reading' }).click()
  assert.equal(await page.locator('.block:focus').count(), 1)
  await page.locator('mark').getByText('Updated', { exact: true }).waitFor()
  await page.locator('.notes li').filter({ hasText: 'Fixture annotation' }).waitFor()
  await page.locator('#import-files').setInputFiles(archive)
  await page.locator('#cancel-import').waitFor({ state: 'hidden' })
  await page.locator('mark').getByText('Updated', { exact: true }).waitFor()
  const pdfExport = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download annotated PDF' }).click()
  const pdfPath = join(downloads, 'annotated.pdf')
  await (await pdfExport).saveAs(pdfPath)
  await page.locator('#import-files').setInputFiles(pdfPath)
  await page.locator('.paper').getByRole('heading', { name: 'Annotations', exact: true }).waitFor()
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('heading', { name: 'Your library' }).waitFor()
  assert.equal(await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'fixture', exact: true }).count(), 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByRole('button', { name: 'New notebook' }).click()
  const documentSettings = page.locator('.reader-settings')
  await documentSettings.waitFor()
  if (await documentSettings.getAttribute('open') === null) await documentSettings.locator('summary').click()
  await page.getByLabel('Paper').selectOption('grid')
  await page.getByRole('button', { name: 'Add writing space' }).click()
  await page.getByRole('textbox', { name: 'Writing space' }).fill('A local notebook')
  await page.getByRole('button', { name: 'Move up' }).last().click()
  await page.locator('.block').first().getByRole('textbox', { name: 'Writing space' }).waitFor()
  const surface = page.getByRole('img', { name: 'Handwriting in this writing space' })
  await page.getByLabel('Ink tool').selectOption('fountain')
  await surface.scrollIntoViewIfNeeded()
  const ink = await surface.boundingBox()
  await page.mouse.move(ink.x + 20, ink.y + 20)
  await page.mouse.down()
  await page.mouse.move(ink.x + 60, ink.y + 45, { steps: 5 })
  await page.mouse.up()
  await page.locator('.drawing path').waitFor()
  const outline = await page.locator('.drawing path').getAttribute('d')
  await page.getByLabel('Ink tool').selectOption('eraser')
  await surface.click({ position: { x: 20, y: 20 } })
  assert.equal(await page.locator('.drawing path').count(), 0)
  await page.getByRole('button', { name: 'Undo stroke edit' }).click()
  assert.equal(await page.locator('.drawing path').getAttribute('d'), outline)
  await page.getByRole('button', { name: 'Redo stroke edit' }).click()
  assert.equal(await page.locator('.drawing path').count(), 0)
  await page.getByRole('button', { name: 'Undo stroke edit' }).click()
  await page.getByLabel('Ink tool').selectOption('pencil')
  await page.getByLabel('Pen only').check()
  await surface.click({ position: { x: 40, y: 24 } })
  assert.equal(await page.locator('.drawing path').count(), 1)
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.getByText('A local notebook', { exact: true }).waitFor()
  await page.getByLabel('Reading layout').selectOption('page')
  await page.getByRole('navigation', { name: 'Reading pages' }).waitFor()
  assert.equal(await page.locator('.paper').getAttribute('data-paper'), 'grid')
  assert.equal(await page.locator('.drawing path').count(), 1)
  await audit('Mobile notebook')
  await page.setViewportSize({ width: 768, height: 1024 })
  if (output) await page.screenshot({ path: join(output, 'tablet-reader.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (output) {
    const settings = page.locator('.reader-settings')
    if (await settings.getAttribute('open') !== null) await settings.locator('summary').click()
    await page.screenshot({ path: join(output, 'mobile-notebook.png'), fullPage: true })
  }
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: 'Library settings' }).click()
  const libraryBackup = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export library backup' }).click()
  const libraryPath = join(downloads, 'library.fsway-library')
  await (await libraryBackup).saveAs(libraryPath)
  await page.getByRole('dialog', { name: 'Library settings' }).getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('#import-files').setInputFiles(libraryPath)
  await page.getByText('Restored 4 documents.', { exact: true }).waitFor()
  const tableArchive = {
    format: 'folisway', version: 1,
    document: {
      id: 'editable-table-fixture', title: 'Editable table fixture', createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      blocks: [{
        id: 'row', kind: 'paragraph', text: 'Left Right',
        tableRows: [{ tableId: 'fixture', row: 1, columnCount: 2, cells: [
          { column: 1, start: 0, end: 4, text: 'Left' }, { column: 2, start: 5, end: 10, text: 'Right' },
        ] }],
      }],
    },
  }
  await page.locator('#import-files').setInputFiles({
    name: 'table.fsway', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(tableArchive)),
  })
  await page.getByRole('heading', { name: 'Editable table fixture' }).waitFor()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByText('Detected table cells', { exact: true }).click()
  const firstCell = page.getByRole('textbox', { name: 'Table row 1, cell 1' })
  await firstCell.fill('Longer')
  await firstCell.press('Tab')
  await expectValue(page, 'Longer Right')
  assert.deepEqual(errors, [])
  assert.deepEqual(consoleErrors, [])
  assert.deepEqual(unexpected, [])
  console.log('Browser workflow passed: PDF import, edit, highlight, comment, reopen offline, archive restore, and mobile notebook.')
} finally {
  await browser?.close()
  server.kill()
  await rm(downloads, { recursive: true, force: true })
}

async function expectValue(page, expected) {
  await page.waitForFunction(value => document.querySelector('textarea')?.value === value, expected)
}
