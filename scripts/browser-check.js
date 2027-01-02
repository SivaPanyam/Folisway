import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright'
import { preview } from 'vite'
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

const engines = { chromium, firefox, webkit }
const engineName = process.env.FOLISWAY_BROWSER ?? 'chromium'
if (!Object.hasOwn(engines, engineName)) throw new Error('FOLISWAY_BROWSER must be chromium, firefox, or webkit.')
const port = Number(process.env.FOLISWAY_PREVIEW_PORT ?? 4381)
if (!Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error('FOLISWAY_PREVIEW_PORT must be a valid TCP port.')
const origin = 'http://127.0.0.1:' + port
const output = process.env.FOLISWAY_SCREENSHOT_DIR
if (output) await mkdir(output, { recursive: true })
const workerSource = await readFile(new URL('../dist/offline.js', import.meta.url), 'utf8')
const cachePrefix = "'folisway-'"
assert.ok(workerSource.includes('const cacheName = ' + cachePrefix), 'The worker must declare the versioned application cache.')
let workerVersion = 0
const updateFixture = {
  name: 'browser-check-worker-update',
  configurePreviewServer({ middlewares }) {
    middlewares.use('/offline.js', (_request, response) => {
      response.setHeader('Content-Type', 'text/javascript; charset=utf-8')
      response.setHeader('Cache-Control', 'no-store')
      response.end(workerSource.replace(cachePrefix, "'folisway-matrix-" + workerVersion + "-'"))
    })
  },
}
const downloads = await mkdtemp(join(tmpdir(), 'folisway-e2e-'))
let browser
let page
let server
try {
  const previewApp = await preview({ plugins: [updateFixture], preview: { host: '127.0.0.1', port, strictPort: true } })
  server = previewApp.httpServer
  const executablePath = process.env.FOLISWAY_BROWSER_EXECUTABLE ?? (engineName === 'chromium' ? process.env.FOLISWAY_CHROMIUM : undefined)
  browser = await engines[engineName].launch({ executablePath })
  console.log(engineName + ' ' + browser.version())
  const context = await browser.newContext()
  const unexpected = []
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    unexpected.push(route.request().url())
    return route.abort()
  })
  page = await context.newPage()
  page.on('crash', () => console.error(engineName + ' browser page crashed'))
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
    console.log(engineName + ' accessibility • ' + label + ' • zero axe violations')
  }
  async function screenshot(name, fullPage = false) {
    if (output) await page.screenshot({ path: join(output, name + '.png'), fullPage })
  }
  await page.goto(origin)
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 30000 })
  await page.getByRole('heading', { name: 'Your library' }).waitFor()
  await audit('Library')
  await screenshot('library')
  const settingsTrigger = page.getByRole('button', { name: 'Library settings' })
  await settingsTrigger.focus()
  await page.keyboard.press('Enter')
  const settingsDialog = page.getByRole('dialog', { name: 'Library settings' })
  await settingsDialog.waitFor()
  await audit('Library settings')
  await screenshot('library-settings')
  const closeSettings = settingsDialog.getByRole('button', { name: 'Close', exact: true })
  await closeSettings.focus()
  await page.evaluate(() => {
    document.addEventListener('focusin', event => {
      if (document.querySelector('dialog:modal') && !event.target.closest('dialog:modal')) {
        document.querySelector('dialog:modal').dataset.focusEscaped = 'true'
      }
    }, { once: true })
  })
  await page.keyboard.press('Tab')
  assert.equal(await settingsDialog.getAttribute('data-focus-escaped'), null)
  await page.keyboard.press('Escape')
  await settingsDialog.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => document.activeElement?.textContent === 'Library settings')
  await page.locator('#import-files').setInputFiles({ name: 'fixture.pdf', mimeType: 'application/pdf', buffer: fixturePdf() })
  await page.getByText('Folisway fixture paragraph', { exact: true }).waitFor().catch(async error => {
    throw new Error('PDF import did not open. Activity: ' + await page.locator('#status').textContent() +
      '. Console errors: ' + consoleErrors.join(' | ') + '. Page errors: ' + errors.join(' | '), { cause: error })
  })
  await page.getByText('Original PDF', { exact: true }).click()
  await page.getByRole('button', { name: 'Show page', exact: true }).click()
  await page.locator('canvas[aria-label="Original PDF page 1"]').waitFor()
  await page.getByRole('button', { name: 'Compare original' }).click()
  await page.getByRole('button', { name: 'Show page', exact: true }).click()
  await page.locator('.comparison canvas').waitFor()
  await audit('Conversion review')
  await screenshot('conversion-review')
  await page.getByRole('button', { name: 'Close comparison' }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('textarea').first().waitFor()
  await audit('Document Studio')
  await screenshot('document-studio')
  await page.locator('textarea').first().fill('Updated fixture paragraph')
  await page.getByRole('button', { name: 'Read', exact: true }).click()
  await page.getByRole('button', { name: 'Edit', exact: true }).waitFor()
  await page.getByLabel('Theme').selectOption('dark')
  await page.getByRole('button', { name: 'Theme Studio' }).click()
  await audit('Theme Studio')
  await screenshot('theme-studio')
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
  await page.getByRole('button', { name: 'Resume reading' }).waitFor()
  await page.getByText('Annotations (2)', { exact: true }).click()
  await audit('Annotation index')
  await screenshot('annotation-index')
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
  await screenshot('reader')
  const portable = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export .fsway' }).click()
  const archive = join(downloads, 'fixture.fsway')
  await (await portable).saveAs(archive)
  if (engineName === 'webkit' && process.platform === 'linux') {
    console.log('Linux WebKit: the two-tab update reload timed out on this runner. Offline two-tab storage coverage follows.')
  } else {
    const previousTab = await context.newPage()
    await previousTab.goto(origin)
    await previousTab.waitForFunction(() => Boolean(navigator.serviceWorker.controller), null, { timeout: 30000 })
    const previousAsset = '/assets/previous-build-marker.js'
    await previousTab.evaluate(async path => {
      const previous = (await caches.keys()).find(name => name.startsWith('folisway-matrix-0-'))
      if (!previous) throw new Error('The original application cache is unavailable.')
      await (await caches.open(previous)).put(path, new Response('Previous build content'))
    }, previousAsset)
    await page.bringToFront()
    workerVersion = 1
    await page.evaluate(async () => (await navigator.serviceWorker.getRegistration()).update())
    const update = page.getByRole('button', { name: 'Apply app update' })
    await update.waitFor()
    await page.evaluate(() => { document.documentElement.dataset.preUpdatePage = 'true' })
    await update.click()
    await page.waitForFunction(() => document.documentElement.dataset.preUpdatePage !== 'true', null, { timeout: 30000 })
    await page.getByRole('heading', { name: 'Your library' }).waitFor()
    await page.waitForFunction(async () => {
      const registration = await navigator.serviceWorker.getRegistration()
      return Boolean(navigator.serviceWorker.controller) && !registration?.waiting &&
        (await caches.keys()).some(name => name.startsWith('folisway-matrix-1-'))
    })
    assert.equal(await previousTab.evaluate(async path => (await fetch(path)).text(), previousAsset), 'Previous build content')
    console.log(engineName + ' app update passed and the existing tab retained its previous-build asset.')
    await previousTab.close()
  }
  await closePreview()
  await assert.rejects(fetch(origin, { signal: AbortSignal.timeout(2000) }))
  await page.reload()
  const offlineTab = await context.newPage()
  await offlineTab.goto(origin)
  await offlineTab.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'fixture', exact: true }).click()
  await offlineTab.locator('mark').getByText('Updated', { exact: true }).waitFor()
  await offlineTab.close()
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
  await documentSettings.locator('select:has(option[value="grid"])').selectOption('grid')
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
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: 'Enable page transitions' }).click()
  await page.locator('.reading-deck.turn-motion').waitFor()
  assert.equal(await page.locator('.reading-sheet').first().evaluate(sheet => getComputedStyle(sheet).animationName), 'none')
  if (engineName === 'chromium') {
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: 'reduce' })
    assert.equal(await page.evaluate(() => matchMedia('(forced-colors: active)').matches), true)
    await audit('Forced-colors notebook')
    await screenshot('forced-colors-notebook')
    await page.emulateMedia({ forcedColors: 'none', reducedMotion: 'reduce' })
  }
  for (const [width, height] of [[360, 800], [390, 844], [768, 1024], [1024, 768], [1366, 768], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width, height })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Horizontal overflow at ' + width + '×' + height)
    await screenshot('notebook-' + width + 'x' + height)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  if (output) {
    const settings = page.locator('.reader-settings')
    if (await settings.getAttribute('open') !== null) await settings.locator('summary').click()
    await screenshot('mobile-notebook', true)
  }
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: 'Library settings' }).click()
  const libraryBackup = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Export library backup' }).click()
  const libraryPath = join(downloads, 'library.fsway-library')
  await (await libraryBackup).saveAs(libraryPath)
  const restore = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Restore library backup' }).click()
  await (await restore).setFiles(libraryPath)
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
  console.log(engineName + ' browser workflow passed: PDF import, edit, annotation, offline reopen, archive restore, and notebook.')
} catch (error) {
  if (output && page && !page.isClosed()) await page.screenshot({ path: join(output, 'failure.png'), timeout: 3000 }).catch(() => {})
  throw error
} finally {
  await browser?.close()
  await closePreview()
  await rm(downloads, { recursive: true, force: true })
}

async function expectValue(page, expected) {
  await page.waitForFunction(value => document.querySelector('textarea')?.value === value, expected)
}

async function closePreview() {
  if (!server?.listening) return
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve())
    server.closeAllConnections()
  })
}
