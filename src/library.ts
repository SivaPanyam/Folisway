import { validAnchorRanges } from './anchors.ts'
import { validStrokes } from './ink-strokes.ts'
import { isAnnotationKind, isBlockKind, isDocumentSource, isId, isRecord, isRevision, isWritingRows } from './document-model.ts'

import type { DocumentBlock, DocumentSource, FoliswayDocument } from './document-model.ts'

type Metadata = Omit<FoliswayDocument, 'blocks' | 'source'>
type StoredDocument = Metadata & { blockIds: string[] }
type StoredSource = DocumentSource | (Omit<DocumentSource, 'blob'> & { originalBytes: ArrayBuffer; blobType: string })
type BlockRow = { documentId: string; id: string; block: DocumentBlock }
type SourceRow = { id: string; source: StoredSource }
type Summary = Metadata & { source?: Omit<DocumentSource, 'blob'> & { size: number } }
type DocumentPatch = {
  fields?: Partial<Pick<Metadata, 'title' | 'pages' | 'paper' | 'favorite' | 'archived' | 'trashed' | 'progress'
    | 'annotations' | 'readingBlockId' | 'showRepeatedMargins' | 'collection' | 'tags'>>
  blocks?: DocumentBlock[]
}
type WriteResult = Metadata & { blocks?: DocumentBlock[]; source?: DocumentSource; revision: number }

const stores = ['documents', 'sources', 'summaries']
const archiveType = 'application/vnd.folisway+json'
const libraryBackupType = 'application/vnd.folisway.library+json'
const libraryBackupFormat = 'folisway-library'
let databasePromise: Promise<IDBDatabase> | undefined

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('folisway', 2)
    request.onupgradeneeded = ({ oldVersion }) => {
      const upgrade = request.transaction
      if (!upgrade) throw new Error('Local storage upgrade transaction is unavailable.')
      if (oldVersion === 0) {
        for (const name of stores) request.result.createObjectStore(name, { keyPath: 'id' })
        upgrade.objectStore('summaries').createIndex('fingerprint', 'source.fingerprint')
      }
      const blocks = request.result.createObjectStore('blocks', { keyPath: ['documentId', 'id'] })
      blocks.createIndex('documentId', 'documentId')
      if (oldVersion === 1) {
        const cursor = upgrade.objectStore('documents').openCursor()
        cursor.onsuccess = () => {
          const row = cursor.result
          if (!row) return
          const { blocks: original, ...metadata } = row.value as FoliswayDocument
          for (const block of original) putBlock(blocks, metadata.id, block)
          row.update({ ...metadata, blockIds: original.map(block => block.id) })
          row.continue()
        }
      }
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      database.onversionchange = () => {
        database.close()
        databasePromise = undefined
      }
      resolve(database)
    }
  })
}

function putBlock(store: IDBObjectStore, documentId: string, block: DocumentBlock) {
  store.put({ documentId, id: block.id, block })
}

async function transaction<Result extends readonly unknown[]>(
  names: string[], mode: IDBTransactionMode, run: (...stores: IDBObjectStore[]) => ReadonlyArray<{ readonly result: unknown }>,
): Promise<Result> {
  databasePromise ??= openDatabase().catch(error => {
    databasePromise = undefined
    throw error
  })
  const database = await databasePromise
  const operation = database.transaction(names, mode)
  const completed = new Promise<void>((resolve, reject) => {
    operation.oncomplete = () => resolve()
    operation.onabort = () => reject(operation.error ?? new Error('Local storage transaction was interrupted.'))
  })
  const requests = run(...names.map(name => operation.objectStore(name)))
  await completed
  return requests.map(request => request.result) as unknown as Result
}

const isDate = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value))

