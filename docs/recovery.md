# Editing and recovery

An edit updates its block in memory and checkpoints dirty blocks and current annotations to a per-editor journal in localStorage. If the browser rejects the checkpoint, Folisway displays a recovery warning and retains the pending edit in memory. A checkpoint provides recovery on reopening when the browser preserves the local storage key. Power loss, browser eviction, site-data clearing and private-session exit can still remove the journal. IndexedDB transaction completion is the point at which the app reports “Saved locally.”

The scheduler commits after 350 ms idle or at an independent two-second deadline while input continues. The deadline schedules a write on a responsive foreground page. Background throttling, a suspended page or a previous transaction can delay it. Folisway flushes on document switches and when the page becomes hidden. A switch waits for persistence, and an unload warning is requested while data is still dirty. Browser shutdown rules can suppress that warning or terminate a pending transaction.

Each write atomically updates dirty rows, document metadata, revision and a recovery receipt. On reopen, a matching revision permits explicit recovery. A matching receipt distinguishes a committed transaction whose journal cleanup was interrupted. If the current data already matches the checkpoint, the journal is cleared without another write. A competing revision offers a separate copy. Drafts whose original document was deleted can be saved from the library as standalone drafts.

Failed writes keep the latest copy of each dirty block. An AbortError can retry once after 900 ms. Further failures, quota exhaustion and stale revisions require an explicit retry or a recovery copy. The journal carries changed blocks and annotations. It does not restore an original file, unchanged blocks, or settings from a deleted document.

```mermaid
stateDiagram-v2
  Saved --> Pending: Block changed and journal attempted
  Pending --> Saving: Debounce, deadline, or explicit flush
  Saving --> Saved: Transaction committed and journal cleared
  Saving --> Pending: New changes entered during commit
  Saving --> Failed: Transaction failed and changes retained
  Failed --> Saving: Bounded abort retry or explicit retry
  Failed --> Saved: Recovery copied to a new document
```

The scheduler tests use simulated clocks for 60 seconds and ten minutes of input. Run `npm run build` and `npm run test:recovery` to exercise the production browser workflow. It closes a page with the normal scheduler and visibility flush deliberately blocked, injects an IndexedDB transaction abort and a journal quota error, and verifies stale-tab recovery copies.

The same workflow aborts a two-document library restore after the first block write request succeeds but before the transaction commits. It closes the restoring page without unload handlers and reopens the same browser profile. The original committed notebook remains readable, and direct IndexedDB inspection finds zero orphan rows for the backup across documents, blocks, sources and summaries. Retrying the same backup restores both documents. The interruption is an injected transaction abort followed by a page teardown. Operating-system crashes, browser-process termination and physical storage failures remain outside this test.
