import assert from 'node:assert/strict'
import test from 'node:test'
import { attachAnnotation, remapAnnotations, resolveAnnotation, validAnchorRanges } from '../src/anchors.js'
import { createDocument, exportArchive, importArchive } from '../src/library.js'

const block = (text, id = 'body') => ({ id, kind: 'paragraph', page: 3, text })
const note = { id: 'annotation', kind: 'highlight' }

function edit(annotations, before, start, end, text) {
  const after = { ...before, text: before.text.slice(0, start) + text + before.text.slice(end) }
  const next = remapAnnotations(annotations, { type: 'edit', before, after, change: { start, end, text } })
  return { after, next }
}

test('edits before a highlight shift its offsets and preserve the intended duplicate', () => {
  const original = block('Some text, text, text.')
  const initial = [attachAnnotation(note, original, 11, 15)]
  const inserted = edit(initial, original, 0, 0, 'Start. ')
  const deleted = edit(inserted.next, inserted.after, 7, 11, '')
  const { state, ranges } = resolveAnnotation(deleted.next[0], [deleted.after])
  assert.equal(state, 'resolved')
  assert.equal(ranges[0].start, 14)
  assert.equal(ranges[0].quote, 'text')
  assert.deepEqual(ranges[0].source, { blockId: 'body', page: 3 })
  assert.equal(initial[0].start, 11)
})

test('boundary insertions are excluded and edits inside the selection update its quote', () => {
  const original = block('0123456789')
  const initial = [attachAnnotation(note, original, 2, 7)]
  const first = edit(initial, original, 2, 2, '>')
  const second = edit(first.next, first.after, 8, 8, '<')
  const third = edit(second.next, second.after, 4, 6, 'TEST')
  assert.equal(resolveAnnotation(third.next[0], [third.after]).ranges[0].quote, '2TEST56')
})

test('a full replacement preserves the original anchor as unresolved', () => {
  const original = block('[target] [target]')
  const initial = [attachAnnotation(note, original, 1, 7)]
  const { after, next } = edit(initial, original, 1, 7, 'other')
  const result = resolveAnnotation(next[0], [after])
  assert.equal(result.state, 'unresolved')
  assert.equal(result.ranges[0].quote, 'target')
  const fresh = attachAnnotation(next[0], after, 9, 15)
  assert.equal(resolveAnnotation(fresh, [after]).state, 'resolved')
  assert.equal(fresh.id, note.id)
})

test('an ambiguous inferred edit does not move an annotation to a repeated occurrence', () => {
  const before = block('prefix catcat suffix')
  const after = block('prefix cat suffix')
  const initial = [attachAnnotation(note, before, 10, 13)]
  const [mapped] = remapAnnotations(initial, { type: 'edit', before, after })
  assert.equal(resolveAnnotation(mapped, [after]).state, 'unresolved')
  assert.equal(mapped.quote, 'cat')
  const trusted = edit(initial, before, 7, 10, '')
  assert.equal(resolveAnnotation(trusted.next[0], [trusted.after]).state, 'resolved')
  assert.equal(trusted.next[0].start, 7)
})

test('reopening stale offsets recovers only a unique exact context', () => {
  const left = 'x'.repeat(40)
  const right = 'y'.repeat(40)
  const context = left + 'term' + right
  const before = block(context)
  const initial = attachAnnotation(note, before, 40, 44)
  const reopened = block('preface: ' + context)
  assert.equal(resolveAnnotation(initial, [reopened]).ranges[0].start, 49)
  const ambiguous = block('preface: ' + context + ' / ' + context)
  assert.equal(resolveAnnotation(initial, [ambiguous]).state, 'unresolved')
  const replaced = block('z'.repeat(40) + 'term' + right)
  assert.equal(resolveAnnotation(initial, [replaced]).state, 'unresolved')
})

