import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { PDFDocument } from 'pdf-lib'
import { createPdf } from '../src/pdf-export.ts'
import { wrapText } from '../src/text-layout.ts'

test('measured wrapping retains source offsets and does not split graphemes', () => {
  const content = 'ABC def\r\nA\u0301B'
  const lines = wrapText(content, 4, text => [...text].length)
  assert.deepEqual(lines.map(line => line.text), ['ABC ', 'def', 'A\u0301B'])
  for (const line of lines) assert.equal(content.slice(line.start, line.end), line.text)
  assert.deepEqual(wrapText('A\u0301B', 1, text => [...text].length).map(line => line.text), ['A\u0301', 'B'])
})

test('downloadable annotated PDF reopens and paginates long content', async () => {
  const font = await readFile(new URL('../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf', import.meta.url))
  const record = {
    title: 'PDF export',
    blocks: [{ id: 'a', kind: 'paragraph', text: 'Sentence for wrapping. '.repeat(400) }],
    annotations: [{ id: 'n', blockId: 'a', kind: 'comment', text: 'A comment' }],
  }
  const result = await PDFDocument.load(await createPdf(record, font, { annotated: true }))
  assert.equal(result.getTitle(), record.title)
  assert.ok(result.getPageCount() > 1)
  await assert.rejects(createPdf({ title: '骨', blocks: [] }, font), /cannot represent/)
})
