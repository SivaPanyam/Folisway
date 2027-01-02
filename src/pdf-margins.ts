import type { PdfMargin, PdfPageBlock } from './pdf-geometry.ts'

const minimumOccurrences = 3;
const marginSize = 0.13;
const baselineTolerance = 0.025;
const romanDigits: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };

function romanNumber(text: string) {
  const numeral = text.toUpperCase();
  if (!/^(?=[MDCLXVI]+$)M{0,4}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/u.test(numeral)) return undefined;
  let value = 0;
  for (const [index, letter] of [...numeral].entries()) {
    const digit = romanDigits[letter];
    const following = romanDigits[numeral[index + 1]] ?? 0;
    value += digit < following ? -digit : digit;
  }
  return value;
}

function numberPattern(text: string, page: number) {
  const match = text.match(/^(page\s+)?(?:[-–—]\s*)?(\d{1,8}|[ivxlcdm]+)(?:\s*(?:\/|of)\s*(\d{1,8}))?(?:\s*[-–—])?$/u);
  if (!match) return undefined;
  const [, prefix, numeral, total] = match;
  const decimal = /^\d/u.test(numeral);
  const number = decimal ? Number(numeral) : romanNumber(numeral);
  if (number === undefined || number < 1 || (total && number > Number(total))) return undefined;
  return [prefix?.trim() ?? '', decimal ? 'decimal' : 'roman', total ?? '', number - page].join('|');
}

interface MarginCandidate extends Omit<PdfMargin, 'occurrences'> { block: PdfPageBlock; signature: string; baseline: number }

function candidate(block: PdfPageBlock, pageHeight?: number): MarginCandidate | undefined {
  const runs = block.source?.runs;
  if (!pageHeight || !runs?.length || !block.text || block.text.length > 180) return undefined;
  let first = Infinity;
  let last = -Infinity;
  for (const run of runs) {
    first = Math.min(first, (run.y - run.height) / pageHeight);
    last = Math.max(last, run.y / pageHeight);
  }
  const kind = last <= marginSize ? 'header' : first >= 1 - marginSize ? 'footer' : undefined;
  if (!kind) return undefined;
  const text = block.text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  const number = numberPattern(text, block.page);
  const match = number === undefined ? 'text' : 'page-number';
  return { block, kind, match, signature: JSON.stringify([kind, match, number ?? text]), baseline: last };
}

function hasBodyText(block: PdfPageBlock, pageHeight?: number) {
  return Boolean(pageHeight && block.source?.runs.some((run) => run.y / pageHeight > marginSize && (run.y - run.height) / pageHeight < 1 - marginSize));
}

function hasRecurringPages(pages: number[], total: number) {
  if (pages.length < minimumOccurrences) return false;
  if (pages.length >= Math.ceil(total * 0.6)) return true;
  const streak = new Map<number, { consecutive: number; alternating: number }>();
  for (const page of pages) {
    const consecutive = (streak.get(page - 1)?.consecutive ?? 0) + 1;
    const alternating = (streak.get(page - 2)?.alternating ?? 0) + 1;
    if (consecutive >= minimumOccurrences || alternating >= minimumOccurrences + 1) return true;
    streak.set(page, { consecutive, alternating });
  }
  return false;
}

export function markRepeatedMargins(blocks: PdfPageBlock[], pageProperties: { page: number; height: number }[]) {
  if (pageProperties.length < minimumOccurrences) return blocks;
  const heightByPage = new Map(pageProperties.map(({ page, height }) => [page, height]));
  const bodyPages = new Set(blocks.filter((block) => hasBodyText(block, heightByPage.get(block.page))).map((block) => block.page));
  const groups = new Map<string, MarginCandidate[]>();
  for (const block of blocks) {
    if (!bodyPages.has(block.page)) continue;
    const item = candidate(block, heightByPage.get(block.page));
    if (!item) continue;
    const items = groups.get(item.signature) ?? [];
    items.push(item);
    groups.set(item.signature, items);
  }
  const matched = new Map<PdfPageBlock, PdfMargin>();
  for (const group of groups.values()) {
    const ordered = group.sort((left, right) => left.baseline - right.baseline);
    let cluster: MarginCandidate[] = [];
    for (const item of ordered) {
      if (cluster.length && item.baseline - cluster[0].baseline > baselineTolerance) {
        markCluster(cluster, bodyPages.size, matched);
        cluster = [];
      }
      cluster.push(item);
    }
    markCluster(cluster, bodyPages.size, matched);
  }
  return blocks.map((block) => matched.has(block) ? { ...block, repeatedMargin: matched.get(block) } : block);
}

function markCluster(cluster: MarginCandidate[], totalPages: number, matched: Map<PdfPageBlock, PdfMargin>) {
  const pages = [...new Set(cluster.map(({ block }) => block.page))].sort((left, right) => left - right);
  if (!hasRecurringPages(pages, totalPages)) return;
  for (const { block, kind, match } of cluster) matched.set(block, { kind, match, occurrences: pages.length });
}
