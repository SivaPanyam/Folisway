import './style.css'
import { drawingSurface } from './drawing.js'
import {
  createDocument, deleteDocument, exportArchive, findDocumentByFingerprint, fingerprintSource, importArchive,
  listDocuments, loadDocument, saveDocument,
} from './library.js'

const workspace = document.querySelector('#workspace')
const picker = document.querySelector('#import-files')
const status = document.querySelector('#status')
const progress = document.querySelector('#progress')
const cancel = document.querySelector('#cancel-import')
const appearance = document.querySelector('#appearance')
let activeImport
let current
let view = 'read'
let theme = 'ivory'
let size = 19
let filter = 'library'
let query = ''
let writeQueue = Promise.resolve()

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function report(error) {
  status.textContent = error instanceof Error ? error.message : String(error)
}

function button(label, action, className) {
  const node = element('button', label, className)
  node.type = 'button'
  node.addEventListener('click', async () => {
    try {
      await action()
    } catch (error) {
      report(error)
    }
  })
  return node
}

function field(label, control) {
  const row = element('label', label, 'field')
  row.append(control)
  return row
}

function choices(name, items, value, change) {
  const control = element('select')
  for (const [key, label] of Object.entries(items)) control.add(new Option(label, key))
  control.value = value
  control.addEventListener('change', () => change(control.value))
  return field(name, control)
}

function persist(document) {
  document.updatedAt = new Date().toISOString()
  const snapshot = structuredClone(document)
  const pending = writeQueue.then(() => saveDocument(snapshot))
  writeQueue = pending.catch(() => {})
  return pending
}

async function library() {
  current = undefined
  const toolbar = element('section', undefined, 'library-heading')
  const description = element('div')
  description.append(element('h1', 'Your library'), element('p', 'Read, reshape, and write in your own space.'))
  const actions = element('div', undefined, 'actions')
  actions.append(button('New notebook', createNotebook), button('Import files', () => picker.click(), 'primary'))
  toolbar.append(description, actions)
  const filters = element('div', undefined, 'actions filters')
  const search = element('input')
  search.type = 'search'
  search.placeholder = 'Search titles'
  search.value = query
  const collection = element('section', undefined, 'collection')
  collection.setAttribute('aria-label', 'Documents')
  const entries = await listDocuments()
  function updateCollection() {
    collection.replaceChildren()
    const documents = entries.filter(entry => entry.title.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
      && (filter === 'trash' ? entry.trashed : !entry.trashed
        && (filter === 'archive' ? entry.archived : !entry.archived && (filter !== 'favorites' || entry.favorite))))
    if (!documents.length) {
      const empty = element('div', undefined, 'empty')
      empty.append(element('h2', entries.length ? 'No matching documents' : 'Make this space yours'),
        element('p', entries.length ? 'Try a different search or library view.' : 'Import a PDF or text file, or open a blank notebook.'))
      collection.append(empty)
    }
    for (const entry of documents) {
      const card = element('article', undefined, 'card')
      const title = button(entry.title, async () => open(entry.id), 'card-title')
      card.append(element('span', entry.source?.name?.split('.').at(-1)?.toUpperCase() || 'NOTEBOOK', 'format'),
        element('h2'), element('p', entry.pages ? entry.pages + (entry.pages === 1 ? ' source page' : ' source pages') : 'Local document'))
      card.querySelector('h2').append(title)
      collection.append(card)
    }
  }
  search.addEventListener('input', () => { query = search.value; updateCollection() })
  filters.append(field('Search', search), choices('Show', { library: 'Library', favorites: 'Favorites', archive: 'Archive', trash: 'Trash' }, filter, value => {
    filter = value
    updateCollection()
  }))
  workspace.replaceChildren(toolbar, filters, collection)
  updateCollection()
}

async function createNotebook() {
  const document = createDocument('Untitled notebook', {
    paper: 'ruled',
    blocks: [{ id: crypto.randomUUID(), kind: 'paragraph', text: '' }],
  })
  await persist(document)
  await open(document.id, 'edit')
}

async function open(id, mode = 'read') {
  const document = await loadDocument(id)
  if (!document) throw new Error('This document could not be found.')
  current = document
  view = mode
  reader()
  window.scrollTo(0, 0)
}

function download(content, title) {
  const url = URL.createObjectURL(content)
  const link = element('a')
  link.href = url
  link.download = title
  link.click()
  window.addEventListener('pagehide', () => URL.revokeObjectURL(url), { once: true })
}

