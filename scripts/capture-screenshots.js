import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { chromium } from 'playwright'
import { preview } from 'vite'

const output = resolve(process.argv[2] ?? 'docs/screenshots')
await mkdir(output, { recursive: true })
const app = await preview({ preview: { host: '127.0.0.1', port: 4391 } })
let browser
try {
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM })
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', reducedMotion: 'reduce' })
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  const button = name => page.getByRole('button', { name, exact: true })
  const heading = name => page.getByRole('heading', { name, exact: true }).first()
  const settings = page.locator('.reader-settings')
  const capture = async name => {
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: resolve(output, name + '.jpg'), type: 'jpeg', quality: 88, animations: 'disabled', caret: 'hide' })
    console.log('Captured ' + name)
  }
  const openSettings = async () => {
    await settings.waitFor()
    if (await settings.getAttribute('open') === null) await settings.locator('summary').click()
  }
  const collapseSettings = async () => {
    if (await settings.getAttribute('open') !== null) await settings.locator('summary').click()
  }
  const library = async () => {
    await button('Library').click()
    await heading('Your library').waitFor()
  }

  await page.goto(app.resolvedUrls.local[0])
  await heading('Your library').waitFor()
  let release
  const hold = new Promise(resolve => { release = resolve })
  await context.route('**/assets/structured-import-*.js', async route => {
    await hold
    await route.continue()
  })
  const names = ['A walk through the cedars', 'Field notes from the coast', 'The shape of quiet places']
  const paragraphs = [
    'The path began where the grass grew tall enough to hide the stones. By the first bend the trees had absorbed the noise from the road, and the sound of the morning was suddenly close.',
    'A thin line of water crossed the trail. It caught the light in fragments, carrying leaves downhill in a procession so slow that it seemed possible to remember each one.',
    'We stopped at a clearing and made a small record of what we could see. The youngest trees leaned toward the open sky, while the cedars held their dark green shapes around the edge.',
    'There was no hurry in the air. We sat on a fallen branch for a while and listened until each call had its own place in the woods.',
  ]
  const markdown = '# Into the trees\n\n' + Array.from({ length: 7 }, (_, i) =>
    (i ? '## ' + ['At the bend', 'Low water', 'A clearing', 'The field edge', 'The evening path', 'Home again'][i - 1] + '\n\n' : '') +
    paragraphs.join('\n\n')).join('\n\n')
  await page.locator('#import-files').setInputFiles(names.map(name => ({
    name: name + '.md', mimeType: 'text/markdown', buffer: Buffer.from(markdown + '\n\n' + name),
  })))
  try {
    await page.locator('#status').filter({ hasText: 'Importing' }).waitFor()
    await capture('02-import-workspace')
  } finally {
    release()
  }
  await heading(names[2]).waitFor()
  await library()
  await capture('01-library')
  await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: names[0], exact: true }).click()
  await heading(names[0]).waitFor()
  await collapseSettings()
  await capture('03-reader')
  await openSettings()
  await page.getByLabel('Reading layout').selectOption('spread')
  await page.waitForFunction(() => document.querySelectorAll('.reading-deck .reading-sheet:not([hidden])').length === 2)
  await collapseSettings()
  await capture('04-two-page-spread')
  await openSettings()
  await page.getByLabel('Reading layout').selectOption('continuous')
  await collapseSettings()
  const passage = page.locator('.paper .block p').first()
  const passageBlock = passage.locator('..')
  const selectPassage = () => passage.evaluate(node => {
    const range = document.createRange()
    range.selectNodeContents(node)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await passageBlock.getByText('Selection tools', { exact: true }).click()
  await passageBlock.getByRole('button', { name: 'Copy selection', exact: true }).waitFor()
  await selectPassage()
  await capture('07-text-selection-toolbar')
  await selectPassage()
  await passageBlock.getByRole('button', { name: 'Highlight selection', exact: true }).evaluate(node => node.click())
  await page.locator('mark').first().waitFor()
  await page.getByText('Annotations (1)', { exact: true }).click()
  await capture('10-annotation-index')
  await openSettings()
  await button('Theme Studio').click()
  await page.getByRole('dialog', { name: 'Theme Studio' }).waitFor()
  await capture('09-theme-studio')
  await page.getByRole('dialog', { name: 'Theme Studio' }).getByRole('button', { name: 'Close', exact: true }).click()
  await collapseSettings()
  await button('Edit').click()
  await page.locator('textarea').first().waitFor()
  await capture('08-document-editor')
  await button('Read').click()
  await button('Edit').waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => scrollTo(0, 0))
  await capture('12-mobile-reader')
  await page.setViewportSize({ width: 1440, height: 1000 })
  await library()
  await button('Library settings').click()
  await page.getByRole('dialog', { name: 'Library settings' }).waitFor()
  await capture('11-settings')
  await page.getByRole('dialog', { name: 'Library settings' }).getByRole('button', { name: 'Close', exact: true }).click()
  await button('New notebook').click()
  await openSettings()
  await settings.locator('select:has(option[value="grid"])').selectOption('grid')
  await button('Add writing space').click()
  await page.getByRole('textbox', { name: 'Writing space' }).fill('A quiet spot, three things to notice: wind, cedar, light.')
  await collapseSettings()
  const surface = page.getByRole('img', { name: 'Handwriting in this writing space' })
  await surface.scrollIntoViewIfNeeded()
  const bounds = await surface.boundingBox()
  assert.ok(bounds)
  for (const trail of [[[.14,.68],[.29,.37],[.35,.56],[.47,.18],[.58,.58],[.72,.29],[.83,.65]], [[.12,.74],[.27,.72],[.42,.76],[.59,.70],[.79,.73],[.89,.70]]]) {
    const [first, ...rest] = trail
    await page.mouse.move(bounds.x + first[0] * bounds.width, bounds.y + first[1] * bounds.height)
    await page.mouse.down()
    for (const [x,y] of rest) await page.mouse.move(bounds.x + x * bounds.width, bounds.y + y * bounds.height, { steps: 4 })
    await page.mouse.up()
  }
  await page.locator('.drawing path').first().waitFor()
  await page.locator('.drawing').scrollIntoViewIfNeeded()
  await capture('06-drawing-tools')
  await button('Read').click()
  await button('Edit').waitFor()
  await page.evaluate(() => scrollTo(0, 0))
  await capture('05-notebook')
  await page.setViewportSize({ width: 768, height: 1024 })
  await capture('13-tablet-notebook')
} finally {
  await browser?.close()
  await new Promise((resolve, reject) => {
    app.httpServer.close(error => error ? reject(error) : resolve())
    app.httpServer.closeAllConnections()
  })
}
