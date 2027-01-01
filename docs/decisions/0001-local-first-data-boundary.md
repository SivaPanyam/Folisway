# 0001 Local-first data boundary

Begin with a browser workspace and native local persistence. Keep imported source bytes distinct from the canonical document so editing and presentation changes preserve the source. Use explicit user actions for importing, exporting and deletion.

The browser origin controls storage lifetime and availability. Quota errors and browser eviction need explicit recovery behavior. Portable export is an independent requirement because origin-local persistence cannot substitute for a backup.
