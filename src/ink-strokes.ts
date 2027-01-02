import { isRecord } from './document-model.ts'

interface InkStyle { label: string; width: number; pressure: number; opacity: number; color?: string }
type LegacyPoint = [number, number]
type PressurePoint = [number, number, number]
type Point = LegacyPoint | PressurePoint
type Interval = [number, number]

export const inkTools = {
  ballpoint: { label: 'Ballpoint', width: 2.5, pressure: 0.35, opacity: 1 },
  fountain: { label: 'Fountain pen', width: 4.5, pressure: 0.85, opacity: 1 },
  pencil: { label: 'Pencil', width: 2.1, pressure: 0.55, opacity: 0.6 },
  marker: { label: 'Marker', width: 7, pressure: 0.25, opacity: 0.8 },
  highlighter: { label: 'Highlighter', width: 14, pressure: 0.15, opacity: 0.5, color: '#eec933' },
} satisfies Record<string, InkStyle>

type InkTool = keyof typeof inkTools
export type DrawingStroke = LegacyPoint[] | { tool: InkTool; points: PressurePoint[] }

export function validStrokes(strokes: unknown): strokes is DrawingStroke[] {
  return Array.isArray(strokes) && strokes.every(stroke => {
    if (Array.isArray(stroke)) {
      return stroke.length > 0 && stroke.every(point => Array.isArray(point)
        && point.length === 2 && point.every(Number.isFinite))
    }
    return isRecord(stroke) && typeof stroke.tool === 'string' && Object.hasOwn(inkTools, stroke.tool)
      && Array.isArray(stroke.points) && stroke.points.length > 0
      && stroke.points.every(point => Array.isArray(point) && point.length === 3
        && point.every(Number.isFinite) && point[2] >= 0 && point[2] <= 1)
  })
}

export function settingsFor(stroke: DrawingStroke): InkStyle {
  return Array.isArray(stroke) ? inkTools.ballpoint : inkTools[stroke.tool]
}

export function pointsFor(stroke: DrawingStroke): Point[] {
  return Array.isArray(stroke) ? stroke : stroke.points
}

export function inkRadius(style: InkStyle, pressure?: number) {
  return style.width / 2 * (1 + ((pressure ?? 0.5) - 0.5) * style.pressure * 2)
}

function circle([x, y]: Point, radius: number) {
  return `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0Z`
}

export function inkSegment(style: InkStyle, point: Point, previous = point) {
  const radius = inkRadius(style, point[2])
  const disk = circle(point, radius)
  const dx = point[0] - previous[0]
  const dy = point[1] - previous[1]
  const length = Math.hypot(dx, dy)
  if (!length) return disk
  const nx = -dy / length
  const ny = dx / length
  const previousRadius = inkRadius(style, previous[2])
  const topLeft = [previous[0] + nx * previousRadius, previous[1] + ny * previousRadius]
  const topRight = [point[0] + nx * radius, point[1] + ny * radius]
  const bottomRight = [point[0] - nx * radius, point[1] - ny * radius]
  const bottomLeft = [previous[0] - nx * previousRadius, previous[1] - ny * previousRadius]
  return `${disk}M${topLeft.join(' ')}L${topRight.join(' ')}L${bottomRight.join(' ')}L${bottomLeft.join(' ')}Z`
}

export function inkOutline(stroke: DrawingStroke) {
  const points = pointsFor(stroke)
  const style = settingsFor(stroke)
  return points.map((point, index) => inkSegment(style, point, points[index - 1])).join('')
}

function pointDistanceSquared(point: Point, first: Point, second: Point) {
  const dx = second[0] - first[0]
  const dy = second[1] - first[1]
  const px = point[0] - first[0]
  const py = point[1] - first[1]
  const lengthSquared = dx * dx + dy * dy
  const fraction = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0
  return (px - fraction * dx) ** 2 + (py - fraction * dy) ** 2
}

function side(first: Point, second: Point, point: Point) {
  return (second[0] - first[0]) * (point[1] - first[1])
    - (second[1] - first[1]) * (point[0] - first[0])
}

function segmentDistanceSquared(first: Point, second: Point, third: Point, fourth: Point) {
  if (side(first, second, third) * side(first, second, fourth) < 0
    && side(third, fourth, first) * side(third, fourth, second) < 0) return 0
  return Math.min(
    pointDistanceSquared(first, third, fourth),
    pointDistanceSquared(second, third, fourth),
    pointDistanceSquared(third, first, second),
    pointDistanceSquared(fourth, first, second),
  )
}

export function eraseStrokes(strokes: DrawingStroke[], from: Point, to: Point, radius = 10) {
  return strokes.filter(stroke => {
    const points = pointsFor(stroke)
    const style = settingsFor(stroke)
    return !points.some((end, index) => {
      const start = points[index - 1] ?? end
      const diameter = radius + Math.max(inkRadius(style, start[2]), inkRadius(style, end[2]))
      return segmentDistanceSquared(from, to, start, end) <= diameter ** 2
    })
  })
}

