# Release checklist

- [x] Clean npm install, JavaScript syntax checks, ESLint, strict TypeScript checks, unit tests and web production build pass.
- [x] Chromium workflows verify preserved originals, annotation remapping, editable cell content, offline reopen, and individual and library backup restore.
- [x] Dense synthetic reconstruction benchmark records word, character, reading-order and aligned-table results.
- [x] Cross-browser axe scans, keyboard dialog checks and responsive viewport checks pass in tested states.
- [x] Tauri executables compile and produce unsigned debug bundles in GitHub Actions on Windows, Ubuntu, and macOS.
- [ ] Verify native launch, installation, storage and file workflows on all desktop platforms. Sign production bundles for release.
- [ ] Complete representative end-to-end performance profiling, shelf and notebook UX, multilingual and complex reconstruction checks.
- [ ] Verify screen reader operation, broader browser coverage, PWA installation and update behavior across tabs.
- [x] Checkpointed draft recovery, simulated aborted transactions and competing revisions pass browser checks.
- [ ] Complete operating-system crash and corruption testing, rich editing and drawing, and full master feature acceptance.
- [ ] Complete the final production audit and make a release candidate decision.

[Current feature matrix](feature-matrix.json) · [Known limitations](known-limitations.md) · [Execution ledger](../IMPLEMENTATION_STATUS.md)
