# Architecture

Folisway uses native browser modules and Vite for development and builds. The web runtime owns interaction and layout. PDF.js provides PDF extraction primitives. Document processing operates on explicit inputs and returns a versioned representation suitable for IndexedDB storage. Desktop packaging can reuse the web application once browser behavior is stable.

The first milestone saved a complete document after individual inputs and verified highlights by comparing fixed offsets. The current editor passes edits, splits and merges through a pure transaction mapper in `src/anchors.js`. The mapper retains quote, surrounding context and source page, leaves ambiguous passages unresolved, and can anchor one note to several blocks. The editor keeps a bounded history of affected block slices and their annotations.

The editor queues dirty block IDs in the strict TypeScript autosave module. IndexedDB schema 2 stores blocks separately from metadata and source files. A normal text edit writes only the changed block rows and the document revision in one transaction. The reader measures browser layout independently from canonical block data. The native PDF exporter uses the strict TypeScript line wrapper and a bundled font.

## Data boundaries

Milestone 3 adds a typed document-shape boundary and a revision-aware local journal. Browser storage still validates complete documents, and the journal only supplies dirty blocks and annotations. Pagination and editor windows now use strict TypeScript. IndexedDB stores original files as raw bytes plus metadata for browser compatibility, and reads both the new records and legacy Blob-backed originals.

| Layer | Responsibility |
| --- | --- |
| Source | Original bytes, original metadata, source fingerprint and provenance |
| Import | Format validation, extraction, reading order and conversion diagnostics |
| Document model | Canonical editable blocks with stable IDs independent of pagination |
| Presentation | Reading layout, typography, pagination and screen coordinates |
| User state | Annotations, bookmarks, drawings, progress and preferences |
| Storage | IndexedDB persistence and explicit export or restore |
| Export | Copies from editable content or preserved source |

Browser file imports enter the processing pipeline through explicit user actions. Parsing, normalization and validation should run independently of UI. Store source and user edits as distinct data so changes to presentation cannot overwrite imported bytes. A network-free runtime and narrowly scoped desktop capabilities enforce the local data boundary.

## Implementation order

Establish a complete text and notebook persistence workflow first. Add a reviewed PDF parser and deterministic reconstruction before expanding complex editing and export. Evaluate reconstruction against authored fixtures before interpreting fidelity. Add offline installation and desktop packaging after the browser workflow and recovery behavior are testable.

```mermaid
stateDiagram-v2
  Saved --> Pending: Edit block
  Pending --> Saving: Debounce or navigation
  Saving --> Saved: Revision matches and transaction commits
  Saving --> Pending: More dirty blocks
  Saving --> Failed: Quota, write failure, or stale revision
  Failed --> Saving: Retry
  Failed --> Saved: Save recovered copy
```
