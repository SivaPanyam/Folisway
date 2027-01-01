# Dense textbook reconstruction benchmark

Run `node scripts/benchmark-textbook.js` after installing dependencies and Playwright Chromium. Set `FOLISWAY_CHROMIUM` to use an installed browser. Optional arguments specify page counts from 1 to 1,000.

The script generates synthetic PDFs and ground truth together. Text pages contain 32 single-column or 60 two-column lines, a heading, running margins, and either a field note, ruled table, raster figure with caption, or vector diagram with an equation. Every seventeenth page contains only a raster. Numbered markers establish line, column, and region order. All fixtures use embedded PDF graphics or standard fonts with local substitutes.

The measurements were taken on Windows build 26300, Intel Core i5-12450H, 12 logical CPUs, 15.7 GiB RAM and headless Chrome 159.0.8154.113. A 10-page import warmed the browser and worker assets. Each reported size had one timed import with a fresh PDF.js worker. Timing begins immediately before `readPdf` and excludes PDF generation, scoring, storage and rendering. The first-page time measures the engine’s progress callback.

| Pages | PDF bytes | First page | Full reconstruction | Words recovered | Characters recovered | Markers recovered | Ordered adjacent markers | Exact-order text pages |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 50 | 53,057 | 251 ms | 389 ms | 24,922/24,922 | 149,184/149,184 | 2,668/2,668 | 2,620/2,620 | 48/48 |
| 100 | 103,753 | 260 ms | 498 ms | 49,302/49,302 | 295,106/295,106 | 5,260/5,260 | 5,165/5,165 | 95/95 |
| 250 | 256,338 | 267 ms | 887 ms | 122,500/122,500 | 733,412/733,412 | 13,092/13,092 | 12,856/12,856 | 236/236 |
| 500 | 510,507 | 297 ms | 1,230 ms | 244,458/244,458 | 1,463,731/1,463,731 | 26,136/26,136 | 25,665/25,665 | 471/471 |
| 1,000 | 1,021,531 | 339 ms | 2,251 ms | 488,887/488,887 | 2,927,433/2,927,433 | 52,258/52,258 | 51,316/51,316 | 942/942 |

Word and character recall compare per-page multisets, which measure recovery independently of sequence. Word matching folds ASCII case and splits at punctuation. Character matching retains punctuation and drops whitespace. Marker order checks whether each adjacent ground-truth pair appears in the expected relative position. Exact-order pages require the entire marker sequence to match.

## Findings at 1,000 pages

- All 37,052 adjacent marker pairs within two-column body text were ordered correctly.
- The initial implementation had exact marker order on 690 of 942 text pages. The 126 two-column pages with diagrams and 126 with ruled tables exposed a shared issue where the body gutter affected a separate lower region. Dividing the page at prominent horizontal whitespace and preserving row order in compact, aligned cell regions brought exact marker order to 942 of 942 text pages. A regression test checks both sequences and source preservation.
- Heading detection found all 942 expected headings with zero additional heading classifications. All were assigned level 1, the only heading size used in these fixtures. Margin detection found all 1,884 expected labels.
- The aligned table hints covered 945 of 945 expected rows and 2,835 of 2,835 expected cells across the 189 ruled tables. These fixtures use five rows and three aligned columns per table. Separate PDF tests cover heading hierarchy, UTF-16 cell offsets, and caption hints.
- Original-page fallback was flagged for all 58 scan, 188 raster-figure, 188 vector-diagram and 189 ruled-table pages. The other 377 pages had zero fallback flags. Pixel fidelity and equation structure require separate checks.

These are compact, locally generated inputs with controlled layouts, repeated vocabulary and one reused raster. The results do not establish accuracy for arbitrary textbooks, complex or merged tables, fonts, languages, or high-resolution scans. Multiset recall can miss additions and duplicates. No text is expected from the scan-only pages. Memory, reader rendering, editing, export and visible first-page latency were outside this benchmark. Single-run timings vary with host load.

A repeat through the final PDF bundling configuration again matched all 942 text-page marker sequences, 945 rows and 2,835 cells. The 1,000-page run reported its first processed page at 302 ms and finished in 2,485 ms.
