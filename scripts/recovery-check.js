import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright'

const origin = 'http://127.0.0.1:4387'
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '4387', '--strictPort'])
let browser
try {
  await Promise.race([once(server.stdout, 'data'), once(server, 'exit').then(() => { throw new Error('Recovery preview did not start') })])
  browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM || process.env.FOLISWAY_CHROMIUM_EXECUTABLE })
  const context = await browser.newContext()
  context.setDefaultTimeout(8000)
  async function openNotebook() {
    const page = await context.newPage()
    await page.goto(origin)
    await page.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'Untitled notebook', exact: true }).click()
    return page
  }
  async function blockScheduledSaves(page) {
    await page.evaluate(() => {
      document.addEventListener('visibilitychange', event => event.stopImmediatePropagation(), { capture: true })
      const schedule = window.setTimeout
      window.setTimeout = (callback, delay, ...args) => [350, 2000].includes(delay) ? 0 : schedule(callback, delay, ...args)
    })
  }
  async function journalEntries(page) {
    return page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('folisway.recovery.v1:')))
  }
  const first = await context.newPage()
  await first.goto(origin)
  await first.getByRole('button', { name: 'New notebook' }).click()
  const firstEditor = first.getByRole('textbox', { name: 'Edit paragraph' })
  await firstEditor.waitFor()
  await blockScheduledSaves(first)
  await firstEditor.fill('Draft before normal autosave')
  assert.equal((await journalEntries(first)).length, 1)
  await first.close({ runBeforeUnload: false })

  const recovered = await openNotebook()
  await recovered.getByRole('button', { name: 'Recover unsaved edits' }).click()
  const editor = recovered.getByRole('textbox', { name: 'Edit paragraph' })
  await editor.waitFor()
  assert.equal(await editor.inputValue(), 'Draft before normal autosave')
  assert.equal((await journalEntries(recovered)).length, 0)
  await recovered.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      const transaction = original.apply(this, args)
      if (args[1] === 'readwrite') {
        IDBDatabase.prototype.transaction = original
        queueMicrotask(() => transaction.abort())
      }
      return transaction
    }
  })
  await editor.fill('Draft after transaction abort')
  await recovered.getByText(/Save failed/).waitFor()
  assert.equal((await journalEntries(recovered)).length, 1)
  await recovered.close({ runBeforeUnload: false })

  const retry = await openNotebook()
  await retry.getByRole('button', { name: 'Recover unsaved edits' }).click()
  const retryEditor = retry.getByRole('textbox', { name: 'Edit paragraph' })
  await retryEditor.waitFor()
  assert.equal(await retryEditor.inputValue(), 'Draft after transaction abort')
  assert.equal((await journalEntries(retry)).length, 0)

  await retry.evaluate(() => {
    const original = Storage.prototype.removeItem
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith('folisway.recovery.v1:')) throw new DOMException('Interrupted cleanup', 'InvalidStateError')
      return original.call(this, key)
    }
  })
  await retryEditor.fill('Committed before journal cleanup')
  await retry.getByRole('button', { name: 'Read', exact: true }).click()
  await retry.getByText('Committed before journal cleanup', { exact: true }).waitFor()
  assert.equal((await journalEntries(retry)).length, 1)
  await retry.reload()
  await retry.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'Untitled notebook', exact: true }).click()
  await retry.getByText('Committed before journal cleanup', { exact: true }).waitFor()
  assert.equal(await retry.getByRole('button', { name: 'Recover unsaved edits' }).count(), 0)
  assert.equal((await journalEntries(retry)).length, 0)
  await retry.getByRole('button', { name: 'Edit', exact: true }).click()

  const second = await openNotebook()
  await second.getByRole('button', { name: 'Edit', exact: true }).click()
  const secondEditor = second.getByRole('textbox', { name: 'Edit paragraph' })
  await retryEditor.fill('Latest committed edit')
  await retry.getByRole('button', { name: 'Read', exact: true }).click()
  await retry.getByText('Latest committed edit', { exact: true }).waitFor()
  await blockScheduledSaves(second)
  await secondEditor.fill('Stale tab recovery edit')
  await second.close({ runBeforeUnload: false })
  const conflict = await openNotebook()
  await conflict.getByRole('button', { name: 'Save conflicted recovery copy' }).click()
  const copy = conflict.getByRole('textbox', { name: 'Edit paragraph' })
  await copy.waitFor()
  assert.equal(await copy.inputValue(), 'Stale tab recovery edit')
  assert.equal((await journalEntries(conflict)).length, 0)
  await conflict.evaluate(() => {
    const original = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith('folisway.recovery.v1:')) throw new DOMException('Test quota', 'QuotaExceededError')
      return original.call(this, key, value)
    }
  })
  await blockScheduledSaves(conflict)
  await copy.fill('Edit while recovery quota is exhausted')
  await conflict.getByText(/Recovery storage is unavailable/).waitFor()
  await conflict.getByRole('button', { name: 'Read', exact: true }).click()
  await conflict.getByText('Edit while recovery quota is exhausted', { exact: true }).waitFor()
  await retry.reload()
  await retry.getByRole('region', { name: 'Documents' }).getByRole('button', { name: 'Untitled notebook', exact: true }).click()
  await retry.getByText('Latest committed edit', { exact: true }).waitFor()
  console.log('Chromium verified draft recovery, aborted transaction recovery, stale revision isolation, journal cleanup and quota warning.')
} finally {
  await browser?.close()
  server.kill()
}
