# Implementation status

## Foundation

The initial working directory had no source files or Git metadata. Node.js 24.14.0 and npm 11.9.0 were available. The remote repository was confirmed to be empty after the initial direct shell lookup failed.

- Completed groundwork. Product scope, architecture boundaries, development phases, and verification requirements are recorded in the repository.
- Files added for this milestone. Root project documentation, the documentation directory, architecture decisions, and the machine-readable feature matrix.
- Initial application stack. Native browser modules, IndexedDB, Vite 8.4.6 and PDF.js 6.5.438.
- Verification executed. Workspace inventory and runtime version checks.
- Known failure. Initial GitHub DNS lookup from the shell. Remote confirmation succeeded through a subsequent route.
- Pending evidence. Application implementation and checks, browser persistence and offline tests, platform builds, reconstruction evaluation, dependency audit, performance benchmarks, and remote synchronization.
- Next executable task. Run the first local document workflow and record exact verification results in this ledger and the feature matrix.

## Initial web milestone

- Implemented PDF text reconstruction with source runs, heading and column heuristics, original PDF preview, and visible fallback blocks. Added TXT and literal Markdown import, block editing, paper templates, vector ink, annotations, and portable single-document backups.
- Added separate IndexedDB stores for library metadata, editable content, and original files. The production service worker caches application resources. UI dependencies and PDF resources are local.
- Locked Vite 8.4.6, PDF.js 6.5.438, and Playwright 1.66.1. The npm runtime dependency audit reported 0 vulnerabilities during this milestone.
- The first Chromium scenario passed PDF import, edit, annotations, offline reopen, archive restore and mobile notebook creation. A follow-up added original-page preview and a drawing assertion.
- Release work remains open. The next priorities are editable reading-order correction, storage conflict and recovery handling, and representative reconstruction and performance evaluation.
- The final Chromium workflow passed against the production preview, including original PDF canvas preview, annotation navigation, offline reopening, archive restoration, and mobile pointer ink. It observed zero page errors and zero attempted external requests intercepted during that scenario. This does not cover other browsers or all formats.
- The production build and JavaScript syntax checks passed. Unit test results were 10 passed, 0 failed, 0 skipped. Coverage and large-document benchmarks have not been measured.

## Reading order, position, and baseline performance

- Added keyboard-operable block reordering in edit mode. Provenance and annotations stay attached to their block IDs. Readers can save a block and resume there after reopening.
- A clean lockfile install succeeded with `npm ci --no-audit`. The sandbox offline cache lacked the pinned Vite tarball, so the clean install used registry access.
- The first GitHub Actions run passed installation, syntax checks, unit tests and the build. Its browser check read the library before IndexedDB finished rendering the results. The check now waits for the library heading before asserting the restored document count.
- Added a reproducible PDF extraction benchmark. Sparse fixtures from 10 to 1,000 pages completed in 311 to 619 ms in one measured run on Windows. See [performance](docs/performance.md) for the method and limitations.

## Backup validation

- Added runtime guards for annotation labels, IDs, types, and ranges. A regression test verifies that an unresolved annotation survives a backup round trip and malformed labels are rejected.
- Local verification passed with 11 unit tests, 0 failures, 0 skips, a production build and the Chromium workflow.
- GitHub Actions passed on commit 1687abe after the browser synchronization fix. Local and remote main were verified at that commit before the backup validation update.

## Milestone 2 web and desktop foundation

- Continued from baseline 169978e. Replaced fixed highlight offsets with transaction mapping and contextual anchors. Added split, merge, type changes, bounded undo and redo, unresolved annotation reattachment, and side-by-side source comparison.
- Migrated IndexedDB from embedded arrays to individually stored block rows. Debounced editor commits write changed rows and revisions atomically. Stale tabs retain edits and can save a recovered copy. Strict TypeScript now checks autosave and measured text wrapping.
- Added measured single-page and spread reading, configurable margins, contents, focus and fullscreen. Added a library sidebar, grid/list cards, open-document tabs, portable custom reading colors, additional notebook papers, and pressure-aware pen tools.
- Added local editable-text import for Markdown, HTML, EPUB and DOCX, native downloadable PDF and annotated PDF, and an explicit offline-app update action. Tauri source, icons and a desktop CI matrix are included. Local native compilation stopped at Cargo discovery.
- Runtime dependency audit reported zero vulnerabilities. Exact checks for this checkpoint are recorded in the verification commands and CI. Chromium passed PDF reimport, offline reopening, archive restoration, annotation and ink operations, and zero axe violations in three audited views.
- Dense reconstruction detected a table and diagram reading-order regression. The region segmentation fix improved exact order from 690/942 to 942/942 text pages on the 1,000-page fixture. Full reconstruction took 7.593 seconds and the first processed page was reported at 630 ms. See [the benchmark](docs/textbook-benchmark.md).
- Pending release work includes full-fidelity structured tables and figures, richer editing and drawing, automatic crash recovery, native launch and installer verification, and broader browser, assistive technology, and end-to-end performance measurement.

