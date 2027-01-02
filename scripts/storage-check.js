import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import { chromium } from 'playwright'

const browser = await chromium.launch({ executablePath: process.env.FOLISWAY_CHROMIUM_EXECUTABLE })
try {
  const context = await browser.newContext()
  const url = 'http://localhost:3021'
  await context.route(`${url}/**`, async route => {
    const name = new URL(route.request().url()).pathname.slice(1)
    if (!/^[a-z-]+\.(?:js|ts)$/.test(name)) {
      return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Storage verification</title>' })
    }
    const source = await readFile(new URL(`../src/${name}`, import.meta.url), 'utf8')
    return route.fulfill({ contentType: 'text/javascript', body: name.endsWith('.ts') ? stripTypeScriptTypes(source) : source })
  })
  const first = await context.newPage()
  const second = await context.newPage()
  await Promise.all([first.goto(url), second.goto(url)])
  const id = await first.evaluate(async () => {
    const id = 'legacy'
    const source = { name: 'notes.txt', type: 'text/plain', blob: new Blob(['original bytes']) }
    const timestamp = new Date().toISOString()
    const document = {
      id, title: 'Notes', createdAt: timestamp, updatedAt: timestamp,
      blocks: [{ id: 'first', kind: 'paragraph', text: 'Before' }, { id: 'second', kind: 'paragraph', text: 'Keep' }],
    }
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('folisway', 1)
      request.onupgradeneeded = () => {
        const documents = request.result.createObjectStore('documents', { keyPath: 'id' })
        const sources = request.result.createObjectStore('sources', { keyPath: 'id' })
        const summaries = request.result.createObjectStore('summaries', { keyPath: 'id' })
        summaries.createIndex('fingerprint', 'source.fingerprint')
        documents.add(document)
        sources.add({ id, source })
        summaries.add({ id, title: document.title, updatedAt: timestamp, source: { name: source.name, type: source.type, size: source.blob.size } })
      }
      request.onerror = () => reject(request.error)
      request.onsuccess = () => {
        request.result.close()
        resolve()
      }
    })
    await (await import('/library.ts')).loadDocument(id)
    return id
  })
  const revise = (page, text) => page.evaluate(async ({ id, text }) => {
    const lib = await import('/library.ts')
    const writes = []
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value, ...args) {
      if (this.name === 'blocks') writes.push(value.id)
      return put.call(this, value, ...args)
    }
    try {
      const updated = await lib.updateDocument(id, 0, { blocks: [{ id: 'first', kind: 'paragraph', text }] })
      return { revision: updated.revision, writes }
    } catch (error) {
      return { error: error.name, writes }
    } finally {
      IDBObjectStore.prototype.put = put
    }
  }, { id, text })
  const results = await Promise.all([revise(first, 'First tab'), revise(second, 'Second tab')])
  assert.deepEqual(results.find(result => result.revision), { revision: 1, writes: ['first'] })
  assert.deepEqual(results.find(result => result.error), { error: 'RevisionConflictError', writes: [] })
  const stored = await second.evaluate(async id => {
    const lib = await import('/library.ts')
    const document = await lib.loadDocument(id)
    const [summary] = await lib.listDocuments()
    return {
      blocks: document.blocks.map(block => block.text),
      source: await document.source.blob.text(),
      revisions: [document.revision, summary.revision],
      size: summary.source.size,
    }
  }, id)
  assert.deepEqual(stored, {
    blocks: [results[0].revision === 1 ? 'First tab' : 'Second tab', 'Keep'],
    source: 'original bytes',
    revisions: [1, 1],
    size: 14,
  })
  const structural = await second.evaluate(async id => {
    const lib = await import('/library.ts')
    const document = await lib.loadDocument(id)
    document.blocks = [document.blocks[1], { id: 'third', kind: 'paragraph', text: 'New' }]
    const saved = await lib.saveDocument(document)
    const reordered = (await lib.loadDocument(id)).blocks.map(block => block.id)
    let staleDelete
    try {
      await lib.deleteDocument(id, document.revision)
    } catch (error) {
      staleDelete = error.name
    }
    if (!(await lib.loadDocument(id))) throw new Error('A stale tab deleted the document.')
    await lib.deleteDocument(id, saved.revision)
    const remaining = await new Promise((resolve, reject) => {
      const open = indexedDB.open('folisway')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const request = open.result.transaction('blocks').objectStore('blocks').index('documentId').count(id)
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          open.result.close()
          resolve(request.result)
        }
      }
    })
    return { reordered, remaining, staleDelete }
  }, id)
  assert.deepEqual(structural, { reordered: ['second', 'third'], remaining: 0, staleDelete: 'RevisionConflictError' })
  const portability = await first.evaluate(async () => {
    const lib = await import('/library.ts')
    const source = { name: 'source.txt', type: 'text/plain', blob: new Blob(['Source bytes'], { type: 'text/plain' }) }
    await lib.saveDocument(lib.createDocument('Original', { id: 'one', source, collection: 'Research' }))
    const trashed = await lib.saveDocument(lib.createDocument('Trashed', { id: 'two', trashed: true }))
    const backup = await lib.exportLibraryBackup()
    const corrupt = JSON.parse(await backup.text())
    corrupt.documents[1].title = ''
    let rejected = false
    try {
      await lib.restoreLibraryBackup(new Blob([JSON.stringify(corrupt)]))
    } catch {
      rejected = true
    }
    const countAfterRejected = (await lib.listDocuments()).length
    await lib.deleteDocument('two', trashed.revision)
    const result = await lib.restoreLibraryBackup(backup)
    const summaries = await lib.listDocuments()
    const duplicate = summaries.find(entry => entry.title === 'Original' && entry.id !== 'one')
    const imported = await lib.loadDocument(duplicate.id)
    const originalBytesStored = await new Promise((resolve, reject) => {
      const open = indexedDB.open('folisway')
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const read = open.result.transaction('sources').objectStore('sources').get(duplicate.id)
        read.onerror = () => { open.result.close(); reject(read.error) }
        read.onsuccess = () => {
          open.result.close()
          resolve(read.result.source.originalBytes instanceof ArrayBuffer && !('blob' in read.result.source))
        }
      }
    })
    return {
      rejected, countAfterRejected, restored: result.count, size: summaries.length,
      existingTitle: (await lib.loadDocument('one')).title,
      restoredTrash: (await lib.loadDocument('two')).trashed,
      collection: duplicate.collection,
      source: await imported.source.blob.text(),
      sourceType: imported.source.blob.type,
      originalBytesStored,
    }
  })
  assert.deepEqual(portability, {
    rejected: true, countAfterRejected: 2, restored: 2, size: 3, existingTitle: 'Original',
    restoredTrash: true, collection: 'Research', source: 'Source bytes', sourceType: 'text/plain', originalBytesStored: true,
  })
  console.log('Chromium verified schema migration, single-block writes, tab conflicts, block cleanup, and atomic library restore.')
} finally {
  await browser.close()
}
