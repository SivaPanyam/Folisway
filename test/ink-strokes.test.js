import assert from 'node:assert/strict'
import test from 'node:test'
import { erasePartialStrokes, eraseStrokes, inkOutline, inkRadius, inkSegment, inkTools, validStrokes } from '../src/ink-strokes.ts'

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

test('a swept partial eraser splits a legacy stroke between sampled points', () => {
  const original = [[0, 50], [100, 50]]
  const retained = erasePartialStrokes([original], [50, 20], [50, 80])
  assert.deepEqual(retained.map(fragment => fragment.map(([x, y]) => [Math.round(x * 100) / 100, y])),
    [[[0, 50], [38.75, 50]], [[61.25, 50], [100, 50]]])
  assert.equal(validStrokes(retained), true)
  assert.deepEqual(original, [[0, 50], [100, 50]])
  assert.equal(erasePartialStrokes(retained, [50, 20], [50, 80]), retained)
})

test('partial erasing clips caps and endpoints, and keeps the style and interpolated pressure', () => {
  const original = stroke('marker', [0, 50, 0.1], [100, 50, 0.9])
  const [left, right] = erasePartialStrokes([original], [50, 40], [50, 45])
  assert.equal(left.tool, 'marker')
  assert.equal(right.tool, 'marker')
  assert.deepEqual(left.points[0], original.points[0])
  assert.deepEqual(right.points.at(-1), original.points.at(-1))
  const [leftX, leftY, leftPressure] = left.points.at(-1)
  const [rightX, rightY, rightPressure] = right.points[0]
  const distance = Math.sqrt((10 + inkRadius(inkTools.marker, 0.9)) ** 2 - 5 ** 2)
  assert.ok(Math.abs(leftX - (50 - distance)) < 1e-10)
  assert.ok(Math.abs(rightX - (50 + distance)) < 1e-10)
  assert.equal(leftY, 50)
  assert.equal(rightY, 50)
  assert.ok(Math.abs(leftPressure - (0.1 + 0.8 * leftX / 100)) < 1e-10)
  assert.ok(Math.abs(rightPressure - (0.1 + 0.8 * rightX / 100)) < 1e-10)
  const remaining = erasePartialStrokes([original], [0, 50], [0, 50])
  assert.equal(remaining.length, 1)
  assert.ok(remaining[0].points[0][0] > 10)
  assert.equal(validStrokes([left, right, ...remaining]), true)
})

test('partial erasing preserves identity for a miss, removes taps and covered runs, and joins kept runs', () => {
  const original = [[0, 50], [20, 50], [45, 50], [50, 50], [55, 50], [80, 50], [100, 50]]
  const tap = stroke('pencil', [50, 50, 0.5])
  const distant = [[110, 90]]
  const strokes = [original, tap, distant]
  assert.equal(erasePartialStrokes(strokes, [50, 110], [50, 120]), strokes)
  const [left, right, untouched] = erasePartialStrokes(strokes, [50, 50], [50, 50])
  assert.deepEqual(left, [[0, 50], [20, 50], [38.75, 50]])
  assert.deepEqual(right, [[61.25, 50], [80, 50], [100, 50]])
  assert.equal(untouched, distant)
  assert.deepEqual(erasePartialStrokes([original, tap], [-20, 50], [120, 50]), [])
})