function hasValidBlocks(blocks: unknown): blocks is DocumentBlock[] {
  if (!Array.isArray(blocks)) return false
  const ids = new Set()
  for (const block of blocks) {
    if (!isRecord(block) || !isId(block.id) || ids.has(block.id) ||
        !isBlockKind(block.kind) || typeof block.text !== 'string' ||
        (block.page !== undefined && (typeof block.page !== 'number' || !Number.isSafeInteger(block.page) || block.page < 1)) ||
        (block.writingRows !== undefined && (block.kind !== 'writing' || !isWritingRows(block.writingRows))) ||
        (block.strokes !== undefined && (block.kind !== 'writing' || !validStrokes(block.strokes)))) return false
    ids.add(block.id)
  }
  return true
}

function validAnnotations(annotations: unknown) {
  if (!Array.isArray(annotations)) return false
  const ids = new Set()
  for (const annotation of annotations) {
    if (!isRecord(annotation) || !isId(annotation.id) || ids.has(annotation.id)
      || !isId(annotation.blockId) || !isAnnotationKind(annotation.kind)) return false
    const { id, text } = annotation
    if (!validAnchorRanges(annotation) || (text !== undefined && typeof text !== 'string')) return false
    ids.add(id)
  }
  return true
}


function validateMetadata(document: unknown, blockIds: string[]): void {
  if (!isRecord(document) || !isId(document.id) || typeof document.title !== 'string' ||
      !document.title.trim() || !isDate(document.createdAt) || !isDate(document.updatedAt)) {
    throw new Error('The document metadata or content blocks are invalid.')
  }
  const { source, pages, progress, annotations, readingBlockId, collection, tags } = document
  if (collection !== undefined && (typeof collection !== 'string' || collection.length > 80)) {
    throw new Error('The collection name is invalid.')
  }
  if (tags !== undefined && (!Array.isArray(tags) || tags.length > 12
    || tags.some(tag => typeof tag !== 'string' || !tag.trim() || tag.length > 32)
    || new Set(tags.map(tag => tag.toLocaleLowerCase())).size !== tags.length)) {
    throw new Error('Use up to 12 distinct tags of 32 characters or fewer.')
  }
  if (document.revision !== undefined && !isRevision(document.revision)) throw new Error('The document revision is invalid.')
  if (source !== undefined && !isDocumentSource(source)) {
    throw new Error('The original file metadata is invalid.')
  }
  if (pages !== undefined && (typeof pages !== 'number' || !Number.isSafeInteger(pages) || pages < 0)) {
    throw new Error('The document page count is invalid.')
  }
  if (progress !== undefined && (typeof progress !== 'number' || !Number.isFinite(progress) || progress < 0 || progress > 1)) {
    throw new Error('The reading progress is invalid.')
  }
  if (readingBlockId !== undefined && !(typeof readingBlockId === 'string' && blockIds.includes(readingBlockId))) {
    throw new Error('The saved reading position is invalid.')
  }
  if (annotations !== undefined && !validAnnotations(annotations)) {
    throw new Error('The annotations are invalid.')
  }
}

export function validateDocument(document: unknown): FoliswayDocument {
  if (!isRecord(document) || !hasValidBlocks(document.blocks)) throw new Error('The document metadata or content blocks are invalid.')
  validateMetadata(document, document.blocks.map(block => block.id))
  return document as unknown as FoliswayDocument
}

export function createDocument(title: string, fields: Partial<FoliswayDocument> = {}) {
  const now = new Date().toISOString()
  return validateDocument({ id: crypto.randomUUID(), title, createdAt: now, updatedAt: now, blocks: [], ...fields })
}

async function fingerprintBytes(bytes: BufferSource) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function fingerprintSource(blob: Blob) {
  return fingerprintBytes(await blob.arrayBuffer())
}

export async function listDocuments() {
  const [summaries] = await transaction<[Summary[]]>(['summaries'], 'readonly', summaries => [summaries.getAll()])
  return summaries.sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
}

export async function findDocumentByFingerprint(fingerprint: string) {
  const [matches] = await transaction<[Summary[]]>(['summaries'], 'readonly', summaries => [summaries.index('fingerprint').getAll(fingerprint)])
  return matches.find(match => !match.trashed)
}

