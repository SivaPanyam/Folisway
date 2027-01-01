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