## Library recovery, reconstruction semantics and verification

- Added versioned .fsway-library export and atomic offline restoration with conflict-safe IDs and preservation of collections, annotations, original bytes and Trash. Added collection assignment, search and sort, and document duplication.
- Extended PDF region analysis with table-row and cell ranges, heading levels, and caption hints. Users can edit the cells detected in supported table bands. Added selection underline, strikethrough, bookmarks, important marks and personal flashcards. Added reader search, page jump and touch page navigation.
- A fresh npm lockfile install succeeded. JavaScript syntax, strict TypeScript, all 41 unit tests, a production build and three Chromium workflows passed with 0 failed and 0 skipped unit tests. Three axe views reported 0 violations. The production workflow reported no external document requests or console errors. Runtime npm audit reported 0 vulnerabilities.
- Closed a bundled PDF.js editor inference path even though Folisway never supplies an inference manager. The build now rejects the expected upstream bridge and common model artifacts if present after transformation.
- Updated dense fixture benchmark across 50, 100, 250, 500 and 1,000 pages. At 1,000 pages, extraction took 2,251 ms and reported its first processed page at 339 ms. It recovered all 488,887 expected word tokens, matched exact marker order on 942/942 text pages and identified 945/945 expected aligned rows and 2,835/2,835 cells. This is engine timing for one controlled run.
- The initial Tauri workflow compiled on Windows, Ubuntu and macOS ([run](https://github.com/SivaPanyam/Folisway/actions/runs/53128230670)). Added platform-specific unsigned bundle steps. Local desktop launch remains blocked by missing Cargo.
- Production release criteria remain open. Follow the release checklist for independent remaining verification and features.

## Lint and packaging verification

- Added ESLint checks for undefined and unused names, unreachable code, direct feature timers, and PDF and annotation domain dependencies on UI and storage modules.
- Permanent deletion now checks the same revision as editing. Chromium verified a stale tab cannot delete a newer revision and the current revision can delete the document and all its block rows.
- The library restore picker now accepts library backups directly. The production browser workflow exercises the picker and the offline atomic restore.
- Windows NSIS, Ubuntu Debian and macOS app debug packages built in [desktop CI](https://github.com/SivaPanyam/Folisway/actions/runs/53129154548). Package signing and installation or launch validation are still pending.

## Milestone 3 hardening and TypeScript continuation

- Established the 41-test baseline at 2570208. Added an independent two-second foreground autosave deadline, bounded transaction retries, revision-aware checkpointing, and local draft recovery.
- Migrated 11 of 18 source logic modules to strict TypeScript without adding runtime dependencies. PDF and ink geometry, semantic reconstruction, reading preferences, pagination, and recovery are typed. Remaining browser orchestration and persistence are JavaScript.
- Added document information, reading profiles and spacing, ruler, auto-scroll, reduced-motion page transitions, adjustable writing spaces, isometric paper, and partial stroke erase. Bounded editor rendering to 64 blocks and kept palette-only theme changes off the layout path.
- Passed clean locked dependency installation and runtime audit with zero reported vulnerabilities. Full verification passed with 60 unit tests, zero failures or skips, and a production build. Targeted Chromium storage, import, recovery and reader workflows passed.
- Expanded browser checks, release artifact tooling, reconstruction and export fidelity probes, and reproducible lifecycle benchmarks. Release-mode desktop artifact creation and native installation still require verification. The 1,000-page app lifecycle did not produce a complete sample.
- See [the release assessment](docs/release-readiness.md) for platform and fidelity gaps. Production release criteria remain open.

## Beta candidate engineering

- Synchronized the four verified Milestone 3 commits from 2570208 through 71cd8d1 using a normal fast-forward push. Baseline desktop CI passed. Ubuntu WebKit failed the controlled update reload, prompting an explicit activation notification from the worker.
- Migrated all 18 application modules to strict TypeScript, including browser orchestration, drawing, PDF worker integration, import/export and IndexedDB. Static verification rejects new JavaScript application modules.
- Completed the dense 50, 100, 250, 500 and 1,000-page lifecycle. At 1,000 pages the interaction run recorded 4.984 s to first visible content, 401 ms editor entry, 1,115 editor DOM nodes, 5.175 s annotations and 31.916 s PDF export. These are single observations. PDF export and document-wide reader rendering remain the most important performance limits.
- Added searchable document tags, numeric editor block navigation, deferred reader text controls, import interruption coverage and true atomic rollback coverage for an interrupted library restore. Added 13 synthetic visual captures and a feature-level master specification audit.
- Main pushes now request release-mode unsigned platform packages with checksum and build-metadata artifacts. Release packaging, Linux launch, native document workflows and signing are separate verification gates.