export async function loadDocument(id: string) {
  const [metadata, original, rows] = await transaction<[StoredDocument | undefined, SourceRow | undefined, BlockRow[]]>(['documents', 'sources', 'blocks'], 'readonly',
    (documents, sources, blocks) => [documents.get(id), sources.get(id), blocks.index('documentId').getAll(id)])
  if (!metadata) return undefined
  return assembleDocument(metadata, original?.source, rows)
}

async function sourceForStorage(source: DocumentSource) {
  const { blob, ...metadata } = source
  return { ...metadata, blobType: blob.type, originalBytes: await blob.arrayBuffer() }
}

function sourceFromStorage(source: StoredSource): DocumentSource {
  if ('blob' in source) return source
  const { originalBytes, blobType, ...metadata } = source
  if (!(originalBytes instanceof ArrayBuffer)) throw new Error('The stored original file is invalid.')
  return { ...metadata, blob: new Blob([originalBytes], { type: blobType }) }
}

function assembleDocument(metadata: StoredDocument, source: StoredSource | undefined, rows: BlockRow[]) {
  const { blockIds, ...document } = metadata
  const byId = new Map(rows.map(row => [row.id, row.block]))
  return validateDocument({ ...document, blocks: blockIds.map(blockId => byId.get(blockId)),
    revision: document.revision ?? 0, ...(source ? { source: sourceFromStorage(source) } : {}) })
}

export async function saveDocument(document: FoliswayDocument) {
  const { source, blocks, ...content } = validateDocument(structuredClone(document))
  const storedSource = source && await sourceForStorage(source)
  return writeDocument(content.id, content.revision, false, (previous, blockStore, sources) => {
    const stored = { ...content, blockIds: blocks.map(block => block.id) }
    const kept = new Set(stored.blockIds)
    for (const id of previous?.blockIds ?? []) {
      if (!kept.has(id)) blockStore.delete([content.id, id])
    }
    for (const block of blocks) putBlock(blockStore, content.id, block)
    if (!sources) throw new Error('Local storage source store is unavailable.')
    if (storedSource) sources.put({ id: content.id, source: storedSource })
    else if (previous) sources.delete(content.id)
    return { content: stored, source, blocks }
  })
}

export class RevisionConflictError extends Error {
  constructor() {
    super('This document changed in another tab. Reopen it to see the latest saved version.')
    this.name = 'RevisionConflictError'
  }
}

const editableFields = new Set(['title', 'pages', 'paper', 'favorite', 'archived', 'trashed', 'progress', 'annotations', 'readingBlockId', 'showRepeatedMargins', 'collection', 'tags'])

export async function updateDocument(id: string, expectedRevision: number | undefined, patch: DocumentPatch, recoveryReceipt?: string) {
  const { fields = {}, blocks = [] } = structuredClone(patch)
  if (!isRecord(fields) || Object.keys(fields).some(key => !editableFields.has(key)) || !hasValidBlocks(blocks)) {
    throw new Error('The document update is invalid.')
  }
  return writeDocument(id, expectedRevision, true, (previous, blockStore) => {
    if (!previous) throw new RevisionConflictError()
    if (blocks.length) {
      const known = new Set(previous.blockIds)
      if (blocks.some(block => !known.has(block.id))) throw new Error('The update refers to an unknown block.')
      for (const block of blocks) putBlock(blockStore, id, block)
    }
    const content = { ...previous, ...fields, recoveryReceipt }
    validateMetadata(content, previous.blockIds)
    return { content }
  })
}

