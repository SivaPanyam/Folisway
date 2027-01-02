# Performance

Run the PDF benchmark with `node scripts/benchmark-pdf.js` after installing dependencies and Playwright Chromium. Set `FOLISWAY_CHROMIUM` to use an installed Chrome executable.

The script starts a local Vite development server and warms the import path with one single-page PDF. Each measurement then uses a fresh PDF with the same two Helvetica lines on every page. The timer includes reading file bytes, starting a PDF.js worker, text extraction, visual operator inspection and block reconstruction. First page is the first completed page reported by the engine. Full elapsed time includes worker cleanup.

One observation per size on Windows build 26300, Intel Core i5-12450H, 12 logical CPUs, 15.7 GiB RAM and headless Chrome 159.0.8154.113.

| Pages | PDF bytes | Reconstructed blocks | First page | Full import |
| ---: | ---: | ---: | ---: | ---: |
| 10 | 2,024 | 10 | 283 ms | 311 ms |
| 100 | 15,898 | 100 | 270 ms | 353 ms |
| 500 | 78,298 | 500 | 239 ms | 508 ms |
| 1,000 | 156,312 | 1,000 | 222 ms | 619 ms |

The timing covers sparse text PDFs and excludes IndexedDB writes, reader rendering and user-visible first-page latency. The engineering targets are an interactive cached shell within two seconds, common controls within 100 ms, scrolling toward 60 FPS and drawing feedback within 20 ms.

## Production app lifecycle

Run `node scripts/benchmark-app.js` for the 50, 100, 250, 500, and 1,000-page dense synthetic fixtures. The command builds the production app in a temporary directory and uses a fresh Chromium context for each repetition. Pass page counts as CLI arguments to limit the run. Set `FOLISWAY_BENCHMARK_REPETITIONS` to override the default of three, and `FOLISWAY_CHROMIUM` to choose an installed Chromium executable. The defaults measure the interaction suite through 100 pages and import, export, backup and reopening at every size. Override the interaction ceiling with `FOLISWAY_BENCHMARK_INTERACTION_LIMIT`. Set `FOLISWAY_BENCHMARK_EDITOR_ONLY=1` to measure import followed immediately by editor entry. Set `FOLISWAY_BENCHMARK_ANNOTATIONS` to additionally restore a single-document backup with that many seeded highlights, then exercise a five-step drawing gesture in a blank notebook.

The input and import instrumentation record file-input dispatch, the first PDF progress update, first extracted page, final progress, and the first IndexedDB write transaction. Input preparation includes fingerprinting, lazy module loading, initial parsing, and worker startup. It cannot isolate file loading from PDF parsing. Full renderer timing starts at file-input dispatch and ends after the document heading appears and two animation frames are scheduled. This includes reader initialization and is an approximation of content becoming visible rather than a pixel-level paint trace. Transactions are timed from creation to completion. Interaction timings include Playwright, rendering and scheduler overhead. The edit-to-commit measurement includes debounce, journaling and IndexedDB. Download timings run from clicking the control until Chromium finishes the download.

The largest sampled JavaScript heap value comes from browser checkpoints and excludes browser process memory, PDF worker memory and transient peaks. The drawing sample includes six pointer operations and a double-frame wait, so it cannot establish per-frame or pen-to-ink latency. Service workers are blocked during timing, which keeps background cache warmup outside the measurements. Raw JSONL reports individual samples. Small run counts support descriptive medians and observed maxima only.

### Measured interactive runs

Windows build 26300, Intel Core i5-12450H, 15.7 GiB RAM, headless Chromium 159.0.8154.113. The [raw measurements](benchmark-app-results.jsonl) retain all three repetitions per size. Cells are median / observed maximum, in milliseconds.

| Phase | 50 pages | 100 pages |
| --- | ---: | ---: |
| Initial library | 108 / 144 | 125 / 130 |
| File injection | 13 / 20 | 23 / 31 |
| Input preparation and worker startup | 142 / 166 | 171 / 358 |
| Extraction and reconstruction | 182 / 206 | 309 / 375 |
| Initial IndexedDB write | 15 / 21 | 27 / 34 |
| Reader after commit | 528 / 530 | 305 / 468 |
| First visible document | 868 / 877 | 931 / 971 |
| Theme update | 440 / 499 | 1,931 / 1,956 |
| Pagination | 810 / 817 | 1,855 / 2,401 |
| Search | 70 / 78 | 98 / 106 |
| Editor initialization | 1,262 / 1,325 | 6,011 / 6,737 |
| Edit input | 14 / 16 | 35 / 35 |
| Edit to autosave commit | 376 / 382 | 404 / 424 |
| Autosave IndexedDB write | 6 / 7 | 11 / 24 |
| Document archive | 169 / 203 | 177 / 274 |
| PDF download | 1,981 / 2,670 | 4,431 / 5,077 |
| Library backup | 148 / 174 | 202 / 206 |
| Reopen from library after reload | 112 / 124 | 247 / 258 |