test('ranges survive paragraph split, reordering, merge and archive restoration', async () => {
  const before = block('left and right')
  const left = block('left and ', 'first')
  const right = block('right', 'second')
  const initial = [attachAnnotation(note, before, 5, 14)]
  const divided = remapAnnotations(initial, { type: 'split', before, left, right, at: 9 })
  assert.deepEqual(resolveAnnotation(divided[0], [right, left]).ranges.map(range => range.quote), ['and ', 'right'])
  const restored = await importArchive(await exportArchive(createDocument('Split', {
    blocks: [right, left],
    annotations: divided,
  })))
  const after = block('left and \nright', 'merged')
  const merged = remapAnnotations(restored.annotations, { type: 'merge', left, right, after, separator: '\n' })
  const { state, ranges } = resolveAnnotation(merged[0], [after])
  assert.equal(state, 'resolved')
  assert.deepEqual(ranges.map(({ start, end }) => [start, end]), [[5, 9], [10, 15]])
  assert.deepEqual(ranges.map(range => range.source.blockId), ['body', 'body'])
  assert.equal(initial[0].quote, 'and right')
})

test('whole-block comments follow structural changes while missing references stay visible as unresolved', () => {
  const before = block('ABCDE')
  const left = block('AB', 'left')
  const right = block('CDE', 'right')
  const initial = [attachAnnotation({ id: 'comment', kind: 'comment', text: 'Comments' }, before)]
  const [mapped] = remapAnnotations(initial, { type: 'split', before, left, right, at: 2 })
  assert.equal(mapped.blockId, 'left')
  assert.equal(resolveAnnotation(mapped, [left, right]).state, 'resolved')
  assert.equal(resolveAnnotation(mapped, [right]).state, 'unresolved')
  assert.equal(mapped.text, 'Comments')
})

test('mismatched explicit transactions fail before changing annotations', () => {
  const before = block('text')
  const after = block('unrelated')
  assert.throws(() => remapAnnotations([], {
    type: 'edit', before, after, change: { start: 0, end: 0, text: 'different' },
  }), /does not match/)
  assert.throws(() => remapAnnotations([], {
    type: 'split', before, left: block('A', 'left'), right: block('B', 'right'), at: 2,
  }), /does not match/)
})

test('range validation rejects malformed imported anchor segments', () => {
  const attached = attachAnnotation(note, block('word'), 0, 4)
  assert.equal(validAnchorRanges(attached), true)
  assert.equal(validAnchorRanges({ ...attached, ranges: 'word' }), false)
  assert.equal(validAnchorRanges({ ...attached, ranges: [null] }), false)
  assert.equal(validAnchorRanges({ ...attached, ranges: [{ blockId: 'body', start: 0 }] }), false)
  assert.equal(validAnchorRanges({ ...attached, source: 'not provenance' }), false)
})

test('generated selections retain exact text over all short valid prefix edits and split points', () => {
  for (const text of ['abcabc', 'aaaaaa', '987654', 'one two', 'πλ𐐀z']) {
    const before = block(text)
    for (let start = 0; start < text.length; start++) {
      for (let end = start + 1; end <= text.length; end++) {
        const initial = [attachAnnotation(note, before, start, end)]
        const quote = text.slice(start, end)
        for (let offset = 0; offset <= start; offset++) {
          for (let removedEnd = offset; removedEnd <= start; removedEnd++) {
            const { after, next } = edit(initial, before, offset, removedEnd, 'z')
            const result = resolveAnnotation(next[0], [after])
            assert.equal(result.state, 'resolved')
            assert.equal(result.ranges[0].quote, quote)
            assert.equal(result.ranges[0].start, start + 1 - (removedEnd - offset))
          }
        }
        for (let at = 1; at < text.length; at++) {
          const left = block(text.slice(0, at), 'left')
          const right = block(text.slice(at), 'right')
          const [divided] = remapAnnotations(initial, { type: 'split', before, left, right, at })
          const result = resolveAnnotation(divided, [right, left])
          assert.equal(result.state, 'resolved')
          assert.equal(result.ranges.map(range => range.quote).join(''), quote)
          const [merged] = remapAnnotations([divided], { type: 'merge', left, right, after: before })
          assert.equal(resolveAnnotation(merged, [before]).ranges.map(range => range.quote).join(''), quote)
        }
      }
    }
  }
})
