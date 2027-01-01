import assert from 'node:assert/strict'
import test from 'node:test'
import { eraseStrokes, inkOutline, inkRadius, inkSegment, inkTools, validStrokes } from '../src/ink-strokes.js'

const stroke = (tool, ...points) => ({ tool, points })

test('validates legacy strokes and styled ink without accepting malformed points or tools', () => {
  assert.equal(validStrokes([[[3, 5]], stroke('pencil', [3, 5, 0.75])]), true)
  assert.equal(validStrokes([stroke('highlighter', [3, 5, 2])]), false)
  assert.equal(validStrokes([stroke('eraser', [3, 5, 1])]), false)
  assert.equal(validStrokes([stroke('toString', [3, 5, 1])]), false)
  assert.equal(validStrokes([[[3, 5, 1]]]), false)
  assert.equal(validStrokes([stroke('pencil', [3, NaN, 1])]), false)
  assert.equal(validStrokes([stroke('fountain')]), false)
})

test('stylus pressure changes deterministic outlines and taps produce visible ink', () => {
  const style = inkTools.fountain
  assert.ok(inkRadius(style, 0.1) < inkRadius(style, 0.9))
  assert.notEqual(inkSegment(style, [25, 30, 0.1]), inkSegment(style, [25, 30, 0.9]))
  const points = [[25, 30, 0.1], [55, 30, 0.9]]
  const crafted = inkSegment(style, points[0]) + inkSegment(style, points[1], points[0])
  assert.equal(inkOutline(stroke('fountain', ...points)), crafted)
  assert.match(inkOutline([[100, 75]]), /^M.+Z$/)
})

test('swept erasing removes intersecting strokes, including taps and legacy ink', () => {
  const crossing = [[20, 0], [20, 40]]
  const tap = stroke('marker', [30, 20, 1])
  const outside = stroke('ballpoint', [25, 80, 0.5], [50, 80, 0.5])
  const original = [crossing, tap, outside]
  assert.deepEqual(eraseStrokes(original, [0, 20], [60, 20], 0), [outside])
  assert.equal(original.length, 3)
  assert.deepEqual(eraseStrokes(original, [20, 2], [20, 2], 0), [tap, outside])
})

test('distance is translation invariant for generated eraser paths and drawing styles', () => {
  for (const tool of Object.keys(inkTools)) {
    for (let offset = 10; offset <= 100; offset += 10) {
      const nearby = stroke(tool, [offset, offset, 0.2], [offset + 8, offset, 0.8])
      const distant = stroke(tool, [offset, offset + 40, 0.2])
      assert.deepEqual(eraseStrokes([nearby, distant], [offset + 3, offset - 8], [offset + 3, offset + 8]), [distant])
      assert.deepEqual(eraseStrokes([nearby], [offset + 500, offset], [offset + 520, offset], 0), [nearby])
    }
  }
})
