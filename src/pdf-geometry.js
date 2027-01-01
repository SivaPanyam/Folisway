const horizontalOrder = (left, right) => left.x - right.x;

export function normalizePdfText(text) {
  return text.normalize('NFC')
    .replace(/[\uFB00-\uFB06]/gu, (ligature) => ligature.normalize('NFKC'))
    .replace(/[\u00A0\t]/gu, ' ')
    .replaceAll('\u00AD', '');
}

function groupRows(runs) {
  const rows = [];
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

function locateGutter(rows, width) {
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
    if (active > bestCount && next > position) {
      bestCount = active;
      bestPoint = (position + next) / 2;
    }
  }
  return bestCount >= Math.max(3, Math.ceil(rows.length * 0.25)) ? bestPoint : undefined;
}

function orderRows(rows, gutter) {
  if (gutter === undefined) return rows;
  const ordered = [];
  let left = [];
  let right = [];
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

function lineFromRow(row) {
  const leftToRight = [...row.runs].sort(horizontalOrder);
  const rightToLeft = leftToRight.every((run) => run.direction === 'rtl');
  const ordered = rightToLeft ? leftToRight.reverse() : leftToRight;
  let text = '';
  let previous;
  for (const run of ordered) {
    const gap = !previous ? 0 : rightToLeft
      ? previous.x - (run.x + run.width)
      : run.x - (previous.x + previous.width);
    if (gap >= Math.min(run.height, previous?.height ?? run.height) * 0.16 && !text.endsWith(' ') && !run.raw.startsWith(' ')) {
      text += ' ';
    }
    text += normalizePdfText(run.raw);
    previous = run;
  }
  return { ...row, runs: ordered, text: text.trim(), x: Math.min(...ordered.map((run) => run.x)) };
}

function joinLines(previous, next) {
  if (/\u00AD\s*$/u.test(previous.runs.at(-1).raw)) return '';
  if (previous.text.endsWith('-') && /^\p{Ll}/u.test(next.text)) return '';
  return ' ';
}

export function reconstructPage(runs, page, width) {
  const rows = groupRows(runs);
  const lines = orderRows(rows, locateGutter(rows, width)).map(lineFromRow).filter((line) => line.text);
  if (!lines.length) {
    return [{ id: `page-${page}-original`, kind: 'fallback', page, text: 'No editable text was found. Open the original page to view its contents.' }];
  }
  const heights = lines.map((line) => line.height).sort((left, right) => left - right);
  const bodyHeight = heights[Math.floor(heights.length / 2)];
  const blocks = [];
  let previous;
  for (const line of lines) {
    const kind = line.height >= bodyHeight * 1.3 && line.text.length <= 160 ? 'heading' : 'paragraph';
    const gap = line.y - (previous?.y ?? line.y);
    const current = blocks.at(-1);
    const continues = current?.kind === 'paragraph' && kind === current.kind && gap > 0
      && gap <= Math.max(line.height, previous.height) * 1.7
      && Math.abs(line.x - previous.x) <= line.height * 1.25 && line.column === previous.column;
    if (continues) {
      current.text += joinLines(previous, line) + line.text;
      current.source.runs.push(...line.runs);
    } else {
      blocks.push({ id: `page-${page}-block-${blocks.length + 1}`, kind, text: line.text, page, source: { runs: [...line.runs] } });
    }
    previous = line;
  }
  return blocks;
}
