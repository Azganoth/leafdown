# Drawing surface experiments for [#814](https://github.com/Azganoth/leafdown/issues/814)

Start with the [BlockSuite and Milkdown prototype](./BLOCKSUITE.md) for the selected editing model, [measurements](./evidence/blocksuite-frames.json) and reproduction instructions. These disposable experiments run independently of Leafdown. Use trusted fixtures only. The [decision](../../docs/decisions.md#keep-one-shared-drawing-beside-the-markdown-file) and [file contracts](../../docs/architecture.md#drawing-contracts) describe the production target.

## Compare the alternatives

After the setup in [Run the experiment](./BLOCKSUITE.md#run-the-experiment), use the following pages on the development server. Stop the server before running the browser checks. The sibling probe uses the Windows Rust executable built by `npm run test:native`.

| Page | Purpose | Check |
| --- | --- | --- |
| `/blocksuite.html` | Milkdown prose, inert previews and a focused BlockSuite modal | `npm run verify:blocksuite -- --built` and `npm run verify:frames` |
| `/sibling.html` | Separate files and a modal with a custom Excalidraw toolbar | `npm run verify:sibling` |
| `/` | One inline payload and Excalidraw SVG crops | `npm run verify:browser` |

The Excalidraw pages use a simplified prose fixture. The [inline measurements](./evidence/measurements.json) include gzip size for the complete Markdown file, SVG rendering, heap and scrolling. The [sibling check](./evidence/sibling-results.json) exercises explicit linking, save and draft recovery. The two companion formats use the same sample filenames with different scene models. Keep their downloads in separate folders.

BlockSuite provided rich notes, editable connector labels and object menus directly. The Excalidraw experiment needed custom controls and rendered note content as plain labels. The [tldraw SDK](https://tldraw.dev/community/license) was evaluated from documentation only. The production key requirement was a distribution concern for an offline open-source application.

## Companion file experiment

```text
documents/
  article.md
  article.drawing.json
app-data/                      # probe-specific directory supplied to the CLI
  pending.json                 # exists only during an interrupted/in-progress save
  draft.json                   # complete unsaved recovery snapshot
```

Markdown contains ordinary prose and references such as `![The whole idea](leafdown-frame:overview)`. The companion stores the versioned Excalidraw scene and crop rectangles, keyed by stable frame IDs. Moving a crop or drawing changes only the companion. Native tests verify that a drawing-only save leaves both Markdown bytes and its modification time unchanged.

The browser's Save pair downloads both files. Open pair validates both before replacing the current document, and rejects a missing or invalid companion without discarding current work. Browser downloads are not the transaction implementation. The separate Rust probe exercises real file replacement and recovery, including a replay of the actual browser-created pair.

The prototype fixes the basename to `article` and uses one app-data directory per document. General association, rename, Save as, revision retention and exporting portable previews still need product integration. Copying the Markdown alone does not carry its drawing. Ordinary Markdown renderers see the labels but do not render these frame URLs.

## Comparison

| Concern | Inline JSON baseline | Sibling-file prototype |
| --- | --- | --- |
| Markdown source | Includes the complete JSON fence | Contains prose and short frame references |
| Drawing-only save | Replaces the Markdown file | Replaces the companion; Markdown bytes and timestamp stay unchanged |
| Portability | One authored file | Both files must travel together |
| Save boundary | One atomic replacement | Two replacements coordinated by an app-data journal |
| Process interruption | Original or new complete file at tested boundaries | Pending state blocks normal open; recovery finishes the matching pair |
| Unsaved recovery | A whole-document snapshot can contain everything | Prototype snapshots and restores both members together |
| Missing member | Missing/invalid payload needs an error state | Missing companion is explicitly rejected |
| External edits | Existing file freshness concerns | Both files require freshness/conflict checks |
| Editing | Read-only crops and one editor | Read-only crops and a focused modal |

Direct editing inside a prose frame makes the first stroke convenient but competes with prose selection and scrolling. A focused modal lets the writer pan beyond the frame and gives drawing and prose separate keyboard and history contexts. Either storage model supports this interaction.

## Save and recovery protocol

The Rust probe takes the expected previous pair and the complete next pair. It checks freshness, then writes and syncs a journal containing both generations, document ownership and a checksum. It atomically replaces the companion, then the Markdown if changed. After verifying both final members, it removes the journal. Each file replacement stages bytes beside its destination, syncs the staged file and renames it.

A pending journal prevents ordinary reopen. Recovery checks the record and accepts only file contents matching the recorded old or new versions. It then rolls forward idempotently. Unexpected external contents, malformed or altered records, and records from another document are rejected; evidence is retained instead of silently creating an empty drawing or overwriting the unexpected file.

Draft recovery is separate from save completion. A complete pair snapshot is stored in app data; restoring it returns dirty content without saving over the document. It also reports whether the on-disk pair changed since the snapshot.

Eight native tests cover:

- Save/reopen and unchanged Markdown bytes/timestamp for a drawing-only edit.
- Child-process exit after journal publication, drawing replacement, Markdown replacement and completion, for both new and existing pairs.
- External changes during interrupted saves and stale save requests.
- Missing companions, corrupt journals, modified checksums and wrong-document ownership.
- Failed publication with retained recovery evidence.
- Unsaved pair restoration without saving, with external-change detection.
- An inline control interrupted before and after its single replacement, yielding the old or new complete file.

These are process-interruption tests on the local filesystem, not power-loss certification. The probe does not flush directory metadata, coordinate simultaneous writers, resolve races with external applications or implement production path/security handling. Other tools can observe a mixed pair between replacements. If the local journal is lost or the pair is copied mid-save to another machine, recovery cannot safely infer which generation was intended. Production must preserve this uncertainty rather than guessing. The journal stores both complete generations, so it adds writes and storage despite leaving the user-facing Markdown clean.
