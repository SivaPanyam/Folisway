import { erasePartialStrokes, eraseStrokes, inkOutline, inkSegment, inkTools, settingsFor } from './ink-strokes.ts'
import type { DrawingStroke } from './ink-strokes.ts'
import type { DocumentBlock } from './document-model.ts'

type Point = [number, number, number]
type InkTool = keyof typeof inkTools
type EraserTool = 'eraser' | 'partial-eraser'
type Gesture = { pointer: number; original: DrawingStroke[] } & ({ tool: EraserTool; erased: DrawingStroke[]; previous: Point } | { tool: InkTool; path: SVGPathElement; outline: string; points: Point[] })
type History = { past: DrawingStroke[][]; future: DrawingStroke[][] }


const svgNamespace = 'http://www.w3.org/2000/svg'
const width = 600
const height = 210
const historyLimit = 30
const histories = new WeakMap<DocumentBlock, History>()

function svgElement<Tag extends keyof SVGElementTagNameMap>(name: Tag) {
  return document.createElementNS(svgNamespace, name)
}

function styledPath(tool: ReturnType<typeof settingsFor>) {
  const path = svgElement('path')
  path.style.fill = tool.color ?? 'currentColor'
  path.style.stroke = 'none'
  path.setAttribute('opacity', String(tool.opacity))
  return path
}

function pathFor(stroke: DrawingStroke) {
  const path = styledPath(settingsFor(stroke))
  path.setAttribute('d', inkOutline(stroke))
  return path
}

function labeled(label: string, control: HTMLElement) {
  const field = document.createElement('label')
  field.className = 'field'
  field.append(label, control)
  return field
}

function command(label: string, action: () => void) {
  const control = document.createElement('button')
  control.type = 'button'
  control.textContent = label
  control.addEventListener('click', action)
  return control
}

export function drawingSurface(block: DocumentBlock, editable: boolean, save: () => Promise<unknown>, report: (error: unknown) => void) {
  const region = document.createElement('div')
  region.className = 'drawing'
  const svg = svgElement('svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'Handwriting in this writing space')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.className = 'drawing-status'
  function draw(strokes: DrawingStroke[]) {
    svg.replaceChildren(...strokes.map(pathFor))
  }
  draw(block.strokes ?? [])
  region.append(svg)
  if (!editable) return region

  svg.classList.add('inking')
  const toolbar = document.createElement('div')
  toolbar.className = 'actions annotation-tools'
  const tool = document.createElement('select')
  for (const [id, style] of Object.entries(inkTools)) tool.add(new Option(style.label, id))
  tool.add(new Option('Stroke eraser', 'eraser'))
  tool.add(new Option('Partial stroke eraser', 'partial-eraser'))
  const penOnly = document.createElement('input')
  penOnly.type = 'checkbox'
  const history: History = histories.get(block) ?? { past: [], future: [] }
  histories.set(block, history)
  const undo = command('Undo stroke edit', () => restore(history.past, history.future))
  const redo = command('Redo stroke edit', () => restore(history.future, history.past))
  toolbar.append(labeled('Ink tool', tool), labeled('Pen only', penOnly), undo, redo)
  region.prepend(toolbar)
  region.append(status)
  let gesture: Gesture | undefined
  updateToolbar()

  function updateToolbar() {
    const busy = gesture !== undefined
    undo.disabled = busy || !history.past.length
    redo.disabled = busy || !history.future.length
    tool.disabled = busy
    penOnly.disabled = busy
  }

  function retain(stack: DrawingStroke[][], strokes: DrawingStroke[]) {
    stack.push(strokes)
    if (stack.length > historyLimit) stack.shift()
  }

  function restore(stack: DrawingStroke[][], reverse: DrawingStroke[][]) {
    if (gesture || !stack.length) return
    retain(reverse, block.strokes ?? [])
    const strokes = stack.pop()
    if (!strokes) return
    block.strokes = strokes
    draw(strokes)
    updateToolbar()
    save().catch(report)
  }

  function sample(event: PointerEvent): Point {
    const bounds = svg.getBoundingClientRect()
    const x = Math.max(0, Math.min(width, (event.clientX - bounds.left) * width / bounds.width))
    const y = Math.max(0, Math.min(height, (event.clientY - bounds.top) * height / bounds.height))
    const pressure = event.pointerType === 'pen' ? event.pressure : 0.5
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(pressure * 100) / 100]
  }

  function erase(point: Point) {
    if (!gesture || !('erased' in gesture)) return
    const erased = gesture.erased
    const eraser = gesture.tool === 'partial-eraser' ? erasePartialStrokes : eraseStrokes
    const next = eraser(gesture.erased, gesture.previous, point)
    if (next.length !== gesture.erased.length || next.some((stroke, index) => stroke !== erased[index])) {
      gesture.erased = next
      draw(next)
    }
    gesture.previous = point
  }

  svg.addEventListener('pointerdown', event => {
    if (gesture || event.button !== 0 || (penOnly.checked && event.pointerType !== 'pen')) return
    const point = sample(event)
    const original = block.strokes ?? []
    const selectedTool = tool.value
    const base = { pointer: event.pointerId, original }
    if (selectedTool === 'eraser' || selectedTool === 'partial-eraser') {
      gesture = { ...base, tool: selectedTool, previous: point, erased: original }
      svg.setPointerCapture(event.pointerId)
      erase(point)
    } else {
      if (!isInkTool(selectedTool)) return
      const style = inkTools[selectedTool]
      const path = styledPath(style)
      const outline = inkSegment(style, point)
      gesture = { ...base, tool: selectedTool, path, outline, points: [point] }
      svg.setPointerCapture(event.pointerId)
      path.setAttribute('d', outline)
      svg.append(path)
    }
    updateToolbar()
  })

  svg.addEventListener('pointermove', event => {
    if (event.pointerId !== gesture?.pointer) return
    const coalesced = event.getCoalescedEvents?.()
    const samples = coalesced?.length ? coalesced : [event]
    for (const sampleEvent of samples) {
      const point = sample(sampleEvent)
      if ('erased' in gesture) {
        erase(point)
        continue
      }
      const previous = gesture.points[gesture.points.length - 1]
      if (previous.every((coordinate, index) => coordinate === point[index])) continue
      gesture.outline += inkSegment(inkTools[gesture.tool], point, previous)
      gesture.points.push(point)
    }
    if ('path' in gesture) gesture.path.setAttribute('d', gesture.outline)
  })

  svg.addEventListener('pointerup', event => {
    if (event.pointerId !== gesture?.pointer) return
    if ('erased' in gesture) erase(sample(event))
    const completed = gesture
    gesture = undefined
    const original = completed.original
    const strokes = 'erased' in completed ? completed.erased : [...original, { tool: completed.tool, points: completed.points }]
    if (strokes !== original) {
      retain(history.past, original)
      history.future.length = 0
      block.strokes = strokes
      status.textContent = 'erased' in completed ? 'Ink erased.' : 'Ink added.'
      save().catch(report)
    }
    updateToolbar()
  })

  function cancel(event: PointerEvent) {
    if (event.pointerId !== gesture?.pointer) return
    draw(gesture.original)
    gesture = undefined
    updateToolbar()
  }
  svg.addEventListener('pointercancel', cancel)
  svg.addEventListener('lostpointercapture', cancel)
  return region
}

function isInkTool(tool: string): tool is InkTool {
  return Object.hasOwn(inkTools, tool)
}
