import './style.css'
import { drawingSurface } from './drawing.js'
import { createAutosave } from './autosave.ts'
import { attachAnnotation, remapAnnotations, resolveAnnotation } from './anchors.js'
import { measureReadingPages } from './layout-reader.js'
import { readPreferences, savePreferences, validateTheme } from './preferences.js'
import {
  createDocument, deleteDocument, exportArchive, findDocumentByFingerprint, fingerprintSource, importArchive,
  listDocuments, loadDocument, saveDocument, updateDocument,
} from './library.js'

const workspace = document.querySelector('#workspace')
const picker = document.querySelector('#import-files')
const status = document.querySelector('#status')
const progress = document.querySelector('#progress')
const cancel = document.querySelector('#cancel-import')
const appearance = document.querySelector('#appearance')
const preferences = readPreferences()
let activeImport
let current
let view = 'read'
let theme = preferences.theme
let customTheme = preferences.custom
let size = preferences.size
let filter = 'library'
let query = ''
let writeQueue = Promise.resolve()
let autosave
let saveStatus
let reattachId
let undoHistory = []
let redoHistory = []
let readingMode = preferences.layout
let marginSize = preferences.margin
let currentPage = 0
let revealBlock = () => {}
let readerResize
let compareOriginal = false
let readerSettingsOpen
let listLayout = false
const tabs = new Map()

