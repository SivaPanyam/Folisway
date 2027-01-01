const stores = ['documents', 'sources', 'summaries']
const blockKinds = new Set(['heading', 'paragraph', 'fallback', 'writing'])
const annotationKinds = new Set(['highlight', 'comment', 'bookmark'])
const archiveType = 'application/vnd.folisway+json'
let databasePromise

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('folisway', 1)
    request.onupgradeneeded = () => {
      for (const name of stores) request.result.createObjectStore(name, { keyPath: 'id' })
      request.transaction.objectStore('summaries').createIndex('fingerprint', 'source.fingerprint')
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

async function transaction(names, mode, run) {
  databasePromise ??= openDatabase().catch(error => {
    databasePromise = undefined
    throw error
  })
  const database = await databasePromise
  const operation = database.transaction(names, mode)
  const completed = new Promise((resolve, reject) => {
    operation.oncomplete = resolve
    operation.onabort = () => reject(operation.error ?? new Error('Local storage transaction was interrupted.'))
  })
  const requests = run(...names.map(name => operation.objectStore(name)))
  await completed
  return requests.map(request => request.result)
}

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isId = value => typeof value === 'string' && value.length > 0
const isDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value))

function hasValidBlocks(blocks) {
  if (!Array.isArray(blocks)) return false
  const ids = new Set()
  for (const block of blocks) {
    if (!isRecord(block) || !isId(block.id) || ids.has(block.id) ||
        !blockKinds.has(block.kind) || typeof block.text !== 'string' ||
        (block.page !== undefined && (!Number.isSafeInteger(block.page) || block.page < 1)) ||
        (block.strokes !== undefined && (block.kind !== 'writing' || !validStrokes(block.strokes)))) return false
    ids.add(block.id)
  }
  return true
}

function validStrokes(strokes) {
  return Array.isArray(strokes) && strokes.every(stroke => Array.isArray(stroke) && stroke.length > 0
    && stroke.every(point => Array.isArray(point) && point.length === 2
      && point.every(Number.isFinite)))
}

function validAnnotations(annotations) {
  if (!Array.isArray(annotations)) return false
  const ids = new Set()
  for (const annotation of annotations) {
    if (!isRecord(annotation) || !isId(annotation.id) || ids.has(annotation.id)
      || !isId(annotation.blockId) || !annotationKinds.has(annotation.kind)) return false
    const { start, end, quote, text } = annotation
    if ((quote !== undefined && typeof quote !== 'string') || (text !== undefined && typeof text !== 'string')) return false
    if ((start !== undefined || end !== undefined)
      && (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start)) return false
    ids.add(annotation.id)
  }
  return true
}

export function validateDocument(document) {
  if (!isRecord(document) || !isId(document.id) || typeof document.title !== 'string' ||
      !document.title.trim() || !isDate(document.createdAt) || !isDate(document.updatedAt) ||
      !hasValidBlocks(document.blocks)) {
    throw new Error('The document metadata or content blocks are invalid.')
  }
  const { source, pages, progress, annotations, readingBlockId } = document
  if (source !== undefined && (!isRecord(source) || typeof source.name !== 'string' ||
      typeof source.type !== 'string' || !(source.blob instanceof Blob))) {
    throw new Error('The original file metadata is invalid.')
  }
  if (pages !== undefined && (!Number.isSafeInteger(pages) || pages < 0)) {
    throw new Error('The document page count is invalid.')
  }
  if (progress !== undefined && (!Number.isFinite(progress) || progress < 0 || progress > 1)) {
    throw new Error('The reading progress is invalid.')
  }
  if (readingBlockId !== undefined && !document.blocks.some(block => block.id === readingBlockId)) {
    throw new Error('The saved reading position is invalid.')
  }
  if (annotations !== undefined && !validAnnotations(annotations)) {
    throw new Error('The annotations are invalid.')
  }
  return document
}

export function createDocument(title, fields = {}) {
  const now = new Date().toISOString()
  return validateDocument({ id: crypto.randomUUID(), title, createdAt: now, updatedAt: now, blocks: [], ...fields })
}

async function fingerprintBytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

export async function fingerprintSource(blob) {
  return fingerprintBytes(await blob.arrayBuffer())
}

export async function listDocuments() {
  const [summaries] = await transaction(['summaries'], 'readonly', summaries => [summaries.getAll()])
  return summaries.sort((first, second) => second.updatedAt.localeCompare(first.updatedAt))
}

export async function findDocumentByFingerprint(fingerprint) {
  const [matches] = await transaction(['summaries'], 'readonly', summaries => [summaries.index('fingerprint').getAll(fingerprint)])
  return matches.find(match => !match.trashed)
}

export async function loadDocument(id) {
  const [document, original] = await transaction(['documents', 'sources'], 'readonly', (documents, sources) => [documents.get(id), sources.get(id)])
  if (!document) return undefined
  if (original) document.source = original.source
  return validateDocument(document)
}

export async function saveDocument(document) {
  const { source, ...content } = validateDocument(structuredClone(document))
  const { id, title, createdAt, pages, paper, favorite, archived, trashed, progress } = content
  content.updatedAt = new Date().toISOString()
  const summary = { id, title, createdAt, updatedAt: content.updatedAt, pages, paper, favorite, archived, trashed, progress }
  if (source) {
    const { blob, ...metadata } = source
    summary.source = { ...metadata, size: blob.size }
  }
  await transaction(stores, 'readwrite', (documents, sources, summaries) => [
    documents.put(content),
    source ? sources.put({ id, source }) : sources.delete(id),
    summaries.put(summary),
  ])
  return source ? { ...content, source } : content
}

export async function deleteDocument(id) {
  await transaction(stores, 'readwrite', (...objects) => objects.map(store => store.delete(id)))
}

function encodeBase64(bytes) {
  if (bytes.toBase64) return bytes.toBase64()
  const chunks = []
  const chunkSize = 24 * 1024
  for (let start = 0; start < bytes.length; start += chunkSize) {
    chunks.push(btoa(String.fromCharCode(...bytes.subarray(start, start + chunkSize))))
  }
  return chunks.join('')
}

function decodeBase64(value) {
  if (typeof value !== 'string' || value.length % 4 || /[^A-Za-z0-9+/=]/.test(value)) {
    throw new Error('The backup contains invalid original file data.')
  }
  if (Uint8Array.fromBase64) return Uint8Array.fromBase64(value, { lastChunkHandling: 'strict' })
  const binary = atob(value)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

export async function exportArchive(document) {
  const { source, ...content } = validateDocument(document)
  if (source) {
    const { blob, ...metadata } = source
    const bytes = new Uint8Array(await blob.arrayBuffer())
    content.source = {
      ...metadata,
      fingerprint: await fingerprintBytes(bytes),
      data: encodeBase64(bytes),
    }
  }
  return new Blob([JSON.stringify({ format: 'folisway', version: 1, document: content })], { type: archiveType })
}

export async function importArchive(file) {
  let archive
  try {
    archive = JSON.parse(await file.text())
  } catch {
    throw new Error('The file is not a readable Folisway backup.')
  }
  if (archive?.format !== 'folisway' || archive.version !== 1 || !isRecord(archive.document)) {
    throw new Error('This Folisway backup format or version is unsupported.')
  }
  const { source, ...document } = archive.document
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
