const captionPrefix = /^(Figure|Fig\.|Table|Diagram|Plate)\s+/iu;
const captionIdentifier = /^(?:\d+(?:[.-](?:\d+|[A-Z]))*[a-zA-Z]?|[A-Z](?:\.\d+)+|[IVXLCDM]+|[A-Z])(?=\s|[.:)–—-]|$)/u;

function sourceBounds(block) {
  const runs = block.source?.runs;
  if (!runs?.length) return undefined;
  const bounds = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, height: 0 };
  for (const run of runs) {
    if (![run.x, run.y, run.width, run.height].every(Number.isFinite)) continue;
    bounds.left = Math.min(bounds.left, run.x);
    bounds.top = Math.min(bounds.top, run.y - run.height);
    bounds.right = Math.max(bounds.right, run.x + run.width);
    bounds.bottom = Math.max(bounds.bottom, run.y);
    bounds.height = Math.max(bounds.height, run.height);
  }
  return bounds.height > 0 ? bounds : undefined;
}

function headingLevels(blocks, boundsByBlock) {
  const heights = [...new Set(blocks.filter((block) => block.kind === 'heading' && !block.repeatedMargin)
    .map((block) => boundsByBlock.get(block)?.height).filter(Boolean))].sort((left, right) => right - left);
  const levels = new Map();
  let rank = 1;
  let topOfTier = heights[0];
  for (const height of heights) {
    if (height < topOfTier * 0.88) {
      rank = Math.min(rank + 1, 6);
      topOfTier = height;
    }
    levels.set(height, rank);
  }
  return levels;
}

function tableRegions(blocks, boundsByBlock) {
  const pages = new Map();
  for (const block of blocks) {
    const bounds = boundsByBlock.get(block);
    if (!block.tableRows?.length || !bounds) continue;
    const tables = pages.get(block.page) ?? new Map();
    pages.set(block.page, tables);
    for (const { tableId } of block.tableRows) {
      const region = tables.get(tableId);
      tables.set(tableId, region ? {
        left: Math.min(region.left, bounds.left),
        top: Math.min(region.top, bounds.top),
        right: Math.max(region.right, bounds.right),
        bottom: Math.max(region.bottom, bounds.bottom),
      } : bounds);
    }
  }
  return pages;
}

function nearbyTable(bounds, regions) {
  if (!bounds || !regions) return undefined;
  let best;
  let closest = Math.max(24, bounds.height * 3);
  for (const [tableId, region] of regions) {
    if (bounds.right < region.left || bounds.left > region.right) continue;
    const distance = Math.max(region.top - bounds.bottom, bounds.top - region.bottom, 0);
    if (distance < closest) {
      best = tableId;
      closest = distance;
    }
  }
  return best;
}

export function addPdfSemantics(blocks) {
  const boundsByBlock = new Map();
  const fallbacks = new Map();
  for (const block of blocks) {
    if (block.kind === 'fallback') fallbacks.set(block.page, block.id);
    if (block.kind === 'heading' || block.tableRows?.length || captionPrefix.test(block.text)) {
      boundsByBlock.set(block, sourceBounds(block));
    }
  }
  const levels = headingLevels(blocks, boundsByBlock);
  const tables = tableRegions(blocks, boundsByBlock);
  return blocks.map((block) => {
    const bounds = boundsByBlock.get(block);
    const headingLevel = block.kind === 'heading' && !block.repeatedMargin ? levels.get(bounds?.height) : undefined;
    const prefixMatch = block.kind === 'paragraph' && !block.tableRows?.length && !block.repeatedMargin && block.text.match(captionPrefix);
    const identifier = prefixMatch && block.text.slice(prefixMatch[0].length).match(captionIdentifier);
    if (!identifier) return headingLevel ? { ...block, headingLevel } : block;
    const label = prefixMatch[0] + identifier[0];
    const prefix = prefixMatch[1].toLowerCase();
    const kind = prefix === 'table' || prefix === 'diagram' ? prefix : 'figure';
    const caption = { kind, label };
    const tableId = kind === 'table' ? nearbyTable(bounds, tables.get(block.page)) : undefined;
    const fallbackId = fallbacks.get(block.page);
    if (tableId) caption.target = { kind: 'table', id: tableId };
    else if (fallbackId) caption.target = { kind: 'original-page', id: fallbackId };
    return { ...block, caption };
  });
}
