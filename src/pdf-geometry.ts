export interface PdfRun {
  raw: string
  x: number
  y: number
  width: number
  height: number
  direction?: string
}

interface TableCell { column: number; text: string; start: number; end: number }
interface TableRow<Cell> { tableId: string; row: number; columnCount: number; cells: Cell[] }
interface GeometryRow { y: number; height: number; runs: PdfRun[]; column?: 'left' | 'right'; tableRow?: TableRow<PdfRun[]> }
interface GeometryLine extends Omit<GeometryRow, 'tableRow'> { x: number; text: string; tableRow?: TableRow<TableCell> }
interface GeometryBlock { id: string; kind: 'heading' | 'paragraph'; page: number; text: string; source: { runs: PdfRun[] }; tableRows?: TableRow<TableCell>[] }
interface SourceFallback { id: string; kind: 'fallback'; page: number; text: string }

export interface PdfMargin {
  kind: 'header' | 'footer'
  match: 'text' | 'page-number'
  occurrences: number
}

export interface PdfCaption {
  kind: 'figure' | 'table' | 'diagram'
  label: string
  target?: { kind: 'table' | 'original-page'; id: string }
}

export interface PdfPageBlock {
  id: string
  kind: GeometryBlock['kind'] | SourceFallback['kind']
  text: string
  page: number
  source?: { runs: PdfRun[] }
  tableRows?: TableRow<TableCell>[]
  repeatedMargin?: PdfMargin
  headingLevel?: number
  caption?: PdfCaption
}

const horizontalOrder = (left: PdfRun, right: PdfRun) => left.x - right.x;

export function hasUnmappedGlyphs(runs: readonly PdfRun[]) {
  return runs.some(run => run.raw.includes('\u0000') || run.raw.includes('\uFFFD'));
}

export function normalizePdfText(text: string) {
  return text.normalize('NFC')
    .replace(/[\uFB00-\uFB06]/gu, (ligature) => ligature.normalize('NFKC'))
    .replace(/[\u00A0\t]/gu, ' ')
    .replaceAll('\u00AD', '');
}

function groupRows(runs: readonly PdfRun[]) {
  const rows: GeometryRow[] = [];
  const seen = new Set();
  for (const run of [...runs].sort((left, right) => left.y - right.y || horizontalOrder(left, right))) {
    if (!run.raw.trim()) continue;
    const key = JSON.stringify([run.raw, run.x, run.y, run.width, run.height]);
    if (seen.has(key)) continue;
    seen.add(key);
    const row = rows.at(-1);
    if (row && Math.abs(run.y - row.y) <= Math.max(2, Math.min(run.height, row.height) * 0.35)) {
      row.runs.push(run);
      row.height = Math.max(row.height, run.height);
    } else {
      rows.push({ y: run.y, height: run.height, runs: [run] });
    }
  }
  return rows;
}

function locateGutter(rows: GeometryRow[], width: number) {
  const gaps = [];
  for (const row of rows) {
    const ordered = row.runs.sort(horizontalOrder);
    let rightEdge = -Infinity;
    for (const run of ordered) {
      const start = Math.max(rightEdge + 6, width * 0.3);
      const end = Math.min(run.x - 6, width * 0.7);
      if (Number.isFinite(rightEdge) && end - start >= Math.max(10, row.height)) {
        gaps.push({ row, start, end });
      }
      rightEdge = Math.max(rightEdge, run.x + run.width);
    }
  }
  const events = gaps.flatMap(({ start, end }) => [[start, 1], [end, -1]])
    .sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  let active = 0;
  let bestCount = 0;
  let bestPoint;
  for (const [index, [position, change]] of events.entries()) {
    active += change;
    const next = events[index + 1]?.[0];
    if (active > bestCount && next !== undefined && next > position) {
      bestCount = active;
      bestPoint = (position + next) / 2;
    }
  }
  return bestCount >= Math.max(3, Math.ceil(rows.length * 0.25)) ? bestPoint : undefined;
}

function median(values: number[]) {
  const ordered = [...values].sort((left, right) => left - right);
  return ordered[Math.floor(ordered.length / 2)] ?? 0;
}

function readingBands(rows: GeometryRow[]) {
  if (!rows.length) return [];
  const typicalHeight = median(rows.map((row) => row.height));
  const baselines = rows.slice(1).map((row, index) => row.y - rows[index].y);
  const typicalSpacing = median(baselines.filter((gap) => gap >= typicalHeight * 0.45));
  const separation = Math.max(48, typicalHeight * 4, typicalSpacing * 3.5);
  const bands: GeometryRow[][] = [[rows[0]]];
  for (const [index, row] of rows.slice(1).entries()) {
    if (baselines[index] >= separation) bands.push([]);
    bands[bands.length - 1].push(row);
  }
  return bands;
}

function separatedCells(row: GeometryRow) {
  const cells: PdfRun[][] = [];
  let right = -Infinity;
  for (const run of [...row.runs].sort(horizontalOrder)) {
    if (!cells.length || run.x - right > Math.max(14, row.height * 1.5)) cells.push([]);
    cells[cells.length - 1].push(run);
    right = Math.max(right, run.x + run.width);
  }
  return cells;
}

function alignedCellRows(rows: GeometryRow[]) {
  if (rows.length < 3 || rows.length > 12) return [];
  const required = Math.max(3, Math.ceil(rows.length * 0.6));
  const candidates = rows.map((row) => ({ row, cells: separatedCells(row) })).filter(({ cells }) => cells.length >= 3);
  if (candidates.length < required) return [];
  const tolerance = Math.max(4, median(rows.map((row) => row.height)) * 0.6);
  for (const { cells: anchor } of candidates) {
    const aligned = candidates.filter(({ cells }) => cells.length === anchor.length
      && cells.every(([run], index) => Math.abs(run.x - anchor[index][0].x) <= tolerance));
    if (aligned.length >= required) return aligned;
  }
  return [];
}

