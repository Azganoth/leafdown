# BlockSuite surface with Milkdown

**Use BlockSuite for the modal drawing editor.** It provided the closest match to the requested AFFiNE interactions among the engines tried. Its Edgeless editor supplies the illustrated toolbar, frame geometry, rich notes and object popups that required custom work in the [Excalidraw prototype](./README.md). Milkdown still owns the prose. The [design decision](../../docs/decisions.md#keep-one-shared-drawing-beside-the-markdown-file) selects this editing direction. Production integration remains deferred.

The pinned BlockSuite presets package declares MPL-2.0. The optimized build ran without a production key. The earlier tldraw assessment was based on documentation, with no comparable implementation test. The pinned icons package declares Node versions below 21. The isolated install and build succeeded with an engine warning on Node 24. Check runtime support, dependency licenses, distribution notices and modified files before shipping.

## Run the experiment

Use Node 24, Rust and Microsoft Edge from this directory. Stop the dev server before running the browser probe, which uses the same port.

```powershell
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run test:native
npm run build
npm run verify:blocksuite -- --built
npm run verify:frames
npm run dev
```

Open [the BlockSuite page](http://127.0.0.1:4814/blocksuite.html). Select the observation preview. Double-click it to enter the surface, pan away and use **Focus frame** to return. Create a frame. Use its **Insert into Page** action, or choose it from the document and click **Insert frame**. References are appended at the end of the document. **Remove from page** keeps the drawing. Save both downloads, reload the browser, then choose both original filenames with **Open pair**. Use a fresh folder to avoid browser download suffixes.

[The browser probe](./probe-blocksuite.ts) also runs against Vite development mode without `--built`. It writes [results](./evidence/blocksuite-results.json) and local screenshots under `evidence/blocksuite-*.png`. The screenshots are ignored by Git.

## Interaction coverage

| Area | What the prototype demonstrates | Remaining differences or checks |
| --- | --- | --- |
| Document and modal | Read-only BlockSuite frame previews in Milkdown. Click selects. Double-click opens the shared surface centered on the chosen bounds. Pan and refocus work, including a second frame. | Browser dialog only. Check keyboard navigation, touch, pen, focus restoration and many concurrent previews in the desktop host. |
| Select and Hand | Toggle the first tool to pan and switch back to selection. | No gesture or stylus testing. |
| Frame | Custom drag and four ratio choices (1:1, 4:3, 16:9, 2:1). The test creates an unlinked frame, links from its popup and verifies unlinking and reinserting from Milkdown. | The preset list is checked. Only the custom drag is measured through creation. |
| Connector | Curve, elbow and straight buttons, width and palette. The test selects the modes, draws one connector, checks stroke, endpoints and routing controls, flips the ends and types a label. | The test does not exercise every style or endpoint combination. |
| Link | The Link tool searches selected Markdown files by filename and heading. A linked document card retains its title after reopening. | Title-only placeholder document. No workspace index, live navigation or rename handling. Equal basenames collide and the card timestamp can change on reload. |
| Note | The native note menu includes headings, code, quotes, lists and tasks. Typed note content survives reopening. | Rich blocks live in the drawing. No Markdown interchange guarantee for notes. |
| Pen and highlighter | Native brush widths and colors. The header provides a pen preset and a translucent yellow brush preset. | The highlighter is a styled stroke. It lacks a dedicated highlighter submenu and blending model. |
| Eraser | A brush stroke is removed with the object eraser. | Other object classes were not exhaustively tested. |
| Shape | Five picker choices, switch type, fill, border controls and editable text. The test creates and labels a shape. | Individual shape conversions and palette variants need coverage. |
| Media | The host Image button inserts a raster image. The probe checks a PNG across a fresh load and draft recovery. | PNG, JPEG and WebP only. Generic file attachments are rejected on save. The native dock has additional tools beyond the requested nine. |

## File pair and recovery

`article.md` stores prose and short references such as `![Observation](leafdown-frame:abc123)`. A drawing-only edit preserves the originally loaded Markdown string. After a prose edit, the CommonMark serializer controls normalization. The sample image view shows alt text for ordinary images. The Leafdown parser, attachment handling and production editor extensions remain outside the experiment.

`article.drawing.json` contains a versioned BlockSuite 0.19.5 document snapshot and a deduplicated array of image bytes with their content IDs and MIME types. The snapshot alone omits blob contents. Opening reconstructs the image store and local card targets before swapping the active document. The probe compares the whole snapshot, assets and Markdown, and rejects an incomplete selection or missing image bytes. Trusted fixtures only. The serialized pair is capped at 3 MiB to leave room for both generations in the Rust journal.

The browser downloads two files independently. The separate Rust probe takes the actual browser-generated pair, exits after replacing the drawing, confirms that the Markdown is still old, then replays the journal and reopens the recovered pair. It also restores a draft with changed prose and ink while leaving the saved pair untouched. This demonstrates process interruption recovery with an intact local journal. The browser itself has no transactional save or crash recovery UI. A missing journal, simultaneous external edits and power loss need separate handling.

## Overlapping frames and rendering cost

The [frame probe](./verify-frames.ts) runs against the optimized build on port 4815. It opens the modal with Enter and draws one stroke using pointer input. Ctrl+Z removes the stroke and Ctrl+Y restores it. The **Crop** dialog updates only the outline's position and size. This distinct action avoids relying on the native group drag. The probe counts solid ink pixels in rendered screenshots to check the result.

| State                        | Overview | Detail |
| ---------------------------- | -------: | -----: |
| Before drawing               |        0 |      0 |
| Shared stroke                |      449 |    967 |
| Detail moved clear of stroke |      449 |      0 |
| Detail returned and resized  |      449 |  1,576 |

The bounds, stroke coordinates, original Markdown and both pixel counts survive a fresh browser load from the serialized pair. Removing the detail reference keeps the stroke. Milkdown Undo restores the second reference. Both Ctrl+Y and Ctrl+Shift+Z restore the same stroke. Closing with Done returns keyboard focus to the originating preview. Use `npm run verify:frames -- --interactions` to repeat the interaction and export checks without rerunning the timing sample.

The export probe walks the model for the fixture's headings, text and frame IDs, asks a single renderer for clipped surface canvases and writes a script-free HTML file. An offline browser decodes both embedded PNGs (700 × 240 and 400 × 155) with ink. Open `evidence/blocksuite-export.html` after running the probe. This covers canvas ink. Rich note, image and linked-card layers require additional composition. The probe flattens inline formatting and does not invoke Leafdown's production HTML serializer.

### Scroll and update measurements

[Recorded sample](./evidence/blocksuite-frames.json) from optimized Edge on an i5-11600K. Each scene uses twelve overlapping 600 × 165 crops and offset copies of one 21-point pointer stroke. The live path mounts previews near the viewport with a 180 px margin. Three mounted initially, five at peak and four at the end. The first was released and the last mounted. The cache experiment starts with one native renderer, encodes all twelve PNGs, refreshes them after changing one stroke and releases the renderer for scrolling. The interactive demo retains the live path for full block support. The cached variant isolates scrolling costs by replacing all twelve views with images, without simulating eviction or continued editing.

| Strokes | Preview mode | Initial setup (ms) | Encode and decode all crops (ms) | Update (ms) | Scroll p95 (ms) | JS heap after scroll (MiB) |
| --: | --- | --: | --: | --: | --: | --: |
| 100 | Live | 236 | 94 | 8 | 36.4 | 26.0 |
| 100 | Cached | 87 | 66 | 70 | 6.2 | 21.0 |
| 1,000 | Live | 8,753 | 345 | 45 | 2,778.6 | 32.4 |
| 1,000 | Cached | 2,928 | 310 | 339 | 6.2 | 26.6 |

Setup includes reopening and two animation ticks after the first canvas appears. PNG generation is timed separately in both runs for comparison. Update ends after two animation ticks following the mutation, including all twelve PNG replacements on the cached path. It is a scheduling measurement, not an input-to-display guarantee. Scroll measures 80 scripted animation-frame intervals in headless Edge. Heap is V8 usage after garbage collection and excludes GPU allocations and much of decoded image memory. These single-run samples do not establish desktop latency or memory guarantees. Preserve the raw JSON on reruns for comparison.

**Use cached crops for prose.** Opening a full preview per frame stalled scrolling. Regenerating every image per pointer move also costs too much. Keep one live drawing editor in the modal, schedule visible invalidated regions first, defer offscreen work and keep initial renderer setup off the prose interaction path. Verify the [rendering budgets](../../docs/architecture.md#rendering-and-limits) on the desktop host with mixed scenes.

### Storage measurements

The same probe records UTF-8 JSON size and Node's default gzip output for the drawing alone. The 100-stroke sample measured 103,074 bytes raw and 3,988 compressed. The 1,000-stroke sample measured 975,872 and 24,042. The repeated point sequences compress unusually well. IDs and pointer samples vary between runs. Do not extrapolate to images or independent handwriting. Compression is measured separately from the file decision. The selected initial format uses uncompressed JSON with bounded embedded raster data.

### Differences from the selected design

The [file and recovery specification](../../docs/specification.md#files-and-recovery) defines the intended behavior. This disposable harness still uses `article.drawing.json` and a vendor snapshot. Production appends the suffix to the complete Markdown name (`article.md.drawing.json`) and validates a Leafdown-owned contract. Existing spike files are fixtures, with no production compatibility promise. The companion must travel with the document. After an external rename the stored ownership name must be checked explicitly before accepting a reassociation. The desktop implementation also needs to preserve source during prose edits, protect linked outlines, integrate document lifecycle and enforce the stated budgets.

## Integration costs

- The optimized BlockSuite entry was about 5.5 MB of JavaScript (1.3 MB gzip) before shared chunks. Measure lazy loading, first-open latency, memory and rendering with long documents before adoption.
- The optimized bundle must preserve constructor names for service resolution. The prototype isolates label editing from the editable root so Edge sends text input to the correct editor. The frame and link hooks depend on BlockSuite element names and the English frame action label. Recheck them on upgrades or localization.
- The companion is tied to a specific snapshot schema. Establish migration, validation, asset limits, link identity, lifecycle cleanup, source fidelity and Tauri save and recovery behavior before production use.
