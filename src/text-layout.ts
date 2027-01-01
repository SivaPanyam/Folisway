export interface MeasuredSlice {
  text: string
  start: number
  end: number
}

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

export function wrapText(text: string, width: number, measure: (text: string) => number): MeasuredSlice[] {
  if (!Number.isFinite(width) || width <= 0) throw new RangeError('The line width must be positive.')
  const lines: MeasuredSlice[] = []
  let start = 0
  let end = 0
  for (const token of text.matchAll(/\r\n|[\n\r]|[^\S\r\n]+|[^\s]+/gu)) {
    const value = token[0]
    const offset = token.index
    if (value === '\n' || value === '\r' || value === '\r\n') {
      lines.push({ text: text.slice(start, end), start, end })
      start = end = offset + value.length
      continue
    }
    if (measure(text.slice(start, offset + value.length)) <= width) {
      end = offset + value.length
      continue
    }
    if (end > start) lines.push({ text: text.slice(start, end), start, end })
    start = end = offset
    for (const { segment, index } of graphemes.segment(value)) {
      const segmentStart = offset + index
      const segmentEnd = segmentStart + segment.length
      if (segmentStart > start && measure(text.slice(start, segmentEnd)) > width) {
        lines.push({ text: text.slice(start, segmentStart), start, end: segmentStart })
        start = segmentStart
      }
      end = segmentEnd
    }
  }
  lines.push({ text: text.slice(start, end), start, end })
  return lines
}