function orderRows(rows: GeometryRow[], gutter?: number) {
  if (gutter === undefined) return rows;
  const ordered: GeometryRow[] = [];
  let left: GeometryRow[] = [];
  let right: GeometryRow[] = [];
  for (const row of rows) {
    if (row.runs.some((run) => run.x < gutter && run.x + run.width > gutter)) {
      ordered.push(...left, ...right, row);
      left = [];
      right = [];
      continue;
    }
    const leftRuns = row.runs.filter((run) => run.x < gutter);
    const rightRuns = row.runs.filter((run) => run.x >= gutter);
    if (leftRuns.length) left.push({ ...row, runs: leftRuns, column: 'left' });
    if (rightRuns.length) right.push({ ...row, runs: rightRuns, column: 'right' });
  }
  return [...ordered, ...left, ...right];
}

function lineFromRow(row: GeometryRow): GeometryLine {
  const leftToRight = [...row.runs].sort(horizontalOrder);
  const rightToLeft = leftToRight.every((run) => run.direction === 'rtl');
  const ordered = rightToLeft ? leftToRight.reverse() : leftToRight;
  const offsets = new Map<PdfRun, { start: number; end: number }>();
  let text = '';
  let previous: PdfRun | undefined;
  for (const run of ordered) {
    const gap = !previous ? 0 : rightToLeft
      ? previous.x - (run.x + run.width)
      : run.x - (previous.x + previous.width);
    if (gap >= Math.min(run.height, previous?.height ?? run.height) * 0.16 && !text.endsWith(' ') && !run.raw.startsWith(' ')) {
      text += ' ';
    }
    const start = text.length;
    text += normalizePdfText(run.raw);
    if (row.tableRow) offsets.set(run, { start, end: text.length });
    previous = run;
  }
  const { tableRow, ...geometry } = row;
  const line: GeometryLine = { ...geometry, runs: ordered, text: text.trim(), x: Math.min(...ordered.map((run) => run.x)) };
  if (tableRow) {
    const leadingWhitespace = text.length - text.trimStart().length;
    const groups = rightToLeft ? tableRow.cells.toReversed() : tableRow.cells;
    const cells = groups.map((runs, index) => {
      const ranges = runs.map((run) => {
        const range = offsets.get(run);
        if (!range) throw new Error('A table cell referenced a run outside its row.');
        return range;
      });
      const starts = ranges.map(({ start }) => start);
      const ends = ranges.map(({ end }) => end);
      const groupStart = Math.min(...starts);
      const slice = text.slice(groupStart, Math.max(...ends));
      const value = slice.trim();
      const start = Math.min(line.text.length, Math.max(0, groupStart + slice.length - slice.trimStart().length - leadingWhitespace));
      return { column: index + 1, text: value, start, end: start + value.length };
    });
    line.tableRow = { ...tableRow, cells };
  }
  return line;
}

function joinLines(previous: GeometryLine, next: GeometryLine) {
  if (/\u00AD\s*$/u.test(previous.runs.at(-1)?.raw ?? '')) return '';
  if (previous.text.endsWith('-') && /^\p{Ll}/u.test(next.text)) return '';
  return ' ';
}

export function reconstructPage(runs: readonly PdfRun[], page: number, width: number): (GeometryBlock | SourceFallback)[] {
  const rows = groupRows(runs);
  let tableNumber = 0;
  const ordered = readingBands(rows).flatMap((band) => {
    const aligned = alignedCellRows(band);
    if (!aligned.length) return orderRows(band, locateGutter(band, width));
    const tableId = `page-${page}-table-${++tableNumber}`;
    const tableRows = new Map(aligned.map(({ row, cells }, index) => [row, {
      tableId, row: index + 1, columnCount: cells.length, cells,
    }]));
    return band.map((row) => tableRows.has(row) ? { ...row, tableRow: tableRows.get(row) } : row);
  });
  const lines = ordered.map(lineFromRow).filter((line) => line.text);
  if (!lines.length) {
    return [{ id: `page-${page}-original`, kind: 'fallback', page, text: 'No editable text was found. Open the original page to view its contents.' }];
  }
  const bodyHeight = median(lines.map((line) => line.height));
  const blocks: GeometryBlock[] = [];
  let previous: GeometryLine | undefined;
  for (const line of lines) {
    const kind = line.height >= bodyHeight * 1.3 && line.text.length <= 160 ? 'heading' : 'paragraph';
    const gap = line.y - (previous?.y ?? line.y);
    const current = blocks.at(-1);
    if (previous && current?.kind === 'paragraph' && kind === current.kind && gap > 0
      && gap <= Math.max(line.height, previous.height) * 1.7
      && Math.abs(line.x - previous.x) <= line.height * 1.25 && line.column === previous.column) {
      const separator = joinLines(previous, line);
      const offset = current.text.length + separator.length;
      current.text += separator + line.text;
      current.source.runs.push(...line.runs);
      appendTableRow(current, line, offset);
    } else {
      const block: GeometryBlock = { id: `page-${page}-block-${blocks.length + 1}`, kind, text: line.text, page, source: { runs: [...line.runs] } };
      appendTableRow(block, line, 0);
      blocks.push(block);
    }
    previous = line;
  }
  return blocks;
}

function appendTableRow(block: GeometryBlock, line: GeometryLine, offset: number) {
  if (!line.tableRow) return;
  const cells = line.tableRow.cells.map(cell => ({ ...cell, start: cell.start + offset, end: cell.end + offset }));
  (block.tableRows ??= []).push({ ...line.tableRow, cells });
}
