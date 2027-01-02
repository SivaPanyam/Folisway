import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { deflateSync } from 'node:zlib'
import { PDFDocument, StandardFonts, degrees, rgb } from 'pdf-lib'
import { chromium } from 'playwright'
import { createServer } from 'vite'

const document = await PDFDocument.create({ updateMetadata: false })
document.setCreationDate(new Date('2027-01-01T00:00:00Z'))
document.setModificationDate(new Date('2027-01-01T00:00:00Z'))
const regular = await document.embedFont(StandardFonts.TimesRoman)
const bold = await document.embedFont(StandardFonts.TimesRomanBold)
const truth = []

function fixture(label, compose, visual = false) {
  const page = document.addPage([612, 792])
  const groups = []
  const headings = []
  const cells = []
  const rows = []
  const emit = (text, x, y, size, angle = 0, typeface = regular) => {
    page.drawText(text, { x, y, size, font: typeface, rotate: degrees(angle) })
  }
  function group(lines, x, y, { size = 11, spacing = 14, level, angle } = {}) {
    groups.push(lines.join(' '))
    if (level) headings.push({ text: lines.join(' '), level })
    lines.forEach((line, i) => emit(line, x, y - i * spacing, size, angle, level ? bold : regular))
  }
  compose({ page, group, cells, rows })
  truth.push({ label, groups, headings, cells, rows, visual })
}

fixture('Uneven three-column research paper', ({ group }) => {
  group(['Distributed water sampling'], 48, 746, { size: 21, level: 1 })
  group(['Field protocol'], 46, 695, { size: 15, level: 2 })
  group(['Copper vessels were rinsed.', 'Instrument drift was logged.'], 46, 666)
  group(['Creek locations were marked.', 'Samples followed a fixed route.'], 46, 603)
  group(['Midday measurements showed', 'minor changes after the storm.'], 229, 692)
  group(['Sediment was stored in glass.', 'Later readings confirmed this.'], 229, 580)
  group(['Western sites remained cool.', 'Conductivity continued rising.'], 419, 686)
  group(['Results appear in the appendix.', 'Readings were checked twice.'], 419, 607)
  group(['1. All times use local civil time.'], 46, 66, { size: 8 })
})

fixture('Spanning results band between column pairs', ({ group }) => {
  group(['Soil water retention study'], 50, 743, { size: 21, level: 1 })
  group(['Eastern plots include crushed slate.', 'Rainfall was measured every hour.'], 48, 688)
  group(['Western plots contain finer sand.', 'Drying took several days.'], 330, 687)
  group(['Observed response across the full study interval'], 48, 588, { size: 15, level: 2 })
  group(['The first series retained moisture.', 'Its response varied with depth.'], 48, 531)
  group(['The second series drained faster.', 'The largest change was near dusk.'], 330, 531)
  group(['1. Refer to the chamber calibration log.'], 50, 64, { size: 8 })
})

fixture('Merged-cell grid with nested list and inline mathematics', ({ page, group, cells, rows }) => {
  group(['Pressure chamber reference'], 50, 745, { size: 21, level: 1 })
  group(['A. Secure the chamber lid.', '1. Turn the outer locking ring.', 'a. Check the safety indicator.'], 50, 700)
  group(['B. Track the curve f(x) = x^2 + 3x.'], 50, 636)
  group(['Table 1. Chamber readings.'], 50, 570, { size: 11 })
  for (const y of [550, 528, 506, 484, 462, 440]) {
    page.drawLine({ start: { x: 50, y }, end: { x: 520, y }, thickness: 0.5 })
  }
  for (const [x, top] of [[50, 550], [220, 528], [370, 528], [520, 550]]) {
    page.drawLine({ start: { x, y: top }, end: { x, y: 440 }, thickness: 0.5 })
  }
  group(['Cold run observations'], 53, 535)
  cells.push('Cold run observations')
  rows.push(['Cold run observations'])
  const grid = [
    ['Valve', 'Pressure', 'Humidity'], ['Open', '34 kPa', '62 percent'],
    ['Closed', '38 kPa', '64 percent'], ['Vented', '23 kPa', '70 percent'],
  ]
  grid.forEach((row, index) => {
    row.forEach((text, column) => { group([text], [53, 223, 373][column], 512 - index * 22); cells.push(text) })
    rows.push(row)
  })
}, true)

fixture('Rotated annotation and rotated page', ({ page, group }) => {
  page.setRotation(degrees(90))
  group(['Sediment transport'], 80, 724, { size: 21, level: 1 })
  group(['Granite fragments settle first.', 'Fine silt remains suspended.'], 80, 675)
  group(['North gauge label'], 350, 470, { angle: 90 })
})

