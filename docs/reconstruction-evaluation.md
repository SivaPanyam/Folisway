# Held-out reconstruction evaluation

Run `node scripts/evaluate-reconstruction.js` after installing dependencies and Playwright Chromium. Set `FOLISWAY_CHROMIUM` to use an installed Chromium executable. The command emits one JSON object per page plus the browser version, fixture size, and source-byte check.

The script assembles a new six-page PDF in memory with pdf-lib. It does not reuse the development textbook generator, include borrowed text or artwork, or change the reconstruction engine. The expected groups, heading levels, row cells, and fallback labels come from the authored layout. Future algorithm changes should use separate development fixtures and keep this corpus frozen.

## Measured baseline

Chromium 159.0.8154.113 on Windows. Every case recovered its full multiset of non-whitespace Unicode characters and case-folded Unicode word tokens. Overall precision and recall in those two metrics were 1,150/1,150 characters and 211/211 words. No expected characters or words were missing and no surplus occurrences of matched characters or words were observed.

| Synthetic layout | Reading-order pairs | Exact blocks | Correct heading and level | Visual source fallback |
| --- | ---: | ---: | ---: | --- |
| Uneven three-column paper | 2/8 | 4/9 | 1/2 | Not expected |
| Spanning results band between column pairs | 6/6 | 7/7 | 2/2 | Not expected |
| Merged-cell grid with nested list and inline equation | 12/16 | 9/17 | 1/1 | Present |
| Rotated page with separately rotated label | 0/2 | 1/3 | 0/1 | Not expected |
| Digital page with 1024 × 768 image and caption | 2/2 | 3/3 | 1/1 | Present |
| Image-only scan surrogate | N/A | N/A | N/A | Present |

Exact blocks matched 24 of 39 authored groups and 24 of 37 emitted text blocks. Heading text and level matched 5 of 7 references and 5 of 6 emitted headings. The merged-cell fixture recovered the words but emitted none of the five expected structured rows or 13 cells. All 37 emitted text blocks contained source runs. All three pages requiring visual fallback exposed it, and none of the remaining three pages did. The SHA-256 of the input browser File matched the fixture bytes after extraction. This checks the importer boundary, not archive persistence or rendering fidelity.

## What the numbers mean

- Character and word scores use multiset overlap. They measure presence, not sequence, paragraph grouping, or semantic correctness. Surplus-duplicate counts compare repeated tokens against their reference frequencies.
- Reading-order pairs require complete, normalized reference groups to appear in the correct order in the extracted stream. A missing or split group can also reduce the score. Exact-block scores compare full strings, so merged and split paragraphs do not count as exact.
- The nested list, superscript-like ASCII equation, footnote, and caption are probes for mixed layout. The current evaluator scores their text and group order rather than list hierarchy, mathematical semantics, footnote linking, or caption association.
- The six-page corpus is synthetic and English-only. The separate multilingual probes below cover basic script stress cases. The image-only case is a fallback test and contains no textual ground truth for OCR.

## Chromium-generated multilingual probes

Run `node scripts/evaluate-unicode.js` with Playwright Chromium or set `FOLISWAY_CHROMIUM` to a local Chrome executable. It prints five original one-line HTML fixtures into PDFs using system font fallback, then sends those PDFs through the same reconstruction API. Neither PDFs nor font files are committed. Results depend on local browser and font versions.

| Fixture | Non-space characters recovered | Exact normalized text and order |
| --- | ---: | --- |
| English | 38/38 | Yes |
| Telugu | 30/40 | No |
| Hindi | 29/33 | No |
| Kannada | 31/41 | No |
| English, Hebrew and Arabic | 24/36 | No |

These are normalized multiset character counts, so shaping and presentation forms can count differently from the logical input. All five pages retained an original-page preview. The Indic fixtures contained explicit unmapped glyphs. The importer now labels those pages for comparison with the original without changing the recovered text. The probe does not establish accuracy on independently authored real documents.
