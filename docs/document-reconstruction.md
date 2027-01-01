# Document reconstruction

The PDF workflow should preserve source bytes and page order, extract text runs and geometry, normalize conservatively, group runs into lines and blocks, infer reading order, and retain references to source pages. The editable representation must preserve meaning independently of visual pagination.

Track uncertain layout and extraction. Give users a source comparison and a way to correct reading order and content. Preserve scans and other unsupported regions as visible original content, with manual annotation or transcription where available. OCR and model-based recognition are outside the product constraints.

Measure character and word preservation, reading order, paragraph and heading boundaries, table recovery, and source-region coverage by fixture complexity. Reconstruction fidelity is unmeasured until those results are recorded.
