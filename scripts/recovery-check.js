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
  const restore = await context.newPage()
  await restore.goto(origin)
  await restore.getByRole('region', { name: 'Documents' }).waitFor()
  await restore.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      const request = put.call(this, value, ...args)
      if (this.name === 'blocks' && value.documentId === 'recovery-restore-a') {
        IDBObjectStore.prototype.put = put
        const transaction = this.transaction
        request.addEventListener('success', () => transaction.abort(), { once: true })
      }
      return request
    }
  })
  const stamp = '2026-01-01T00:00:00.000Z'
  const backup = {
    name: 'interrupted.fsway-library',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({
      format: 'folisway-library',
      version: 1,
      documents: ['a', 'b'].map(suffix => ({
        id: 'recovery-restore-' + suffix,
        title: 'Restore fixture ' + suffix,
        createdAt: stamp,
        updatedAt: stamp,
        blocks: [{ id: 'paragraph', kind: 'paragraph', text: 'New backup content ' + suffix }],
        source: {
          data: 'YWJj',
          name: 'original.txt',
          type: 'text/plain',
          fingerprint: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
        },
      })),
    })),
  }
  await restore.locator('#import-files').setInputFiles(backup)
  await restore.getByText(/interrupted\.fsway-library.*(aborted|interrupted)/i).waitFor()
  assert.match(await restore.locator('#status').textContent(), /interrupted\.fsway-library.*(aborted|interrupted)/i)
  await restore.close({ runBeforeUnload: false })
  const rollback = await openNotebook()
  await rollback.getByText('Latest committed edit', { exact: true }).waitFor()
  const orphanKeys = await rollback.evaluate(async () => {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('folisway')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      const stores = ['documents', 'blocks', 'sources', 'summaries']
      const transaction = database.transaction(stores, 'readonly')
      const keys = await Promise.all(stores.map(name => new Promise((resolve, reject) => {
        const request = transaction.objectStore(name).getAllKeys()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })))
      return keys.flat().filter(key => String(key).startsWith('recovery-restore-'))
    } finally {
      database.close()
    }
  })
  assert.deepEqual(orphanKeys, [])
  await rollback.locator('#import-files').setInputFiles(backup)
  await rollback.getByText('Restored 2 documents.', { exact: true }).waitFor()
  await rollback.getByRole('button', { name: 'Restore fixture a', exact: true }).first().click()
  await rollback.getByText('New backup content a', { exact: true }).waitFor()
  const importing = await context.newPage()
  await importing.goto(origin)
  await importing.getByRole('heading', { name: 'Your library' }).waitFor()
  await importing.evaluate(() => {
    const read = Blob.prototype.arrayBuffer
    Blob.prototype.arrayBuffer = function () {
      if (this instanceof File && this.name === 'Interrupted import.txt') {
        document.documentElement.dataset.importSuspended = 'true'
        return new Promise(() => {})
      }
      return read.call(this)
    }
  })
  await importing.locator('#import-files').setInputFiles({
    name: 'Interrupted import.txt', mimeType: 'text/plain', buffer: Buffer.from('A pending source file'),
  })
  await importing.locator('html[data-import-suspended="true"]').waitFor()
  await importing.close({ runBeforeUnload: false })
  await rollback.getByRole('button', { name: 'Library', exact: true }).click()
  await rollback.getByRole('heading', { name: 'Your library' }).waitFor()
  const libraryRegion = rollback.getByRole('region', { name: 'Documents' })
  await libraryRegion.getByRole('button', { name: 'Restore fixture a', exact: true }).waitFor()
  assert.equal(await libraryRegion.getByRole('button', { name: 'Interrupted import', exact: true }).count(), 0)
  console.log('Chromium verified draft recovery, aborted transactions, stale revision isolation, quota warning, and rollback and retry after a library restore interruption.')
} finally {
  await browser?.close()
  server.kill()
}
