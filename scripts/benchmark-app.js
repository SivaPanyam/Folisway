import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { cpus, release, tmpdir, totalmem } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { build, preview } from 'vite'
import { fixture } from './textbook-fixture.js'

const sizes = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [50, 100, 250, 500, 1000]
const repetitions = Number(process.env.FOLISWAY_BENCHMARK_REPETITIONS ?? 3)
const annotationCount = Number(process.env.FOLISWAY_BENCHMARK_ANNOTATIONS ?? 0)
const interactionLimit = Number(process.env.FOLISWAY_BENCHMARK_INTERACTION_LIMIT ?? 100)
const editorOnly = process.env.FOLISWAY_BENCHMARK_EDITOR_ONLY === '1'
const timeoutMs = Number(process.env.FOLISWAY_BENCHMARK_TIMEOUT_MS ?? 180_000)
assert.ok(sizes.every((value) => Number.isSafeInteger(value) && value > 0 && value <= 1000), 'Pass page counts from 1 to 1,000.')
assert.ok(Number.isSafeInteger(repetitions) && repetitions >= 1 && repetitions <= 20, 'Use 1 to 20 repetitions.')
assert.ok(Number.isSafeInteger(annotationCount) && annotationCount >= 0 && annotationCount <= 10_000, 'Use 0 to 10,000 annotations.')
assert.ok(Number.isSafeInteger(interactionLimit) && interactionLimit >= 0 && interactionLimit <= 1000, 'Use an interaction limit from 0 to 1,000 pages.')
assert.ok(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, 'Use a positive per-action timeout in milliseconds.')
const outDir = await mkdtemp(join(tmpdir(), 'folisway-production-benchmark-'))

function browserInstrumentation() {
  const timeline = { writes: [] }
  window.foliswayBenchmark = timeline
  document.addEventListener('change', (event) => {
    if (event.target.id === 'import-files') timeline.fileInput = performance.now()
  }, true)
  const progress = Object.getOwnPropertyDescriptor(HTMLProgressElement.prototype, 'value')
  Object.defineProperty(HTMLProgressElement.prototype, 'value', {
    ...progress,
    set(value) {
      if (timeline.fileInput !== undefined && this.id === 'progress') {
        if (value === 0) timeline.workerReady = performance.now()
        if (value === 1) timeline.firstWorkerPage = performance.now()
        if (value === this.max) timeline.lastWorkerPage = performance.now()
      }
      progress.set.call(this, value)
    },
  })
  const transaction = IDBDatabase.prototype.transaction
  IDBDatabase.prototype.transaction = function (...args) {
    const operation = transaction.apply(this, args)
    if (operation.mode === 'readwrite' && operation.objectStoreNames.contains('documents')) {
      const start = performance.now()
      operation.addEventListener('complete', () => timeline.writes.push({ start, end: performance.now() }), { once: true })
    }
    return operation
  }
}

async function painted(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))))
}

async function openEditor(page) {
  await page.locator('.reader-heading').getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator('.paper textarea').first().waitFor()
  await painted(page)
}

async function measure(action) {
  const start = performance.now()
  const detail = await action()
  return { ms: performance.now() - start, detail }
}

async function benchmarkAnnotationLoad(page, archivePath) {
  const archive = JSON.parse(await readFile(archivePath, 'utf8'))
  const document = archive.document
  const blocks = document.blocks.filter(({ kind, text }) => kind !== 'fallback' && text.length > 0)
  document.title = 'Annotated lifecycle corpus'
  document.annotations = Array.from({ length: annotationCount }, (_, index) => {
    const block = blocks[index % blocks.length]
    const end = Math.min(block.text.length, 20)
    return { id: 'benchmark-' + index, blockId: block.id, kind: 'highlight', start: 0, end, quote: block.text.slice(0, end) }
  })
  const measurement = await measure(async () => {
    await page.locator('#import-files').setInputFiles({ name: 'annotations.fsway',
      mimeType: 'application/vnd.folisway+json', buffer: Buffer.from(JSON.stringify(archive)) })
    await page.getByRole('heading', { name: document.title, exact: true }).waitFor()
    await page.getByText('Annotations (' + annotationCount + ')', { exact: true }).waitFor()
    await painted(page)
  })
  return measurement.ms
}

