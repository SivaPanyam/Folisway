import assert from 'node:assert/strict'
import test from 'node:test'
import { createDocument, exportArchive, fingerprintSource, importArchive, validateDocument } from '../src/library.ts'

test('document tags round-trip and reject invalid or duplicate labels', async () => {
  const record = createDocument('Tagged document', { tags: ['Research', 'Field notes'] })
  assert.deepEqual((await importArchive(await exportArchive(record))).tags, record.tags)
  assert.throws(() => validateDocument({ ...record, tags: ['Reading', 'reading'] }), /distinct tags/)
  assert.throws(() => validateDocument({ ...record, tags: [false] }), /distinct tags/)
})

test('portable backups preserve metadata, stable blocks, annotations and original bytes', async () => {
  const bytes = Uint8Array.from({ length: 50_003 }, (_, index) => index % 256)
  const original = new Blob([bytes], { type: 'application/pdf' })
  const fingerprint = await fingerprintSource(original)
  const document = createDocument('Notebook π', {
    blocks: [{ id: 'first', kind: 'paragraph', text: 'Unicode 𐐀', page: 1 }],
    annotations: [{ id: 'highlight', blockId: 'first', kind: 'highlight', start: 0, end: 7 }],
    source: { name: 'original.pdf', type: original.type, blob: original, fingerprint },
  })
  const restored = await importArchive(await exportArchive(document))
  assert.deepEqual(restored, document)
  assert.deepEqual(new Uint8Array(await restored.source.blob.arrayBuffer()), bytes)
})

test('a modified source payload fails the integrity check', async () => {
  const blob = new Blob(['abc'], { type: 'text/plain' })
  const document = createDocument('Notes', { source: { name: 'notes.txt', type: blob.type, blob } })
  const archive = JSON.parse(await (await exportArchive(document)).text())
  archive.document.source.data = btoa('abd')
  await assert.rejects(importArchive(new Blob([JSON.stringify(archive)])), /integrity check/)
})

test('version validation rejects unsupported backup formats', async () => {
  const document = createDocument('Notebook')
  const archive = JSON.parse(await (await exportArchive(document)).text())
  archive.version = 2
  await assert.rejects(importArchive(new Blob([JSON.stringify(archive)])), /version is unsupported/)
})

test('duplicate block IDs are rejected before persistence or export', () => {
  const document = createDocument('Notebook')
  document.blocks = [{ id: 'same', kind: 'writing', text: '' }, { id: 'same', kind: 'paragraph', text: 'Text' }]
  assert.throws(() => validateDocument(document), /content blocks are invalid/)
})

test('backup restores unresolved notes and rejects non-text annotation labels', async () => {
  const document = createDocument('Notes', {
    annotations: [{ id: 'note', kind: 'comment', blockId: 'unavailable', text: 'Retained note' }],
  })
  const archive = JSON.parse(await (await exportArchive(document)).text())
  const restored = await importArchive(new Blob([JSON.stringify(archive)]))
  assert.deepEqual(restored.annotations, document.annotations)
  archive.document.annotations[0].text = { value: 'Invalid note' }
  await assert.rejects(importArchive(new Blob([JSON.stringify(archive)])), /annotations are invalid/)
})
