import './style.css'
import type { Annotation, DocumentBlock, FoliswayDocument, DocumentMetadata } from './document-model.ts'
import { isAnnotationKind } from './document-model.ts'
import type { Theme } from './preferences.ts'

type Mode = 'read' | 'edit'
type SaveState = 'pending' | 'saving' | 'saved' | 'failed'
type RangeResolution = ReturnType<typeof resolveAnnotation>
type Decoration = { start: number; end: number; kind: 'highlight' | 'underline' | 'strikethrough' }
type LibraryEntry = Awaited<ReturnType<typeof listDocuments>>[number]

function requiredElement<T extends Element>(selector: string, type: new (...args: never[]) => T, parent: ParentNode = document): T {
  const result = parent.querySelector(selector)
  if (!(result instanceof type)) throw new Error('Missing application element ' + selector)
  return result
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
import { drawingSurface } from './drawing.ts'
import { createAutosave } from './autosave.ts'
import { clearRecovery, readRecovery, recoveryDisposition, writeRecovery } from './recovery-journal.ts'
import { startReadingScroll } from './reader-motion.ts'
import { attachAnnotation, remapAnnotations, resolveAnnotation } from './anchors.ts'
import { editorWindow, measureReadingPages } from './layout-reader.ts'
import { readPreferences, savePreferences, validateTheme } from './preferences.ts'
import {
  createDocument, deleteDocument, exportArchive, exportLibraryBackup, findDocumentByFingerprint, fingerprintSource,
  importArchive, listDocuments, loadDocument, restoreLibraryBackup, saveDocument, updateDocument, validateDocument,
} from './library.ts'

const workspace = requiredElement('#workspace', HTMLElement)
const picker = requiredElement('#import-files', HTMLInputElement)
const status = requiredElement('#status', HTMLElement)
const progress = requiredElement('#progress', HTMLProgressElement)
const cancel = requiredElement('#cancel-import', HTMLButtonElement)
const appearance = requiredElement('#appearance', HTMLButtonElement)
const preferences = readPreferences()
let activeImport: AbortController | undefined
let current: FoliswayDocument | undefined
let view: Mode = 'read'
let theme = preferences.theme
let customTheme = preferences.custom
let size = preferences.size
let filter = 'library'
let query = ''
let writeQueue: Promise<unknown> = Promise.resolve()
let autosave: ReturnType<typeof createEditorAutosave> | undefined
let recoverySlot: string | undefined
let recoveryWarning: string | undefined
let stopReadingScroll: (() => void) | undefined
let readingLifecycle: AbortController | undefined
let scrollSpeed = 45
let rulerPosition = 48
let rulerVisible = false
let saveStatus: { state: SaveState; error?: unknown } = { state: 'saved' }
let reattachId: string | undefined
let undoHistory: ReturnType<typeof historyEntry>[] = []
let redoHistory: ReturnType<typeof historyEntry>[] = []
let readingMode = preferences.layout
const typography = preferences.typography
let marginSize = preferences.margin
let currentPage = 0
let editorPosition = 0
let revealBlock: (id: string) => void = () => {}
let compareOriginal = false
let comparePage = 1
let readerSettingsOpen: boolean | undefined
let listLayout = false
let sortOrder = 'recent'
const tabs = new Map<string, string>()

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (text !== undefined) node.textContent = text
  if (className) node.className = className
  return node
}

function report(error: unknown) {
  status.textContent = error instanceof Error ? errorMessage(error) : String(error)
}

function rememberPreferences() {
  try {
    savePreferences({ theme, size, margin: marginSize, layout: readingMode, custom: customTheme, typography,
      appearance: document.documentElement.classList.contains('dark') ? 'dark' : 'light' })
  } catch {
    report('Reading preferences could not be saved on this device.')
  }
}

