import { chromium } from 'playwright'
import { createServer } from 'vite'

const reference = [
  ['English', 'Morning light falls across the reading room.'],
  ['Telugu', 'ఈ ఉదయం గ్రంథాలయంలో కొత్త పుస్తకాన్ని చదివాను.'],
  ['Hindi', 'आज मैंने पुस्तकालय में एक नई किताब पढ़ी।'],
  ['Kannada', 'ಇಂದು ನಾನು ಗ್ರಂಥಾಲಯದಲ್ಲಿ ಹೊಸ ಪುಸ್ತಕವನ್ನು ಓದಿದೆ.'],
  ['Bidirectional', 'Reading notes: שלום עולם — مرحبًا بالعالم.'],
]
const server = await createServer({
  configFile: false, appType: 'custom',
  server: { host: '127.0.0.1', port: 4389, strictPort: true, watch: null, hmr: false },
})
let browser
try {
  await server.listen()
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || process.env.FOLISWAY_CHROMIUM_EXECUTABLE })
  const page = await browser.newPage()
  const origin = server.resolvedUrls.local[0]
  const runner = new URL('__unicode-evaluation', origin).href
  await page.route(runner, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Unicode reconstruction evaluation</title>' }))
  await page.goto(runner)
  for (const [language, text] of reference) {
    await page.evaluate(text => {
      const paragraph = document.createElement('p')
      paragraph.style.font = '22px "Nirmala UI", "Segoe UI", Arial, sans-serif'
      paragraph.textContent = text
      document.body.replaceChildren(paragraph)
    }, text)
    const pdf = await page.pdf({ format: 'A4' })
    const result = await page.evaluate(async encoded => {
      const { readPdf } = await import('/src/pdf.ts')
      const bytes = Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
      const file = new File([bytes], 'unicode-probe.pdf', { type: 'application/pdf' })
      const { blocks } = await readPdf(file)
      return {
        text: blocks.filter(block => block.kind !== 'fallback').map(block => block.text).join(' '),
        fallback: blocks.some(block => block.kind === 'fallback'),
      }
    }, pdf.toString('base64'))
    const normalize = value => value.normalize('NFC').replace(/\s+/gu, ' ').trim()
    const expected = [...normalize(text)].filter(character => character !== ' ')
    const seen = new Map()
    for (const character of normalize(result.text).replaceAll(' ', '')) seen.set(character, (seen.get(character) ?? 0) + 1)
    let recovered = 0
    for (const character of expected) {
      const count = seen.get(character) ?? 0
      if (count > 0) { recovered++; seen.set(character, count - 1) }
    }
    console.log(JSON.stringify({ language, expected: expected.length, recovered, exactOrder: normalize(result.text) === normalize(text), ...result }))
  }
} finally {
  await browser?.close()
  await server.close()
}
