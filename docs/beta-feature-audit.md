# Beta feature audit

This audit consolidates the original specification by capability. “Verified” means an automated or direct runtime check exercised the stated behavior. Broader variants remain listed separately.

| Original scope | Status | Evidence and open work |
| --- | --- | --- |
| Product identity and first launch | Partial | Branded local library and empty state. Guided onboarding remains open. |
| Local-first and AI-free operation | Verified in browser workflows | No external document requests in the browser matrix. PDF.js editor inference bridge is removed at build time. |
| Web engines and responsive layouts | Verified | Chromium, Firefox and WebKit workflows, seven viewport sizes and synthetic captures. |
| Windows, Ubuntu and macOS | Partial | Debug packages previously verified. Release packages, artifact checksums and launch evidence have separate CI gates. |
| Document model and TypeScript | Verified | All 18 source modules receive strict checking. Runtime validation guards document, storage and archive boundaries. |
| Library | Partial | Grid and list, title and tag search, collection assignment, favorites, archive, Trash and backups. First-page thumbnails and bulk actions remain open. |
| Import | Partial | Drag/drop and picker, progress, cancellation, duplicate checks and original bytes. There is no full import queue workspace. |
| Reconstruction source, classification and fallback | Partial | Original files and page metadata, text extraction and original-page previews. Scanned pages remain viewable through the original. |
| Line, paragraph, heading and margin reconstruction | Partial | Runs, common reading order, heading levels, recurring margins and table-cell hints. Three-column, rotated and merged-table fidelity remain open. |
| Figures, equations and complex scripts | Partial | Source views and basic text recovery. Structured figures, equation semantics and reliable Indic and bidirectional order remain open. |
| Conversion review | Verified for tested PDF | Side-by-side comparison, manual text and order fixes, and detected table-cell editing. |
| Additional formats | Partial | TXT, Markdown, inert HTML, EPUB and DOCX text import. Rich formatting and images remain limited. |
| Reader and navigation | Partial | Continuous, single-page and spreads, contents, search, saved position, focus, fullscreen, ruler, auto-scroll and profiles. Automatic progress and custom font imports remain open. |
| Pagination and reflow | Partial | Measured sheets, block anchoring and resize behavior. Incremental measurement and widow and orphan rules remain open. |
| Document Studio | Partial | Text edits, splits, merges, reordering, notes, keyboard undo and redo, and bounded editor windows. Rich text runs, advanced image editing, and supporting multiple simultaneous block editors remain open. |
| Notebook and handwriting typography | Partial | Multiple papers including isometric, adjustable writing spaces, and editable ink. Custom paper designer, handwriting fonts and baseline control remain open. |
| Drawing | Partial | Pressure, five tools, whole and partial erasers, pen-only mode, undo and redo. Shape, selection, lasso, transformation and grouping tools remain open. |
| Contextual selection | Partial | Text actions and annotation creation within a block. Specialized image, table, equation and handwriting toolbars remain open. |
| Annotation and study index | Partial | Per-document index, anchor repair, highlights, comments and flashcards. Library-wide annotation collections remain open. |
| Search | Partial | Titles, file names, collections, tags, document text and annotations. No full-library content index. |
| Theme Studio | Verified for supported fields | Local custom ink and paper colors, supported typefaces, contrast validation, import and export. Arbitrary fonts and theme collections remain open. |
| Storage and recovery | Verified for simulated interruptions | Revision checks, a two-second foreground deadline, draft journal, multi-tab recovery and atomic library restore. Physical storage failure is outside the evidence. |
| Native archives and export | Partial | Single and library portable archives, original files, PDF and annotated PDF. Complex tables, image fidelity, page-numbering and several requested export formats remain open. |
| Performance | Partial | Dense application benchmark through 1,000 pages. PDF export and full-document annotations remain expensive. Tail latency and device-wide peak memory remain unmeasured. |
| Offline and PWA | Partial | Offline reopen, offline editing and controlled two-tab updates exercised. Installed platform PWA launch and long-lived upgrades remain open. |
| Accessibility | Partial | Automated axe, focus restoration, keyboard operations, reduced motion and forced colors. Native assistive technology and full zoom testing remain open. |
| Verification and release | Partial | Unit, browser, reconstruction, export, recovery and benchmark evidence. Full master acceptance, signed installers and device-native workflows remain open. |