function notes(document, block, container) {
  for (const annotation of document.annotations ?? []) {
    if (annotation.blockId !== block.id) continue
    const item = element('li', annotation.kind === 'comment' ? annotation.text : annotation.quote || 'Bookmark')
    item.prepend(element('strong', annotation.kind + ' '))
    item.append(button('Remove', async () => {
      document.annotations = document.annotations.filter(entry => entry.id !== annotation.id)
      await persist(document)
      reader()
    }))
    container.append(item)
  }
}

function addNote(document, block, textNode, kind) {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  const inside = range && textNode.contains(range.startContainer) && textNode.contains(range.endContainer)
  if (kind === 'highlight' && (!inside || range.collapsed)) {
    report('Select text within this block first.')
    return
  }
  const text = kind === 'comment' ? window.prompt('Comment')?.trim() : undefined
  if (kind === 'comment' && !text) return
  const annotation = { id: crypto.randomUUID(), kind, blockId: block.id }
  if (text) annotation.text = text
  if (inside && !range.collapsed) {
    const before = documentRange(textNode, range)
    annotation.start = before
    annotation.quote = range.toString()
    annotation.end = before + annotation.quote.length
  }
  document.annotations = [...(document.annotations ?? []), annotation]
  return persist(document).then(reader)
}

function documentRange(node, range) {
  const before = window.document.createRange()
  before.selectNodeContents(node)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length
}

function showText(node, block, annotations) {
  const highlights = (annotations ?? []).filter(note => note.blockId === block.id
    && note.kind === 'highlight' && block.text.slice(note.start, note.end) === note.quote)
  highlights.sort((a, b) => a.start - b.start)
  let cursor = 0
  for (const note of highlights) {
    if (note.end <= cursor) continue
    node.append(block.text.slice(cursor, Math.max(cursor, note.start)),
      element('mark', block.text.slice(Math.max(cursor, note.start), note.end)))
    cursor = note.end
  }
  node.append(block.text.slice(cursor))
}

function addBlock(document, kind) {
  document.blocks.push({ id: crypto.randomUUID(), kind, text: '' })
  return persist(document).then(reader)
}

function moveBlock(record, index, direction) {
  const destination = index + direction
  const [block] = record.blocks.splice(index, 1)
  record.blocks.splice(destination, 0, block)
  return persist(record).then(() => {
    reader()
    window.document.getElementById('block-' + block.id)?.focus()
  })
}

function readingPosition(record, block) {
  record.readingBlockId = block.id
  return persist(record).then(() => {
    report('Reading position saved.')
    reader()
    window.document.getElementById('block-' + block.id)?.focus()
  })
}

function sourceViewer(record, header) {
  const panel = element('details', undefined, 'source-panel')
  panel.append(element('summary', 'Original PDF'))
  const page = element('input')
  page.type = 'number'
  page.min = '1'
  page.max = String(record.pages)
  page.value = '1'
  const controls = element('div', undefined, 'actions')
  const output = element('div')
  controls.append(field('Source page', page), button('Show page', async () => {
    const pageNumber = page.valueAsNumber
    if (!page.checkValidity() || !Number.isInteger(pageNumber)) throw new Error('Enter a valid source page number.')
    const { renderPdfPage } = await import('./pdf.js')
    const canvas = element('canvas')
    canvas.setAttribute('aria-label', 'Original PDF page ' + pageNumber)
    await renderPdfPage(record.source.blob, pageNumber, canvas)
    output.replaceChildren(canvas)
  }))
  panel.append(controls, output)
  header.append(panel)
}

function annotationIndex(record) {
  const panel = element('details', undefined, 'source-panel')
  panel.append(element('summary', 'Annotations (' + record.annotations.length + ')'))
  const search = element('input')
  search.type = 'search'
  const items = element('ul')
  function showItems() {
    items.replaceChildren()
    for (const annotation of record.annotations) {
      const label = annotation.text || annotation.quote || annotation.kind
      if (!label.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())) continue
      const item = element('li')
      item.append(button(label, () => {
        const block = window.document.getElementById('block-' + annotation.blockId)
        if (!block) throw new Error('This annotation’s original block is unavailable.')
        block.focus()
        block.scrollIntoView({ block: 'center' })
      }))
      items.append(item)
    }
  }
  search.addEventListener('input', showItems)
  showItems()
  panel.append(field('Search annotations', search), items)
  return panel
}

