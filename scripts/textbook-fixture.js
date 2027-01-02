import { deflateSync } from 'node:zlib'

const bodySentences = [
  'Record slope, soil depth, and local vegetation.',
  'Use the reference line before placing each marker.',
  'Compare water levels at the upstream station.',
  'Adjust field observations for the surface angle.',
  'Repeat the measurement before moving the tape.',
  'The sampling grid follows existing boundary lines.',
]

function pdfStream(content, dictionary = '') {
  const compressed = deflateSync(content)
  return Buffer.concat([
    Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode ${dictionary} >>\nstream\n`),
    compressed,
    Buffer.from('\nendstream'),
  ])
}

function raster() {
  return Buffer.from(Array.from({ length: 160 * 120 }, (_, index) => {
    const x = index % 160
    const y = Math.floor(index / 160)
    if (x < 8 || x > 151 || y < 8 || y > 111) return 250
    return ((x * 3 + y * 5) % 37) < 8 ? 44 : 123 + Math.floor(y * 0.75)
  }))
}

function composePage(page) {
  const id = `p${String(page).padStart(4, '0')}`
  const commands = []
  const text = []
  const markers = []
  const emit = (x, y, size, value, font = 'F1') => {
    commands.push(`BT /${font} ${size} Tf ${x} ${y} Td (${value.replace(/[\\()]/gu, '\\$&')}) Tj ET`)
    text.push(value)
    if (value.startsWith(id)) markers.push(value.split(' ')[0])
  }
  if (page % 17 === 0) {
    return { content: 'q 492 0 0 650 60 71 cm /Im1 Do Q', region: 'scan', text, markers }
  }
  emit(44, 762, 8, 'RIDGE FIELD MANUAL')
  emit(43, 723, 15, `${id}h Survey practice for ridges, basins, and waterways`, 'F2')
  const doubleColumn = page % 3 !== 0
  for (const [columnIndex, column] of (doubleColumn ? ['a', 'b'] : ['a']).entries()) {
    const x = columnIndex === 0 ? 44 : 324
    for (let line = 0; line < (doubleColumn ? 30 : 32); line += 1) {
      const sentence = bodySentences[(page + line + columnIndex) % bodySentences.length]
      const additional = doubleColumn ? '' : ` ${bodySentences[(page + line + 2) % bodySentences.length]}`
      emit(x, 688 - line * 15, doubleColumn ? 9 : 10, `${id}${column}${String(line + 1).padStart(2, '0')} ${sentence}${additional}`)
    }
  }
  let region = 'none'
  switch (page % 5) {
    case 0:
      region = 'table'
      for (const y of [182, 163, 144, 125, 106, 87]) commands.push(`0.5 w 44 ${y} m 568 ${y} l S`)
      for (const x of [44, 218, 393, 568]) commands.push(`0.5 w ${x} 87 m ${x} 182 l S`)
      for (let row = 0; row < 5; row += 1) {
        const y = 169 - row * 19
        emit(49, y, 9, `${id}t${row}a ${row ? 'Upper ridge ' + row : 'Station'}`)
        emit(223, y, 9, `${id}t${row}b ${row ? 40 + row * 7 : 'Elevation'}`)
        emit(398, y, 9, `${id}t${row}c ${row ? 12 + row * 3 : 'Samples'}`)
      }
      break
    case 1:
      region = 'image'
      commands.push('q 250 0 0 107 168 82 cm /Im1 Do Q')
      emit(164, 69, 8, `${id}i01 Figure. Simulated exposure survey.`)
      break
    case 2:
      region = 'diagram'
      commands.push('1 w 66 110 m 140 178 l 209 142 l 282 167 l 400 110 l S', '0.5 w 65 106 m 420 106 l S')
      emit(73, 90, 10, `${id}e01 y = x`)
      emit(141, 94, 7, '2')
      emit(149, 90, 10, '+ 2x + 1')
      break
    default:
      emit(46, 154, 8, `${id}n01 Field check. Verify the reference station before collecting samples.`)
  }
  emit(262, 27, 8, `Page ${page} of 1000`)
  return { content: commands.join('\n'), region, doubleColumn, text, markers }
}

export function fixture(pageCount) {
  const pages = Array.from({ length: pageCount }, (_, index) => composePage(index + 1))
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((_, index) => `${6 + index * 2} 0 R`).join(' ')}] /Count ${pageCount} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    pdfStream(raster(), '/Type /XObject /Subtype /Image /Width 160 /Height 120 /ColorSpace /DeviceGray /BitsPerComponent 8'),
  ]
  for (const [index, page] of pages.entries()) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${7 + index * 2} 0 R /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << /Im1 5 0 R >> >> >>`)
    objects.push(pdfStream(Buffer.from(page.content)))
  }
  const chunks = [Buffer.from('%PDF-1.7\n')]
  let length = chunks[0].length
  const offsets = []
  for (const [index, object] of objects.entries()) {
    offsets.push(length)
    const entry = Buffer.concat([Buffer.from(`${index + 1} 0 obj\n`), Buffer.from(object), Buffer.from('\nendobj\n')])
    chunks.push(entry)
    length += entry.length
  }
  const entries = offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`))
  return {
    source: Buffer.concat(chunks),
    truth: pages.map(({ content, ...page }) => page),
  }
}
