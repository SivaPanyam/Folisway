# Folisway

Every page, your way.

Folisway is a local-first document workspace for reading, editing and creating notebooks. The project aims to reconstruct supported source documents as editable content while preserving the original files.

The [feature map](docs/feature-map.md) describes the intended workflows. Consult the [implementation ledger](IMPLEMENTATION_STATUS.md) and [machine-readable feature matrix](docs/feature-matrix.json) for current availability and evidence.

## Development

Use Node.js 24 and npm. From the repository root:

```sh
npm ci
npm run dev
npm run verify
npm run build
npm run preview
```

Use `npm.cmd` in Windows PowerShell if its execution policy blocks `npm.ps1`. The Vite terminal output shows the local development or preview URL.

See [the architecture](docs/architecture.md), [test strategy](docs/testing.md), and [known limitations](docs/known-limitations.md).

The web application supports editable PDF reconstruction, structured text import from Markdown, HTML, EPUB and DOCX, local notebooks, annotation remapping, original-file comparison, and portable single-document backups. Download reconstructed or annotated PDFs directly, or use browser printing.

For browser workflows against the production build, install the Playwright engines and select an engine with the `FOLISWAY_BROWSER` environment variable. Chromium is the default.

```sh
npx playwright install chromium firefox webkit
npm run build
npm run test:e2e
npm run test:storage
npm run test:formats
npm run test:recovery
npm run test:reader
```

See [desktop development](docs/desktop.md) for the Tauri prerequisites and [known limitations](docs/known-limitations.md) for current fidelity and release limits.

During editing, autosave starts after 350 ms idle or on a two-second foreground deadline. The local recovery journal records dirty blocks before the regular save. See [editing and recovery](docs/recovery.md) for storage guarantees, retry behavior and conflict handling.
