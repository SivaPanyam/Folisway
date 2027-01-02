# Milestone 3 release assessment

## Beta candidate update

The current tree uses strict TypeScript for all 18 application modules. The local build passes 61 unit tests. The production browser workflows, recovery scenarios, 300-block editor test, export probes and synthetic screenshots define the verified web scope. The dense 1,000-page lifecycle now completes, with PDF export at 31.916 seconds and 606.1 MiB of sampled main JavaScript heap in one full interaction run. Earlier incomplete attempts did not capture a reliable failure stage. The [beta artifact run](https://github.com/SivaPanyam/Folisway/actions/runs/53291692858) produced all three unsigned desktop artifacts and verified Linux window launch. Native installer and platform-specific document workflows still require testing.

The web build can be evaluated with supported documents as a limited beta candidate. The master production contract remains open, particularly advanced editing and drawing, complex reconstruction, multilingual fidelity, large-document resource use, manual accessibility, and native installation and document workflows. See [the feature-level audit](beta-feature-audit.md), [benchmark](performance.md), [recovery evidence](recovery.md) and [visual captures](screenshots/README.md).

Folisway remains a local-first web application. Milestone 3 adds revision-aware recovery, browser-compatible original-file storage, a bounded editing surface for large documents, reading aids, and partial stroke erasing. No framework or production runtime dependency was added.

## Engineering and verification

- Eleven of the 18 application logic modules under `src/` are now strict TypeScript. They cover the document-shape boundary, autosave, recovery journals, PDF geometry and semantics, measured layouts, reader motion, ink geometry, reading preferences, and text layout. Browser orchestration, IndexedDB orchestration and the remaining JavaScript modules still need migration.
- Foreground autosave initiates after 350 ms idle or a two-second independent deadline, subject to active transactions and browser throttling. The recovery suite covers drafts before normal autosave, aborted transactions, interrupted journal cleanup, stale revisions, and quota warnings. See [durability and limits](recovery.md).
- A three-browser production workflow checks offline reopening, editing, export and restore, keyboard dialog focus, reduced motion, seven responsive viewport sizes, and a controlled app update with a second tab retaining its previous assets. It performs eight axe scans per browser plus the Chromium forced-colors scan. Native assistive technology and installed PWA launch still require verification.
- The release artifact workflow prepares unsigned NSIS, Debian and macOS packages with version, architecture, source commit, dependency lock and SHA-256 evidence. The artifact integrity fixture passed. The workflow still needs a real release-mode run, and device installation and native document workflows remain unverified.
- The held-out evaluator recovered all 1,150 character tokens and 211 word tokens on the six-page English corpus. Reading order and merged tables exposed important gaps. Separate Telugu, Hindi, Kannada and bidirectional probes were imperfect and retained original-page previews. See [the results](reconstruction-evaluation.md).
- The 100-page median editor entry time fell from 6,011 ms to 2,476 ms in a directional before-and-after comparison. Workload and background activity differed. Larger import and export latency remains significant, and the measurements do not establish process-level peak memory or tail latency. See [the raw data and method](performance.md).
- Independently reopened PDF exports verified selectable Latin, Greek and Cyrillic text, embedded font data, flat table text, chapters, annotation marks and handwriting. Visual fidelity for complex tables, images, page backgrounds and complex-script exports remains incomplete. See [format evidence](export-fidelity.md).

## Decision

The release gate is open. Remaining work includes full TypeScript migration, richer notebook tools, complex and multilingual reconstruction, native launch and signing, and end-to-end large-document performance and accessibility. The full product scope is tracked in the [feature matrix](feature-matrix.json) and [release checklist](release-checklist.md).
