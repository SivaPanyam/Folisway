# Testing

Run the checks provided by the repository before updating feature status. Record the exact command, result, runtime, and relevant platform in [the ledger](../IMPLEMENTATION_STATUS.md).

- `npm run verify` checks JavaScript syntax, ESLint, strict TypeScript modules, deterministic unit tests and the production build.
- `npm run test:e2e` runs the built app in Chromium, tests offline workflows and uses axe-core on the library, reader and mobile notebook.
- `npm run test:storage` upgrades a synthetic legacy database, races two tabs and checks which IndexedDB rows are written.
- `npm run test:formats` verifies EPUB spine order, DOCX headings and that HTML import does not fetch its embedded resources.

- Unit checks cover model validation, normalization, geometry, reading order, anchors, storage migrations and export validation as those modules become available.
- Property checks cover serialization, source preservation, annotation anchors, transform reversibility and content order.
- Integration checks connect import, editing, persistence, annotation, export and reimport. Include concurrent tabs and storage failure.
- Browser checks cover keyboard interaction, responsive layouts, offline reopen and editing, network interception, portable file round trips and reconstruction review.
- Accessibility checks combine automated audits with keyboard-only and screen reader verification.
- Reconstruction fixtures must be original or appropriately licensed with documented ground truth. Keep them outside production data.
