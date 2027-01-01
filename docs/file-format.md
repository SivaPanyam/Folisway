# Native file format

The initial `.fsway` implementation uses versioned JSON to transfer a document and its original bytes. A complete portable archive must preserve the canonical document, original bytes, associated assets, annotations, and presentation settings covered by the format.

Before declaring a version stable, document its schema, encoding, required fields, references, bounds, integrity checks, migration rules, and treatment of future versions. Validate all imported fields before creating records. Verify round trips and reject malformed or incomplete input without overwriting existing documents.