async function writeDocument(
  id: string, expectedRevision: number | undefined, preserveSource: boolean,
  update: (previous: StoredDocument | undefined, blocks: IDBObjectStore, sources?: IDBObjectStore) =>
    { content: StoredDocument; source?: DocumentSource; blocks?: DocumentBlock[] },
): Promise<WriteResult> {
  let result: WriteResult | undefined
  let failure: unknown
  try {
    const names = ['documents', 'summaries', 'blocks']
    if (!preserveSource) names.push('sources')
    await transaction(names, 'readwrite', (documents, summaries, blockStore, sources) => {
      const originalSummary: IDBRequest<Summary | undefined> | undefined = preserveSource ? summaries.get(id) : undefined
      const previous: IDBRequest<StoredDocument | undefined> = documents.get(id)
      previous.onsuccess = () => {
        try {
          const revision = previous.result ? previous.result.revision ?? 0 : undefined
          if (revision !== expectedRevision) throw new RevisionConflictError()
          const { content, source, blocks } = update(previous.result, blockStore, sources)
          content.revision = (revision ?? 0) + 1
          content.updatedAt = new Date().toISOString()
          documents.put(content)
          const summary = summarize(content, source)
          if (originalSummary?.result?.source) summary.source = originalSummary.result.source
          summaries.put(summary)
          const { blockIds: _blockIds, ...saved } = content
          result = { ...saved, revision: content.revision, ...(source ? { source } : {}), ...(blocks ? { blocks } : {}) }
        } catch (error) {
          failure = error
          documents.transaction.abort()
        }
      }
      return []
    })
  } catch (error) {
    throw failure ?? error
  }
  if (!result) throw new Error('Local storage did not return a saved document.')
  return result
}

function summarize(content: Metadata, source?: DocumentSource): Summary {
  const { id, title, createdAt, updatedAt, pages, paper, favorite, archived, trashed, progress, revision, collection, tags } = content
  const summary: Summary = { id, title, createdAt, updatedAt, pages, paper, favorite, archived, trashed, progress, revision, collection, tags }
  if (source) {
    const { blob, ...metadata } = source
    summary.source = { ...metadata, size: blob.size }
  }
  return summary
}

export async function deleteDocument(id: string, expectedRevision: number) {
  let conflict
  try {
    await transaction([...stores, 'blocks'], 'readwrite', (documents, sources, summaries, blocks) => {
      const previous: IDBRequest<StoredDocument | undefined> = documents.get(id)
      previous.onsuccess = () => {
        if (!previous.result || (previous.result.revision ?? 0) !== expectedRevision) {
          conflict = new RevisionConflictError()
          documents.transaction.abort()
          return
        }
        const cursor = blocks.index('documentId').openKeyCursor(id)
        cursor.onsuccess = () => {
          const row = cursor.result
          if (!row) return
          blocks.delete(row.primaryKey)
          row.continue()
        }
        documents.delete(id)
        sources.delete(id)
        summaries.delete(id)
      }
      return []
    })
  } catch (error) {
    throw conflict ?? error
  }
}

function encodeBase64(bytes: Uint8Array) {
  const native = bytes as Uint8Array & { toBase64?: () => string }
  if (native.toBase64) return native.toBase64()
  const chunks = []
  const chunkSize = 24 * 1024
  for (let start = 0; start < bytes.length; start += chunkSize) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + chunkSize))))
  }
  return chunks.join('')
}

