export interface LayoutPage {
  start: number
  end: number
  oversized: boolean
}

export function editorWindow(blockCount: number, position: number, limit = 64) {
  const last = Math.max(0, Math.ceil(blockCount / limit) - 1)
  const page = Math.max(0, Math.min(last, Math.trunc(position / limit)))
  return { start: page * limit, end: Math.min(blockCount, (page + 1) * limit), page, pageCount: last + 1 }
}

export function paginateBlockHeights(heights: readonly number[], capacity: number, firstCapacity = capacity, gap = 0) {
  if (!Number.isFinite(capacity) || capacity <= 0 || !Number.isFinite(firstCapacity) || firstCapacity < 0
    || !Number.isFinite(gap) || gap < 0) {
    throw new RangeError('Reading pages need a positive height and valid space for their content.')
  }

  const pages: LayoutPage[] = []
  let start = 0
  let used = 0
  let available = firstCapacity
  for (const [index, height] of heights.entries()) {
    if (!Number.isFinite(height) || height < 0) throw new RangeError('Reading blocks need a finite height.')
    const spacing = index > start ? gap : 0
    if (index > start && used + spacing + height > available) {
      pages.push({ start, end: index, oversized: used > available })
      start = index
      used = 0
      available = capacity
    }
    used += (index > start ? gap : 0) + height
  }
  pages.push({ start, end: heights.length, oversized: used > available })
  return pages
}

function pixels(value: string) {
  return Number.parseFloat(value) || 0
}

export function measureReadingPages(paper: HTMLElement, pageHeight: number) {
  if (!paper.isConnected || !paper.getClientRects().length) {
    throw new Error('Mount the reading page before measuring its blocks.')
  }
  if (!Number.isFinite(pageHeight) || pageHeight <= 0) throw new RangeError('Reading pages need a positive height.')

  const view = paper.ownerDocument.defaultView
  if (!view) throw new Error('The reading page needs a browser window.')
  const style = view.getComputedStyle(paper)
  const inset = pixels(style.paddingTop) + pixels(style.paddingBottom) + pixels(style.borderTopWidth) + pixels(style.borderBottomWidth)
  const gap = pixels(style.rowGap)
  const capacity = Math.max(1, pageHeight - inset)
  const children = Array.from(paper.children)
  const title = children.find((child) => child.tagName === 'H1')
  const blocks = children.filter((child) => child.classList.contains('block'))
  const blockHeight = (element: Element) => {
    const targetStyle = view.getComputedStyle(element)
    return Math.max(0, element.getBoundingClientRect().height + pixels(targetStyle.marginTop) + pixels(targetStyle.marginBottom))
  }
  const titleHeight = title ? blockHeight(title) : 0
  const titleSpace = titleHeight + (title && blocks.length ? gap : 0)
  const pages = paginateBlockHeights(blocks.map(blockHeight), capacity, Math.max(0, capacity - titleSpace), gap)
  if (titleHeight > capacity || inset > pageHeight) pages[0].oversized = true
  return { blocks, pages }
}
