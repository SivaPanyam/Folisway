import type { DrawingStroke } from './ink-strokes.ts'
import type { PdfPageBlock, PdfRun } from './pdf-geometry.ts'

const blockKinds = ['heading', 'paragraph', 'fallback', 'writing'] as const
const annotationKinds = ['highlight', 'comment', 'bookmark', 'underline', 'strikethrough', 'important', 'flashcard'] as const

export interface DocumentBlock {
  id: string
  kind: (typeof blockKinds)[number]
  text: string
  page?: number
  writingRows?: number
  strokes?: DrawingStroke[]
  source?: { runs: PdfRun[] }
  mergedSources?: { page?: number; source?: { runs: PdfRun[] } }[]
  headingLevel?: number
  repeatedMargin?: PdfPageBlock['repeatedMargin']
  tableRows?: PdfPageBlock['tableRows']
  caption?: PdfPageBlock['caption']
}

export interface Annotation {
  id: string
  blockId: string
  kind: (typeof annotationKinds)[number]
  text?: string
  start?: number
  end?: number
  quote?: string
  answer?: string
}

export interface DocumentSource {
  name: string
  type: string
  blob: Blob
  fingerprint?: string
}

export interface DocumentMetadata {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  revision?: number
  recoveryReceipt?: string
  archived?: boolean
  trashed?: boolean
  favorite?: boolean
  paper?: string
  collection?: string
  tags?: string[]
  pages?: number
  progress?: number
  showRepeatedMargins?: boolean
  readingBlockId?: string
}

export interface FoliswayDocument extends DocumentMetadata {
  blocks: DocumentBlock[]
  annotations?: Annotation[]
  source?: DocumentSource
  readingBlockId?: string
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function isId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function isRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function isBlockKind(value: unknown): value is DocumentBlock['kind'] {
  return blockKinds.some(kind => kind === value)
}

export function isAnnotationKind(value: unknown): value is Annotation['kind'] {
  return annotationKinds.some(kind => kind === value)
}

export function isDocumentSource(value: unknown): value is DocumentSource {
  return isRecord(value) && typeof value.name === 'string' && typeof value.type === 'string' && value.blob instanceof Blob
}

export function isWritingRows(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 4 && value <= 24
}