async function benchmarkNotebookInk(page) {
  await page.getByRole('button', { name: 'Library', exact: true }).click()
  await page.getByRole('button', { name: 'New notebook' }).click()
  await page.getByRole('button', { name: 'Add writing space' }).click()
  const surface = page.getByRole('img', { name: 'Handwriting in this writing space' })
  await surface.scrollIntoViewIfNeeded()
  const ink = await surface.boundingBox()
  await page.mouse.move(ink.x + 20, ink.y + 20)
  const result = await measure(async () => {
    await page.mouse.down()
    await page.mouse.move(ink.x + 60, ink.y + 45, { steps: 5 })
    await page.mouse.up()
    await page.locator('.drawing path').waitFor()
    await painted(page)
  })
  return result.ms
}

async function benchmarkInteractions(page) {
  const header = page.locator('.reader-heading')
  const theme = await measure(async () => {
    await header.getByLabel('Theme').first().selectOption('dark')
    await page.locator('.paper[data-theme="dark"]').first().waitFor()
    await painted(page)
  })
  const pagination = await measure(async () => {
    await header.getByLabel('Reading layout').selectOption('page')
    await page.locator('.reading-sheet:not([hidden])').first().waitFor()
    await painted(page)
  })
  await header.getByLabel('Reading layout').selectOption('continuous')
  await page.getByText('Find in document', { exact: true }).click()
  const search = await measure(async () => {
    await page.getByRole('searchbox', { name: 'Search text' }).fill('marker')
    await page.getByText(/matching blocks?/u).waitFor()
    await painted(page)
  })
  const editor = page.locator('.paper textarea').first()
  const enterEditor = await measure(() => openEditor(page))
  const editorDomNodes = await page.evaluate(() => document.getElementsByTagName('*').length)
  const originalText = await editor.inputValue()
  const editStart = await page.evaluate(() => performance.now())
  const edited = await measure(() => editor.fill(originalText + ' Updated.'))
  await page.waitForFunction(() => window.foliswayBenchmark.writes.length > 1)
  await page.getByText('Saved locally', { exact: true }).waitFor()
  const [autosave, autosaveTransaction] = await page.evaluate((start) => {
    const write = window.foliswayBenchmark.writes.at(-1)
    return [write.end - start, write.end - write.start]
  }, editStart)
  await header.getByRole('button', { name: 'Read', exact: true }).click()
  await header.getByRole('button', { name: 'Edit', exact: true }).waitFor()
  const annotation = await measure(async () => {
    const block = page.locator('.paper .block').filter({ has: page.locator('p') }).first()
    await block.evaluate(node => {
      const text = node.querySelector('p')
      const range = document.createRange()
      range.selectNodeContents(text)
      getSelection().removeAllRanges()
      getSelection().addRange(range)
      const tools = node.querySelector('details.annotation-tools')
      if (tools) tools.open = true
    })
    await block.getByRole('button', { name: 'Highlight selection' }).evaluate(node => node.click())
    await page.locator('.paper mark').first().waitFor()
  })
  return {
    themeMs: theme.ms, paginationMs: pagination.ms, searchMs: search.ms,
    enterEditorMs: enterEditor.ms, editorDomNodes, editInputMs: edited.ms, autosaveMs: autosave,
    autosaveTransactionMs: autosaveTransaction, annotateMs: annotation.ms,
  }
}

