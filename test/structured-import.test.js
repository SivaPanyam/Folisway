import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMarkdown, readStructuredDocument } from '../src/structured-import.js'

test('Markdown recognizes headings without treating fenced text as structure', () => {
  const markdown = '# À bientôt #\r\n\r\nA *visible* line.\r\n\r\nSecond heading\r\n---\r\n\r\n~~~js\r\n# source\r\n\r\n~~~\r\n\r\n## C#'
  assert.deepEqual(parseMarkdown(markdown).map(({ text, kind }) => [kind, text]), [
    ['heading', 'À bientôt'],
    ['paragraph', 'A *visible* line.'],
    ['heading', 'Second heading'],
    ['paragraph', '# source\n'],
    ['heading', 'C#'],
  ])
})

test('structured import reports empty Markdown with an original-file fallback', async () => {
  const { blocks } = await readStructuredDocument(new File(['\n'], 'Empty.MD'))
  assert.equal(blocks.length, 1)
  assert.equal(blocks[0].kind, 'fallback')
})
