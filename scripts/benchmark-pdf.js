import assert from 'node:assert/strict'
import { cpus, release, totalmem } from 'node:os'
import { chromium } from 'playwright'
import { createServer } from 'vite'

function fixture(pageCount) {
  const stream = 'BT /F1 16 Tf 40 760 Td (Reconstructed reading) Tj 0 -24 Td (The original file is preserved.) Tj ET'
  const pages = Array.from({ length: pageCount }, (_, index) => `${index + 5} 0 R`).join(' ')
  const page = '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 3 0 R /Resources << /Font << /F1 4 0 R >> >> >>'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages}] /Count ${pageCount} >>`,
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...Array.from({ length: pageCount }, () => page),
  ]
  let pdf = '%PDF-1.7\n'
  const offsets = []
  for (const [index, body] of objects.entries()) {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  }
  const xref = pdf.length
  const entries = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  return `${pdf}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
}

const server = await createServer({ server: { host: '127.0.0.1', port: 4382, strictPort: true } })
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || undefined })
  console.log(`${cpus()[0]?.model} · ${cpus().length} logical CPUs · ${(totalmem() / 1024 ** 3).toFixed(1)} GiB · ${process.platform} ${release()} · Chromium ${browser.version()}`)
  const page = await browser.newPage()
  const origin = server.resolvedUrls.local[0]
  await page.goto(origin)
  const sizes = [1, 10, 100, 500, 1000]
  const results = await page.evaluate(async ({ pdfModule, inputs }) => {
    const { readPdf } = await import(pdfModule)
    const results = []
    for (const [pages, payload] of inputs) {
      const file = new File([payload], 'benchmark.pdf', { type: 'application/pdf' })
      const started = performance.now()
      let firstPage
      const result = await readPdf(file, {
        onProgress(done) {
          if (done === 1) firstPage = performance.now() - started
        },
      })
      results.push({
        pages, bytes: file.size, reconstructed: result.blocks.length,
        firstPageMs: Math.round(firstPage), totalMs: Math.round(performance.now() - started),
      })
    }
    return results
  }, { pdfModule: new URL('src/pdf.ts', origin).href, inputs: sizes.map(size => [size, fixture(size)]) })
  for (const result of results) assert.equal(result.pages, result.reconstructed)
  console.table(results.slice(1))
} finally {
  await browser?.close()
  await server.close()
}
