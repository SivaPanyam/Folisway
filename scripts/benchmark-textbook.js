import assert from 'node:assert/strict'
import { cpus, release, totalmem } from 'node:os'
import { chromium } from 'playwright'
import { createServer } from 'vite'

import { fixture } from './textbook-fixture.js'

function matchedItems(expected, actual) {
  const available = new Map()
  for (const item of actual) available.set(item, (available.get(item) ?? 0) + 1)
  let hits = 0
  for (const item of expected) {
    const count = available.get(item) ?? 0
    if (count > 0) {
      available.set(item, count - 1)
      hits += 1
    }
  }
  return hits
}

function evaluateText(truth, pages) {
  const scores = {
    wordTotal: 0, wordHits: 0, charTotal: 0, charHits: 0,
    markerTotal: 0, markerHits: 0, pairTotal: 0, pairHits: 0,
    columnPairTotal: 0, columnPairHits: 0, orderedPages: 0,
    headingTotal: 0, headingsFound: 0, headingHits: 0, levelOneHits: 0,
    tableRowTotal: 0, tableRowsFound: 0, tableCellTotal: 0, tableCellHits: 0,
    marginTotal: 0, marginHits: 0, falseFallbacks: 0,
    regions: Object.fromEntries(['scan', 'image', 'diagram', 'table'].map(region => [region, { total: 0, fallback: 0 }])),
    orderByLayout: {},
  }
  const words = (text) => text.toLowerCase().match(/[a-z0-9]+/gu) ?? []
  const characters = (text) => [...text.replace(/\s+/gu, '')]
  for (const [index, known] of truth.entries()) {
    const blocks = pages[index]
    const received = blocks.filter(({ kind }) => kind !== 'fallback').map(({ text }) => text).join(' ')
    const expected = known.text.join(' ')
    const expectedWords = words(expected)
    const expectedChars = characters(expected)
    scores.wordTotal += expectedWords.length
    scores.wordHits += matchedItems(expectedWords, words(received))
    scores.charTotal += expectedChars.length
    scores.charHits += matchedItems(expectedChars, characters(received))
    const recovered = received.match(/\bp\d{4}(?:[ab]\d{2}|t\d[abc]|[ien]\d{2}|h)\b/gu) ?? []
    const positions = new Map(recovered.map((marker, markerIndex) => [marker, markerIndex]))
    scores.markerTotal += known.markers.length
    scores.markerHits += matchedItems(known.markers, recovered)
    if (known.markers.length) {
      const layout = `${known.doubleColumn ? 'double' : 'single'}-${known.region}`
      const counts = scores.orderByLayout[layout] ??= { total: 0, exact: 0 }
      const exact = known.markers.join(' ') === recovered.join(' ')
      counts.total += 1
      counts.exact += Number(exact)
      scores.orderedPages += Number(exact)
    }
    for (const [markerIndex, marker] of known.markers.slice(1).entries()) {
      const first = positions.get(known.markers[markerIndex])
      const second = positions.get(marker)
      const correctlyOrdered = first !== undefined && second !== undefined && first < second
      scores.pairTotal += 1
      if (correctlyOrdered) scores.pairHits += 1
      if (known.doubleColumn && /[ab]\d{2}$/u.test(marker) && /[ab]\d{2}$/u.test(known.markers[markerIndex])) {
        scores.columnPairTotal += 1
        if (correctlyOrdered) scores.columnPairHits += 1
      }
    }
    const fallback = blocks.some(({ kind }) => kind === 'fallback')
    if (known.region === 'none') scores.falseFallbacks += Number(fallback)
    else {
      scores.regions[known.region].total += 1
      scores.regions[known.region].fallback += Number(fallback)
    }
    if (known.region !== 'scan') {
      const headings = blocks.filter(({ kind }) => kind === 'heading')
      scores.headingTotal += 1
      scores.headingsFound += headings.length
      scores.headingHits += Number(headings.some(({ text }) => text === known.text[1]))
      scores.levelOneHits += Number(headings.some(({ text, headingLevel }) => text === known.text[1] && headingLevel === 1))
      scores.marginTotal += 2
      scores.marginHits += Number(blocks.some(({ text, repeatedMargin }) => text === 'RIDGE FIELD MANUAL' && repeatedMargin?.kind === 'header'))
      scores.marginHits += Number(blocks.some(({ text, repeatedMargin }) => text === `Page ${index + 1} of 1000` && repeatedMargin?.kind === 'footer'))
    }
    const tableRows = blocks.flatMap(({ tableRows }) => tableRows ?? [])
    scores.tableRowsFound += tableRows.length
    if (known.region === 'table') {
      const expectedCells = known.markers.filter((marker) => /t\d[abc]$/u.test(marker))
      const recoveredCells = tableRows.flatMap(({ cells }) => cells.map(({ text }) => text.split(' ')[0]))
      scores.tableRowTotal += expectedCells.length / 3
      scores.tableCellTotal += expectedCells.length
      scores.tableCellHits += matchedItems(expectedCells, recoveredCells)
    }
  }
  return scores
}

const sizes = process.argv.length === 2 ? [50, 100, 250, 500, 1000] : process.argv.slice(2).map(Number)
assert.ok(sizes.every((value) => Number.isSafeInteger(value) && value > 0 && value <= 1000), 'Pass page counts from 1 to 1,000.')
const server = await createServer({
  configFile: false,
  appType: 'custom',
  server: { host: '127.0.0.1', port: 4383, strictPort: true, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || undefined })
  console.log(`${cpus()[0]?.model} · ${cpus().length} logical CPUs · ${(totalmem() / 1024 ** 3).toFixed(1)} GiB · ${process.platform} ${release()} · Chromium ${browser.version()}`)
  const page = await browser.newPage()
  const origin = server.resolvedUrls.local[0]
  const runner = new URL('__textbook-benchmark', origin).href
  await page.route(runner, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Textbook benchmark</title>' }))
  await page.goto(runner)
  const pdfModule = new URL('src/pdf.ts', origin).href
  for (const [run, size] of [10, ...sizes].entries()) {
    const { source, truth } = fixture(size)
    const result = await page.evaluate(async ({ pdfModule, encoded, size }) => {
      const { readPdf } = await import(pdfModule)
      const file = new File([Uint8Array.fromBase64(encoded)], 'synthetic-textbook.pdf', { type: 'application/pdf' })
      let firstPage
      const started = performance.now()
      const result = await readPdf(file, { onProgress: (done) => { if (done === 1) firstPage = performance.now() } })
      const elapsed = Math.round(performance.now() - started)
      const pages = Array.from({ length: size }, () => [])
      for (const { page, kind, text, repeatedMargin, headingLevel, tableRows } of result.blocks) {
        pages[page - 1].push({ kind, text, repeatedMargin, headingLevel, tableRows })
      }
      return { pageCount: result.pages, pageMetadata: result.pageProperties.length, pages, elapsed, firstPage: Math.round(firstPage - started) }
    }, { pdfModule, encoded: source.toString('base64'), size })
    assert.equal(result.pageCount, size)
    assert.equal(result.pageMetadata, size)
    assert.ok(Number.isFinite(result.firstPage))
    if (run === 0) continue
    const scores = evaluateText(truth, result.pages)
    console.log(JSON.stringify({ pages: size, bytes: source.length, firstPageMs: result.firstPage, totalMs: result.elapsed, ...scores }))
  }
} finally {
  await browser?.close()
  await server.close()
}
