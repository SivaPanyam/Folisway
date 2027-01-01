import { isBlockKind, isId, isRevision } from './document-model.ts'

const prefix = 'folisway.recovery.v1:'

interface RecoveryBlock {
  id: string
  text: string
  kind: string
}

interface RecoveryEntry {
  documentId: string
  revision: number
  token?: string
  blocks: RecoveryBlock[]
  annotations: unknown[]
}

type StorageAccess = Pick<Storage, 'length' | 'key' | 'getItem' | 'setItem' | 'removeItem'>

function isEntry(value: unknown): value is RecoveryEntry {
  if (!value || typeof value !== 'object') return false
  const entry = value as Partial<RecoveryEntry>
  return isId(entry.documentId) && isRevision(entry.revision)
    && (entry.token === undefined || typeof entry.token === 'string')
    && Array.isArray(entry.blocks) && entry.blocks.length > 0
    && entry.blocks.every(block => block && isId(block.id) && typeof block.text === 'string' && isBlockKind(block.kind))
    && new Set(entry.blocks.map(block => block.id)).size === entry.blocks.length
    && Array.isArray(entry.annotations)
}

export function writeRecovery(storage: StorageAccess, slot: string, entry: RecoveryEntry) {
  if (!isEntry(entry)) throw new Error('Invalid recovery checkpoint.')
  storage.setItem(prefix + slot, JSON.stringify(entry))
}

export function clearRecovery(storage: StorageAccess, slot: string) {
  storage.removeItem(prefix + slot)
}

export function readRecovery(storage: StorageAccess, documentId?: string) {
  const entries = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (!key?.startsWith(prefix)) continue
    try {
      const entry: unknown = JSON.parse(storage.getItem(key) ?? 'null')
      if (isEntry(entry) && (documentId === undefined || entry.documentId === documentId)) entries.push({ slot: key.slice(prefix.length), entry })
    } catch {
      continue
    }
  }
  return entries
}

export function recoveryDisposition(entry: RecoveryEntry, revision: number, receipt?: string) {
  if (revision === entry.revision) return 'apply'
  if (revision === entry.revision + 1 && entry.token && receipt === entry.token) return 'apply'
  return 'copy'
}
