# Native file format

The single-document `.fsway` file uses a JSON envelope with `format: "folisway"`, `version: 1` and a `document` record. A `.fsway-library` uses `format: "folisway-library"`, `version: 1` and a `documents` array of those records. It includes archived and trashed documents.

Records contain stable block IDs, original bytes if present, annotations, collection and document settings. Original bytes are base64 with a SHA-256 integrity digest. Database revisions and browser preferences are local. The app rejects unsupported versions and validates every document and source digest in a library backup before one atomic restore. Existing IDs remain intact; incoming conflicts get new document IDs while retaining internal block and annotation IDs.

Archives are prepared and read in memory. Large library archives can hit device or browser storage limits. Export an individual `.fsway` when transferring one document.
