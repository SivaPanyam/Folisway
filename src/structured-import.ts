import { unzipSync } from 'fflate'

import type { DocumentBlock } from './document-model.ts'

const ignoredElements = new Set(['script', 'style', 'noscript', 'template', 'iframe', 'object', 'embed', 'svg', 'math', 'head', 'title'])
const htmlBoundaries = new Set(['address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'div', 'dl', 'dt', 'figcaption', 'figure', 'footer', 'header', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'td', 'th', 'tr', 'ul'])

function block(text: string, kind: DocumentBlock['kind'] = 'paragraph'): DocumentBlock {
  return { id: crypto.randomUUID(), kind, text }
}

export function parseMarkdown(markdown: string) {
  const blocks: DocumentBlock[] = []
  let pending: string[] = []
  let fence: string | undefined
  const flush = (kind: DocumentBlock['kind'] = 'paragraph') => {
    if (pending.length) blocks.push(block(pending.join('\n'), kind))
    pending = []
  }
  for (const line of markdown.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) {
        flush()
        fence = undefined
      } else pending.push(line)
      continue
    }
    if (marker) {
      flush()
      fence = marker[1]
      continue
    }
    const heading = /^ {0,3}#{1,6}(?:\s+|$)(.*)$/.exec(line)
    if (heading) {
      flush()
      const title = heading[1].replace(/\s+#+\s*$/, '').trim()
      if (title) blocks.push(block(title, 'heading'))
    } else if (pending.length && /^ {0,3}(?:=+|-+)\s*$/.test(line)) {
      flush('heading')
    } else if (line.trim()) {
      pending.push(line)
    } else flush()
  }
  flush()
  return blocks
}

export function parseHtml(html: string) {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const element of template.content.querySelectorAll([...ignoredElements, '[hidden]'].join(','))) element.remove()
  const blocks: DocumentBlock[] = []
  let pending: string[] = []
  const flush = (kind: DocumentBlock['kind'] = 'paragraph') => {
    const text = pending.join('').replace(/[^\S\n]+/g, ' ').trim()
    if (text) blocks.push(block(text, kind))
    pending = []
  }
  const stack = Array.from(template.content.childNodes, node => ({ node, ending: false })).reverse()
  while (stack.length) {
    const entry = stack.pop()
    if (!entry) break
    const { node, ending } = entry
    if (node.nodeType === 3) {
      pending.push((node.textContent ?? '').replace(/[\r\n]+/g, ' '))
      continue
    }
    if (!(node instanceof Element)) continue
    const name = node.localName
    if (name === 'br') pending.push('\n')
    const alt = name === 'img' ? node.getAttribute('alt') : null
    if (alt) pending.push(alt)
    if (name === 'pre') {
      flush()
      if (node.textContent?.trim()) blocks.push(block(node.textContent))
      continue
    }
    const heading = /^h[1-6]$/.test(name)
    const boundary = heading || htmlBoundaries.has(name)
    if (boundary) flush(ending && heading ? 'heading' : 'paragraph')
    if (ending) continue
    if (boundary) stack.push({ node, ending: true })
    for (let child = node.lastChild; child; child = child.previousSibling) stack.push({ node: child, ending: false })
  }
  flush()
  return blocks
}

const archiveLimits = { compressed: 128 * 1024 * 1024, expandedText: 64 * 1024 * 1024 }

async function readArchive(file: File, select: (name: string) => boolean) {
  if (file.size > archiveLimits.compressed) throw new Error('This document exceeds the safe archive processing size.')
  let expanded = 0
  const seen = new Set()
  return unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter({ name, size, originalSize, compression }) {
      if (!select(name)) return false
      if (seen.has(name)) throw new Error('The archive contains duplicate document entries.')
      seen.add(name)
      expanded += compression === 0 ? size : originalSize
      if (expanded > archiveLimits.expandedText) throw new Error('The archive contains too much expanded text to process safely.')
      return true
    },
  })
}

function parseXml(bytes: Uint8Array | undefined) {
  if (!bytes) throw new Error('A required document entry is missing.')
  const content = new TextDecoder().decode(bytes)
  if (/<!DOCTYPE/i.test(content)) throw new Error('Document type declarations are unsupported in archive metadata.')
  const xml = new DOMParser().parseFromString(content, 'application/xml')
  if (xml.querySelector('parsererror')) throw new Error('The archive contains invalid document XML.')
  return xml
}