const intervalEpsilon = 1e-10

function clipAxis(interval: Interval, position: number, velocity: number, minimum: number, maximum: number): Interval | undefined {
  if (velocity === 0) return position >= minimum && position <= maximum ? interval : undefined
  const enter = (minimum - position) / velocity
  const exit = (maximum - position) / velocity
  const start = Math.max(interval[0], Math.min(enter, exit))
  const end = Math.min(interval[1], Math.max(enter, exit))
  if (start <= end) return [start, end]
}

function clipCircle(x: number, y: number, dx: number, dy: number, radius: number): Interval | undefined {
  const speed = Math.hypot(dx, dy)
  if (!speed) return Math.hypot(x, y) <= radius ? [0, 1] : undefined
  const unitX = dx / speed
  const unitY = dy / speed
  const offset = Math.abs(x * unitY - y * unitX)
  if (offset > radius) return
  const center = -(x * unitX + y * unitY) / speed
  const half = Math.sqrt((radius - offset) * (radius + offset)) / speed
  const first = Math.max(0, center - half)
  const last = Math.min(1, center + half)
  if (first <= last) return [first, last]
}

function overlapInterval(start: Point, end: Point, from: Point, to: Point, radius: number): Interval | undefined {
  const x = start[0] - from[0]
  const y = start[1] - from[1]
  const dx = end[0] - start[0]
  const dy = end[1] - start[1]
  const sweepX = to[0] - from[0]
  const sweepY = to[1] - from[1]
  const length = Math.hypot(sweepX, sweepY)
  const firstCap = clipCircle(x, y, dx, dy, radius)
  if (!length) return firstCap
  const axisX = sweepX / length
  const axisY = sweepY / length
  const projection = clipAxis([0, 1], x * axisX + y * axisY, dx * axisX + dy * axisY, 0, length)
  const body = projection && clipAxis(projection, x * axisY - y * axisX, dx * axisY - dy * axisX, -radius, radius)
  const lastCap = clipCircle(x - sweepX, y - sweepY, dx, dy, radius)
  const intervals = [firstCap, body, lastCap].filter(interval => interval !== undefined)
  if (!intervals.length) return
  return [Math.min(...intervals.map(([first]) => first)), Math.max(...intervals.map(([, last]) => last))]
}

function interpolatePoint(start: Point, end: Point, time: number): Point {
  const interpolate = (from: number, to: number) => from + (to - from) * time
  const x = interpolate(start[0], end[0])
  const y = interpolate(start[1], end[1])
  return start[2] === undefined || end[2] === undefined ? [x, y] : [x, y, interpolate(start[2], end[2])]
}

function eraseStrokeSegments(stroke: DrawingStroke, from: Point, to: Point, radius: number): DrawingStroke[] {
  const points = pointsFor(stroke)
  const style = settingsFor(stroke)
  if (points.length === 1) {
    const clearance = radius + inkRadius(style, points[0][2])
    return pointDistanceSquared(points[0], from, to) <= clearance ** 2 ? [] : [stroke]
  }
  const fragments = []
  let fragment = [points[0]]
  let changed = false
  for (let index = 1; index < points.length; index++) {
    const start = points[index - 1]
    const end = points[index]
    const clearance = radius + Math.max(inkRadius(style, start[2]), inkRadius(style, end[2]))
    const overlap = overlapInterval(start, end, from, to, clearance)
    if (!overlap || overlap[1] - overlap[0] <= intervalEpsilon) {
      if (!fragment.length) fragment.push(start)
      fragment.push(end)
      continue
    }
    changed = true
    const [first, last] = overlap
    if (first > intervalEpsilon) {
      if (!fragment.length) fragment.push(start)
      fragment.push(interpolatePoint(start, end, first))
    }
    if (fragment.length > 1) fragments.push(fragment)
    fragment = last < 1 - intervalEpsilon ? [interpolatePoint(start, end, last), end] : []
  }
  if (!changed) return [stroke]
  if (fragment.length > 1) fragments.push(fragment)
  if (Array.isArray(stroke)) return fragments.map(points => points.map(([x, y]) => [x, y]))
  return fragments.map(points => ({ ...stroke, points: points.map(([x, y, pressure]) => {
    if (pressure === undefined) throw new Error('Styled ink requires a pressure sample.')
    return [x, y, pressure]
  }) }))
}

export function erasePartialStrokes(strokes: DrawingStroke[], from: Point, to: Point, radius = 10) {
  const retained = strokes.flatMap(stroke => eraseStrokeSegments(stroke, from, to, radius))
  if (retained.length === strokes.length && retained.every((stroke, index) => stroke === strokes[index])) return strokes
  return retained
}
