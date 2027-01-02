# Visual audit

Reproduce these synthetic JPEG captures with `npm run build` and `node scripts/capture-screenshots.js`. The isolated test profile imports original Markdown passages and uses pointer-drawn notebook ink.

| Area | Captures |
| --- | --- |
| Library and import | [Library](01-library.jpg), [Import workspace](02-import-workspace.jpg) |
| Reading | [Reader](03-reader.jpg), [Two-page spread](04-two-page-spread.jpg), [Mobile reader](12-mobile-reader.jpg) |
| Notebook | [Notebook](05-notebook.jpg), [Drawing tools](06-drawing-tools.jpg), [Tablet notebook](13-tablet-notebook.jpg) |
| Editing and annotation | [Text selection](07-text-selection-toolbar.jpg), [Document editor](08-document-editor.jpg), [Annotation index](10-annotation-index.jpg) |
| Preferences | [Theme Studio](09-theme-studio.jpg), [Library settings](11-settings.jpg) |

The first review found that export controls pushed the paper down on a 390 px viewport. The next pass grouped file actions at that width and tightened reader spacing. The tab strip was then adjusted to reveal the active tab when open tabs overflow. The import capture deliberately holds the local importer module while the real import status is visible.