function resolveEntry(base: string, reference: string) {
  const name = decodeURIComponent(reference.split(/[?#]/, 1)[0])
  if (!name || /^(?:\/|[a-z][a-z0-9+.-]*:)/i.test(name) || /[\\\0]/.test(name)) return undefined
  const parts = base.split('/').slice(0, -1)
  for (const segment of name.split('/')) {
    if (!segment || segment === '.') continue
    if (segment === '..') {
      if (!parts.length) return undefined
      parts.pop()
    } else parts.push(segment)
  }
  return parts.join('/')
}

async function readEpub(file: File) {
  const entries = await readArchive(file, name => /(?:^mimetype$|\.(?:xml|opf|xhtml|html|htm)$)/i.test(name))
  if (!entries.mimetype || new TextDecoder().decode(entries.mimetype) !== 'application/epub+zip') {
    throw new Error('The archive is missing its EPUB format declaration.')
  }
  const container = parseXml(entries['META-INF/container.xml'])
  const root = container.getElementsByTagNameNS('*', 'rootfile')[0]?.getAttribute('full-path')
  const packagePath = root && resolveEntry('', root)
  if (!packagePath) throw new Error('The archive is missing its EPUB package path.')
  const book = parseXml(entries[packagePath])
  const manifest = new Map([...book.getElementsByTagNameNS('*', 'item')].map(item => [item.getAttribute('id'), item]))
  const blocks: DocumentBlock[] = []
  for (const spineItem of book.getElementsByTagNameNS('*', 'itemref')) {
    const item = manifest.get(spineItem.getAttribute('idref'))
    const reference = item?.getAttribute('href')
    const path = reference && resolveEntry(packagePath, reference)
    const chapter = path && entries[path]
    if (chapter && ['application/xhtml+xml', 'text/html'].includes(item?.getAttribute('media-type') ?? '')) {
      for (const entry of parseHtml(new TextDecoder().decode(chapter))) blocks.push(entry)
    } else blocks.push(block('This EPUB section could not be converted. See the original file.', 'fallback'))
  }
  return blocks
}

async function readDocx(file: File) {
  const entries = await readArchive(file, name => name === 'word/document.xml')
  const xml = parseXml(entries['word/document.xml'])
  const namespace = xml.documentElement.namespaceURI
  if (!['http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'http://purl.oclc.org/ooxml/wordprocessingml/main'].includes(namespace ?? '') || xml.documentElement.localName !== 'document') {
    throw new Error('The archive is missing a valid Word document body.')
  }
  const blocks: DocumentBlock[] = []
  for (const paragraph of xml.getElementsByTagNameNS(namespace, 'p')) {
    const text = [...paragraph.getElementsByTagNameNS(namespace, '*')].map(element => {
      let ancestor = element.parentElement
      while (ancestor && ancestor !== paragraph && ancestor.localName !== 'p') ancestor = ancestor.parentElement
      if (ancestor !== paragraph) return ''
      if (element.localName === 't') return element.textContent
      if (element.localName === 'tab') return '\t'
      if (element.localName === 'br' || element.localName === 'cr') return '\n'
      return ''
    }).join('')
    const properties = [...paragraph.children].find(element => element.localName === 'pPr' && element.namespaceURI === namespace)
    const styleElement = properties?.getElementsByTagNameNS(namespace, 'pStyle')[0]
    const style = styleElement?.getAttributeNS(namespace, 'val') ?? ''
    if (text.trim()) blocks.push(block(text, /^(?:title|heading[1-9])$/i.test(style) ? 'heading' : 'paragraph'))
  }
  return blocks
}

export async function readStructuredDocument(file: File) {
  const extension = file.name.split('.').at(-1)?.toLowerCase()
  let blocks
  if (extension === 'md' || extension === 'markdown') blocks = parseMarkdown(await file.text())
  else if (extension === 'html' || extension === 'htm') blocks = parseHtml(await file.text())
  else if (extension === 'epub') blocks = await readEpub(file)
  else if (extension === 'docx') blocks = await readDocx(file)
  else throw new Error('This structured document format is unsupported.')
  if (!blocks.length) blocks.push(block('No readable text was found. See the original file.', 'fallback'))
  return { blocks }
}