function element(tag, text, className) {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function report(error) {
  status.textContent = error instanceof Error ? error.message : String(error)
}

function rememberPreferences() {
  try {
    savePreferences({ theme, size, margin: marginSize, layout: readingMode, custom: customTheme,
      appearance: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
  } catch {
    report('Reading preferences could not be saved on this device.')
  }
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

function applyCustomTheme(node, value) {
  node.style.setProperty('--page', value.paper)
  node.style.setProperty('--page-ink', value.ink)
  node.dataset.font = value.font
}

function themeStudio() {
  const dialog = element('dialog', undefined, 'theme-studio')
  dialog.setAttribute('aria-label', 'Theme Studio')
  const preview = element('p', 'The way a page reads depends on light, type, and space.', 'theme-preview')
  const message = element('p')
  message.setAttribute('role', 'status')
  const paper = element('input')
  paper.type = 'color'
  paper.value = customTheme.paper
  const ink = element('input')
  ink.type = 'color'
  ink.value = customTheme.ink
  let font = customTheme.font
  const fontChoice = choices('Typeface', { serif: 'Serif', sans: 'Sans serif', mono: 'Monospace' }, font, value => {
    font = value
    updatePreview()
  })
  const upload = element('input')
  upload.type = 'file'
  upload.accept = '.json,application/json'
  const currentTheme = () => validateTheme({ paper: paper.value, ink: ink.value, font })
  function updatePreview() {
    try {
      applyCustomTheme(preview, currentTheme())
      message.textContent = ''
    } catch (error) {
      message.textContent = error.message
    }
  }
  paper.addEventListener('input', updatePreview)
  ink.addEventListener('input', updatePreview)
  upload.addEventListener('change', async () => {
    const source = upload.files[0]
    if (!source) return
    try {
      if (source.size > 32768) throw new Error('The theme file is too large.')
      const entry = JSON.parse(await source.text())
      if (entry.format !== 'folisway-theme' || entry.version !== 1) throw new Error('This theme format is unsupported.')
      const value = validateTheme(entry.theme)
      paper.value = value.paper
      ink.value = value.ink
      font = value.font
      fontChoice.querySelector('select').value = font
      updatePreview()
    } catch (error) {
      message.textContent = error.message
    }
  })
  dialog.append(element('h2', 'Theme Studio'), field('Paper color', paper), field('Ink color', ink), fontChoice,
    preview, message, field('Import theme', upload), button('Export theme', () => {
      const payload = JSON.stringify({ format: 'folisway-theme', version: 1, theme: currentTheme() })
      download(new Blob([payload], { type: 'application/json' }), 'reading-theme.json')
    }), button('Apply theme', () => {
      customTheme = currentTheme()
      theme = 'custom'
      rememberPreferences()
      dialog.close()
      if (current) reader()
    }, 'primary'), button('Close', () => dialog.close()))
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  updatePreview()
  dialog.showModal()
}

function choices(name, items, value, change) {
  const control = element('select')
  for (const [key, label] of Object.entries(items)) control.add(new Option(label, key))
  control.value = value
  control.addEventListener('change', () => change(control.value))
  return field(name, control)
}

function enqueueWrite(action) {
  const pending = writeQueue.then(action)
  writeQueue = pending.catch(() => {})
  return pending
}

function applyRevision(record, saved) {
  record.revision = saved.revision
  record.updatedAt = saved.updatedAt
}

async function persist(record) {
  if (record === current) await autosave?.flush()
  return enqueueWrite(async () => applyRevision(record, await saveDocument(record)))
}

function createEditorAutosave(record) {
  return createAutosave({
    commit: blocks => enqueueWrite(async () => {
      const updated = await updateDocument(record.id, record.revision, {
        fields: record.annotations ? { annotations: record.annotations } : {},
        blocks: structuredClone(blocks),
      })
      applyRevision(record, updated)
    }),
    onState(state, error) {
      if (record !== current) return
      saveStatus = { state, error }
      renderSaveState()
    },
  })
}

function renderSaveState() {
  const node = workspace.querySelector('.save-state')
  if (!node) return
  const { state, error } = saveStatus
  const labels = { pending: 'Unsaved changes', saving: 'Saving…', saved: 'Saved locally' }
  node.replaceChildren()
  if (state !== 'failed') {
    node.textContent = labels[state]
    return
  }
  node.append(element('span', 'Save failed. ' + error.message),
    button('Retry save', () => autosave.flush()),
    button('Download recovery copy', async () => download(await exportArchive(current), current.title + '-recovery.fsway')))
  if (error.name === 'RevisionConflictError') node.append(button('Save as recovered copy', async () => {
    const record = current
    const copy = { ...record, id: crypto.randomUUID(), title: record.title + ' (recovered)', revision: undefined }
    await persist(copy)
    if (current !== record) return
    autosave = undefined
    await open(copy.id, 'edit')
  }))
}

async function finishEditing() {
  if (autosave?.hasChanges()) await autosave.flush()
  await writeQueue
}

async function library() {
  await finishEditing()
  readerResize?.disconnect()
  current = undefined
  autosave = undefined
  const toolbar = element('section', undefined, 'library-heading')
  const description = element('div')
  description.append(element('h1', 'Your library'))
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
  const libraryLayout = element('div', undefined, 'library-layout')
  const navigation = element('nav', undefined, 'collections-nav')
  navigation.setAttribute('aria-label', 'Library views')
  const shelf = element('div', undefined, 'shelf')
  const modes = { library: 'All documents', favorites: 'Favorites', archive: 'Archive', trash: 'Trash' }
  for (const [value, label] of Object.entries(modes)) {
    const control = button(label, () => { filter = value; updateCollection() })
    control.dataset.filter = value
    navigation.append(control)
  }
  function updateCollection() {
    for (const control of navigation.querySelectorAll('button')) {
      control.setAttribute('aria-pressed', String(control.dataset.filter === filter))
    }
    collection.classList.toggle('as-list', listLayout)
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
      const cover = element('div', entry.title.slice(0, 1).toLocaleUpperCase(), 'book-cover')
      cover.setAttribute('aria-hidden', 'true')
      card.append(cover, element('span', entry.source?.name?.split('.').at(-1)?.toUpperCase() || 'NOTEBOOK', 'format'),
        element('h2'), element('p', entry.pages ? entry.pages + (entry.pages === 1 ? ' source page' : ' source pages') : 'Local document'))
      card.querySelector('h2').append(title)
      collection.append(card)
    }
  }
  search.addEventListener('input', () => { query = search.value; updateCollection() })
  filters.append(field('Search', search), choices('Layout', { grid: 'Grid', list: 'List' }, listLayout ? 'list' : 'grid', value => {
    listLayout = value === 'list'
    updateCollection()
  }))
  const recent = entries.find(entry => !entry.trashed && !entry.archived)
  if (recent && filter === 'library') {
    const resume = element('section', undefined, 'continue-reading')
    resume.append(element('h2', 'Recently updated'), button(recent.title, async () => open(recent.id), 'recent-title'))
    shelf.append(resume)
  }
  shelf.append(filters, collection)
  libraryLayout.append(navigation, shelf)
  workspace.replaceChildren(tabBar(), toolbar, libraryLayout)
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
  await finishEditing()
  const document = await loadDocument(id)
  if (!document) throw new Error('This document could not be found.')
  current = document
  compareOriginal = false
  readerSettingsOpen = undefined
  tabs.set(id, document.title)
  currentPage = 0
  reattachId = undefined
  undoHistory = []
  redoHistory = []
  saveStatus = { state: 'saved' }
  autosave = createEditorAutosave(document)
  view = mode
  reader()
  window.scrollTo(0, 0)
}

function tabBar() {
  const navigation = element('nav', undefined, 'document-tabs')
  navigation.setAttribute('aria-label', 'Open documents')
  for (const [id, title] of tabs) {
    const tab = button(title, async () => { if (current?.id !== id) await open(id) })
    if (current?.id === id) tab.setAttribute('aria-current', 'page')
    const close = button('Close ' + title, async () => {
      if (current?.id === id) await finishEditing()
      tabs.delete(id)
      if (current?.id === id || !current) await library()
      else reader()
    })
    const item = element('span', undefined, 'document-tab')
    close.textContent = '×'
    close.setAttribute('aria-label', 'Close ' + title)
    item.append(tab, close)
    navigation.append(item)
  }
  if (!navigation.childElementCount) navigation.hidden = true
  return navigation
}

function download(content, title) {
  const url = URL.createObjectURL(content)
  const link = element('a')
  link.href = url
  link.download = title
  link.click()
  window.addEventListener('pagehide', () => URL.revokeObjectURL(url), { once: true })
}

async function downloadPdf(record, annotated) {
  const [{ createPdf }, { default: fontUrl }] = await Promise.all([
    import('./pdf-export.js'),
    import('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url&no-inline'),
  ])
  const font = await fetch(fontUrl)
  if (!font.ok) throw new Error('The local PDF export font is unavailable.')
  const bytes = await createPdf(record, await font.arrayBuffer(), { annotated })
  download(new Blob([bytes], { type: 'application/pdf' }), record.title + (annotated ? '-annotated.pdf' : '.pdf'))
}

function notes(document, block, container) {
  for (const annotation of document.annotations ?? []) {
    if (annotation.blockId !== block.id) continue
    const item = element('li', annotation.kind === 'comment' ? annotation.text : annotation.quote || 'Bookmark')
    item.prepend(element('strong', annotation.kind + ' '))
    item.append(button('Remove', async () => {
      document.annotations = document.annotations.filter(entry => entry.id !== annotation.id)
      resetHistory()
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
  let annotation = { id: crypto.randomUUID(), kind, blockId: block.id }
  if (text) annotation.text = text
  if (inside && !range.collapsed) {
    const before = documentRange(textNode, range)
    annotation = attachAnnotation(annotation, block, before, before + range.toString().length)
  } else {
    annotation = attachAnnotation(annotation, block)
  }
  document.annotations = [...(document.annotations ?? []), annotation]
  resetHistory()
  return persist(document).then(reader)
}

function documentRange(node, range) {
  const before = window.document.createRange()
  before.selectNodeContents(node)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length
}

function reattach(record, block, node) {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  if (!range || range.collapsed || !node.contains(range.startContainer) || !node.contains(range.endContainer)) {
    throw new Error('Select the replacement passage in this block.')
  }
  const start = documentRange(node, range)
  record.annotations = record.annotations.map(note => note.id === reattachId
    ? attachAnnotation(note, block, start, start + range.toString().length) : note)
  reattachId = undefined
  resetHistory()
  return persist(record).then(reader)
}

function showText(node, block, highlights) {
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
  return replaceBlocks(document, document.blocks.length, [], [{ id: crypto.randomUUID(), kind, text: '' }])
}

const editableText = block => block?.kind === 'heading' || block?.kind === 'paragraph'

function historyEntry(record, index, before, after, nextNotes = record.annotations, nextPosition = record.readingBlockId) {
  return { index, before, after, beforeNotes: record.annotations, nextNotes, beforePosition: record.readingBlockId, nextPosition }
}

function remember(entry) {
  undoHistory.push(entry)
  if (undoHistory.length > 40) undoHistory.shift()
  redoHistory = []
}

function resetHistory() {
  undoHistory = []
  redoHistory = []
}

function applyEntry(record, entry, undo) {
  record.blocks.splice(entry.index, (undo ? entry.after : entry.before).length, ...(undo ? entry.before : entry.after))
  record.annotations = undo ? entry.beforeNotes : entry.nextNotes
  record.readingBlockId = undo ? entry.beforePosition : entry.nextPosition
}

async function replaceBlocks(record, index, before, after, notes, position) {
  await finishEditing()
  const entry = historyEntry(record, index, before, after, notes, position)
  applyEntry(record, entry, false)
  try {
    await persist(record)
  } catch (error) {
    applyEntry(record, entry, true)
    throw error
  }
  remember(entry)
  reader()
}

async function restoreHistory(record, undo) {
  await finishEditing()
  const from = undo ? undoHistory : redoHistory
  const to = undo ? redoHistory : undoHistory
  const entry = from.at(-1)
  if (!entry) return
  applyEntry(record, entry, undo)
  try {
    await persist(record)
  } catch (error) {
    applyEntry(record, entry, !undo)
    throw error
  }
  from.pop()
  to.push(entry)
  reader()
}

function splitBlock(record, index, at) {
  const before = record.blocks[index]
  if (at <= 0 || at >= before.text.length) throw new Error('Place the cursor inside the text to split this block.')
  const left = { ...before, text: before.text.slice(0, at) }
  const right = { ...before, id: crypto.randomUUID(), text: before.text.slice(at), kind: 'paragraph' }
  const notes = remapAnnotations(record.annotations ?? [], { type: 'split', before, left, right, at })
  return replaceBlocks(record, index, [before], [left, right], notes)
}

function mergeBlocks(record, index) {
  const [left, right] = record.blocks.slice(index, index + 2)
  const separator = '\n'
  const after = {
    ...left,
    text: left.text + separator + right.text,
    mergedSources: [...(left.mergedSources ?? []), { page: right.page, source: right.source }, ...(right.mergedSources ?? [])],
  }
  const notes = remapAnnotations(record.annotations ?? [], { type: 'merge', left, right, after, separator })
  const position = record.readingBlockId === right.id ? left.id : record.readingBlockId
  return replaceBlocks(record, index, [left, right], [after], notes, position)
}

async function moveBlock(record, index, direction) {
  const start = Math.min(index, index + direction)
  const before = record.blocks.slice(start, start + 2)
  const block = record.blocks[index]
  await replaceBlocks(record, start, before, before.toReversed())
  if (current === record) {
    window.document.getElementById('block-' + block.id)?.focus()
  }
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
  panel.open = compareOriginal
  if (compareOriginal) panel.classList.add('compare-source')
  else header.append(panel)
  return panel
}

function annotationIndex(record, resolutions) {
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
      const resolution = resolutions.get(annotation.id)
      if (resolution.state === 'unresolved') {
        item.append(element('span', label + ' (Unresolved) '), button('Choose replacement passage', () => {
          reattachId = annotation.id
          view = 'read'
          report('Select the replacement text and choose Attach annotation.')
          reader()
        }))
        items.append(item)
        continue
      }
      item.append(button(label, () => {
        const id = resolution.ranges[0].blockId
        revealBlock(id)
        const block = window.document.getElementById('block-' + id)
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

function mountPagedReader(paper) {
  const spread = readingMode === 'spread' && window.innerWidth >= 860
  const stride = spread ? 2 : 1
  const deck = element('div', undefined, spread ? 'reading-deck spread' : 'reading-deck')
  const pager = element('nav', undefined, 'pager actions')
  pager.setAttribute('aria-label', 'Reading pages')
  const indicator = element('span')
  indicator.setAttribute('aria-live', 'polite')
  paper.replaceWith(pager, deck)
  paper.classList.add('reading-sheet')
  deck.append(paper)
  const height = Math.max(540, window.innerHeight - 110)
  const title = paper.querySelector('h1')
  const { blocks, pages } = measureReadingPages(paper, height)
  const sheets = pages.map((page, index) => {
    const sheet = index === 0 ? paper : paper.cloneNode(false)
    sheet.dataset.page = String(index + 1)
    sheet.style.minHeight = height + 'px'
    sheet.replaceChildren(...(index === 0 && title ? [title] : []), ...blocks.slice(page.start, page.end))
    return sheet
  })
  deck.replaceChildren(...sheets)
  const previous = button('Previous page', () => show(currentPage - stride))
  const next = button('Next page', () => show(currentPage + stride))
  function show(page) {
    currentPage = Math.max(0, Math.min(Math.floor((sheets.length - 1) / stride) * stride, Math.floor(page / stride) * stride))
    sheets.forEach((sheet, index) => { sheet.hidden = index < currentPage || index >= currentPage + stride })
    previous.disabled = currentPage === 0
    next.disabled = currentPage + stride >= sheets.length
    const end = Math.min(sheets.length, currentPage + stride)
    indicator.textContent = (stride === 2 && end > currentPage + 1 ? (currentPage + 1) + '–' + end : currentPage + 1)
      + ' / ' + sheets.length
  }
  revealBlock = id => {
    const block = window.document.getElementById('block-' + id)
    const page = Number(block?.closest('.reading-sheet')?.dataset.page)
    if (Number.isInteger(page)) show(page - 1)
  }
  pager.append(previous, indicator, next)
  deck.tabIndex = 0
  deck.setAttribute('aria-label', 'Reading surface')
  deck.addEventListener('keydown', event => {
    if (event.target !== deck || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    show(currentPage + (event.key === 'ArrowLeft' ? -stride : stride))
  })
  show(currentPage)
  const width = workspace.clientWidth
  readerResize = new ResizeObserver(() => {
    if (workspace.clientWidth !== width) reader()
  })
  readerResize.observe(workspace)
}

function reader() {
  readerResize?.disconnect()
  revealBlock = () => {}
  const document = current
  const header = element('section', undefined, 'reader-heading')
  const title = element('input')
  title.value = document.title
  title.addEventListener('change', () => {
    title.value = title.value.trim() || document.title
    document.title = title.value
    tabs.set(document.id, document.title)
    persist(document).catch(report)
  })
  const actions = element('div', undefined, 'actions')
  actions.append(button('Library', library),
    button(view === 'read' ? 'Edit' : 'Read', async () => { await finishEditing(); view = view === 'read' ? 'edit' : 'read'; reader() }, 'primary'),
    button('Download PDF', () => downloadPdf(document, false)),
    button('Print', () => window.print()),
    button('Export .fsway', async () => download(await exportArchive(document), document.title + '.fsway')),
    button('Export text', () => download(new Blob([document.blocks.map(block => block.text).join('\n\n')], { type: 'text/plain' }), document.title + '.txt')))
  if (document.source) actions.append(button('Download original', () => download(document.source.blob, document.source.name)))
  if (document.annotations?.length) actions.append(button('Download annotated PDF', () => downloadPdf(document, true)))
  if (document.readingBlockId) actions.append(button('Resume reading', () => {
    revealBlock(document.readingBlockId)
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
    paper.dataset.margin = marginSize
    if (theme === 'custom') applyCustomTheme(paper, customTheme)
  }
  controls.append(
    choices('Theme', { ivory: 'Ivory', white: 'White', dark: 'Dark', custom: 'Custom' }, theme, value => { theme = value; rememberPreferences(); reader() }),
    button('Theme Studio', themeStudio),
    choices('Text size', { 16: 'Small', 19: 'Medium', 23: 'Large', 28: 'Extra large' }, String(size), value => { size = Number(value); rememberPreferences(); reader() }),
    choices('Margins', { narrow: 'Narrow', comfortable: 'Comfortable', wide: 'Wide' }, marginSize, value => { marginSize = value; rememberPreferences(); reader() }),
    choices('Paper', { plain: 'Blank', ruled: 'Single ruled', double: 'Double ruled', four: 'Four-line ruled', grid: 'Graph', dotted: 'Dotted', cornell: 'Cornell', engineering: 'Engineering', vintage: 'Vintage', dark: 'Dark paper' }, document.paper ?? 'plain', value => {
      document.paper = value
      restyle()
      persist(document).then(reader).catch(report)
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
  const saveIndicator = element('div', undefined, 'save-state')
  saveIndicator.setAttribute('role', 'status')
  const settings = element('details', undefined, 'reader-settings')
  settings.open = workspace.querySelector('.reader-settings')?.open ?? readerSettingsOpen ?? window.innerWidth >= 700
  settings.addEventListener('toggle', () => { if (settings.isConnected) readerSettingsOpen = settings.open })
  settings.append(element('summary', 'Document settings'), field('Title', title), controls)
  header.append(actions, settings, saveIndicator)
  if (view === 'read') {
    controls.append(
      choices('Reading layout', { continuous: 'Continuous', page: 'Single page', spread: 'Two-page spread' }, readingMode, value => {
        readingMode = value
        rememberPreferences()
        currentPage = 0
        reader()
      }),
      button('Fullscreen', async () => {
        if (window.document.fullscreenElement) await window.document.exitFullscreen()
        else await workspace.requestFullscreen()
      }),
      button('Focus mode', () => {
        const focused = workspace.classList.toggle('focus-mode')
        workspace.querySelector('.focus-exit').hidden = !focused
      }))
  }
  if (document.trashed) controls.append(button('Delete permanently', async () => {
    if (!window.confirm('Permanently delete “' + document.title + '” and its original file?')) return
    await finishEditing()
    await deleteDocument(document.id)
    await library()
  }))
  const source = document.source && document.pages ? sourceViewer(document, header) : undefined
  if (source) controls.append(button(compareOriginal ? 'Close comparison' : 'Compare original', () => {
    compareOriginal = !compareOriginal
    reader()
  }))
  const headings = document.blocks.filter(block => block.kind === 'heading' && !block.repeatedMargin)
  if (view === 'read' && headings.length) {
    const contents = element('details', undefined, 'source-panel')
    contents.append(element('summary', 'Contents'))
    const links = element('ul')
    for (const block of headings) {
      const item = element('li')
      item.append(button(block.text, () => {
        revealBlock(block.id)
        window.document.getElementById('block-' + block.id)?.focus()
      }))
      links.append(item)
    }
    contents.append(links)
    header.append(contents)
  }
  if (document.blocks.some(block => block.repeatedMargin)) {
    controls.append(button(document.showRepeatedMargins ? 'Hide repeating margins' : 'Show repeating margins', async () => {
      document.showRepeatedMargins = !document.showRepeatedMargins
      await persist(document)
      reader()
    }))
  }
  if (view === 'edit') {
    const additions = element('div', undefined, 'actions edit-actions')
    const undo = button('Undo edit', () => restoreHistory(document, true))
    const redo = button('Redo edit', () => restoreHistory(document, false))
    function updateHistoryControls() {
      undo.disabled = !undoHistory.length
      redo.disabled = !redoHistory.length
    }
    updateHistoryControls()
    additions.append(button('Add paragraph', () => addBlock(document, 'paragraph')),
      button('Add heading', () => addBlock(document, 'heading')),
      button('Add writing space', () => addBlock(document, 'writing')), undo, redo)
    additions.addEventListener('editor-history-change', updateHistoryControls)
    header.append(additions)
  }
  paper.append(element('h1', document.title))
  restyle()
  const highlights = new Map()
  const blocksById = new Map(document.blocks.map(block => [block.id, block]))
  const resolutions = new Map()
  for (const annotation of document.annotations ?? []) {
    const resolution = resolveAnnotation(annotation, blocksById)
    resolutions.set(annotation.id, resolution)
    if (annotation.kind !== 'highlight') continue
    if (resolution.state !== 'resolved') continue
    for (const range of resolution.ranges) {
      if (!Number.isSafeInteger(range.start)) continue
      if (!highlights.has(range.blockId)) highlights.set(range.blockId, [])
      highlights.get(range.blockId).push(range)
    }
  }
  if (resolutions.size) header.append(annotationIndex(document, resolutions))
  for (const [index, block] of document.blocks.entries()) {
    if (view === 'read' && block.repeatedMargin && !document.showRepeatedMargins && block.id !== document.readingBlockId
      && !(document.annotations ?? []).some(note => note.blockId === block.id)) continue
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
      showText(textNode, block, highlights.get(block.id) ?? [])
      if (view === 'edit') {
        const input = element('textarea')
        input.rows = block.kind === 'writing' ? 7 : Math.min(10, Math.max(2, Math.ceil(block.text.length / 75)))
        input.setAttribute('aria-label', block.kind === 'writing' ? 'Writing space' : 'Edit ' + block.kind)
        input.value = block.text
        input.addEventListener('keydown', event => {
          if (!(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())) return
          event.preventDefault()
          restoreHistory(document, event.key.toLowerCase() === 'z' && !event.shiftKey).catch(report)
        })
        let selection
        input.addEventListener('beforeinput', () => {
          selection = { start: input.selectionStart, end: input.selectionEnd }
        })
        input.addEventListener('input', () => {
          const before = { ...block }
          const beforeNotes = document.annotations
          block.text = input.value
          if (document.annotations?.length) {
            const transaction = { type: 'edit', before, after: block }
            if (selection) {
              const { start, end } = selection
              const tail = before.text.length - end
              if (block.text.length >= start + tail && before.text.slice(0, start) === block.text.slice(0, start)
                && before.text.slice(end) === block.text.slice(block.text.length - tail)) {
                transaction.change = { start, end, text: block.text.slice(start, block.text.length - tail) }
              }
            }
            document.annotations = remapAnnotations(document.annotations, transaction)
          }
          selection = undefined
          showPreview()
          remember({ ...historyEntry(document, index, [before], [{ ...block }]), beforeNotes })
          header.querySelector('.edit-actions')?.dispatchEvent(new Event('editor-history-change'))
          autosave.queue(block)
        })
        function showPreview() {
          textNode.textContent = block.text
        }
        section.append(input, textNode)
        if (editableText(block)) {
          const editActions = element('div', undefined, 'actions block-order')
          editActions.append(button('Split at cursor', () => splitBlock(document, index, input.selectionStart)),
            choices('Block type', { paragraph: 'Paragraph', heading: 'Heading' }, block.kind, async value => {
              await replaceBlocks(document, index, [block], [{ ...block, kind: value }]).catch(report)
            }))
          if (editableText(document.blocks[index + 1])) editActions.append(button('Merge with next', () => mergeBlocks(document, index)))
          section.append(editActions)
        }
      } else {
        section.append(textNode)
        if (block.text.trim()) {
          const tools = element('div', undefined, 'actions annotation-tools')
          tools.append(button('Highlight selection', () => addNote(document, block, textNode, 'highlight')),
            button('Comment', () => addNote(document, block, textNode, 'comment')),
            button('Save reading position', () => readingPosition(document, block)))
          if (reattachId) tools.append(button('Attach annotation', () => reattach(document, block, textNode)))
          section.append(tools)
        }
      }
    }
    if (block.kind === 'writing') section.append(drawingSurface(block, view === 'edit', async () => autosave.queue(block), report))
    const list = element('ul', undefined, 'notes')
    notes(document, block, list)
    if (list.childElementCount) section.append(list)
    paper.append(section)
  }
  const exitFocus = button('Exit focus mode', () => {
    workspace.classList.remove('focus-mode')
    exitFocus.hidden = true
  }, 'focus-exit')
  exitFocus.hidden = !workspace.classList.contains('focus-mode')
  workspace.replaceChildren(tabBar(), header, exitFocus, paper)
  if (source && compareOriginal) {
    const comparison = element('div', undefined, 'comparison')
    paper.replaceWith(comparison)
    comparison.append(source, paper)
  } else if (view === 'read' && readingMode !== 'continuous') mountPagedReader(paper)
  renderSaveState()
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
          } else if (/\.(md|markdown|html?|epub|docx)$/i.test(file.name)) {
            const { readStructuredDocument } = await import('./structured-import.js')
            extracted = await readStructuredDocument(file)
          } else if (/\.txt$/i.test(file.name)) {
            const text = await file.text()
            extracted = { blocks: text.split(/\r?\n\s*\r?\n/).map(text => ({
              id: crypto.randomUUID(), kind: 'paragraph', text,
            })) }
          } else {
            throw new Error('Choose a PDF, TXT, Markdown, HTML, EPUB, DOCX, or Folisway file.')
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
  library().catch(report)
})
window.addEventListener('beforeunload', event => {
  if (!autosave?.hasChanges()) return
  event.preventDefault()
  event.returnValue = true
})
function renderAppearance(dark) {
  document.documentElement.classList.toggle('dark', dark)
  appearance.textContent = dark ? 'Light appearance' : 'Dark appearance'
}
renderAppearance(preferences.appearance === 'dark')
appearance.addEventListener('click', () => {
  renderAppearance(!document.documentElement.classList.contains('dark'))
  rememberPreferences()
})
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && autosave?.hasChanges() && saveStatus.state !== 'failed') {
    autosave.flush().catch(report)
  }
})
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./offline.js').then(registration => {
    const notice = document.querySelector('#offline-update')
    const offerUpdate = () => { notice.hidden = !registration.waiting || !navigator.serviceWorker.controller }
    registration.addEventListener('updatefound', () => registration.installing?.addEventListener('statechange', offerUpdate))
    notice.addEventListener('click', async () => {
      try {
        await finishEditing()
        if (!registration.waiting) return
        navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true })
        registration.waiting.postMessage('activate-folisway-update')
      } catch (error) {
        report(error)
      }
    })
    offerUpdate()
  }).catch(report)
}
library().catch(report)