const rgbBytes = Buffer.alloc(1024 * 768 * 3)
for (let y = 0; y < 768; y++) {
  for (let x = 0; x < 1024; x++) {
    const index = (y * 1024 + x) * 3
    rgbBytes[index] = (x ^ y) % 256
    rgbBytes[index + 1] = (x * 3 + y * 5) % 256
    rgbBytes[index + 2] = 110
  }
}
const raster = document.context.register(document.context.stream(deflateSync(rgbBytes), {
  Filter: 'FlateDecode', Type: 'XObject', Subtype: 'Image', Width: 1024, Height: 768,
  BitsPerComponent: 8, ColorSpace: 'DeviceRGB',
}))
function drawRaster(page, dimensions) {
  const resource = page.node.newXObject('HeldOut', raster)
  const commands = 'q ' + dimensions.join(' ') + ' cm ' + resource + ' Do Q'
  page.node.addContentStream(document.context.register(document.context.stream(commands)))
}
fixture('High-resolution figure with caption and digital text', ({ page, group }) => {
  group(['Bedrock exposure survey'], 46, 741, { size: 21, level: 1 })
  group(['The image shows a synthetic pattern.', 'Its cells are unrelated to field data.'], 46, 695)
  drawRaster(page, [500, 0, 0, 375, 46, 270])
  page.drawRectangle({ x: 46, y: 270, width: 500, height: 375, borderColor: rgb(0, 0, 0), borderWidth: 1 })
  group(['Figure 1. Test raster at 1024 by 768 pixels.'], 46, 250, { size: 10 })
}, true)
fixture('Image-only scan surrogate', ({ page }) => drawRaster(page, [560, 0, 0, 720, 26, 36]), true)

const source = Buffer.from(await document.save({ useObjectStreams: false, addDefaultPage: false }))
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sourceDigest = digest(source)
const normalize = (text) => text.normalize('NFC').trim().replace(/\s+/gu, ' ')
const words = (text) => normalize(text).toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? []
const chars = (text) => Array.from(normalize(text).replace(/\s/gu, ''))
const counts = (items) => Map.groupBy(items, (item) => item)
function overlap(expected, actual) {
  const available = counts(actual)
  const reference = counts(expected)
  let hits = 0
  let surplusDuplicates = 0
  for (const [value, matches] of available) {
    const wanted = reference.get(value)?.length ?? 0
    hits += Math.min(wanted, matches.length)
    if (wanted) surplusDuplicates += Math.max(0, matches.length - wanted)
  }
  return { hits, expected: expected.length, actual: actual.length, missing: expected.length - hits, surplusDuplicates }
}

const server = await createServer({ appType: 'custom', server: { host: '127.0.0.1', port: 0, watch: null, hmr: false } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || undefined })
  const page = await browser.newPage()
  const origin = server.resolvedUrls.local[0]
  const runner = new URL('__held_out_evaluation', origin).href
  await page.route(runner, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Held-out reconstruction</title>' }))
  await page.goto(runner)
  const output = await page.evaluate(async ({ encoded, moduleUrl }) => {
    const { readPdf } = await import(moduleUrl)
    const file = new File([Uint8Array.fromBase64(encoded)], 'held-out-layouts.pdf', { type: 'application/pdf' })
    const result = await readPdf(file)
    return { ...result, sourceAfter: new Uint8Array(await file.arrayBuffer()).toBase64() }
  }, { encoded: source.toString('base64'), moduleUrl: new URL('src/pdf.ts', origin).href })
  assert.equal(output.pages, truth.length)
  assert.equal(output.pageProperties.length, truth.length)
  const sourceUnchanged = digest(Buffer.from(output.sourceAfter, 'base64')) === sourceDigest
  assert.ok(sourceUnchanged)
  console.log(JSON.stringify({ chromium: browser.version(), sourceBytes: source.length, sourceUnchanged }))
  for (const [index, known] of truth.entries()) {
    const all = output.blocks.filter(({ page }) => page === index + 1)
    const blocks = all.filter(({ kind }) => kind !== 'fallback')
    const actual = blocks.map(({ text }) => normalize(text))
    const groups = known.groups.map(normalize)
    const received = actual.join(' ')
    const expected = groups.join(' ')
    const locations = groups.map((text) => received.indexOf(text))
    const ordered = locations.slice(1).filter((position, i) => locations[i] >= 0 && position > locations[i]).length
    const foundHeadings = blocks.filter(({ kind }) => kind === 'heading')
    const tableRows = blocks.flatMap(({ tableRows }) => tableRows ?? [])
    console.log(JSON.stringify({
      case: known.label,
      characters: overlap(chars(expected), chars(received)),
      words: overlap(words(expected), words(received)),
      readingOrderPairs: { hits: ordered, expected: Math.max(0, locations.length - 1) },
      blockBoundaries: overlap(groups, actual),
      headings: overlap(known.headings.map(({ text, level }) => JSON.stringify([text, level])),
        foundHeadings.map(({ text, headingLevel }) => JSON.stringify([text, headingLevel]))),
      tableRows: overlap(known.rows.map((row) => JSON.stringify(row)),
        tableRows.map(({ cells }) => JSON.stringify(cells.map(({ text }) => normalize(text))))),
      tableCells: overlap(known.cells, tableRows.flatMap(({ cells }) => cells.map(({ text }) => normalize(text)))),
      visualFallbackExpected: known.visual,
      visualFallbackReceived: all.some(({ kind }) => kind === 'fallback'),
      blocksWithSource: blocks.filter(({ source }) => source?.runs.length > 0).length,
      textBlocks: blocks.length,
    }))
  }
} finally {
  await browser?.close()
  await server.close()
}
