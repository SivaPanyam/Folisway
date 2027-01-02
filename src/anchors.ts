import { isRecord } from './document-model.ts'

type Provenance = { page: number; blockId: string }
type Block = { id: string; text: string; page?: number }
type Range = { blockId: string; start?: number; end?: number; quote?: string; prefix?: string; suffix?: string; source?: Provenance; unresolved?: boolean }
type Note = Range & { ranges?: Range[] }
type Change = { start: number; end: number; text: string }
type Transaction = { type: 'edit'; before: Block; after: Block; change?: Change }
  | { type: 'split'; before: Block; left: Block; right: Block; at: number }
  | { type: 'merge'; left: Block; right: Block; after: Block; separator?: string }
type Mapper = (range: Range) => Range[] | undefined

const contextLength = 32

function validRange(range: unknown): range is Range {
  if (!isRecord(range)) return false
  const { blockId, start, end, quote, prefix, suffix, source, unresolved } = range
  if (typeof blockId !== 'string' || !blockId) return false
  if ((start !== undefined || end !== undefined)
    && (typeof start !== 'number' || typeof end !== 'number' || !Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(end) || end <= start)) return false
  if ([quote, prefix, suffix].some(value => value !== undefined && typeof value !== 'string')) return false
  if (source !== undefined && (!isRecord(source) || typeof source.page !== 'number'
    || !Number.isSafeInteger(source.page) || source.page < 1
    || typeof source.blockId !== 'string' || !source.blockId)) return false
  return unresolved === undefined || typeof unresolved === 'boolean'
}

export function validAnchorRanges(note: unknown): note is Note {
  if (!isRecord(note)) return false
  const { ranges } = note
  return validRange(note) && (ranges === undefined
    || (Array.isArray(ranges) && ranges.length > 0 && ranges.every(validRange)))
}

function makeRange(block: Block, start?: number, end?: number, source?: Provenance): Range {
  const range: Range = { blockId: block.id }
  const provenance = source ?? (block.page ? { page: block.page, blockId: block.id } : undefined)
  if (provenance) range.source = provenance
  if (start === undefined && end === undefined) return range
  if (start === undefined || end === undefined || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0
    || end <= start || end > block.text.length) throw new RangeError('Invalid annotation selection.')
  return {
    ...range,
    start,
    end,
    quote: block.text.slice(start, end),
    prefix: block.text.slice(Math.max(0, start - contextLength), start),
    suffix: block.text.slice(end, end + contextLength),
  }
}

function getRanges(note: Note): Range[] {
  if (note.ranges?.length) return note.ranges
  const { blockId, start, end, quote, prefix, suffix, source, unresolved } = note
  return [{ blockId, start, end, quote, prefix, suffix, source, unresolved }]
}

function setRanges<T extends Note>(note: T, ranges: Range[]): T {
  const { start, end, quote, prefix, suffix, source, unresolved, ranges: oldRanges, ...metadata } = note
  return { ...metadata, ...ranges[0], ranges } as T
}

export function attachAnnotation<T extends Note>(note: T, block: Block, start?: number, end?: number) {
  return setRanges(note, [makeRange(block, start, end)])
}

function checkedRange(range: Range, block: Block | undefined) {
  if (!block || range.unresolved) return undefined
  if (range.start === undefined && range.end === undefined) return range
  if (range.start !== undefined && range.end !== undefined && Number.isSafeInteger(range.start) && Number.isSafeInteger(range.end)
    && range.start >= 0 && range.end > range.start && range.end <= block.text.length
    && (range.quote === undefined || block.text.slice(range.start, range.end) === range.quote)) {
    const current = makeRange(block, range.start, range.end, range.source)
    if (range.prefix === undefined || (current.prefix === range.prefix && current.suffix === range.suffix)) return current
  }
  if (!range.quote || (!range.prefix && !range.suffix)) return undefined
  let match = -1
  let start = block.text.indexOf(range.quote)
  while (start !== -1) {
    const end = start + range.quote.length
    const prefix = block.text.slice(Math.max(0, start - contextLength), start)
    const suffix = block.text.slice(end, end + contextLength)
    if (prefix === range.prefix && suffix === range.suffix) {
      if (match !== -1) return undefined
      match = start
    }
    start = block.text.indexOf(range.quote, start + 1)
  }
  return match === -1 ? undefined : makeRange(block, match, match + range.quote.length, range.source)
}

