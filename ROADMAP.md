# Roadmap

| Phases | Scope | Exit evidence |
| --- | --- | --- |
| 0–1 | Architecture, tooling, document model, local storage, source preservation | A local edit can be saved and retrieved with the original source intact |
| 2–3 | Deterministic PDF reconstruction and first complete workflow | A synthetic PDF imports, reflows, edits, annotates, reopens and exports |
| 4–6 | Reader, pagination, library and structured editor | Keyboard and browser integration checks cover typical library and reading workflows |
| 7–9 | Notebook, pointer drawing and annotations | Strokes and anchors persist through editing, reflow and reopening |
| 10–12 | Advanced reconstruction, more formats and themes | Conversion review exposes uncertainties and fixture results quantify fidelity |
| 13–14 | Portable archives, standard exports, PWA and desktop packaging | Independent format reopens, offline browser checks and platform build results |
| 15–17 | Performance, quality assurance and release | Measured large-document behavior, final regression results and a completed release checklist |

The [execution ledger](IMPLEMENTATION_STATUS.md) records the next executable task and evidence from completed work.

## Release gates after Milestone 3

- Improve reading order on three-column and rotated pages, preserve logical text in Indic and bidirectional documents, and add merged-table reconstruction against separate development fixtures.
- Reduce measured large-document reader, layout and export latency. Editor initialization now renders a window of 64 blocks.
- Run the release artifact workflow, install and exercise native builds, and verify PWA installation and real assistive technology.
- Extend notebook tools, page and font customization, and visual export parity before full feature acceptance.
