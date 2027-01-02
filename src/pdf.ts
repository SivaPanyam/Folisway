/// <reference types="vite/client" />
import type { PDFDocumentProxy, TextItem } from 'pdfjs-dist/types/src/display/api.js';
import type { PageViewport } from 'pdfjs-dist/types/src/display/page_viewport.js';
import { AnnotationMode, getDocument, GlobalWorkerOptions, OPS, VerbosityLevel } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url&no-inline';
import { hasUnmappedGlyphs, reconstructPage } from './pdf-geometry.ts';
import { markRepeatedMargins } from './pdf-margins.ts';
import { addPdfSemantics } from './pdf-semantics.ts';

GlobalWorkerOptions.workerSrc = workerUrl;

const binaryAssets = import.meta.glob([
  '/node_modules/pdfjs-dist/cmaps/*.bcmap',
  '/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}',
  '/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm',
], { query: '?url&no-inline', import: 'default', eager: true });

const binaryDirectories = new Map([
  ['cMapUrl', 'cmaps'],
  ['standardFontDataUrl', 'standard_fonts'],
  ['wasmUrl', 'wasm'],
]);

class BundledBinaryData {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    const directory = binaryDirectories.get(kind);
    const url = binaryAssets[`/node_modules/pdfjs-dist/${directory}/${filename}`];
    if (typeof url !== 'string') throw new Error('PDF resource is unavailable.');
    const response = await fetch(url);
    if (!response.ok) throw new Error('PDF resource could not be loaded.');
    return new Uint8Array(await response.arrayBuffer());
  }
}

const visualOperations = new Set([
  OPS.constructPath, OPS.shadingFill, OPS.paintImageMaskXObject, OPS.paintImageMaskXObjectGroup,
  OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintInlineImageXObjectGroup,
  OPS.paintImageXObjectRepeat, OPS.paintImageMaskXObjectRepeat, OPS.paintSolidColorImageMask,
]);

async function withPdf<Result>(file: Blob, signal: AbortSignal | undefined, run: (pdf: PDFDocumentProxy) => Promise<Result>) {
  signal?.throwIfAborted();
  const header = await file.slice(0, 1024).text();
  if (!/%PDF-\d\.\d/u.test(header)) throw new Error('This file does not have a valid PDF header.');
  const data = new Uint8Array(await file.arrayBuffer());
  signal?.throwIfAborted();
  const memory = ('deviceMemory' in navigator && typeof navigator.deviceMemory === 'number' ? navigator.deviceMemory : undefined) ?? 4;
  const task = getDocument({
    data,
    enableXfa: false,
    useWorkerFetch: false,
    verbosity: VerbosityLevel.ERRORS,
    BinaryDataFactory: BundledBinaryData,
    maxImageSize: Math.min(memory, 8) * 8_000_000,
  });
  let cleanup: Promise<void> | undefined;
  const destroy = () => cleanup ??= task.destroy();
  const onAbort = () => { void destroy().catch(() => {}); };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const pdf = await task.promise;
    return await run(pdf);
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof Error && error.name === 'PasswordException') throw new Error('This PDF requires a password.');
    throw error;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    await destroy();
  }
}

function sourceRun(item: TextItem, viewport: PageViewport) {
  const [a, b, , , originalX, originalY] = item.transform;
  const [x, y] = viewport.convertToViewportPoint(originalX, originalY);
  const angle = Math.atan2(b, a);
  const [endX] = viewport.convertToViewportPoint(originalX + Math.cos(angle) * item.width, originalY + Math.sin(angle) * item.width);
  return {
    raw: item.str,
    direction: item.dir,
    x: Math.min(x, endX),
    y,
    width: Math.abs(endX - x),
    height: Math.max(item.height, 1),
    transform: [...item.transform],
    font: item.fontName,
  };
}

export async function readPdf(file: Blob, { signal, onProgress }: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}) {
  return withPdf(file, signal, async (pdf) => {
    const blocks = [];
    const pageProperties = [];
    onProgress?.(0, pdf.numPages);
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      signal?.throwIfAborted();
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const { items } = await page.getTextContent({ disableNormalization: true });
      const runs = items.filter((item) => 'str' in item).map((item) => sourceRun(item, viewport));
      const pageBlocks = reconstructPage(runs, pageNumber, viewport.width);
      if (pageBlocks[0].kind !== 'fallback') {
        const unmapped = hasUnmappedGlyphs(runs);
        const operators = unmapped ? undefined : await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
        if (unmapped || operators?.fnArray.some((operator) => visualOperations.has(operator))) {
          pageBlocks.push({
            id: `page-${pageNumber}-original`, kind: 'fallback', page: pageNumber,
            text: unmapped ? 'Some characters could not be mapped to editable text. Open the original page to check the wording.'
              : 'This page also contains graphics. Open the original page to view them.',
          });
        }
      }
      for (const block of pageBlocks) blocks.push(block);
      pageProperties.push({ page: pageNumber, width: viewport.width, height: viewport.height, rotation: page.rotate, cropBox: [...page.view] });
      page.cleanup();
      onProgress?.(pageNumber, pdf.numPages);
    }
    return { blocks: addPdfSemantics(markRepeatedMargins(blocks, pageProperties)), pages: pdf.numPages, pageProperties };
  });
}

export async function renderPdfPage(file: Blob, pageNumber: number, canvas: HTMLCanvasElement, { signal }: { signal?: AbortSignal } = {}) {
  return withPdf(file, signal, async (pdf) => {
    const page = await pdf.getPage(pageNumber);
    const initial = page.getViewport({ scale: 1 });
    const scale = Math.min(2, 2048 / Math.max(initial.width, initial.height));
    const viewport = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    await page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE }).promise;
  });
}