function decodeBase64(value: unknown) {
  if (typeof value !== 'string' || value.length % 4 || /[^A-Za-z0-9+/=]/.test(value)) {
    throw new Error('The backup contains invalid original file data.')
  }
  const native = Uint8Array as Uint8ArrayConstructor & {
    fromBase64?: (input: string, options: { lastChunkHandling: 'strict' }) => Uint8Array<ArrayBuffer>
  }
  if (native.fromBase64) return native.fromBase64(value, { lastChunkHandling: 'strict' })
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export async function exportArchive(document: FoliswayDocument) {
  const content = await encodeDocument(document)
  return new Blob([JSON.stringify({ format: 'folisway', version: 1, document: content })], { type: archiveType })
}

async function encodeDocument(document: FoliswayDocument) {
  const { source, revision, recoveryReceipt, ...content } = validateDocument(document)
  if (source) {
    const { blob, ...metadata } = source
    const bytes = new Uint8Array(await blob.arrayBuffer())
    return { ...content, source: {
      ...metadata,
      fingerprint: await fingerprintBytes(bytes),
      data: encodeBase64(bytes),
    } }
  }
  return content
}

export async function importArchive(file: Blob) {
  const archive = await parseBackup(file)
  if (!isRecord(archive) || archive.format !== 'folisway' || archive.version !== 1 || !isRecord(archive.document)) {
    throw new Error('This Folisway backup format or version is unsupported.')
  }
  return decodeDocument(archive.document)
}

async function parseBackup(file: Blob): Promise<unknown> {
  try {
    return JSON.parse(await file.text())
  } catch {
    throw new Error('The file is not a readable Folisway backup.')
  }
}

async function decodeDocument(archiveDocument: unknown) {
  if (!isRecord(archiveDocument)) throw new Error('The backup contains an invalid document.')
  const { source, revision, recoveryReceipt, ...document } = archiveDocument
  if (source !== undefined) {
    if (!isRecord(source) || typeof source.type !== 'string') throw new Error('The original file metadata is invalid.')
    const { data, ...metadata } = source
    const bytes = decodeBase64(data)
    if (await fingerprintBytes(bytes) !== metadata.fingerprint) {
      throw new Error('The original file failed the backup integrity check.')
    }
    document.source = { ...metadata, blob: new Blob([bytes], { type: source.type }) }
  }
  return validateDocument(document)
}

export async function exportLibraryBackup() {
  const [records, sources, blocks] = await transaction<[StoredDocument[], SourceRow[], BlockRow[]]>(['documents', 'sources', 'blocks'], 'readonly',
    (documents, originals, blockStore) => [documents.getAll(), originals.getAll(), blockStore.getAll()])
  const originals = new Map(sources.map(row => [row.id, row.source]))
  const byDocument = Map.groupBy(blocks, row => row.documentId)
  const parts = [`{"format":"${libraryBackupFormat}","version":1,"documents":[`]
  for (const [index, record] of records.entries()) {
    const document = assembleDocument(record, originals.get(record.id), byDocument.get(record.id) ?? [])
    if (index) parts.push(',')
    parts.push(JSON.stringify(await encodeDocument(document)))
  }
  parts.push(']}')
  return new Blob(parts, { type: libraryBackupType })
}

export async function restoreLibraryBackup(file: Blob, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}) {
  signal?.throwIfAborted()
  const archive = await parseBackup(file)
  if (!isRecord(archive) || archive.format !== libraryBackupFormat || archive.version !== 1 || !Array.isArray(archive.documents)) {
    throw new Error('This Folisway library backup format or version is unsupported.')
  }
  const documents: { document: FoliswayDocument; storedSource?: StoredSource }[] = []
  const backupIds = new Set()
  onProgress?.(0, archive.documents.length)
  for (const entry of archive.documents) {
    signal?.throwIfAborted()
    const document = await decodeDocument(entry)
    if (backupIds.has(document.id)) throw new Error('The library backup contains duplicate document IDs.')
    backupIds.add(document.id)
    documents.push({ document, storedSource: document.source && await sourceForStorage(document.source) })
    onProgress?.(documents.length, archive.documents.length)
  }
  signal?.throwIfAborted()
  await transaction([...stores, 'blocks'], 'readwrite', (records, sources, summaries, blocks) => {
    const existing = records.getAllKeys()
    existing.onsuccess = () => {
      const occupied = new Set(existing.result)
      const reserved = new Set([...occupied, ...backupIds])
      for (const { document, storedSource } of documents) {
        const { id, source, blocks: contents, ...metadata } = document
        let restoredId = id
        if (occupied.has(id)) {
          do restoredId = crypto.randomUUID()
          while (reserved.has(restoredId))
          reserved.add(restoredId)
        }
        const record = { ...metadata, id: restoredId, revision: 1, blockIds: contents.map(block => block.id) }
        records.add(record)
        if (storedSource) sources.add({ id: restoredId, source: storedSource })
        summaries.add(summarize(record, source))
        for (const block of contents) putBlock(blocks, restoredId, block)
      }
    }
    return []
  })
  return { count: documents.length }
}
