import fontkit from '@pdf-lib/fontkit'
import { PDFDocument, rgb } from 'pdf-lib'
import { resolveAnnotation } from './anchors.js'
import { inkRadius, pointsFor, settingsFor } from './ink-strokes.js'
import { wrapText } from './text-layout.ts'

const pageSize = [595.28, 841.89]
const margin = 54
const ink = rgb(0.14, 0.18, 0.15)
const highlight = rgb(1, 0.9, 0.59)

export async function createPdf(record, fontBytes, { annotated = false } = {}) {
  const output = await PDFDocument.create()
  output.registerFontkit(fontkit)
  const font = await output.embedFont(fontBytes, { subset: true })
  const characters = new Set(font.getCharacterSet())
  const width = pageSize[0] - margin * 2
  let page
  let y
  function addPage() {
    page = output.addPage(pageSize)
    y = pageSize[1] - margin
  }
  function ensureSpace(height) {
    if (!page || y - height < margin) addPage()
  }
  function write(text, size, notes = []) {
    for (const character of text) {
      if (character === '\r' || character === '\n' || character === '\t' || characters.has(character.codePointAt(0))) continue
      throw new Error('The PDF export font cannot represent ' + character + '. Use print or export the text to preserve it.')
    }
    const lineHeight = size * 1.48
    const printable = value => value.replaceAll('\t', '    ')
    const measure = value => font.widthOfTextAtSize(printable(value), size)
    const lines = wrapText(text, width, measure)
    for (const line of lines) {
      ensureSpace(lineHeight)
      for (const range of notes) {
        const start = Math.max(line.start, range.start)
        const end = Math.min(line.end, range.end)
        if (start >= end) continue
        const x = margin + measure(text.slice(line.start, start))
        const width = measure(text.slice(start, end))
        if (range.kind === 'highlight') page.drawRectangle({ x, y: y - size * 1.2, width, height: size * 1.2, color: highlight })
        else {
          const baseline = y - size * (range.kind === 'underline' ? 1.08 : 0.72)
          page.drawLine({ start: { x, y: baseline }, end: { x: x + width, y: baseline }, color: ink, thickness: 0.75 })
        }
      }
      if (line.text) page.drawText(printable(line.text), { x: margin, y: y - size, size, font, color: ink })
      y -= lineHeight
    }
    y -= size * 0.55
  }
  const blocks = new Map(record.blocks.map(block => [block.id, block]))
  const resolvedNotes = new Map()
  const appendix = []
  if (annotated) {
    for (const note of record.annotations ?? []) {
      const resolution = resolveAnnotation(note, blocks)
      if (resolution.state === 'resolved' && ['highlight', 'underline', 'strikethrough'].includes(note.kind)) {
        for (const range of resolution.ranges) {
          if (!resolvedNotes.has(range.blockId)) resolvedNotes.set(range.blockId, [])
          resolvedNotes.get(range.blockId).push({ ...range, kind: note.kind })
        }
      }
      if (['comment', 'bookmark', 'important', 'flashcard'].includes(note.kind) || resolution.state === 'unresolved') {
        appendix.push((resolution.state === 'unresolved' ? 'Unresolved ' : '') + note.kind + ': ' + (note.text || note.quote || note.kind))
      }
    }
  }
  output.setTitle(record.title)
  output.setCreator('Folisway')
  write(record.title, 24)
  for (const block of record.blocks) {
    if (block.repeatedMargin && !record.showRepeatedMargins) continue
    write(block.text, block.kind === 'heading' ? 16 : 11, resolvedNotes.get(block.id))
    if (block.kind !== 'writing') continue
    const height = 115
    ensureSpace(height)
    for (const stroke of block.strokes ?? []) {
      const points = pointsFor(stroke)
      const style = settingsFor(stroke)
      const color = style.color ? rgb(0.93, 0.79, 0.2) : ink
      const position = ([x, pointY]) => ({ x: margin + x * width / 600, y: y - pointY * height / 210 })
      for (let point = 1; point < points.length; point++) {
        page.drawLine({ start: position(points[point - 1]), end: position(points[point]), color,
          thickness: inkRadius(style, points[point][2]), opacity: style.opacity })
      }
      if (points.length === 1) page.drawCircle({ ...position(points[0]), size: inkRadius(style, points[0][2]) / 2, color, opacity: style.opacity })
    }
    y -= height + 8
  }
  if (appendix.length) {
    write('Annotations', 16)
    for (const note of appendix) write(note, 11)
  }
  return output.save()
}