function reader() {
  const document = current
  const header = element('section', undefined, 'reader-heading')
  const title = element('input')
  title.value = document.title
  title.addEventListener('change', () => {
    title.value = title.value.trim() || document.title
    document.title = title.value
    persist(document).catch(report)
  })
  const actions = element('div', undefined, 'actions')
  actions.append(button('Library', async () => { await writeQueue; await library() }),
    button(view === 'read' ? 'Edit' : 'Read', () => { view = view === 'read' ? 'edit' : 'read'; reader() }, 'primary'),
    button('Print / Save PDF', () => window.print()),
    button('Export .fsway', async () => download(await exportArchive(document), document.title + '.fsway')),
    button('Export text', () => download(new Blob([document.blocks.map(block => block.text).join('\n\n')], { type: 'text/plain' }), document.title + '.txt')))
  if (document.source) actions.append(button('Download original', () => download(document.source.blob, document.source.name)))
  if (document.readingBlockId) actions.append(button('Resume reading', () => {
    const block = window.document.getElementById('block-' + document.readingBlockId)
    block?.focus()
    block?.scrollIntoView({ block: 'start' })
  }))
  const controls = element('div', undefined, 'actions controls')
  const paper = element('article', undefined, 'paper')
  const restyle = () => {
    paper.dataset.theme = theme
    paper.dataset.paper = document.paper ?? 'plain'
    paper.style.setProperty('--reading-size', size + 'px')
  }
  controls.append(
    choices('Theme', { ivory: 'Ivory', white: 'White', dark: 'Dark' }, theme, value => { theme = value; restyle() }),
    choices('Text size', { 16: 'Small', 19: 'Medium', 23: 'Large', 28: 'Extra large' }, String(size), value => { size = Number(value); restyle() }),
    choices('Paper', { plain: 'Plain', ruled: 'Ruled', grid: 'Grid', dotted: 'Dotted' }, document.paper ?? 'plain', value => {
      document.paper = value
      restyle()
      persist(document).catch(report)
    }),
    button(document.favorite ? 'Remove favorite' : 'Favorite', async () => {
      document.favorite = !document.favorite
      await persist(document)
      reader()
    }),
    button(document.archived ? 'Restore from archive' : 'Archive', async () => {
      document.archived = !document.archived
      await persist(document)
      await library()
    }),
    button(document.trashed ? 'Restore from trash' : 'Move to trash', async () => {
      document.trashed = !document.trashed
      await persist(document)
      await library()
    }))
  header.append(actions, field('Title', title), controls)
  if (document.trashed) controls.append(button('Delete permanently', async () => {
    if (!window.confirm('Permanently delete “' + document.title + '” and its original file?')) return
    await writeQueue
    await deleteDocument(document.id)
    await library()
  }))
  if (document.source && document.pages) sourceViewer(document, header)
  if (document.annotations?.length) header.append(annotationIndex(document))
  if (view === 'edit') {
    const additions = element('div', undefined, 'actions')
    additions.append(button('Add paragraph', () => addBlock(document, 'paragraph')),
      button('Add heading', () => addBlock(document, 'heading')),
      button('Add writing space', () => addBlock(document, 'writing')))
    header.append(additions)
  }
  paper.append(element('h1', document.title))
  restyle()
  for (const [index, block] of document.blocks.entries()) {
    const section = element('section', undefined, 'block')
    section.id = 'block-' + block.id
    section.tabIndex = -1
    if (view === 'edit') {
      const order = element('div', undefined, 'actions block-order')
      order.append(element('span', block.page ? 'Source page ' + block.page : 'Block ' + (index + 1)))
      const up = button('Move up', () => moveBlock(document, index, -1))
      const down = button('Move down', () => moveBlock(document, index, 1))
      up.disabled = index === 0
      down.disabled = index === document.blocks.length - 1
      order.append(up, down)
      section.append(order)
    }
    if (block.kind === 'fallback') {
      section.append(element('p', block.text, 'notice'))
      if (document.source && block.page && document.source.name.toLowerCase().endsWith('.pdf')) {
        section.append(button('Show source page ' + block.page, async () => {
          const { renderPdfPage } = await import('./pdf.js')
          const canvas = element('canvas')
          canvas.setAttribute('aria-label', 'Original PDF page ' + block.page)
          await renderPdfPage(document.source.blob, block.page, canvas)
          section.querySelector('canvas')?.remove()
          section.append(canvas)
        }))
      }
    } else {
      const textNode = element(block.kind === 'heading' ? 'h2' : 'p', undefined, block.kind === 'writing' ? 'writing' : '')
      showText(textNode, block, document.annotations)
      if (view === 'edit') {
        const input = element('textarea')
        input.rows = block.kind === 'writing' ? 7 : Math.min(10, Math.max(2, Math.ceil(block.text.length / 75)))
        input.setAttribute('aria-label', block.kind === 'writing' ? 'Writing space' : 'Edit ' + block.kind)
        input.value = block.text
        input.addEventListener('input', () => {
          block.text = input.value
          showPreview()
          persist(document).catch(report)
        })
        function showPreview() {
          textNode.textContent = block.text
        }
        section.append(input, textNode)
      } else {
        section.append(textNode)
        if (block.text.trim()) {
          const tools = element('div', undefined, 'actions annotation-tools')
          tools.append(button('Highlight selection', () => addNote(document, block, textNode, 'highlight')),
            button('Comment', () => addNote(document, block, textNode, 'comment')),
            button('Save reading position', () => readingPosition(document, block)))
          section.append(tools)
        }
      }
    }
    if (block.kind === 'writing') section.append(drawingSurface(block, view === 'edit', () => persist(document), report))
    const list = element('ul', undefined, 'notes')
    notes(document, block, list)
    if (list.childElementCount) section.append(list)
    paper.append(section)
  }
  workspace.replaceChildren(header, paper)
}

