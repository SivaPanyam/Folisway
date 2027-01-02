import assert from 'node:assert/strict'
import test from 'node:test'
import { editorWindow, paginateBlockHeights } from '../src/layout-reader.ts'

test('editor windows expose every block in order and clamp after edits', () => {
  const visited = []
  for (const position of [0, 64, 128]) {
    const range = editorWindow(135, position)
    for (let index = range.start; index < range.end; index++) visited.push(index)
  }
  assert.deepEqual(visited, Array.from({ length: 135 }, (_, index) => index))
  assert.deepEqual(editorWindow(65, 200), { start: 64, end: 65, page: 1, pageCount: 2 })
  assert.deepEqual(editorWindow(0, -1), { start: 0, end: 0, page: 0, pageCount: 1 })
})

test('packs measured blocks in order with a smaller first page and inter-block gaps', () => {
  assert.deepEqual(paginateBlockHeights([31, 40, 35, 65, 15], 100, 75, 5), [
    { start: 0, end: 1, oversized: false },
    { start: 1, end: 3, oversized: false },
    { start: 3, end: 5, oversized: false },
  ])
})

test('keeps oversized blocks on reachable pages and leaves an empty document a page', () => {
  assert.deepEqual(paginateBlockHeights([25, 135, 44, 50, 180], 100, 0), [
    { start: 0, end: 1, oversized: true },
    { start: 1, end: 2, oversized: true },
    { start: 2, end: 4, oversized: false },
    { start: 4, end: 5, oversized: true },
  ])
  assert.deepEqual(paginateBlockHeights([], 100), [{ start: 0, end: 0, oversized: false }])
})

test('every generated layout preserves order, covers all blocks, and uses its height budget', () => {
  let state = 127
  const next = (limit) => {
    state = (state * 48271) % 2147483647
    return state % limit
  }
  for (let trial = 0; trial < 250; trial += 1) {
    const capacity = 1 + next(800)
    const firstCapacity = next(capacity + 1)
    const gap = next(20)
    const heights = Array.from({ length: 1 + next(50) }, () => next(700))
    const pages = paginateBlockHeights(heights, capacity, firstCapacity, gap)
    let end = 0
    for (const [index, page] of pages.entries()) {
      assert.equal(page.start, end)
      assert.ok(page.end > page.start)
      const count = page.end - page.start
      const available = index === 0 ? firstCapacity : capacity
      const used = heights.slice(page.start, page.end).reduce((sum, height) => sum + height, 0) + gap * (count - 1)
      assert.equal(page.oversized, used > available)
      if (page.oversized) assert.equal(count, 1)
      end = page.end
    }
    assert.equal(end, heights.length)
  }
})
