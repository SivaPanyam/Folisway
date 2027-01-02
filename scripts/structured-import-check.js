import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { resolve } from 'node:path'
import { strToU8, zipSync } from 'fflate'
import { chromium } from 'playwright'

const files = new Map([
  ['/import.js', await readFile(resolve('src/structured-import.ts'), 'utf8').then(text => stripTypeScriptTypes(text).replace("from 'fflate'", "from '/zip.js'"))],
  ['/zip.js', await readFile(resolve('node_modules/fflate/esm/browser.js'), 'utf8')],
])
const archive = entries => Array.from(zipSync(Object.fromEntries(
  Object.entries(entries).map(([name, text]) => [name, strToU8(text)]),
)))
const payloads = [
  ['example.html', '<h1>Warm pages</h1><p>Read <b>locally</b><img src="https://private.example/a"></p><script>throw 1</script><iframe src="https://private.example/b"></iframe>'],
  ['example.epub', archive({
    mimetype: 'application/epub+zip',
    'META-INF/container.xml': '<container><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>',
    'OPS/book.opf': '<package><manifest><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>',
    'OPS/a.xhtml': '<h1>Second chapter</h1>',
    'OPS/b.xhtml': '<h1>First chapter</h1>',
  })],
  ['example.docx', archive({
    'word/document.xml': '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Word heading</w:t></w:r></w:p><w:p><w:r><w:t>Editable text</w:t></w:r></w:p></w:body></w:document>',
  })],
]
const browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM_EXECUTABLE })
try {
  const page = await browser.newPage()
  const external = []
  const site = 'http://localhost:3022'
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin !== site) {
      external.push(url.hostname)
      return route.abort()
    }
    const script = files.get(url.pathname)
    return route.fulfill({ contentType: script ? 'text/javascript' : 'text/html', body: script ?? '<title>Import check</title>' })
  })
  await page.goto(site)
  const result = await page.evaluate(async payloads => {
    const { readStructuredDocument } = await import('/import.js')
    const imported = []
    for (const [name, data] of payloads) {
      const file = new File([typeof data === 'string' ? data : Uint8Array.from(data)], name)
      const { blocks } = await readStructuredDocument(file)
      imported.push(blocks.map(({ kind, text }) => [kind, text]))
    }
    return imported
  }, payloads)
  assert.deepEqual(result, [
    [['heading', 'Warm pages'], ['paragraph', 'Read locally']],
    [['heading', 'First chapter'], ['heading', 'Second chapter']],
    [['heading', 'Word heading'], ['paragraph', 'Editable text']],
  ])
  assert.deepEqual(external, [])
  console.log('Chromium verified inert HTML, EPUB spine order, and DOCX headings and paragraphs.')
} finally {
  await browser.close()
}
