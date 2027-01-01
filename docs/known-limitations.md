# Known limitations

Refer to [the feature matrix](feature-matrix.json) for implementation status.

- Advanced PDF reconstruction, rich document formats, cross-device editing, and native desktop builds require separate implementation and verification.
- Large-document performance, screen reader behavior, and browser compatibility require measurements before release.

- PDF reconstruction recovers text heuristically. Tables, graphics and scanned pages rely on the original-page view, and password-protected PDFs cannot be imported.
- Markdown is stored as plain text. PDF export uses browser printing. The native backup contains one document, and library-wide backup is unsupported.
- Long imports and rendering still require broader performance evaluation. Reader pagination, automatic reading position, cross-tab conflict handling, and advanced stylus controls remain pending. Readers can explicitly save and resume a position by block.