function button(label: string, action: () => unknown, className?: string) {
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

function field(label: string, control: HTMLElement) {
  const row = element('label', label, 'field')
  row.append(control)
  return row
}

function applyCustomTheme(node: HTMLElement, value: Theme) {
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
      message.textContent = errorMessage(error)
    }
  }
  paper.addEventListener('input', updatePreview)
  ink.addEventListener('input', updatePreview)
  upload.addEventListener('change', async () => {
    const source = upload.files?.[0]
    if (!source) return
    try {
      if (source.size > 32768) throw new Error('The theme file is too large.')
      const entry = JSON.parse(await source.text())
      if (entry.format !== 'folisway-theme' || entry.version !== 1) throw new Error('This theme format is unsupported.')
      const value = validateTheme(entry.theme)
      paper.value = value.paper
      ink.value = value.ink
      font = value.font
      requiredElement('select', HTMLSelectElement, fontChoice).value = font
      updatePreview()
    } catch (error) {
      message.textContent = errorMessage(error)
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

function choices<K extends string>(name: string, items: Record<K, string>, value: string, change: (value: K) => void) {
  const control = element('select')
  for (const [key, label] of Object.entries(items)) control.add(new Option(String(label), key))
  control.value = value
  control.addEventListener('change', () => {
    const selected = (Object.keys(items) as K[]).find(key => key === control.value)
    if (selected !== undefined) change(selected)
  })
  return field(name, control)
}

function enqueueWrite<T>(action: () => T | PromiseLike<T>) {
  const pending = writeQueue.then(action)
  writeQueue = pending.catch(() => {})
  return pending
}

function applyRevision(record: FoliswayDocument, saved: DocumentMetadata) {
  record.revision = saved.revision
  record.updatedAt = saved.updatedAt
  record.recoveryReceipt = saved.recoveryReceipt
}

async function persist(record: FoliswayDocument) {
  if (record === current) await autosave?.flush()
  return enqueueWrite(async () => applyRevision(record, await saveDocument(record)))
}

function createEditorAutosave(record: FoliswayDocument) {
  const slot = crypto.randomUUID()
  recoverySlot = slot
  recoveryWarning = undefined
  let token: string | undefined
  function checkpoint() {
    try {
      const blocks = engine.dirtyBlocks()
      if (blocks.length) writeRecovery(localStorage, slot, {
        documentId: record.id, revision: record.revision ?? 0, token, blocks, annotations: record.annotations ?? [],
      })
      else clearRecovery(localStorage, slot)
      recoveryWarning = undefined
    } catch {
      recoveryWarning = 'Recovery storage is unavailable. Unsaved edits may be lost if this window closes.'
    }
  }
  const engine = createAutosave<DocumentBlock>({
    commit: blocks => {
      token = crypto.randomUUID()
      const receipt = token
      const annotations = record.annotations ?? []
      checkpoint()
      return enqueueWrite(async () => {
        const updated = await updateDocument(record.id, record.revision, {
          fields: { annotations },
          blocks,
        }, receipt)
        applyRevision(record, updated)
        token = undefined
      })
    },
    onState(state, error) {
      if (record !== current) return
      checkpoint()
      saveStatus = { state, error }
      renderSaveState()
    },
  })
  return engine
}

function renderSaveState() {
  const node = workspace.querySelector<HTMLElement>('.save-state')
  if (!node) return
  const { state, error } = saveStatus
  const labels = { pending: 'Unsaved changes', saving: 'Saving…', saved: 'Saved locally' }
  node.replaceChildren()
  if (state !== 'failed') {
    node.textContent = state !== 'saved' && recoveryWarning ? labels[state] + '. ' + recoveryWarning : labels[state]
    return
  }
  const record = current
  const editor = autosave
  const slot = recoverySlot
  if (!record || !editor || !slot) return
  node.append(element('span', 'Save failed. ' + errorMessage(error) + (recoveryWarning ? ' ' + recoveryWarning : '')),
    button('Retry save', () => editor.flush()),
    button('Download recovery copy', async () => download(await exportArchive(record), record.title + '-recovery.fsway')))
  if (error instanceof Error && error.name === 'RevisionConflictError') node.append(button('Save as recovered copy', async () => {
    const copy = { ...record, id: crypto.randomUUID(), title: record.title + ' (recovered)', revision: undefined }
    await persist(copy)
    if (current !== record) return
    clearRecovery(localStorage, slot)
    autosave = undefined
    await open(copy.id, 'edit')
  }))
}

function recoveryControls(record: FoliswayDocument) {
  let drafts
  try {
    drafts = readRecovery(localStorage, record.id).filter(({ slot }) => slot !== recoverySlot)
  } catch {
    return
  }
  if (!drafts.length) return
  const panel = element('section', undefined, 'actions')
  panel.setAttribute('aria-label', 'Recover unsaved edits')
  for (const { slot, entry } of drafts) {
    const compatible = recoveryDisposition(entry, record.revision ?? 0, record.recoveryReceipt) === 'apply'
    const recovered = new Map(entry.blocks.map(block => [block.id, block]))
    const textMatches = entry.blocks.every(block => JSON.stringify(record.blocks.find(current => current.id === block.id)) === JSON.stringify(block))
    if (compatible && textMatches && JSON.stringify(record.annotations ?? []) === JSON.stringify(entry.annotations)) {
      clearRecovery(localStorage, slot)
      continue
    }
    panel.append(button(compatible ? 'Recover unsaved edits' : 'Save conflicted recovery copy', async () => {
      await finishEditing()
      if (compatible && recoveryDisposition(entry, record.revision ?? 0, record.recoveryReceipt) !== 'apply') {
        reader()
        throw new Error('The document changed. Save the recovery draft as a separate copy.')
      }
      if (compatible) {
        const draft = validateDocument({ ...createDocument('Recovery draft'), blocks: entry.blocks, annotations: entry.annotations })
        const saved = await updateDocument(record.id, record.revision, { blocks: draft.blocks, fields: { annotations: draft.annotations } })
        applyRevision(record, saved)
      } else {
        const existing = new Set(record.blocks.map(block => block.id))
        const copy = validateDocument({
          ...record, id: crypto.randomUUID(), revision: undefined, title: record.title + ' (recovered)',
          annotations: entry.annotations,
          blocks: [...record.blocks.map(block => recovered.get(block.id) ?? block), ...entry.blocks.filter(block => !existing.has(block.id))],
        })
        await persist(copy)
        clearRecovery(localStorage, slot)
        await open(copy.id, 'edit')
        return
      }
      clearRecovery(localStorage, slot)
      await open(record.id, 'edit')
    }))
  }
  if (panel.childElementCount) return panel
}

async function finishEditing() {
  if (autosave?.hasChanges()) await autosave.flush()
  await writeQueue
}

async function library() {
  await finishEditing()
  stopReadingScroll?.()
  stopReadingScroll = undefined
  readingLifecycle?.abort()
  current = undefined
  autosave = undefined
  const toolbar = element('section', undefined, 'library-heading')
  const description = element('div')
  description.append(element('h1', 'Your library'))
  const actions = element('div', undefined, 'actions')
  actions.append(button('Library settings', librarySettings), button('New notebook', createNotebook), button('Import files', () => picker.click(), 'primary'))
  toolbar.append(description, actions)
  const filters = element('div', undefined, 'actions filters')
  const search = element('input')
  search.type = 'search'
  search.placeholder = 'Search titles'
  search.value = query
  const collection = element('section', undefined, 'collection')
  collection.setAttribute('aria-label', 'Documents')
  const entries = await listDocuments()
  const recovery = orphanedRecovery(entries)
  const libraryLayout = element('div', undefined, 'library-layout')
  const navigation = element('nav', undefined, 'collections-nav')
  navigation.setAttribute('aria-label', 'Library views')
  const shelf = element('div', undefined, 'shelf')
  const collections = [...new Set(entries.filter(entry => !entry.archived && !entry.trashed).map(entry => entry.collection).filter((name): name is string => Boolean(name)))].sort()
  const modes = [['library', 'All documents'], ['favorites', 'Favorites'], ['archive', 'Archive'], ['trash', 'Trash']]
  modes.push(...collections.map(name => ['collection:' + name, name]))
  if (!modes.some(([value]) => value === filter)) filter = 'library'
  for (const [value, label] of modes) {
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
    const documents = entries.filter(entry => [entry.title, entry.collection ?? '', entry.source?.name ?? '', ...(entry.tags ?? [])]
      .some(text => text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
      && (filter === 'trash' ? entry.trashed : !entry.trashed
        && (filter === 'archive' ? entry.archived : !entry.archived && (filter !== 'favorites' || entry.favorite)
          && (!filter.startsWith('collection:') || entry.collection === filter.slice('collection:'.length)))))
    if (sortOrder === 'title') documents.sort((first, second) => first.title.localeCompare(second.title))
    if (sortOrder === 'added') documents.sort((first, second) => second.createdAt.localeCompare(first.createdAt))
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
      if (entry.tags?.length) card.append(element('p', entry.tags.join(' · '), 'card-tags'))
      requiredElement('h2', HTMLHeadingElement, card).append(title)
      collection.append(card)
    }
  }
  search.addEventListener('input', () => { query = search.value; updateCollection() })
  filters.append(field('Search', search), choices('Sort by', { recent: 'Recently updated', title: 'Title', added: 'Recently added' }, sortOrder, value => {
    sortOrder = value
    updateCollection()
  }), choices('Layout', { grid: 'Grid', list: 'List' }, listLayout ? 'list' : 'grid', value => {
    listLayout = value === 'list'
    updateCollection()
  }))
  const recent = entries.find(entry => !entry.trashed && !entry.archived && (entry.progress ?? 0) > 0)
  if (recent && filter === 'library') {
    const resume = element('section', undefined, 'continue-reading')
    const progress = Math.round((recent.progress ?? 0) * 100)
    resume.append(element('h2', 'Continue reading'), button(recent.title + ' · ' + progress + '%', async () => {
      await open(recent.id)
      const id = current?.readingBlockId
      if (id) {
        revealBlock(id)
        window.document.getElementById('block-' + id)?.scrollIntoView({ block: 'start' })
      }
    }, 'recent-title'))
    shelf.append(resume)
  }
  shelf.append(filters, collection)
  libraryLayout.append(navigation, shelf)
  workspace.replaceChildren(tabBar(), toolbar, ...(recovery ? [recovery] : []), libraryLayout)
  updateCollection()
}

function orphanedRecovery(entries: LibraryEntry[]) {
  let drafts
  try {
    const ids = new Set(entries.map(entry => entry.id))
    drafts = readRecovery(localStorage).filter(({ entry }) => !ids.has(entry.documentId))
  } catch {
    return
  }
  if (!drafts.length) return
  const section = element('section', undefined, 'actions')
  section.setAttribute('aria-label', 'Drafts from deleted documents')
  for (const { slot, entry } of drafts) {
    section.append(button('Save draft from deleted document', async () => {
      const copy = validateDocument({ ...createDocument('Recovered draft'), blocks: entry.blocks, annotations: entry.annotations })
      await persist(copy)
      clearRecovery(localStorage, slot)
      await open(copy.id, 'edit')
    }))
  }
  return section
}

function librarySettings() {
  const dialog = element('dialog', undefined, 'theme-studio')
  dialog.setAttribute('aria-label', 'Library settings')
  const message = element('p')
  message.setAttribute('role', 'status')
  const usage = element('p')
  const restore = element('input')
  restore.type = 'file'
  restore.accept = '.fsway-library'
  restore.hidden = true
  restore.addEventListener('change', () => {
    if (!restore.files?.length) return
    const files = Array.from(restore.files)
    dialog.close()
    importFiles(files).catch(report)
  })
  dialog.append(element('h2', 'Library settings'),
    element('p', 'Documents and original files are stored on this device. Backups contain your original files and edits.'),
    usage, message,
    button('Export library backup', async () => {
      try {
        message.textContent = 'Preparing backup…'
        download(await exportLibraryBackup(), 'folisway-library.fsway-library')
        message.textContent = 'Library backup prepared.'
      } catch (error) {
        message.textContent = errorMessage(error)
      }
    }),
    button('Restore library backup', () => restore.click()),
    button('Close', () => dialog.close()), restore)
  const license = element('a', 'Liberation font license')
  license.href = './licenses/liberation.txt'
  license.download = 'liberation-license.txt'
  dialog.append(element('div'))
  requiredElement('div:last-child', HTMLElement, dialog).append(license)
  navigator.storage?.estimate().then(estimate => {
    if (estimate.usage !== undefined) usage.textContent = 'This site uses approximately ' + (estimate.usage / 1048576).toFixed(1) + ' MiB of local storage.'
  }).catch(() => {})
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  document.body.append(dialog)
  dialog.showModal()
}

function keyboardHelp() {
  const dialog = element('dialog', undefined, 'theme-studio')
  dialog.setAttribute('aria-label', 'Keyboard shortcuts')
  const items = element('dl')
  for (const [keys, action] of [
    ['Tab / Shift+Tab', 'Move between controls'],
    ['Enter / Space', 'Activate a focused button'],
    ['Left / Right', 'Turn pages when the reading surface has focus'],
    ['Ctrl+Z / Command+Z', 'Undo within Document Studio'],
    ['Ctrl+Y / Shift+Command+Z', 'Redo within Document Studio'],
    ['Escape', 'Close a dialog'],
  ]) items.append(element('dt', keys), element('dd', action))
  dialog.append(element('h2', 'Keyboard shortcuts'), items, button('Close', () => dialog.close()))
  dialog.addEventListener('close', () => dialog.remove(), { once: true })
  window.document.body.append(dialog)
  dialog.showModal()
}

function documentInformation(record: FoliswayDocument) {
  const panel = element('details', undefined, 'source-panel document-info')
  const pairs = [
    ['Added', new Date(record.createdAt).toLocaleDateString()],
    ['Last saved', new Date(record.updatedAt).toLocaleString()],
    ['Editable blocks', String(record.blocks.length)],
    ['Annotations', String(record.annotations?.length ?? 0)],
  ]
  if (record.pages) pairs.push(['Original pages', String(record.pages)])
  if (record.source) {
    const formatSize = new Intl.NumberFormat(undefined, { style: 'unit', unit: 'kilobyte', maximumFractionDigits: 1 })
    pairs.push(['Original file', record.source.name], ['Original size', formatSize.format(record.source.blob.size / 1000)])
  }
  const list = element('dl')
  for (const [label, value] of pairs) list.append(element('dt', label), element('dd', value))
  panel.append(element('summary', 'Document information'), list)
  return panel
}

async function createNotebook() {
  const document = createDocument('Untitled notebook', {
    paper: 'ruled',
    blocks: [{ id: crypto.randomUUID(), kind: 'paragraph', text: '' }],
  })
  await persist(document)
  await open(document.id, 'edit')
}

async function open(id: string, mode: Mode = 'read') {
  await finishEditing()
  const document = await loadDocument(id)
  if (!document) throw new Error('This document could not be found.')
  current = document
  compareOriginal = false
  comparePage = 1
  readerSettingsOpen = undefined
  tabs.set(id, document.title)
  currentPage = 0
  editorPosition = 0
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

function download(content: Blob, title: string) {
  const url = URL.createObjectURL(content)
  const link = element('a')
  link.href = url
  link.download = title
  link.click()
  window.addEventListener('pagehide', () => URL.revokeObjectURL(url), { once: true })
}

async function downloadPdf(record: FoliswayDocument, annotated: boolean) {
  const [{ createPdf }, { default: fontUrl }] = await Promise.all([
    import('./pdf-export.ts'),
    import('pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url&no-inline'),
  ])
  const font = await fetch(fontUrl)
  if (!font.ok) throw new Error('The local PDF export font is unavailable.')
  const bytes = await createPdf(record, await font.arrayBuffer(), { annotated })
  download(new Blob([Uint8Array.from(bytes)], { type: 'application/pdf' }), record.title + (annotated ? '-annotated.pdf' : '.pdf'))
}

function notes(document: FoliswayDocument, block: DocumentBlock, container: HTMLElement, annotations: Annotation[]) {
  for (const annotation of annotations) {
    const item = element('li', annotation.text || annotation.quote || block.text.slice(0, 80) || annotation.kind)
    item.prepend(element('strong', annotation.kind + ' '))
    if (annotation.kind === 'flashcard' && typeof annotation.answer === 'string') {
      const answer = element('details')
      answer.append(element('summary', 'Reveal answer'), element('p', annotation.answer))
      item.append(answer)
    }
    item.append(button('Remove', async () => {
      document.annotations = (document.annotations ?? []).filter(entry => entry.id !== annotation.id)
      resetHistory()
      await persist(document)
      reader()
    }))
    container.append(item)
  }
}

function addNote(document: FoliswayDocument, block: DocumentBlock, textNode: HTMLElement, kind: Annotation['kind']) {
  const passage = selectedText(textNode)
  if (['highlight', 'underline', 'strikethrough', 'flashcard'].includes(kind) && !passage) {
    report('Select text within this block first.')
    return
  }
  const prompt = kind === 'comment' ? 'Comment' : kind === 'flashcard' ? 'Flashcard question' : undefined
  const text = prompt ? window.prompt(prompt)?.trim() : undefined
  if (prompt && !text) return
  let annotation: Annotation = { id: crypto.randomUUID(), kind, blockId: block.id }
  if (text) annotation.text = text
  if (passage) {
    annotation = attachAnnotation(annotation, block, passage.start, passage.end)
    if (kind === 'flashcard') annotation.answer = passage.text
  } else {
    annotation = attachAnnotation(annotation, block)
  }
  document.annotations = [...(document.annotations ?? []), annotation]
  resetHistory()
  return persist(document).then(reader)
}

function selectedText(node: HTMLElement) {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  if (!range || range.collapsed || !node.contains(range.startContainer) || !node.contains(range.endContainer)) return
  const text = range.toString()
  const start = documentRange(node, range)
  return { text, start, end: start + text.length }
}

function documentRange(node: HTMLElement, range: Range) {
  const before = window.document.createRange()
  before.selectNodeContents(node)
  before.setEnd(range.startContainer, range.startOffset)
  return before.toString().length
}

function reattach(record: FoliswayDocument, block: DocumentBlock, node: HTMLElement) {
  const selection = window.getSelection()
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined
  if (!range || range.collapsed || !node.contains(range.startContainer) || !node.contains(range.endContainer)) {
    throw new Error('Select the replacement passage in this block.')
  }
  const start = documentRange(node, range)
  record.annotations = (record.annotations ?? []).map(note => note.id === reattachId
    ? attachAnnotation(note, block, start, start + range.toString().length) : note)
  reattachId = undefined
  resetHistory()
  return persist(record).then(reader)
}

function showText(node: HTMLElement, block: DocumentBlock, decorations: Decoration[]) {
  const boundaries = [...new Set([0, block.text.length, ...decorations.flatMap(range => [range.start, range.end])])].sort((a, b) => a - b)
  const tags = { highlight: 'mark', underline: 'u', strikethrough: 's' } as const
  for (let index = 1; index < boundaries.length; index++) {
    const start = boundaries[index - 1]
    const end = boundaries[index]
    let fragment: Node = window.document.createTextNode(block.text.slice(start, end))
    const kinds = new Set(decorations.filter(range => range.start <= start && range.end >= end).map(range => range.kind))
    for (const kind of kinds) {
      const wrapper = element(tags[kind])
      wrapper.append(fragment)
      fragment = wrapper
    }
    node.append(fragment)
  }
}

function selectionTools(record: FoliswayDocument, block: DocumentBlock, node: HTMLElement, index: number) {
  const panel = element('details', undefined, 'selection-tools')
  panel.append(element('summary', 'Selection tools'))
  const actions = element('div', undefined, 'actions')
  actions.append(button('Copy selection', async () => {
    const passage = selectedText(node)
    if (!passage) throw new Error('Select text within this block first.')
    await navigator.clipboard.writeText(passage.text)
    report('Selection copied.')
  }), button('Replace selection', async () => {
    const passage = selectedText(node)
    if (!passage) throw new Error('Select text within this block first.')
    const value = window.prompt('Replacement text', passage.text)
    if (value === null || value === passage.text) return
    const { start, end } = passage
    const after = { ...block, text: block.text.slice(0, start) + value + block.text.slice(end) }
    delete after.tableRows
    const noteChanges = remapAnnotations(record.annotations ?? [], {
      type: 'edit', before: block, after, change: { start, end, text: value },
    })
    await replaceBlocks(record, index, [block], [after], noteChanges)
  }))
  for (const [kind, title] of Object.entries({
    underline: 'Underline', strikethrough: 'Strikethrough', bookmark: 'Bookmark passage',
    important: 'Mark important', flashcard: 'Create flashcard',
  })) if (isAnnotationKind(kind)) actions.append(button(title, () => addNote(record, block, node, kind)))
  if (record.source && block.page) actions.append(button('View original source', () => {
    compareOriginal = true
    comparePage = block.page ?? 1
    reader()
    workspace.querySelector<HTMLButtonElement>('.compare-source button')?.click()
  }))
  panel.append(actions)
  return panel
}

function addBlock(document: FoliswayDocument, kind: DocumentBlock['kind']) {
  return replaceBlocks(document, document.blocks.length, [], [{ id: crypto.randomUUID(), kind, text: '' }])
}

const editableText = (block?: DocumentBlock) => block?.kind === 'heading' || block?.kind === 'paragraph'

function historyEntry(record: FoliswayDocument, index: number, before: DocumentBlock[], after: DocumentBlock[], nextNotes = record.annotations, nextPosition = record.readingBlockId) {
  return { index, before, after, beforeNotes: record.annotations, nextNotes, beforePosition: record.readingBlockId, nextPosition }
}

function remember(entry: ReturnType<typeof historyEntry>) {
  undoHistory.push(entry)
  if (undoHistory.length > 40) undoHistory.shift()
  redoHistory = []
}

function resetHistory() {
  undoHistory = []
  redoHistory = []
}

function applyEntry(record: FoliswayDocument, entry: ReturnType<typeof historyEntry>, undo: boolean) {
  record.blocks.splice(entry.index, (undo ? entry.after : entry.before).length, ...(undo ? entry.before : entry.after))
  record.annotations = undo ? entry.beforeNotes : entry.nextNotes
  record.readingBlockId = undo ? entry.beforePosition : entry.nextPosition
}

async function replaceBlocks(record: FoliswayDocument, index: number, before: DocumentBlock[], after: DocumentBlock[], notes?: Annotation[], position?: string) {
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
  if (view === 'edit') editorPosition = index
  reader()
}

async function restoreHistory(record: FoliswayDocument, undo: boolean) {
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
  if (view === 'edit') editorPosition = entry.index
  reader()
}

function splitBlock(record: FoliswayDocument, index: number, at: number) {
  const before = record.blocks[index]
  if (at <= 0 || at >= before.text.length) throw new Error('Place the cursor inside the text to split this block.')
  const left = { ...before, text: before.text.slice(0, at) }
  const right: DocumentBlock = { ...before, id: crypto.randomUUID(), text: before.text.slice(at), kind: 'paragraph' }
  delete left.tableRows
  delete right.tableRows
  const notes = remapAnnotations(record.annotations ?? [], { type: 'split', before, left, right, at })
  return replaceBlocks(record, index, [before], [left, right], notes)
}

function mergeBlocks(record: FoliswayDocument, index: number) {
  const [left, right] = record.blocks.slice(index, index + 2)
  const separator = '\n'
  const after = {
    ...left,
    text: left.text + separator + right.text,
    mergedSources: [...(left.mergedSources ?? []), { page: right.page, source: right.source }, ...(right.mergedSources ?? [])],
  }
  delete after.tableRows
  const notes = remapAnnotations(record.annotations ?? [], { type: 'merge', left, right, after, separator })
  const position = record.readingBlockId === right.id ? left.id : record.readingBlockId
  return replaceBlocks(record, index, [left, right], [after], notes, position)
}

async function moveBlock(record: FoliswayDocument, index: number, direction: number) {
  const start = Math.min(index, index + direction)
  const before = record.blocks.slice(start, start + 2)
  const block = record.blocks[index]
  await replaceBlocks(record, start, before, before.toReversed())
  if (current === record) {
    window.document.getElementById('block-' + block.id)?.focus()
  }
}

function readingPosition(record: FoliswayDocument, block: DocumentBlock) {
  const progress = (record.blocks.indexOf(block) + 1) / record.blocks.length
  return enqueueWrite(async () => {
    const saved = await updateDocument(record.id, record.revision, { fields: { readingBlockId: block.id, progress } })
    applyRevision(record, saved)
    record.readingBlockId = block.id
    record.progress = progress
    report('Reading position saved.')
    reader()
    revealBlock(block.id)
    window.document.getElementById('block-' + block.id)?.focus()
  })
}

function sourceViewer(record: FoliswayDocument, header: HTMLElement) {
  const panel = element('details', undefined, 'source-panel')
  panel.append(element('summary', 'Original PDF'))
  const page = element('input')
  page.type = 'number'
  page.min = '1'
  page.max = String(record.pages)
  page.value = String(compareOriginal ? comparePage : 1)
  const controls = element('div', undefined, 'actions')
  const output = element('div')
  controls.append(field('Source page', page), button('Show page', async () => {
    const pageNumber = page.valueAsNumber
    if (!page.checkValidity() || !Number.isInteger(pageNumber)) throw new Error('Enter a valid source page number.')
    const { renderPdfPage } = await import('./pdf.ts')
    const canvas = element('canvas')
    canvas.setAttribute('aria-label', 'Original PDF page ' + pageNumber)
    if (!record.source) throw new Error('The original file is unavailable.')
    await renderPdfPage(record.source.blob, pageNumber, canvas)
    output.replaceChildren(canvas)
  }))
  panel.append(controls, output)
  panel.open = compareOriginal
  if (compareOriginal) panel.classList.add('compare-source')
  else header.append(panel)
  return panel
}

function annotationIndex(record: FoliswayDocument, resolutions: Map<string, RangeResolution>) {
  const panel = element('details', undefined, 'source-panel')
  panel.append(element('summary', 'Annotations (' + (record.annotations?.length ?? 0) + ')'))
  const search = element('input')
  search.type = 'search'
  const items = element('ul')
  function showItems() {
    items.replaceChildren()
    for (const annotation of record.annotations ?? []) {
      const label = annotation.text || annotation.quote || annotation.kind
      if (!label.toLocaleLowerCase().includes(search.value.trim().toLocaleLowerCase())) continue
      const item = element('li')
      const resolution = resolutions.get(annotation.id)
      if (!resolution || resolution.state === 'unresolved') {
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
        const id = resolution?.ranges[0]?.blockId ?? annotation.blockId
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

function tableCells(record: FoliswayDocument, block: DocumentBlock, index: number) {
  if (!Array.isArray(block.tableRows) || !block.tableRows.length) return
  const rows = block.tableRows.filter(row => Array.isArray(row?.cells) && row.cells.length
    && row.cells.every(cell => Number.isSafeInteger(cell?.start) && Number.isSafeInteger(cell.end)
      && cell.start >= 0 && cell.end > cell.start && cell.end <= block.text.length))
  if (!rows.length) return
  const panel = element('details', undefined, 'source-panel table-cells')
  panel.append(element('summary', 'Detected table cells'))
  const table = element('table')
  table.setAttribute('aria-label', 'Detected table cells')
  const body = element('tbody')
  for (const [rowIndex, row] of rows.entries()) {
    const tr = element('tr')
    for (const [columnIndex, cell] of row.cells.entries()) {
      const td = element('td')
      const value = block.text.slice(cell.start, cell.end)
      if (view === 'read') td.textContent = value
      else {
        const input = element('input')
        input.value = value
        input.setAttribute('aria-label', 'Table row ' + (rowIndex + 1) + ', cell ' + (columnIndex + 1))
        input.addEventListener('change', async () => {
          const { start, end } = cell
          const text = input.value.trim()
          if (!text || text === value) { input.value = value; return }
          const delta = text.length - (end - start)
          const after = { ...block, text: block.text.slice(0, start) + text + block.text.slice(end) }
          after.tableRows = rows.map(row => ({ ...row, cells: row.cells.map(item => {
            if (item === cell) return { ...item, text, end: start + text.length }
            if (item.start >= end) return { ...item, start: item.start + delta, end: item.end + delta }
            return item
          }) }))
          const annotations = remapAnnotations(record.annotations ?? [], {
            type: 'edit', before: block, after, change: { start, end, text },
          })
          await replaceBlocks(record, index, [block], [after], annotations).catch(report)
        })
        td.append(input)
      }
      tr.append(td)
    }
    body.append(tr)
  }
  table.append(body)
  panel.append(table)
  return panel
}

function mountPagedReader(paper: HTMLElement) {
  const spread = readingMode === 'spread' && window.innerWidth >= 860
  const stride = spread ? 2 : 1
  const deck = element('div', undefined, spread ? 'reading-deck spread' : 'reading-deck')
  deck.classList.toggle('turn-motion', typography.pageMotion)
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
    const sheet = index === 0 ? paper : paper.cloneNode(false) as HTMLElement
    sheet.dataset.page = String(index + 1)
    sheet.style.minHeight = height + 'px'
    sheet.replaceChildren(...(index === 0 && title ? [title] : []), ...blocks.slice(page.start, page.end))
    return sheet
  })
  deck.replaceChildren(...sheets)
  const previous = button('Previous page', () => show(currentPage - stride))
  const next = button('Next page', () => show(currentPage + stride))
  const jump = element('input')
  jump.type = 'number'
  jump.min = '1'
  jump.max = String(sheets.length)
  jump.addEventListener('change', () => show(jump.valueAsNumber - 1))
  function show(page: number) {
    if (!Number.isFinite(page)) {
      jump.value = String(currentPage + 1)
      return
    }
    currentPage = Math.max(0, Math.min(Math.floor((sheets.length - 1) / stride) * stride, Math.floor(page / stride) * stride))
    sheets.forEach((sheet, index) => { sheet.hidden = index < currentPage || index >= currentPage + stride })
    previous.disabled = currentPage === 0
    next.disabled = currentPage + stride >= sheets.length
    const end = Math.min(sheets.length, currentPage + stride)
    jump.value = String(currentPage + 1)
    indicator.textContent = (stride === 2 && end > currentPage + 1 ? (currentPage + 1) + '–' + end : currentPage + 1)
      + ' / ' + sheets.length
  }
  revealBlock = id => {
    const block = window.document.getElementById('block-' + id)
    const page = Number(block?.closest<HTMLElement>('.reading-sheet')?.dataset.page)
    if (Number.isInteger(page)) show(page - 1)
  }
  pager.append(previous, indicator, next, field('Go to page', jump))
  deck.tabIndex = 0
  deck.setAttribute('aria-label', 'Reading surface')
  deck.addEventListener('keydown', event => {
    if (event.target !== deck || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
    event.preventDefault()
    show(currentPage + (event.key === 'ArrowLeft' ? -stride : stride))
  })
  let swipe: { id: number; x: number; y: number } | undefined
  deck.addEventListener('pointerdown', event => {
    if (event.pointerType === 'touch') swipe = { id: event.pointerId, x: event.clientX, y: event.clientY }
  })
  deck.addEventListener('pointercancel', () => { swipe = undefined })
  deck.addEventListener('pointerup', event => {
    if (event.pointerId !== swipe?.id) return
    const dx = event.clientX - swipe.x
    const dy = event.clientY - swipe.y
    swipe = undefined
    if (Math.abs(dx) >= 70 && Math.abs(dx) > Math.abs(dy) * 1.5) show(currentPage + (dx < 0 ? stride : -stride))
  })
  show(currentPage)
  const width = workspace.clientWidth
  const viewportHeight = window.innerHeight
  const resize = () => {
    if (workspace.clientWidth !== width || window.innerHeight !== viewportHeight) reader()
  }
  window.addEventListener('resize', resize, { signal: readingLifecycle?.signal })
  window.document.addEventListener('fullscreenchange', resize, { signal: readingLifecycle?.signal })
}

function documentSearch(record: FoliswayDocument) {
  const panel = element('details', undefined, 'source-panel')
  panel.append(element('summary', 'Find in document'))
  const search = element('input')
  search.type = 'search'
  const results = element('ol')
  const count = element('p')
  count.setAttribute('role', 'status')
  search.addEventListener('input', () => {
    const query = search.value.trim().toLocaleLowerCase()
    results.replaceChildren()
    count.textContent = ''
    if (!query) return
    let matches = 0
    for (const block of record.blocks) {
      if (block.repeatedMargin && !record.showRepeatedMargins) continue
      const at = block.text.toLocaleLowerCase().indexOf(query)
      if (at === -1) continue
      matches++
      if (matches > 100) continue
      const item = element('li')
      const start = Math.max(0, at - 28)
      const end = Math.min(block.text.length, at + query.length + 45)
      item.append(button((start ? '…' : '') + block.text.slice(start, end) + (end < block.text.length ? '…' : ''), () => {
        revealBlock(block.id)
        window.document.getElementById('block-' + block.id)?.focus()
      }))
      results.append(item)
    }
    count.textContent = matches + (matches === 1 ? ' matching block' : ' matching blocks') + (matches > 100 ? '. Showing the first 100.' : '.')
  })
  panel.append(field('Search text', search), count, results)
  return panel
}

function readingAnchor(record: FoliswayDocument) {
  if (workspace.dataset.readerId !== record.id) return
  const paged = workspace.querySelector('.reading-sheet:not([hidden]) .block')
  if (paged) return { id: paged.id }
  const paper = workspace.querySelector('.paper.continuous')
  if (!paper || paper.getBoundingClientRect().top >= 0) return
  const block = [...paper.querySelectorAll('.block')].find(node => node.getBoundingClientRect().bottom >= 0)
  if (block) return { id: block.id, top: block.getBoundingClientRect().top }
}

function reader() {
  stopReadingScroll?.()
  stopReadingScroll = undefined
  readingLifecycle?.abort()
  readingLifecycle = new AbortController()
  revealBlock = () => {}
  const document = current
  if (!document) return
  const anchor = readingAnchor(document)
  const editorRange = editorWindow(document.blocks.length, editorPosition)
  const header = element('section', undefined, 'reader-heading')
  const title = element('input')
  title.value = document.title
  title.addEventListener('change', () => {
    title.value = title.value.trim() || document.title
    document.title = title.value
    tabs.set(document.id, document.title)
    persist(document).catch(report)
  })
  const collection = element('input')
  collection.maxLength = 80
  collection.value = document.collection ?? ''
  collection.addEventListener('change', async () => {
    const value = collection.value.trim()
    try {
      await finishEditing()
      const updated = await enqueueWrite(() => updateDocument(document.id, document.revision, { fields: { collection: value } }))
      applyRevision(document, updated)
      document.collection = value
      collection.value = value
    } catch (error) {
      collection.value = document.collection ?? ''
      report(error)
    }
  })
  const actions = element('div', undefined, 'actions')
  actions.append(button('Library', library),
    button(view === 'read' ? 'Edit' : 'Read', async () => {
      await finishEditing()
      if (view === 'read' && anchor) editorPosition = Math.max(0, document.blocks.findIndex(block => 'block-' + block.id === anchor.id))
      view = view === 'read' ? 'edit' : 'read'
      reader()
    }, 'primary'))
  const fileMenu = element('details', undefined, 'file-menu')
  const files = element('div', undefined, 'actions')
  const compact = window.matchMedia('(max-width: 700px)')
  fileMenu.open = !compact.matches
  compact.addEventListener('change', event => { fileMenu.open = !event.matches }, { signal: readingLifecycle.signal })
  fileMenu.append(element('summary', 'File actions'), files)
  actions.append(fileMenu)
  files.append(
    button('Download PDF', () => downloadPdf(document, false)),
    button('Print', async () => {
      await finishEditing()
      if (view === 'edit' && editorRange.pageCount > 1) { view = 'read'; reader() }
      window.print()
    }),
    button('Export .fsway', async () => {
      await finishEditing()
      download(await exportArchive(document), document.title + '.fsway')
    }),
    button('Export text', () => download(new Blob([document.blocks.map(block => block.text).join('\n\n')], { type: 'text/plain' }), document.title + '.txt')))
  const original = document.source
  if (original) files.append(button('Download original', () => download(original.blob, original.name)))
  if (document.annotations?.length) files.append(button('Download annotated PDF', () => downloadPdf(document, true)))
  if (!document.trashed) files.append(button('Duplicate document', async () => {
    await finishEditing()
    const copy = { ...document, id: crypto.randomUUID(), revision: undefined, title: document.title + ' (copy)' }
    await persist(copy)
    await open(copy.id, view)
  }))
  if (document.readingBlockId) actions.append(button('Resume reading', () => {
    if (document.readingBlockId) revealBlock(document.readingBlockId)
    const block = window.document.getElementById('block-' + document.readingBlockId)
    block?.focus()
    block?.scrollIntoView({ block: 'start' })
  }))
  const controls = element('div', undefined, 'actions controls')
  const paper = element('article', undefined, 'paper')
  if (view === 'edit') paper.classList.add('editing')
  if (view === 'read' && readingMode === 'continuous' && !compareOriginal) paper.classList.add('continuous')
  const restyle = () => {
    paper.dataset.theme = theme
    paper.dataset.paper = document.paper ?? 'plain'
    paper.style.setProperty('--reading-size', size + 'px')
    paper.dataset.margin = marginSize
    paper.dataset.profile = typography.profile
    paper.dataset.spacing = typography.spacing
    paper.dataset.indent = String(typography.indent)
    if (theme === 'custom') applyCustomTheme(paper, customTheme)
  }
  controls.append(
    choices('Theme', { ivory: 'Ivory', white: 'White', dark: 'Dark', custom: 'Custom' }, theme, value => {
      const changesFont = customTheme.font !== 'serif' && (theme === 'custom' || value === 'custom')
      theme = value
      rememberPreferences()
      if (changesFont) {
        reader()
        return
      }
      for (const sheet of workspace.querySelectorAll<HTMLElement>('.paper')) {
        sheet.dataset.theme = value
        if (value === 'custom') applyCustomTheme(sheet, customTheme)
        else {
          delete sheet.dataset.font
          sheet.style.removeProperty('--page')
          sheet.style.removeProperty('--page-ink')
        }
      }
    }),
    button('Theme Studio', themeStudio),
    choices('Text size', { 16: 'Small', 19: 'Medium', 23: 'Large', 28: 'Extra large' }, String(size), value => { const selected = [16, 19, 23, 28].find(candidate => String(candidate) === value)
      if (selected === 16 || selected === 19 || selected === 23 || selected === 28) size = selected
      rememberPreferences(); reader() }),
    choices('Margins', { narrow: 'Narrow', comfortable: 'Comfortable', wide: 'Wide' }, marginSize, value => { marginSize = value; rememberPreferences(); reader() }),
    choices('Reading profile', { standard: 'Standard', paperback: 'Paperback', research: 'Research', notebook: 'Notebook' }, typography.profile, value => {
      typography.profile = value; rememberPreferences(); reader()
    }),
    choices('Text spacing', { normal: 'Normal', airy: 'Airy', wide: 'Wide' }, typography.spacing, value => {
      typography.spacing = value; rememberPreferences(); reader()
    }),
    button(typography.indent ? 'Remove paragraph indentation' : 'Indent paragraphs', () => {
      typography.indent = !typography.indent; rememberPreferences(); reader()
    }),
    choices('Paper', { plain: 'Blank', ruled: 'Single ruled', double: 'Double ruled', four: 'Four-line ruled', grid: 'Graph', dotted: 'Dotted', cornell: 'Cornell', engineering: 'Engineering', isometric: 'Isometric', vintage: 'Vintage', dark: 'Dark paper' }, document.paper ?? 'plain', value => {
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
  settings.open = workspace.querySelector<HTMLDetailsElement>('.reader-settings')?.open ?? readerSettingsOpen ?? window.innerWidth >= 700
  settings.addEventListener('toggle', () => { if (settings.isConnected) readerSettingsOpen = settings.open })
  const identity = element('div', undefined, 'document-identity')
  const tags = element('input')
  tags.maxLength = 400
  tags.value = (document.tags ?? []).join(', ')
  tags.addEventListener('change', async () => {
    const distinct = new Map<string, string>()
    for (const value of tags.value.split(',')) {
      const tag = value.trim()
      if (tag && !distinct.has(tag.toLocaleLowerCase())) distinct.set(tag.toLocaleLowerCase(), tag)
    }
    try {
      const values = [...distinct.values()]
      await finishEditing()
      const updated = await enqueueWrite(() => updateDocument(document.id, document.revision, { fields: { tags: values } }))
      applyRevision(document, updated)
      document.tags = values
    } catch (error) {
      report(error)
    }
    tags.value = (document.tags ?? []).join(', ')
  })
  identity.append(field('Title', title), field('Collection', collection), field('Tags (comma-separated)', tags))
  settings.append(element('summary', 'Document settings'), identity, controls)
  controls.append(button('Keyboard shortcuts', keyboardHelp))
  header.append(actions, settings, documentInformation(document), saveIndicator)
  const recovery = recoveryControls(document)
  if (recovery) header.append(recovery)
  const ruler = element('div', undefined, 'reading-ruler')
  let scrollStop: HTMLButtonElement | undefined
  ruler.style.top = rulerPosition + 'vh'
  ruler.hidden = !rulerVisible || view !== 'read'
  ruler.setAttribute('aria-hidden', 'true')
  if (view === 'read') {
    header.append(documentSearch(document))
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
        requiredElement('.focus-exit', HTMLButtonElement, workspace).hidden = !focused
      }))
    const rulerHeight = element('input')
    rulerHeight.type = 'range'
    rulerHeight.min = '15'
    rulerHeight.max = '85'
    rulerHeight.value = String(rulerPosition)
    rulerHeight.addEventListener('input', () => {
      rulerPosition = rulerHeight.valueAsNumber
      ruler.style.top = rulerPosition + 'vh'
    })
    const rulerField = field('Ruler position', rulerHeight)
    rulerField.hidden = !rulerVisible
    const toggleRuler = button(rulerVisible ? 'Hide reading ruler' : 'Show reading ruler', () => {
      rulerVisible = !rulerVisible
      ruler.hidden = !rulerVisible
      rulerField.hidden = !rulerVisible
      toggleRuler.textContent = rulerVisible ? 'Hide reading ruler' : 'Show reading ruler'
    })
    controls.append(toggleRuler, rulerField,
      button(typography.pageMotion ? 'Disable page transitions' : 'Enable page transitions', () => {
        typography.pageMotion = !typography.pageMotion
        rememberPreferences()
        reader()
      }))
    if (readingMode === 'continuous' && !compareOriginal) {
      const stop = () => {
        stopReadingScroll?.()
        stopReadingScroll = undefined
        scroll.disabled = false
        if (scrollStop) scrollStop.hidden = true
      }
      const startScroll = () => startReadingScroll(window.document.fullscreenElement instanceof HTMLElement ? window.document.fullscreenElement : window, scrollSpeed, stop)
      const scroll = button('Start auto-scroll', () => {
        stopReadingScroll = startScroll()
        scroll.disabled = true
        if (scrollStop) scrollStop.hidden = false
        scrollStop?.focus({ preventScroll: true })
      })
      scrollStop = button('Stop auto-scroll', stop, 'scroll-stop')
      if (scrollStop) scrollStop.hidden = true
      controls.append(choices('Auto-scroll speed', { 25: 'Slow', 45: 'Medium', 80: 'Fast' }, String(scrollSpeed), value => {
        scrollSpeed = Number(value)
        if (stopReadingScroll) {
          stopReadingScroll()
          stopReadingScroll = startScroll()
        }
      }), scroll)
      paper.addEventListener('pointerdown', () => {
        if (stopReadingScroll) stop()
      })
      window.addEventListener('wheel', () => {
        if (stopReadingScroll) stop()
      }, { passive: true, signal: readingLifecycle.signal })
      window.document.addEventListener('visibilitychange', () => {
        if (window.document.hidden && scroll.isConnected && stopReadingScroll) stop()
      }, { signal: readingLifecycle?.signal })
      window.document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && stopReadingScroll) stop()
      }, { signal: readingLifecycle?.signal })
    }
  }
  if (document.trashed) controls.append(button('Delete permanently', async () => {
    if (!window.confirm('Permanently delete “' + document.title + '” and its original file?')) return
    await finishEditing()
    await deleteDocument(document.id, document.revision ?? 0)
    tabs.delete(document.id)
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
    if (editorRange.pageCount > 1) {
      const navigation = element('nav', undefined, 'actions editor-window')
      navigation.setAttribute('aria-label', 'Editing blocks')
      const goto = (position: number) => {
        editorPosition = position
        reader()
      }
      const previous = button('Previous blocks', () => goto(editorRange.start - 1))
      previous.disabled = editorRange.page === 0
      const next = button('Next blocks', () => goto(editorRange.end))
      next.disabled = editorRange.page + 1 === editorRange.pageCount
      const jump = element('input')
      jump.type = 'number'
      jump.min = '1'
      jump.max = String(document.blocks.length)
      jump.value = String(editorRange.start + 1)
      const jumpToBlock = () => {
        if (!jump.checkValidity() || !Number.isInteger(jump.valueAsNumber)) return
        const position = jump.valueAsNumber - 1
        const block = document.blocks[position]
        if (!block) return
        goto(position)
        window.document.getElementById('block-' + block.id)?.focus()
      }
      jump.addEventListener('keydown', event => {
        if (event.key === 'Enter') jumpToBlock()
      })
      navigation.append(previous, element('span', (editorRange.start + 1) + '–' + editorRange.end + ' of ' + document.blocks.length), next,
        field('Go to block', jump), button('Focus block', jumpToBlock))
      header.append(navigation)
      revealBlock = id => {
        const position = document.blocks.findIndex(block => block.id === id)
        if (position >= 0 && (position < editorRange.start || position >= editorRange.end)) goto(position)
      }
    }
  }
  paper.append(element('h1', document.title))
  restyle()
  const decorations = new Map<string, Decoration[]>()
  const blocksById = new Map(document.blocks.map(block => [block.id, block]))
  const resolutions = new Map<string, RangeResolution>()
  const notesByBlock = new Map<string, Annotation[]>()
  for (const annotation of document.annotations ?? []) {
    const resolution = resolveAnnotation(annotation, blocksById)
    resolutions.set(annotation.id, resolution)
    const locations = new Set(resolution.ranges.map(range => range.blockId))
    for (const id of locations) {
      if (!notesByBlock.has(id)) notesByBlock.set(id, [])
      notesByBlock.get(id)?.push(annotation)
    }
    const { kind } = annotation
    if (kind !== 'highlight' && kind !== 'underline' && kind !== 'strikethrough') continue
    if (resolution.state !== 'resolved') continue
    for (const range of resolution.ranges) {
      if (typeof range.start !== 'number' || typeof range.end !== 'number') continue
      if (!decorations.has(range.blockId)) decorations.set(range.blockId, [])
      decorations.get(range.blockId)?.push({ start: range.start, end: range.end, kind })
    }
  }
  if (resolutions.size) header.append(annotationIndex(document, resolutions))
  const displayed = view === 'edit' ? document.blocks.slice(editorRange.start, editorRange.end) : document.blocks
  const deferTools = view === 'read' && displayed.length > 256
  const deferredTools = new WeakMap<Element, HTMLDetailsElement>()
  for (const [displayIndex, block] of displayed.entries()) {
    const index = view === 'edit' ? editorRange.start + displayIndex : displayIndex
    if (view === 'read' && block.repeatedMargin && !document.showRepeatedMargins && block.id !== document.readingBlockId
      && !notesByBlock.has(block.id)) continue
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
      order.append(button('Insert writing space below', () => replaceBlocks(document, index + 1, [], [
        { id: crypto.randomUUID(), kind: 'writing', text: '' },
      ])))
      section.append(order)
    }
    if (block.kind === 'fallback') {
      section.append(element('p', block.text, 'notice'))
      if (document.source && block.page && document.source.name.toLowerCase().endsWith('.pdf')) {
        section.append(button('Show source page ' + block.page, async () => {
          const { renderPdfPage } = await import('./pdf.ts')
          const canvas = element('canvas')
          canvas.setAttribute('aria-label', 'Original PDF page ' + block.page)
          if (!document.source || !block.page) return
          await renderPdfPage(document.source.blob, block.page, canvas)
          section.querySelector('canvas')?.remove()
          section.append(canvas)
        }))
      }
    } else {
      const level = typeof block.headingLevel === 'number' && Number.isSafeInteger(block.headingLevel) ? Math.max(2, Math.min(6, block.headingLevel + 1)) : 2
      const textNode = element(block.kind === 'heading' ? (`h${level}` as 'h2' | 'h3' | 'h4' | 'h5' | 'h6') : 'p', undefined, block.kind === 'writing' ? 'writing' : '')
      if (block.kind === 'writing') textNode.style.minHeight = (block.writingRows ?? 7) + 'em'
      showText(textNode, block, decorations.get(block.id) ?? [])
      if (view === 'edit') {
        const input = element('textarea')
        input.rows = block.kind === 'writing' ? block.writingRows ?? 7 : Math.min(10, Math.max(2, Math.ceil(block.text.length / 75)))
        input.setAttribute('aria-label', block.kind === 'writing' ? 'Writing space' : 'Edit ' + block.kind)
        input.value = block.text
        input.addEventListener('keydown', event => {
          if (!(event.ctrlKey || event.metaKey) || !['z', 'y'].includes(event.key.toLowerCase())) return
          event.preventDefault()
          restoreHistory(document, event.key.toLowerCase() === 'z' && !event.shiftKey).catch(report)
        })
        let selection: { start: number; end: number } | undefined
        input.addEventListener('beforeinput', () => {
          selection = { start: input.selectionStart, end: input.selectionEnd }
        })
        input.addEventListener('input', () => {
          const before = { ...block }
          const beforeNotes = document.annotations
          block.text = input.value
          delete block.tableRows
          if (document.annotations?.length) {
            const transaction: Parameters<typeof remapAnnotations>[1] = { type: 'edit', before, after: block }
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
          autosave?.queue(block)
        })
        function showPreview() {
          textNode.textContent = block.text
        }
        section.append(input, textNode)
        if (block.kind === 'writing') {
          section.append(choices('Writing space height', { 4: 'Compact', 7: 'Regular', 14: 'Expanded', 24: 'Full page' },
            String(block.writingRows ?? 7), value => {
              block.writingRows = Number(value)
              input.rows = block.writingRows
              textNode.style.minHeight = block.writingRows + 'em'
              autosave?.queue(block)
            }))
        }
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
          const createTools = () => {
            const tools = element('div', undefined, 'actions annotation-tools')
            tools.append(button('Highlight selection', () => addNote(document, block, textNode, 'highlight')),
              button('Comment', () => addNote(document, block, textNode, 'comment')),
              button('Save reading position', () => readingPosition(document, block)))
            if (reattachId) tools.append(button('Attach annotation', () => reattach(document, block, textNode)))
            tools.append(selectionTools(document, block, textNode, index))
            return tools
          }
          if (deferTools) {
            const details = element('details', undefined, 'annotation-tools')
            details.append(element('summary', 'Text actions'))
            details.addEventListener('toggle', () => {
              if (details.open && details.childElementCount === 1) details.append(createTools())
            })
            deferredTools.set(section, details)
            section.append(details)
          } else section.append(createTools())
        }
      }
    }
    const table = tableCells(document, block, index)
    if (table) section.append(table)
    if (block.kind === 'writing') section.append(drawingSurface(block, view === 'edit', async () => autosave?.queue(block), report))
    const list = element('ul', undefined, 'notes')
    notes(document, block, list, notesByBlock.get(block.id) ?? [])
    if (list.childElementCount) section.append(list)
    paper.append(section)
  }
  if (deferTools) window.document.addEventListener('selectionchange', () => {
    const selection = window.getSelection()
    if (!selection || selection.isCollapsed) return
    const section = selection.anchorNode?.parentElement?.closest('.block')
    if (!section || !section.contains(selection.focusNode)) return
    const details = deferredTools.get(section)
    if (details) details.open = true
  }, { signal: readingLifecycle.signal })
  const exitFocus = button('Exit focus mode', () => {
    workspace.classList.remove('focus-mode')
    exitFocus.hidden = true
  }, 'focus-exit')
  exitFocus.hidden = !workspace.classList.contains('focus-mode')
  workspace.replaceChildren(tabBar(), header, exitFocus, paper, ruler, ...(scrollStop ? [scrollStop] : []))
  const tabStrip = workspace.querySelector<HTMLElement>('.document-tabs')
  const selectedTab = tabStrip?.querySelector('[aria-current]')
  if (tabStrip && selectedTab && tabStrip.scrollWidth > tabStrip.clientWidth) {
    tabStrip.scrollLeft += selectedTab.getBoundingClientRect().left - tabStrip.getBoundingClientRect().left
  }
  workspace.dataset.readerId = document.id
  if (source && compareOriginal) {
    const comparison = element('div', undefined, 'comparison')
    paper.replaceWith(comparison)
    comparison.append(source, paper)
  } else if (view === 'read' && readingMode !== 'continuous') mountPagedReader(paper)
  if (anchor && view === 'read') {
    revealBlock(anchor.id.slice('block-'.length))
    const block = window.document.getElementById(anchor.id)
    if (block && anchor.top !== undefined) window.scrollBy(0, block.getBoundingClientRect().top - anchor.top)
  }
  renderSaveState()
}

async function importFiles(files: File[]) {
  if (activeImport) return
  const controller = new AbortController()
  activeImport = controller
  cancel.hidden = false
  progress.hidden = false
  let last: string | undefined
  const failures = []
  let restored = 0
  try {
    for (const file of files) {
      if (controller.signal.aborted) break
      progress.removeAttribute('value')
      status.textContent = 'Importing ' + file.name
      try {
        const title = file.name.replace(/\.[^.]+$/, '')
        let entry: FoliswayDocument
        if (/\.fsway-library$/i.test(file.name)) {
          await finishEditing()
          const result = await restoreLibraryBackup(file, {
            signal: controller.signal,
            onProgress(done, total) { progress.max = Math.max(total, 1); progress.value = done },
          })
          restored += result.count
          continue
        } else if (/\.fsway$/i.test(file.name)) {
          const restored = await importArchive(file)
          entry = await loadDocument(restored.id)
            ? { ...restored, id: crypto.randomUUID() }
            : restored
        } else {
          const fingerprint = await fingerprintSource(file)
          const duplicate = await findDocumentByFingerprint(fingerprint)
          if (duplicate) {
            failures.push(file.name + ' already exists in your library.')
            last = duplicate.id
            continue
          }
          let extracted: { blocks: DocumentBlock[]; pages?: number }
          if (/\.pdf$/i.test(file.name)) {
            const { readPdf } = await import('./pdf.ts')
            extracted = await readPdf(file, {
              signal: controller.signal,
              onProgress(done, total) { progress.max = total; progress.value = done },
            })
          } else if (/\.(md|markdown|html?|epub|docx)$/i.test(file.name)) {
            const { readStructuredDocument } = await import('./structured-import.ts')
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
        if (!controller.signal.aborted) failures.push(file.name + ' — ' + errorMessage(error))
      }
    }
    if (last) await open(last)
    else if (restored) await library()
    status.textContent = [...failures, ...(restored ? ['Restored ' + restored + (restored === 1 ? ' document.' : ' documents.')] : []),
      ...(controller.signal.aborted ? ['Import cancelled.'] : [])].join(' ')
  } finally {
    activeImport = undefined
    cancel.hidden = true
    progress.hidden = true
  }
}

picker.addEventListener('change', () => {
  const files = Array.from(picker.files ?? [])
  picker.value = ''
  importFiles(files).catch(report)
})
cancel.addEventListener('click', () => activeImport?.abort())
window.addEventListener('dragover', event => {
  if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
})
window.addEventListener('drop', event => {
  if (!event.dataTransfer?.files.length) return
  event.preventDefault()
  importFiles(Array.from(event.dataTransfer.files)).catch(report)
})
requiredElement('.brand', HTMLAnchorElement).addEventListener('click', event => {
  event.preventDefault()
  library().catch(report)
})
window.addEventListener('beforeunload', event => {
  if (!autosave?.hasChanges()) return
  event.preventDefault()
  event.returnValue = true
})
function renderAppearance(dark: boolean) {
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
    const notice = requiredElement('#offline-update', HTMLButtonElement)
    const offerUpdate = () => { notice.hidden = !registration.waiting || !navigator.serviceWorker.controller }
    registration.addEventListener('updatefound', () => registration.installing?.addEventListener('statechange', offerUpdate))
    notice.addEventListener('click', async () => {
      try {
        await finishEditing()
        const waiting = registration.waiting
        if (!waiting) return
        const update = new AbortController()
        const reload = () => {
          update.abort()
          window.location.reload()
        }
        navigator.serviceWorker.addEventListener('controllerchange', reload, { once: true, signal: update.signal })
        navigator.serviceWorker.addEventListener('message', event => {
          if (event.data === 'folisway-update-activated') reload()
        }, { signal: update.signal })
        waiting.addEventListener('statechange', () => {
          if (waiting.state === 'activated') reload()
          if (waiting.state === 'redundant') update.abort()
        }, { signal: update.signal })
        waiting.postMessage('activate-folisway-update')
      } catch (error) {
        report(error)
      }
    })
    offerUpdate()
  }).catch(report)
}
library().catch(report)
