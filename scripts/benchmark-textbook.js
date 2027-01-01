import assert from 'node:assert/strict'
import { cpus, release, totalmem } from 'node:os'
import { deflateSync } from 'node:zlib'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const bodySentences = [
  'Record slope, soil depth, and local vegetation.',
  'Use the reference line before placing each marker.',
  'Compare water levels at the upstream station.',
  'Adjust field observations for the surface angle.',
  'Repeat the measurement before moving the tape.',
  'The sampling grid follows existing boundary lines.',
]

function pdfStream(content, dictionary = '') {
  const compressed = deflateSync(content)
  return Buffer.concat([
    Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode ${dictionary} >>\nstream\n`),
    compressed,
    Buffer.from('\nendstream'),
  ])
}

function raster() {
  return Buffer.from(Array.from({ length: 160 * 120 }, (_, index) => {
    const x = index % 160
    const y = Math.floor(index / 160)
    if (x < 8 || x > 151 || y < 8 || y > 111) return 250
    return ((x * 3 + y * 5) % 37) < 8 ? 44 : 123 + Math.floor(y * 0.75)
  }))
}

function composePage(page) {
  const id = `p${String(page).padStart(4, '0')}`
  const commands = []
  const text = []
  const markers = []
  const emit = (x, y, size, value, font = 'F1') => {
    commands.push(`BT /${font} ${size} Tf ${x} ${y} Td (${value.replace(/[\\()]/gu, '\\$&')}) Tj ET`)
    text.push(value)
    if (value.startsWith(id)) markers.push(value.split(' ')[0])
  }
  if (page % 17 === 0) {
    return { content: 'q 492 0 0 650 60 71 cm /Im1 Do Q', region: 'scan', text, markers }
  }
  emit(44, 762, 8, 'RIDGE FIELD MANUAL')
  emit(43, 723, 15, `${id}h Survey practice for ridges, basins, and waterways`, 'F2')
  const doubleColumn = page % 3 !== 0
  for (const [columnIndex, column] of (doubleColumn ? ['a', 'b'] : ['a']).entries()) {
    const x = columnIndex === 0 ? 44 : 324
    for (let line = 0; line < (doubleColumn ? 30 : 32); line += 1) {
      const sentence = bodySentences[(page + line + columnIndex) % bodySentences.length]
      const additional = doubleColumn ? '' : ` ${bodySentences[(page + line + 2) % bodySentences.length]}`
      emit(x, 688 - line * 15, doubleColumn ? 9 : 10, `${id}${column}${String(line + 1).padStart(2, '0')} ${sentence}${additional}`)
    }
  }
  let region = 'none'
  switch (page % 5) {
    case 0:
      region = 'table'
      for (const y of [182, 163, 144, 125, 106, 87]) commands.push(`0.5 w 44 ${y} m 568 ${y} l S`)
      for (const x of [44, 218, 393, 568]) commands.push(`0.5 w ${x} 87 m ${x} 182 l S`)
      for (let row = 0; row < 5; row += 1) {
        const y = 169 - row * 19
        emit(49, y, 9, `${id}t${row}a ${row ? 'Upper ridge ' + row : 'Station'}`)
        emit(223, y, 9, `${id}t${row}b ${row ? 40 + row * 7 : 'Elevation'}`)
        emit(398, y, 9, `${id}t${row}c ${row ? 12 + row * 3 : 'Samples'}`)
      }
      break
    case 1:
      region = 'image'
      commands.push('q 250 0 0 107 168 82 cm /Im1 Do Q')
      emit(164, 69, 8, `${id}i01 Figure. Simulated exposure survey.`)
      break
    case 2:
      region = 'diagram'
      commands.push('1 w 66 110 m 140 178 l 209 142 l 282 167 l 400 110 l S', '0.5 w 65 106 m 420 106 l S')
      emit(73, 90, 10, `${id}e01 y = x`)
      emit(141, 94, 7, '2')
      emit(149, 90, 10, '+ 2x + 1')
      break
    default:
      emit(46, 154, 8, `${id}n01 Field check. Verify the reference station before collecting samples.`)
  }
  emit(262, 27, 8, `Page ${page} of 1000`)
  return { content: commands.join('\n'), region, doubleColumn, text, markers }
}

function fixture(pageCount) {
  const pages = Array.from({ length: pageCount }, (_, index) => composePage(index + 1))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${6 + index * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    pdfStream(raster(), '/Type /XObject /Subtype /Image /Width 160 /Height 120 /ColorSpace /DeviceGray /BitsPerComponent 8'),
  ]
  for (const [index, page] of pages.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${7 + index * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 5 0 R >> >> >>`)
    objects.push(pdfStream(Buffer.from(page.content)))
  }
  const chunks = [Buffer.from('%PDF-1.7\n')]
  let length = chunks[0].length
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(length)
    const entry = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')])
    chunks.push(entry)
    length += entry.length
  }
  const entries = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`))
  return {
    source: Buffer.concat(chunks),
    truth: pages.map(({ content, ...page }) => page),
  }
}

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
  const pdfModule = new URL('src/pdf.js', origin).href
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