The largest sampled main JavaScript heap before editor windowing was 25.7 MiB at 50 pages and 40.6 MiB at 100 pages. Editor entry had the highest median measured action at 100 pages. The bounded editor now mounts only the current 64-block window. A targeted [100-page recheck](benchmark-app-editor.jsonl) measured 2,436 / 2,476 / 2,561 ms to enter the editor, with 59 mounted textareas per run. The median fell from 6,011 to 2,476 ms. The recheck entered edit mode immediately after import, while the baseline did so after theme, pagination and search actions. Background load also differed. Treat the reduction as directional evidence, not an isolated experiment. Theme and pagination remain over a second in the baseline, and the reader still constructs the document-wide DOM.

The [seeded annotation probes](benchmark-app-annotations.jsonl) used one 50-page run per note count. Import to visible reader and annotation count took 558 ms with 500 highlights and 1,805 ms with 2,000 highlights. The blank-notebook gesture took 73 ms and 252 ms, respectively. These probes ran during development with other benchmark work on the same machine. Their timing differences cannot be attributed solely to annotation count.

### Larger documents

These are individual [large-file observations](benchmark-app-large.jsonl), in milliseconds. They ran alongside other development and browser processes and do not support a median or tail estimate. The interaction suite was skipped at these sizes. Action timings include locating and clicking controls in a large rendered document and may substantially overstate the time spent encoding the export itself.

| Pages | Reconstruction | Initial IndexedDB | First visible document | Document archive | PDF download | Library backup | Reopen |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 250 | 6,612 | 2,576 | 13,127 | 14,508 | 17,992 | 1,106 | 2,610 |
| 500 | 3,001 | 665 | 11,713 | 52,111 | 44,600 | 1,190 | 5,880 |

The 250-page result came from a run with much heavier concurrent CPU load than the 500-page result. Do not interpret the non-monotonic import numbers as a scaling result. The 1,000-page browser lifecycle attempt ended without a completed sample. The separate reconstruction-only benchmark has 1,000-page engine measurements. A clean repeated large-document profile and process-level peak memory are still needed.

The 1,000-page app-level run did not produce a complete sample. The separate [reconstruction benchmark](textbook-benchmark.md) measures engine extraction at that size and does not replace an end-to-end measurement.

## Beta lifecycle results

The subsequent instrumented run completed all five sizes using the same dense fixtures. Earlier attempts had no completed 1,000-page record, so their exact stopping point cannot be established. Stage checkpoints in the new harness showed native PDF export as the slowest completed operation. Bounded font-width caching and deferred reader controls preserve canonical content while reducing repeated measurement and DOM work. The 1,000-page import, export and reopening completed in both beta runs.

The following are individual samples in milliseconds unless labeled. See [all interaction measurements](benchmark-beta-interactions.jsonl) and [the import/export run](benchmark-beta.jsonl). Input preparation includes PDF parsing startup and fingerprinting. The extraction measurement combines PDF page parsing and reconstruction. Heap is sampled main JavaScript heap, not a process peak.

| Stage | 50 pages | 100 pages | 250 pages | 500 pages | 1,000 pages |
| --- | ---: | ---: | ---: | ---: | ---: |
| Input preparation | 182 | 211 | 165 | 159 | 280 |
| First worker page | 214 | 247 | 204 | 186 | 333 |
| Extraction and reconstruction | 231 | 386 | 689 | 1,116 | 3,361 |
| Initial IndexedDB write | 22 | 26 | 67 | 117 | 398 |
| Reader after persistence | 378 | 200 | 377 | 434 | 791 |
| First visible content | 826 | 845 | 1,334 | 1,889 | 4,984 |
| Editor initialization | 186 | 96 | 125 | 173 | 401 |
| Reader DOM nodes | 1,643 | 3,062 | 7,430 | 14,636 | 29,059 |
| Editor DOM nodes | 1,115 | 1,115 | 1,115 | 1,115 | 1,115 |
| Largest sampled heap, MiB | 16.2 | 56.4 | 186.3 | 325.8 | 606.1 |
| Pagination | 133 | 214 | 526 | 720 | 2,037 |
| Search | 80 | 66 | 113 | 242 | 452 |
| Annotate | 107 | 191 | 395 | 937 | 5,175 |
| Edit to autosave commit | 376 | 374 | 374 | 375 | 380 |
| Autosave transaction | 2 | 4 | 2 | 6 | 9 |
| Theme | 41 | 42 | 103 | 207 | 1,303 |
| PDF export | 1,849 | 4,056 | 8,151 | 17,351 | 31,916 |
| Archive export | 165 | 168 | 285 | 339 | 478 |
| Library backup | 183 | 250 | 304 | 489 | 690 |
| Reopen | 99 | 120 | 219 | 458 | 838 |

A second 1,000-page campaign completed three repetitions on the same host. Median / observed maximum was 3.70 / 9.67 s to first visible content, 471 / 668 ms to editor entry, 7.57 / 9.54 s to annotate, and 32.14 / 47.71 s to export PDF. Three observations do not support a tail percentile. [Raw repeated observations](benchmark-beta-1000-repeat.jsonl)

A Chromium CPU sampling profile around a 1,000-page PDF download recorded the most samples in the font shaper's global feature assignment and lookup application. That confirms the cost is predominantly font work during PDF generation. [Sampled stacks](benchmark-beta-export-cpu.json)
