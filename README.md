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

The current web milestone supports PDF and text import, local notebooks, editing, annotations, original-file preview, and portable single-document backups. Markdown imports as literal text. PDF output uses the browser print dialog.

For the Chromium workflow against the production build, run:

```sh
npx playwright install chromium
npm run build
npm run test:e2e
```