async function benchmark(browser, origin, fixtureBytes, size, repetition) {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 1440, height: 900 } })
  const record = { size, repetition, bytes: fixtureBytes.length }
  let stage = 'startup'
  const checkpoint = (next) => {
    stage = next
    console.error(`[${size} pages, run ${repetition}] ${stage}`)
  }
  try {
    const page = await context.newPage()
    page.setDefaultTimeout(timeoutMs)
    page.on('pageerror', (error) => console.error(error))
    await page.addInitScript(browserInstrumentation)
    const cdp = await context.newCDPSession(page)
    const memory = []
    async function sampleMemory() {
      const { usedSize } = await cdp.send('Runtime.getHeapUsage')
      memory.push(usedSize)
    }
    const startup = await measure(async () => {
      await page.goto(origin)
      await page.getByRole('button', { name: 'Import files' }).waitFor()
      await painted(page)
    })

    record.startupMs = startup.ms
    checkpoint('PDF import and reader')
    const title = 'Lifecycle corpus ' + size
    const fileInput = await measure(() => page.locator('#import-files').setInputFiles({
      name: title + '.pdf', mimeType: 'application/pdf', buffer: fixtureBytes,
    }))
    const heading = page.locator('.paper h1').filter({ hasText: title })
    await heading.waitFor().catch(async (cause) => {
      throw new Error('Import failed: ' + await page.locator('#status').textContent(), { cause })
    })
    await painted(page)
    const importTiming = await page.evaluate(() => {
      const { fileInput, workerReady, firstWorkerPage, lastWorkerPage, writes } = window.foliswayBenchmark
      const write = writes[0]
      return {
        inputPreparationMs: workerReady - fileInput,
        firstWorkerPageMs: firstWorkerPage - fileInput,
        reconstructionMs: lastWorkerPage - workerReady,
        afterExtractionBeforeWriteMs: write.start - lastWorkerPage,
        initialPersistenceMs: write.end - write.start,
        readerAfterPersistenceMs: performance.now() - write.end,
        firstVisibleContentMs: performance.now() - fileInput,
      }
    })
    assert.ok(Object.values(importTiming).every(Number.isFinite), 'The import must report progress and a committed document transaction.')
    record.readerDomNodes = await page.evaluate(() => document.getElementsByTagName('*').length)
    Object.assign(record, { fileInjectionMs: fileInput.ms }, importTiming)
    await sampleMemory()

    if (editorOnly) {
      const editor = await measure(() => openEditor(page))
      const mountedEditorBlocks = await page.locator('.paper textarea').count()
      await sampleMemory()
      return { size, repetition, ...importTiming, enterEditorMs: editor.ms,
        mountedEditorBlocks, largestSampledJsHeapBytes: Math.max(...memory) }
    }
    if (size <= interactionLimit) checkpoint('reader and editor interactions')
    const interactions = size <= interactionLimit ? await benchmarkInteractions(page) : undefined
    Object.assign(record, interactions)
    if (interactions) await sampleMemory()
    async function download(scope, name) {
      const button = page.locator(scope).getByRole('button', { name, exact: true })
      await button.waitFor()
      const [result] = await Promise.all([page.waitForEvent('download'), button.evaluate(node => node.click())])
      assert.equal(await result.failure(), null)
      return result.path()
    }
    checkpoint('document archive')
    const archive = await measure(() => download('.reader-heading', 'Export .fsway'))
    record.archiveMs = archive.ms
    checkpoint('PDF download')
    let pdf
    try {
      pdf = await measure(() => download('.reader-heading', 'Download PDF'))
    } catch (error) {
      pdf = { error: (await page.locator('#status').textContent()) || error.message }
    }
    Object.assign(record, { pdfMs: pdf.ms, pdfError: pdf.error })
    await sampleMemory()
    checkpoint('library backup')
    await page.locator('.reader-heading').getByRole('button', { name: 'Library', exact: true }).evaluate(node => node.click())
    await page.getByRole('button', { name: 'Library settings', exact: true }).click()
    const backup = await measure(() => download('dialog', 'Export library backup'))
    record.backupMs = backup.ms
    checkpoint('reopening')
    await page.getByRole('button', { name: 'Close', exact: true }).click()
    await page.reload()
    const document = page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: title, exact: true })
    await document.waitFor()
    const reopen = await measure(async () => {
      await document.click()
      await heading.waitFor()
      await painted(page)
    })
    record.reopenMs = reopen.ms
    await sampleMemory()
    const annotatedImportMs = annotationCount ? await benchmarkAnnotationLoad(page, archive.detail) : undefined
    const inkGestureMs = annotationCount ? await benchmarkNotebookInk(page) : undefined
    return {
      ...record,
      largestSampledJsHeapBytes: Math.max(...memory),
      annotationCount: annotationCount || undefined, annotatedImportMs, inkGestureMs,
    }
  } catch (error) {
    return { ...record, failedAt: stage, error: error instanceof Error ? error.message : String(error) }
  } finally {
    await context.close()
  }
}

let browser
let server
try {
  await build({ build: { outDir }, logLevel: 'error' })
  server = await preview({ build: { outDir }, preview: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || undefined })
  console.log(JSON.stringify({
    environment: { platform: process.platform, version: release(), cpu: cpus()[0]?.model, ramBytes: totalmem(), chromium: browser.version() },
    repetitions, interactionLimit, editorOnly, timeoutMs,
  }))
  for (const size of sizes) {
    const { source } = fixture(size)
    for (let repetition = 1; repetition <= repetitions; repetition++) {
      const sample = await benchmark(browser, server.resolvedUrls.local[0], source, size, repetition)
      console.log(JSON.stringify(sample))
      if (sample.failedAt || sample.pdfError) process.exitCode = 1
    }
  }
} finally {
  await browser?.close()
  await server?.close()
  await rm(outDir, { recursive: true, force: true })
}