export function resolveAnnotation(note: Note, blocks: Block[] | Map<string, Block>) {
  const available = Array.isArray(blocks) ? new Map(blocks.map(block => [block.id, block])) : blocks
  const ranges = getRanges(note).map(range => checkedRange(range, available.get(range.blockId))
    ?? { ...range, unresolved: true })
  const state = ranges.some(range => range.unresolved) ? 'unresolved' : 'resolved'
  return { state, ranges }
}

function checkedChange(before: string, after: string, change: Change) {
  const { start, end, text } = change
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0
    || end < start || end > before.length || typeof text !== 'string'
    || before.slice(0, start) + text + before.slice(end) !== after) {
    throw new RangeError('Annotation edit does not match the document transaction.')
  }
  return change
}

function inferChanges(before: string, after: string) {
  let prefix = 0
  const limit = Math.min(before.length, after.length)
  while (prefix < limit && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (suffix < limit && before.at(-suffix - 1) === after.at(-suffix - 1)) suffix++
  const unchanged = Math.min(limit, prefix + suffix)
  const earliest = unchanged - suffix
  const latest = prefix
  const removed = before.length - unchanged
  const inserted = after.length - unchanged
  return [earliest, latest].map(start => ({
    start,
    end: start + removed,
    text: after.slice(start, start + inserted),
  }))
}

function mappedEdit(range: Range, change: Change): [number, number] | undefined {
  const { start, end, text } = change
  if (range.start === undefined || range.end === undefined) return
  const delta = text.length - (end - start)
  if (end <= range.start) return [range.start + delta, range.end + delta]
  if (start >= range.end) return [range.start, range.end]
  if (start <= range.start && end >= range.end) return undefined
  const nextStart = start < range.start ? start + text.length : range.start
  const nextEnd = end >= range.end ? start : range.end + delta
  return [nextStart, nextEnd]
}

function mapEdit(before: Block, after: Block, change?: Change): Mapper {
  if (before.id !== after.id) throw new RangeError('An edit must keep the block ID.')
  const changes = change ? [checkedChange(before.text, after.text, change)] : inferChanges(before.text, after.text)
  return range => {
    if (range.start === undefined || before.text === after.text) return [range]
    const first = mappedEdit(range, changes[0])
    const last = mappedEdit(range, changes[changes.length - 1])
    if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) return undefined
    return [makeRange(after, ...first, range.source)]
  }
}

function mapSplit(before: Block, left: Block, right: Block, at: number): Mapper {
  if (!Number.isSafeInteger(at) || at <= 0 || at >= before.text.length || left.id === right.id
    || left.text !== before.text.slice(0, at) || right.text !== before.text.slice(at)) {
    throw new RangeError('Annotation split does not match the document transaction.')
  }
  return range => {
    if (range.start === undefined || range.end === undefined) return [makeRange(left, undefined, undefined, range.source)]
    const ranges = []
    if (range.start < at) ranges.push(makeRange(left, range.start, Math.min(at, range.end), range.source))
    if (range.end > at) ranges.push(makeRange(right, Math.max(0, range.start - at), range.end - at, range.source))
    return ranges
  }
}

function mapMerge(left: Block, right: Block, after: Block, separator = ''): Mapper {
  if (left.id === right.id || typeof separator !== 'string' || after.text !== left.text + separator + right.text) {
    throw new RangeError('Annotation merge does not match the document transaction.')
  }
  const rightOffset = left.text.length + separator.length
  return range => {
    const offset = range.blockId === right.id ? rightOffset : 0
    if (range.start === undefined || range.end === undefined) return [makeRange(after, undefined, undefined, range.source)]
    return [makeRange(after, range.start + offset, range.end + offset, range.source)]
  }
}

export function remapAnnotations<T extends Note>(notes: T[], transaction: Transaction): T[] {
  let before: Block[]
  let map: Mapper
  switch (transaction.type) {
    case 'edit':
      before = [transaction.before]
      map = mapEdit(transaction.before, transaction.after, transaction.change)
      break
    case 'split':
      before = [transaction.before]
      map = mapSplit(transaction.before, transaction.left, transaction.right, transaction.at)
      break
    case 'merge':
      before = [transaction.left, transaction.right]
      map = mapMerge(transaction.left, transaction.right, transaction.after, transaction.separator)
      break
    default:
      throw new RangeError('Unsupported annotation transaction.')
  }
  return notes.map(note => {
    let touched = false
    const ranges = getRanges(note).flatMap(range => {
      const block = before.find(candidate => candidate.id === range.blockId)
      if (!block || range.unresolved) return [range]
      touched = true
      const current = checkedRange(range, block)
      return (current && map(current)) ?? [{ ...range, unresolved: true }]
    })
    return touched ? setRanges(note, ranges) : note
  })
}
