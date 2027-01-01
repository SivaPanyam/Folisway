# Architecture

Folisway uses native browser modules and Vite for development and builds. The web runtime owns interaction and layout. PDF.js provides PDF extraction primitives. Document processing operates on explicit inputs and returns a versioned representation suitable for IndexedDB storage. Desktop packaging can reuse the web application once browser behavior is stable.

## Data boundaries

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
