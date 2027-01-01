const svgNamespace = 'http://www.w3.org/2000/svg'

function svgElement(name) {
  return document.createElementNS(svgNamespace, name)
}

function pathFor(points) {
  const path = svgElement('path')
  const [first, ...rest] = points
  const coordinates = rest.length ? rest : [[first[0] + 0.05, first[1]]]
  path.setAttribute('d', 'M' + first.join(' ') + ' L' + coordinates.map(point => point.join(' ')).join(' '))
  return path
}

export function drawingSurface(block, editable, save, report) {
  const region = document.createElement('div')
  region.className = 'drawing'
  const svg = svgElement('svg')
  svg.setAttribute('viewBox', '0 0 600 210')
  svg.setAttribute('role', 'img')
  svg.setAttribute('aria-label', 'Handwriting in this writing space')
  for (const points of block.strokes ?? []) svg.append(pathFor(points))
  region.append(svg)
  if (!editable) return region
  svg.classList.add('inking')
  let pointer
  let points
  let path

  function sample(event) {
    const bounds = svg.getBoundingClientRect()
    const x = Math.max(0, Math.min(600, (event.clientX - bounds.left) * 600 / bounds.width))
    const y = Math.max(0, Math.min(210, (event.clientY - bounds.top) * 210 / bounds.height))
    return [Math.round(x * 10) / 10, Math.round(y * 10) / 10]
  }

  svg.addEventListener('pointerdown', event => {
    if (pointer !== undefined || event.button !== 0) return
    pointer = event.pointerId
    svg.setPointerCapture(pointer)
    points = [sample(event)]
    path = pathFor(points)
    svg.append(path)
  })
  svg.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return
    const point = sample(event)
    if (points.at(-1).join(' ') === point.join(' ')) return
    path.setAttribute('d', path.getAttribute('d') + ' L' + point.join(' '))
    points.push(point)
  })
  svg.addEventListener('lostpointercapture', event => {
    if (event.pointerId !== pointer) return
    pointer = undefined
    block.strokes = [...(block.strokes ?? []), points]
    save().catch(report)
  })
  const undo = document.createElement('button')
  undo.type = 'button'
  undo.textContent = 'Undo last stroke'
  undo.addEventListener('click', () => {
    if (pointer !== undefined || !block.strokes?.length) return
    block.strokes = block.strokes.slice(0, -1)
    svg.lastElementChild.remove()
    save().catch(report)
  })
  region.append(undo)
  return region
}
