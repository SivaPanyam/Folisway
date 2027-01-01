export const inkTools = {
  ballpoint: { label: 'Ballpoint', width: 2.5, pressure: 0.35, opacity: 1 },
  fountain: { label: 'Fountain pen', width: 4.5, pressure: 0.85, opacity: 1 },
  pencil: { label: 'Pencil', width: 2.1, pressure: 0.55, opacity: 0.6 },
  marker: { label: 'Marker', width: 7, pressure: 0.25, opacity: 0.8 },
  highlighter: { label: 'Highlighter', width: 14, pressure: 0.15, opacity: 0.5, color: '#eec933' },
}

export function validStrokes(strokes) {
  return Array.isArray(strokes) && strokes.every(stroke => {
    if (Array.isArray(stroke)) {
      return stroke.length > 0 && stroke.every(point => Array.isArray(point)
        && point.length === 2 && point.every(Number.isFinite))
    }
    return stroke !== null && typeof stroke === 'object' && Object.hasOwn(inkTools, stroke.tool)
      && Array.isArray(stroke.points) && stroke.points.length > 0
      && stroke.points.every(point => Array.isArray(point) && point.length === 3
        && point.every(Number.isFinite) && point[2] >= 0 && point[2] <= 1)
  })
}

export function settingsFor(stroke) {
  return Array.isArray(stroke) ? inkTools.ballpoint : inkTools[stroke.tool]
}

export function pointsFor(stroke) {
  return Array.isArray(stroke) ? stroke : stroke.points
}

export function inkRadius(style, pressure) {
  return style.width / 2 * (1 + ((pressure ?? 0.5) - 0.5) * style.pressure * 2)
}

function circle([x, y], radius) {
  return `M${x - radius} ${y}a${radius} ${radius} 0 1 0 ${radius * 2} 0a${radius} ${radius} 0 1 0 ${-radius * 2} 0Z`
}

export function inkSegment(style, point, previous = point) {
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

export function inkOutline(stroke) {
  const points = pointsFor(stroke)
  const style = settingsFor(stroke)
  return points.map((point, index) => inkSegment(style, point, points[index - 1])).join('')
}

function pointDistanceSquared(point, first, second) {
  const dx = second[0] - first[0]
  const dy = second[1] - first[1]
  const px = point[0] - first[0]
  const py = point[1] - first[1]
  const lengthSquared = dx * dx + dy * dy
  const fraction = lengthSquared ? Math.max(0, Math.min(1, (px * dx + py * dy) / lengthSquared)) : 0
  return (px - fraction * dx) ** 2 + (py - fraction * dy) ** 2
}

function side(first, second, point) {
  return (second[0] - first[0]) * (point[1] - first[1])
    - (second[1] - first[1]) * (point[0] - first[0])
}

function segmentDistanceSquared(first, second, third, fourth) {
  if (side(first, second, third) * side(first, second, fourth) < 0
    && side(third, fourth, first) * side(third, fourth, second) < 0) return 0
  return Math.min(
    pointDistanceSquared(first, third, fourth),
    pointDistanceSquared(second, third, fourth),
    pointDistanceSquared(third, first, second),
    pointDistanceSquared(fourth, first, second),
  )
}

export function eraseStrokes(strokes, from, to, radius = 10) {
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
