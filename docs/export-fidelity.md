# Export and archive fidelity

Run `node --test test/export-fidelity.test.js` to generate PDFs from synthetic canonical documents and inspect the bytes with the independent PDF.js reader. The tests compare extracted text with the canonical strings, verify embedded font data, and inspect path paint operations. They also read and re-export a hand-authored version 1 archive.

| Surface | Verified evidence | Current limits |
| --- | --- | --- |
| Selectable text and embedded fonts | PDF.js extracts the exact normalized text for Latin, Greek, Cyrillic and mathematical notation covered by the embedded Liberation Sans subset. | Export provides an error for glyphs outside the font. Complex script shaping and bidirectional layout require dedicated fixtures. |
| Chapters, page boundaries and margins | PDF.js reads all 110 lines and two chapter headings in canonical order across multiple pages. Text origins remain within the output's left and bottom 54-point margins. | PDF size and margins are fixed. Page numbering, reading presets, and notebook paper backgrounds are pending. |
| Equations and tables | Plain equation notation and table cell words remain selectable in canonical order. | Structured equations and table grids are flattened into text. |
| Comments and marks | The annotated PDF includes a selectable comment appendix. PDF.js reports fill and stroke operations for highlights, underlines, and strikethroughs. | Marks are flattened paths and comments are appendix text. PDF viewers cannot edit them as PDF annotations. |
| Handwriting | Both pressure-aware and legacy stroke formats produce vector strokes and filled marks. | Pixel-level fidelity comparisons and image preservation are pending. |
| Version 1 archive compatibility | A synthetic archive with legacy strokes and annotation offsets retains source bytes, blocks and annotations. It re-exports the same version 1 structure and rejects truncated JSON. The archive also preserves Unicode outside the PDF font. | Other archive versions require defined migration rules and corpus coverage. |

Run `npm run test:storage` for whole-library backup restoration. That workflow exercises export, restore, and rollback when a backup is invalid.
