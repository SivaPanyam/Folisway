# Known limitations

Refer to [the feature matrix](feature-matrix.json) for implementation status.

- Advanced PDF reconstruction, rich document formats, cross-device editing, and native desktop builds require separate implementation and verification.
- Large-document performance, screen reader behavior, and browser compatibility require measurements before release.

- PDF reconstruction recovers text heuristically. Tables, graphics and scanned pages rely on the original-page view, and password-protected PDFs cannot be imported.
- Markdown, HTML, EPUB and DOCX recover editable text structure. Their full design, embedded media and complex semantics remain in the original file. Standalone image import remains pending.
- Native PDF export writes reconstructed content and optionally highlights and a comment appendix. It does not preserve the original layout or provide PDF comment objects. Unsupported glyphs produce a visible error. Browser printing remains available.
- Paginated reading fits whole blocks. Oversized blocks expand their page. Widow and orphan control, paragraph splitting across pages, touch page turns and incremental pagination are pending. Readers can explicitly save and resume a position by block.
- Failed or stale-tab writes retain dirty edits for retry, export, or recovery as a copy. Browser storage eviction, journal quota errors, and physical storage loss can still remove unsaved edits. Library backups are processed in memory. See [recovery guarantees](recovery.md).
- Desktop source and build checks are available. Native runtime and packaged installer verification, a complete screen reader audit, and broad cross-browser verification remain open.
