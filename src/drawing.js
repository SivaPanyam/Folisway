import { erasePartialStrokes, eraseStrokes, inkOutline, inkSegment, inkTools, settingsFor } from './ink-strokes.ts'

const svgNamespace = 'http://www.w3.org/2000/svg'
const width = 600
const height = 210
const historyLimit = 30
const histories = new WeakMap()

function svgElement(name) {
  return document.createElementNS(svgNamespace, name)
}

function styledPath(tool) {
  const path = svgElement('path')
  path.style.fill = tool.color ?? 'currentColor'
  path.style.stroke = 'none'
  path.setAttribute('opacity', String(tool.opacity))
  return path
}

function pathFor(stroke) {
  const path = styledPath(settingsFor(stroke))
  path.setAttribute('d', inkOutline(stroke))
  return path
}

function labeled(label, control) {
  const field = document.createElement('label')
  field.className = 'field'
  field.append(label, control)
  return field
}

function command(label, action) {
  const control = document.createElement('button')
  control.type = 'button'
  control.textContent = label
  control.addEventListener('click', action)
  return control
}

export function drawingSurface(block, editable, save, report) {
  const region = document.createElement('div')
  region.className = 'drawing'
  const svg = svgElement('svg')
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`)
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'Handwriting in this writing space')
  const status = document.createElement('p')
  status.setAttribute('role', 'status')
  status.className = 'drawing-status'
  function draw(strokes) {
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
  let history = histories.get(block)
  if (!history) {
    history = { past: [], future: [] }
    histories.set(block, history)
  }
  const undo = command('Undo stroke edit', () => restore(history.past, history.future))
  const redo = command('Redo stroke edit', () => restore(history.future, history.past))
  toolbar.append(labeled('Ink tool', tool), labeled('Pen only', penOnly), undo, redo)
  region.prepend(toolbar)
  region.append(status)
  let gesture
  updateToolbar()

  function updateToolbar() {
    const busy = gesture !== undefined
    undo.disabled = busy || !history.past.length
    redo.disabled = busy || !history.future.length
    tool.disabled = busy
    penOnly.disabled = busy
  }

  function retain(stack, strokes) {
    stack.push(strokes)
    if (stack.length > historyLimit) stack.shift()
  }

  function restore(stack, reverse) {
    if (gesture || !stack.length) return
    retain(reverse, block.strokes ?? [])
    block.strokes = stack.pop()
    draw(block.strokes)
    updateToolbar()
    save().catch(report)
  }

  function sample(event) {
    const bounds = svg.getBoundingClientRect()
    const x = Math.max(0, Math.min(width, (event.clientX - bounds.left) * width / bounds.width))
    const y = Math.max(0, Math.min(height, (event.clientY - bounds.top) * height / bounds.height))
    const pressure = event.pointerType === 'pen' ? event.pressure : 0.5
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10, Math.round(pressure * 100) / 100]
  }

  function erase(point) {
    const eraser = gesture.tool === 'partial-eraser' ? erasePartialStrokes : eraseStrokes
    const next = eraser(gesture.erased, gesture.previous, point)
    if (next.length !== gesture.erased.length || next.some((stroke, index) => stroke !== gesture.erased[index])) {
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
    gesture = { pointer: event.pointerId, original, tool: selectedTool, previous: point }
    svg.setPointerCapture(event.pointerId)
    if (selectedTool === 'eraser' || selectedTool === 'partial-eraser') {
      gesture.erased = original
      erase(point)
    } else {
      const style = inkTools[selectedTool]
      const path = styledPath(style)
      gesture.path = path
      gesture.outline = inkSegment(style, point)
      gesture.points = [point]
      path.setAttribute('d', gesture.outline)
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
      if (gesture.erased) {
        erase(point)
        continue
      }
      const previous = gesture.points.at(-1)
      if (previous.every((coordinate, index) => coordinate === point[index])) continue
      gesture.outline += inkSegment(inkTools[gesture.tool], point, previous)
      gesture.points.push(point)
    }
    gesture.path?.setAttribute('d', gesture.outline)
  })

  svg.addEventListener('pointerup', event => {
    if (event.pointerId !== gesture?.pointer) return
    if (gesture.erased) erase(sample(event))
    const { original, tool: selectedTool, points, erased } = gesture
    gesture = undefined
    const changed = erased === undefined || erased !== original
    if (changed) {
      retain(history.past, original)
      history.future.length = 0
      block.strokes = erased ?? [...original, { tool: selectedTool, points }]
      status.textContent = erased === undefined ? 'Ink added.' : 'Ink erased.'
      save().catch(report)
    }
    updateToolbar()
  })

  function cancel(event) {
    if (event.pointerId !== gesture?.pointer) return
    draw(gesture.original)
    gesture = undefined
    updateToolbar()
  }
  svg.addEventListener('pointercancel', cancel)
  svg.addEventListener('lostpointercapture', cancel)
  return region
}
