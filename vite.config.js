import { defineConfig } from 'vite'
import { createHash } from 'node:crypto'

function removePdfInference() {
  return {
    name: 'local-pdf-without-inference',
    enforce: 'pre',
    transform(source, id) {
      if (!id.replaceAll('\\', '/').endsWith('/pdfjs-dist/build/pdf.mjs')) return
      const start = source.indexOf('  async mlGuessAltText(')
      const end = source.indexOf('  #getBitmap()', start)
      if (start < 0 || end < 0 || !source.slice(start, end).includes('mlManager.guess(')) {
        throw new Error('Revalidate the PDF.js inference removal when updating PDF.js.')
      }
      const stripped = (source.slice(0, start) + source.slice(end))
        .replace(/      try \{\s*this\.mlGuessAltText\(\);\s*\} catch \{\}\r?\n/u, '')
        .replace(/^  #mlManager = null;\r?\n/mu, '')
        .replace(', mlManager,', ', _unusedEditorAdapter,')
        .replace(/^    this\.#mlManager = mlManager \|\| null;\r?\n/mu, '')
        .replace(/  get mlManager\(\) \{\s*return this\.#mlManager;\s*\}\r?\n/u, '')
      if (/mlGuessAltText|mlManager/u.test(stripped)) throw new Error('The PDF.js inference bridge was not fully removed.')
      return { code: stripped, map: null }
    },
    generateBundle(_options, bundle) {
      for (const [name, asset] of Object.entries(bundle)) {
        if (/\.(?:onnx|safetensors|gguf|tflite)$/iu.test(name)
          || (asset.type === 'chunk' && /mlGuessAltText|mlManager\.guess/u.test(asset.code))) {
          throw new Error('The production bundle contains a model or PDF inference bridge.')
        }
      }
    },
  }
}

export default defineConfig({
  plugins: [removePdfInference()],
  optimizeDeps: { exclude: ['pdfjs-dist'] },
  build: {
    rollupOptions: {
      plugins: [{
        name: 'offline-shell',
        transformIndexHtml: {
          handler(_html, context) {
            if (context.server) return []
            return [{
              tag: 'meta',
              attrs: {
                'http-equiv': 'Content-Security-Policy',
                content: "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' blob: data:; font-src 'self' blob: data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
              },
              injectTo: 'head-prepend',
            }]
          },
        },
        generateBundle(_options, bundle) {
          const assetPaths = Object.keys(bundle).filter(name => !name.endsWith('.map'))
          const paths = JSON.stringify(['./', 'folio.svg', 'manifest.webmanifest', 'licenses/liberation.txt', ...assetPaths])
          const revision = createHash('sha256').update(paths).digest('hex').slice(0, 20)
          this.emitFile({
            type: 'asset',
            fileName: 'offline.js',
            source: `const cacheName = 'folisway-' + ${JSON.stringify(revision)}
const assets = ${paths}
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(assets)))
})
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('folisway-') && key !== cacheName).slice(0, -1).map(key => caches.delete(key))
  )).then(async () => {
    await self.clients.claim()
    const clients = await self.clients.matchAll({ type: 'window' })
    for (const client of clients) client.postMessage('folisway-update-activated')
  }))
})
self.addEventListener('message', event => {
  if (event.data === 'activate-folisway-update') event.waitUntil(self.skipWaiting())
})
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== location.origin) return
  const path = event.request.mode === 'navigate'
    ? new URL('./', self.registration.scope).href
    : event.request.url
  if (!assets.some(asset => new URL(asset, self.registration.scope).href === path)
    && !new URL(path).pathname.startsWith(new URL('./assets/', self.registration.scope).pathname)) return
  event.respondWith(caches.open(cacheName).then(async cache =>
    (await cache.match(path)) ?? (await caches.match(path)) ?? fetch(event.request)
  ))
})
`,
          })
        },
      }],
    },
  },
})