async function importFiles(files) {
  if (activeImport) return
  const controller = new AbortController()
  activeImport = controller
  cancel.hidden = false
  progress.hidden = false
  let last
  const failures = []
  try {
    for (const file of files) {
      if (controller.signal.aborted) break
      progress.removeAttribute('value')
      status.textContent = 'Importing ' + file.name
      try {
        const title = file.name.replace(/\.[^.]+$/, '')
        let entry
        if (/\.fsway$/i.test(file.name)) {
          const restored = await importArchive(file)
          entry = await loadDocument(restored.id)
            ? { ...restored, id: crypto.randomUUID() }
            : restored
        } else {
          const fingerprint = await fingerprintSource(file)
          const duplicate = await findDocumentByFingerprint(fingerprint)
          if (duplicate) {
            failures.push(file.name + ' already exists in your library.')
            last = duplicate.id ?? duplicate
            continue
          }
          let extracted
          if (/\.pdf$/i.test(file.name)) {
            const { readPdf } = await import('./pdf.js')
            extracted = await readPdf(file, {
              signal: controller.signal,
              onProgress(done, total) { progress.max = total; progress.value = done },
            })
          } else if (/\.(txt|md)$/i.test(file.name)) {
            const text = await file.text()
            extracted = { blocks: text.split(/\r?\n\s*\r?\n/).map(text => ({
              id: crypto.randomUUID(), kind: 'paragraph', text,
            })) }
          } else {
            throw new Error('Choose a PDF, TXT, Markdown, or Folisway file.')
          }
          entry = createDocument(title, { ...extracted, source: { blob: file, name: file.name, type: file.type, fingerprint } })
        }
        controller.signal.throwIfAborted()
        await persist(entry)
        last = entry.id
      } catch (error) {
        if (!controller.signal.aborted) failures.push(file.name + ' — ' + error.message)
      }
    }
    if (last) await open(last)
    status.textContent = [...failures, ...(controller.signal.aborted ? ['Import cancelled.'] : [])].join(' ')
  } finally {
    activeImport = undefined
    cancel.hidden = true
    progress.hidden = true
  }
}

picker.addEventListener('change', () => {
  const files = Array.from(picker.files)
  picker.value = ''
  importFiles(files).catch(report)
})
cancel.addEventListener('click', () => activeImport?.abort())
window.addEventListener('dragover', event => {
  if (event.dataTransfer.types.includes('Files')) event.preventDefault()
})
window.addEventListener('drop', event => {
  if (!event.dataTransfer.files.length) return
  event.preventDefault()
  importFiles(Array.from(event.dataTransfer.files)).catch(report)
})
document.querySelector('.brand').addEventListener('click', event => {
  event.preventDefault()
  writeQueue.then(library).catch(report)
})
appearance.addEventListener('click', () => {
  const dark = document.documentElement.classList.toggle('dark')
  appearance.textContent = dark ? 'Light appearance' : 'Dark appearance'
})
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./offline.js').catch(report)
}
library().catch(report)
