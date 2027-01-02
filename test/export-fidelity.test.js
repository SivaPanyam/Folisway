import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { getDocument, OPS, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { attachAnnotation } from '../src/anchors.ts'
import { exportArchive, importArchive } from '../src/library.ts'
import { createPdf } from '../src/pdf-export.ts'

const font = await readFile(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url))
const normalizeSpace = text => text.replace(/\s+/gu, ' ').trim()

async function inspectPdf(t, record, options) {
  const bytes = await createPdf(record, font, options)
  const task = getDocument({ data: bytes, fontExtraProperties: true, verbosity: VerbosityLevel.ERRORS })
  t.after(() => task.destroy())
  const pdf = await task.promise
  const pages = []
  for (let number = 1; number <= pdf.numPages; number++) {
    const page = await pdf.getPage(number)
    const { items } = await page.getTextContent({ disableNormalization: true })
    const operators = await page.getOperatorList()
    const embedded = items.filter(item => item.str).every(item => page.commonObjs.get(item.fontName).data.length > 0)
    const insetText = items.filter(item => item.str).every(item => item.transform[4] >= 54 && item.transform[5] >= 54)
    const paths = operators.fnArray.flatMap((operator, index) => operator === OPS.constructPath
      ? [operators.argsArray[index][0]]
      : [])
    pages.push({ text: normalizeSpace(items.map(item => item.str).join(' ')), paths, embedded, insetText })
  }
  return pages
}

test('PDF.js reads exact selectable Unicode, chapter order, equation text and table values from generated PDF', async t => {
  const row = 'Quantity  Unit cost  Total'
  const record = {
    title: 'Résumé Ελληνικά Кириллица',
    blocks: [
      { id: 'chapter-a', kind: 'heading', text: 'Chapter one' },
      { id: 'formula', kind: 'paragraph', text: 'naïve café — a² + b² = c²' },
      { id: 'chapter-b', kind: 'heading', text: 'Chapter two' },
      { id: 'table', kind: 'paragraph', text: row, tableRows: [
        { tableId: 'costs', row: 1, columnCount: 3, cells: [
          { column: 1, start: 0, end: 8, text: 'Quantity' },
          { column: 2, start: 10, end: 19, text: 'Unit cost' },
          { column: 3, start: 21, end: 26, text: 'Total' },
        ] },
      ] },
      { id: 'row', kind: 'paragraph', text: '2  3  6' },
    ],
  }
  const [page, ...otherPages] = await inspectPdf(t, record)
  assert.equal(otherPages.length, 0)
  assert.equal(page.text, normalizeSpace([record.title, ...record.blocks.map(block => block.text)].join(' ')))
  assert.equal(page.embedded, true)
  assert.deepEqual(page.paths, [])
})

test('PDF.js sees flattened highlight, underline, strike and handwriting marks and the comment appendix', async t => {
  const text = { id: 'line', kind: 'paragraph', text: 'Alpha beta gamma' }
  const record = {
    title: 'Notes',
    blocks: [text, { id: 'ink', kind: 'writing', text: 'Ink sample', strokes: [
      { tool: 'highlighter', points: [[5, 6, 0.25], [55, 65, 0.9], [95, 85, 0.45]] },
      [[50, 50]],
    ] }],
    annotations: [
      attachAnnotation({ id: 'h', kind: 'highlight' }, text, 0, 5),
      attachAnnotation({ id: 'u', kind: 'underline' }, text, 6, 10),
      attachAnnotation({ id: 's', kind: 'strikethrough' }, text, 11, 16),
      attachAnnotation({ id: 'c', kind: 'comment', text: 'Comment body.' }, text, 0, 5),
    ],
  }
  const [plain] = await inspectPdf(t, record)
  const [annotated] = await inspectPdf(t, record, { annotated: true })
  assert.equal(plain.text, 'Notes Alpha beta gamma Ink sample')
  assert.equal(annotated.text, plain.text + ' Annotations comment: Comment body.')
  assert.deepEqual(plain.paths, [OPS.stroke, OPS.stroke, OPS.fill])
  assert.deepEqual(annotated.paths, [OPS.fill, OPS.stroke, OPS.stroke, ...plain.paths])
})

test('PDF.js reads every exported line in order across page boundaries and within the output margins', async t => {
  const lines = Array.from({ length: 110 }, (_, index) => `Line ${index + 1}. Selectable text across pages.`)
  const record = {
    title: 'Page boundaries',
    blocks: [
      { id: 'first', kind: 'heading', text: 'First chapter' },
      { id: 'body-a', kind: 'paragraph', text: lines.slice(0, 55).join('\n') },
      { id: 'second', kind: 'heading', text: 'Second chapter' },
      { id: 'body-b', kind: 'paragraph', text: lines.slice(55).join('\n') },
    ],
  }
  const pages = await inspectPdf(t, record)
  assert.ok(pages.length >= 3)
  assert.ok(pages.every(page => page.insetText))
  assert.equal(pages.map(page => page.text).join(' '), [record.title, ...record.blocks.map(block => normalizeSpace(block.text))].join(' '))
})

test('v1 archive restores legacy strokes and anchors, source bytes, and Unicode outside the PDF font', async () => {
  const document = {
    id: 'legacy-notebook',
    title: 'Notebook 骨',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    blocks: [
      { id: 'paragraph', kind: 'paragraph', text: 'Alpha beta' },
      { id: 'ink', kind: 'writing', text: 'बही', strokes: [[[1, 2], [3, 4]]] },
    ],
    annotations: [{ id: 'legacy-highlight', kind: 'highlight', blockId: 'paragraph', start: 0, end: 5, quote: 'Alpha' }],
    source: {
      name: 'original.txt',
      type: 'text/plain',
      fingerprint: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      data: 'YWJj',
    },
  }
  const legacyArchive = new Blob([JSON.stringify({ format: 'folisway', version: 1, document })])
  const restored = await importArchive(legacyArchive)
  assert.equal(await restored.source.blob.text(), 'abc')
  assert.deepEqual(restored.blocks, document.blocks)
  assert.deepEqual(restored.annotations, document.annotations)
  const reexported = JSON.parse(await (await exportArchive(restored)).text())
  assert.deepEqual(reexported, { format: 'folisway', version: 1, document })
  await assert.rejects(createPdf(restored, font), /font cannot represent 骨/)
  await assert.rejects(importArchive(legacyArchive.slice(0, legacyArchive.size - 1)), /not a readable Folisway backup/)
})
