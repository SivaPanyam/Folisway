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

The timing covers sparse text PDFs and excludes IndexedDB writes, reader rendering and user-visible first-page latency. Dense textbooks, multi-column pages, images, tables, memory, cached startup, scrolling, drawing, editing and export still need benchmarks. The engineering targets are an interactive cached shell within two seconds, common controls within 100 ms, scrolling toward 60 FPS and drawing feedback within 20 ms.
