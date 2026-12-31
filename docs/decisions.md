# Decisions

## Product Decisions

### Markdown files remain the source of truth

**Decision:** Saved documents remain ordinary Markdown files on disk.

**Rationale:** Operate on standard files and directories directly, avoiding a proprietary database or storage wrapper.

**Consequences:**

- The editor may use an internal model while a document is open.
- Save operations serialize back to standard Markdown.
- File workflows remain compatible with external editor tools.

### Keep one shared drawing beside the Markdown file

**Decision:** A document can own one local drawing. Store it in a versioned JSON file beside the Markdown, appending `.drawing.json` to the complete filename. A standalone Markdown image with a stable frame ID identifies a region of the drawing. Keep prose editing in Milkdown and use BlockSuite Edgeless for the modal drawing editor. This is the selected direction for [#814](https://github.com/Azganoth/leafdown/issues/814).

**Rationale:** An inline payload travels with the text and fits a single replacement, but even one stroke changes the Markdown and exposes opaque data in other editors. A companion keeps prose readable and allows a drawing-only save to leave Markdown bytes and timestamps alone. Keeping the extension distinguishes `notes.md` from `notes.markdown`. The drawing is user content. Opening a folder creates no metadata. A separate editor lets a writer follow a drawing beyond a crop without intercepting selection, scrolling or typing in prose.

**Consequences:**

- Markdown remains authoritative for prose, descriptions and reference order. The sibling owns scene objects, assets and frame geometry, including unreferenced regions. Copy or sync both files together. Other readers can display the authored description but need an export to show the drawing.
- Keep the editor dependency behind an adapter. The durable format and the read-only preview renderer can evolve independently of the editing engine. Store validated data with explicit versions and migrations. Do not persist a live editor, executable content or a credential.
- A save has one logical outcome across two independently replaced files. A local recovery journal protects interrupted saves. Other programs can observe a mixed pair between replacements. An intact journal is required to distinguish an interrupted write from an external edit.
- A kept draft covers both parts, including a drawing with no remaining references. Removing a reference never removes drawing data. [Drawing behavior](./specification.md#shared-drawings) and [file contracts](./architecture.md#drawing-contracts) define the boundaries.

### Preserve the form a file was written in

**Decision:** Save preserves an authored Markdown spelling when a node or mark can carry it through edits. Content and round-trip correctness take precedence: serialization must neither lose document content nor produce a file that reloads as a different document. A spelling with no owner, or one invalidated by an edit, uses a canonical fallback. This replaces the earlier policy of normalizing files to application defaults; [issue #251](https://github.com/Azganoth/leafdown/issues/251) tracked the form classes.

**Rationale:** The earlier policy rewrote 12 of 16 scoped corpus files on first save ([issue #135](https://github.com/Azganoth/leafdown/issues/135)). Those unsolicited diffs are costly in ordinary files and versioned repositories. A September 2026 comparison with Typora 1.14.9 also found that it preserved the tested authored forms across saves and edits. Content loss and a failed round trip are defects; choosing between equivalent spellings is the only discretionary part.

**Consequences:**

- Judge a form change by all the rewrites it forces. For example, replacing a tilde fence with backticks may also require changing a backtick in its info string.
- Preserve whitespace a node owns, including two or more spaces that spell a hard break, and whitespace the parser retains as content. Normalize line-edge whitespace the parser trims. Restoring that whitespace can create a hard break or cancel a backslash break, and ordinary tooling removes it independently ([issue #400](https://github.com/Azganoth/leafdown/issues/400)).
- Normalize a backslash before punctuation when no construct can open there. The document model does not own that escape, though this gives up an authored spelling; retain it where the literal text needs protection.
- A dollar that would open a closed math span is one such construct opener. Decide whether its escape is needed against the completed block, since its closer may sit beyond a formatting mark or another inline node. Currency without a math closer remains ordinary text.
- Every preserved form needs a safe canonical fallback. A bare URL may gain angle brackets when its neighbours would hide it; an invalidated character reference becomes the character it names; a thematic break uses `***` when its authored run would merge with surrounding syntax. Do not preserve a new form class until its fallback is known.
- Normalize table cell padding, delimiter widths, and alignment padding. They depend on whole-column layout rather than one node's form ([issue #323](https://github.com/Azganoth/leafdown/issues/323)).
- The blank lines a file ends with belong to the document, not to its last block, which ends where its content does. The document records their count and writes them back under either final-newline setting, because the setting governs one terminator rather than the author's blank lines. Lines a block holds as content, inside a fence or raw HTML block left open, stay the block's, and the record is not written while the last block would take the lines in. Only Select All replaced or deleted clears it; every other edit leaves it at the document's end ([issue #620](https://github.com/Azganoth/leafdown/issues/620)).
- A missing separator between blocks belongs to the second block. Preserve it only while the assembled document still parses as separate blocks; assess the preceding innermost block because lists and blockquotes allow lazy continuation ([issue #324](https://github.com/Azganoth/leafdown/issues/324)).
- Record continuation-line prefixes per line on the containing block. Fall back to the prefix its current containers spell when the recorded prefix would change its meaning; inserted lines use that canonical prefix ([issues #322](https://github.com/Azganoth/leafdown/issues/322) and [#381](https://github.com/Azganoth/leafdown/issues/381)). On a line that opens inside raw HTML, math, or a code span, the record holds only what the parse took off; the value keeps the rest of the indentation. Raw HTML and math keep a tab the parse split, while a code span, whose value holds that tab's remaining columns as spaces, writes the split tab as spaces ([issue #575](https://github.com/Azganoth/leafdown/issues/575)).

- Preserve a list item's authored marker indentation where its columns still agree with its current containers. A tab can span both a container and the item, so the record may cover the whole line prefix; fall back when it would move a marker into another construct or open indented code. This does not preserve independent blockquote indentation ([issue #390](https://github.com/Azganoth/leafdown/issues/390)).
- Preserve tabs in an indented code block's per-line indentation only when they end at its content column and agree with its container markers. A tab that overshoots that column would change the block's value; a spaces-only prefix needs no record ([issues #399](https://github.com/Azganoth/leafdown/issues/399) and [#401](https://github.com/Azganoth/leafdown/issues/401)).
- Indentation is not an output preference. Where no authored spelling survives, write the column the structure requires: a list item's content column, and four columns for a footnote definition's later lines and for indented code. A narrower width leaves the container, and a wider one becomes content in indented code or raw HTML. How far a newly nested list item stands past its parent's content column is a form axis for new content, answered by inheritance if it is ever decided ([issue #546](https://github.com/Azganoth/leafdown/issues/546)).
- A typed list marker decides the list's marker: `-`, `+`, or `*` for a bullet list, and `.` or `)` for an ordered one. Lists and thematic breaks created without a typed marker, and new headings, inherit the document's prevailing form per form axis; disagreement or no evidence uses the serializer default. Settle the form when the construct is created, so later edits elsewhere do not restyle it. A break inherits the whole run, including its length and internal spacing. Other construct defaults remain fixed until decided separately ([issue #360](https://github.com/Azganoth/leafdown/issues/360), [issue #795](https://github.com/Azganoth/leafdown/issues/795)).
- Formatting preserves unnamed form attributes while a block remains the same construct, such as a heading changing level. Conversion to another construct starts with that construct's default form ([issue #359](https://github.com/Azganoth/leafdown/issues/359)). An edit that changes the property a form spells drops that form: unchecking and rechecking `[X]` writes the default `[x]`.
- Equivalent constructs follow one serialization rule; for example, strikethrough wraps a link as strong and emphasis do. A nesting order ProseMirror stores only as a mark set has no authored order to preserve.
- Output-formatting preferences are retired. A marker the writer types is their explicit choice, and the prevailing form settles new lists, headings, and thematic breaks where no explicit form was given. Headings, lists, and breaks get no syntax menu or setting; a command does not convert an existing construct to another spelling ([issue #773](https://github.com/Azganoth/leafdown/issues/773)).
- A replacement across a folder writes only the lines it changes into a file no editor holds, so a normalization a save would make, such as table padding, does not reach files the author never opened. A file is written as a save writes it only when a changed line is itself one the save rewrites, or the spliced file would not reload as the saved one, and the preview marks it ([issue #632](https://github.com/Azganoth/leafdown/issues/632)).

### Preserve dollar-delimited math source

**Decision:** Read `$...$` and `$$...$$` under the bounded dollar grammar in the Specification and retain each complete span as one inline atom whose value is its authored source. Do not read `\(...\)`, `\[...\]`, or ambiguous longer dollar runs as math.

**Rationale:** Parsing TeX as ordinary Markdown discards backslashes that TeX needs, including `\,` and `\%`, on a plain open and save. The chosen delimiters admit common math without treating the tested currency forms as equations ([issue #544](https://github.com/Azganoth/leafdown/issues/544)).

**Consequences:**

- Save writes the atom's source directly, including its delimiters, whitespace, line endings, and command spelling; no rendered representation is a serialization input.
- Math content does not form Markdown constructs. Existing source projection handles editing and falls back to literal text when edited source no longer reads as one span.
- A math atom spans a position in its containing block, including mid-paragraph display math; a standalone `$$` span can be presented as a block.

### Keep bracketed citations as authored source

**Decision:** Read bracketed Pandoc citation groups under the grammar in the Specification and retain each complete group as one inline atom whose value is its authored source. Show that source rather than a formatted citation, and resolve nothing against a bibliography. Bare author-in-text `@key` citations, bibliography and CSL processing, and special meaning for `bibliography` or `csl` frontmatter keys are deferred ([issue #618](https://github.com/Azganoth/leafdown/issues/618)).

**Rationale:** A citation's prefix, locator, and suffix are author prose that a bibliography record cannot reconstruct, and a group read as ordinary Markdown would be rewritten on save, with its keys exposed to emphasis and escape normalization. Keeping the group as source makes it one object to edit and lets it round-trip whether or not a bibliography exists.

**Consequences:**

- Save writes the atom's source directly. Literal text that spells a group keeps it literal by escaping the `@` of its first key, the escape Pandoc documents, rather than the `[`, so a file written with `\[@key]` saves as `[\@key]`.
- Only affix content that stays inside the group is supported: inline code, emphasis, strong, and strikethrough that pair within the affix. Brackets, raw HTML, autolinks, math, and hard breaks leave the group ordinary Markdown, so no construct spans the group's edge.
- Link grammar keeps precedence. A group followed by a link tail, or one a definition names, is that link, and no citation is read inside a pending link label.
- Hard breaks are excluded partly because micromark records the end of a line ending differently once a failed attempt has read past it inside a container, which would move the source a break's form is read from.

### Preserve leading frontmatter as authored source

**Decision:** One editable metadata block supports YAML between `---`, TOML between `+++`, and JSON between `;;;` at the absolute beginning of a document. Authored source is the only persisted form and the serialization authority. The editor derives validation and an inline Properties presentation from that source. Closed invalid bodies remain frontmatter, while unclosed or non-leading candidates keep their ordinary Markdown interpretation.

**Rationale:** Parsing and regenerating metadata would rewrite quoting, comments, whitespace, key order, and scalar spelling even when the author did not change them. One source-backed block gives all three formats the same editing, history, and save behavior without assigning product meaning to their keys.

**Consequences:** Source editing and save remain available with invalid metadata. Creation commands insert an empty block in the chosen format. For valid mappings, both presentations edit the same text. Properties uses the document's parsed types and commits local source patches without regenerating the block. Keys have no built-in product meaning or shared type definitions.

### Keep callout dialects in one editor container

**Decision:** GitHub alerts, Material for MkDocs admonitions, Docusaurus admonitions, and VitePress custom containers share one editable callout node. Each node retains its source dialect, type token, title spelling, opening marker, and colon fence length. Saving writes that node in its authored dialect. Opening and closing blank lines are retained when the container can own them. The view's temporary disclosure state does not rewrite an authored `???` or `???+` marker. Unless another dialect is chosen from `Insert > Callout`, a new callout uses the dialect every callout in the document shares, and a GitHub alert when the document has no callouts or more than one dialect.

**Rationale:** These syntaxes carry similar editable block content but disagree about markers, type sets, titles, and collapse state. Converting them to a single source dialect would rewrite documents used by other renderers and can change their meaning.

**Consequences:**

- A callout body uses the ordinary Markdown block model, so links, lists, code, editing history, and save/reopen use the same editor behavior as surrounding content.
- Unrecognized forms remain ordinary Markdown; support for one dialect does not claim a similar spelling from another.
- The typed marker starts a new callout while editing, and `Insert > Callout` inserts one of a chosen type. There is no syntax-conversion command; a callout's type changes only within its dialect's type set, and only an MkDocs admonition's `???` or `???+` disclosure is an authored choice a command switches.
- A document that agrees on a dialect gets more of it, as lists and headings follow the form a document agrees on; one naming two dialects is left to the default rather than having one chosen for its author. The default is a GitHub alert because GitHub renders it and a renderer without callout support still shows it as a blockquote with its text intact. `Insert > Callout` in the menu bar and context popup lists that dialect's types first, then a separator and submenus for each other dialect, labeled GitHub alert, MkDocs, Docusaurus, and VitePress. The dialect listed first has no submenu of its own. Choosing another dialect authors the new callout in it; later insertions infer the dialect from the document including that callout. The command palette and gutter type picker keep the inferred dialect alone. A new callout has no title, an MkDocs one uses `!!!`, and a colon one uses a three-colon fence. The inference rule was settled in [issue #727](https://github.com/Azganoth/leafdown/issues/727), and the explicit insertion choice in [issue #773](https://github.com/Azganoth/leafdown/issues/773).
- The parser reads callouts only among the document's own blocks and inside a colon fence longer than theirs, so a new callout always goes between the document's own blocks, after the one holding the selection.

### No vault or workspace model

**Decision:** Opening a folder does not create a vault, workspace, import process, database, or metadata files in that folder. A writer may optionally keep one ordinary folder as a named working context, with its display name, tabs, and unsaved drafts stored entirely in application data.

**Rationale:** Leafdown is designed as a document-centric editor rather than a personal knowledge management system with custom workspace setups.

**Consequences:**

- Existing folder structures remain unmodified.
- Application metadata is stored externally from the opened folders.
- Folder workflows execute without initialization steps.
- Bookmarks remain separate from recent history and from retained folder sessions. A context can be active in one window, and a saved file has one owner across active and parked contexts. Switching parks the current retained folder session before restoring another; a failed park retains the current work.

### Wiki links use document-relative paths

**Decision:** Wiki links name supported Markdown files by paths relative to the saved document. The current article tree supplies completion candidates but does not define target identity. Omitted extensions resolve as `.md` before `.markdown`; aliases change display only; heading fragments match visible/plain heading text, with the first exact duplicate winning. Missing targets stay unresolved and never create content. Navigator moves and renames can update unambiguous paths under the [link update preference](./reference.md). Extension precedence for navigation alone cannot establish the author's intent for a rewrite.

**Rationale:** The same link should resolve from ordinary files and folders without requiring a vault, database, or application-specific IDs. The extension order and duplicate-heading rule make ambiguous targets deterministic.

**Consequences:** On the local desktop a target may be outside the current folder context and follows the existing local Markdown navigation rule. A connected folder can resolve targets only within its authorized root. Untitled documents cannot resolve relative wiki links until saved. Completion does not affect resolution, and frontmatter aliases, embeds, backlinks, and block identifiers remain outside the wiki-link model.

### Open folders explicitly

**Decision:** Opening a folder uses it as the current folder context. Opening or saving a Markdown file leaves the current folder as it was. A window can hold documents without a folder.

**Rationale:** Browsing a folder and editing a document serve different purposes. A loose file can be edited without scanning its parent.

**Consequences:**

- The sidebar matches the pinned folder context, not necessarily the active document's parent folder.
- Local relative images resolve from the document's saved path. Without an open folder, the document's parent supplies the local image boundary.
- Opening Markdown documents outside the current folder context does not switch or prompt for a folder-context change.
- Untitled documents associate with the active folder context before saving.

### Open documents as tabs within windows

**Decision:** Leafdown holds several open documents as tabs within independent windows, all in one process. Each window has its own tabs and at most one folder context. A saved file is open in at most one tab across all windows, and opening a file adds a tab or activates the tab that holds it. A file opened only to look at, from the article navigator, a folder search result, or a link, takes the window's one preview tab instead, replacing the document there, until an edit or a keep gesture makes it an ordinary tab. A file opened from the operating system while Leafdown runs is handed to the running process.

**Rationale:** A tab costs a few MiB where another window costs tens, so tabs carry many documents, while windows keep two documents side by side or two folders open. A preview tab keeps browsing a folder from leaving a tab behind for every article looked at, while anything edited or deliberately opened stays. One process lets every window know which documents are open and keeps one copy of settings, recent items, and application data; separate processes each overwrite the others' state when they exit. A folder context per window keeps the pinned-folder rule above.

**Consequences:**

- Ordinary opening replaces only a clean preview. The document path picker explicitly navigates the active tab to another file and asks how to proceed if the source has unsaved work.
- Native watchers, their events, and close requests belong to one window, and each open saved document has its own watch.
- Closing the last window quits by default. While the [embedded server](#desktop-first-with-browser-and-mobile-access) is running, closing that window leaves the host in the system tray. In both cases the same [session and unsaved text rules](#keep-the-session-and-its-unsaved-text-across-restarts) apply.
- Settings and recent items apply live to every window.
- Moving tabs between windows and split views are outside the model.

### Keep the session and its unsaved text across restarts

**Decision:** Leafdown snapshots each retained folder session's tabs and unsaved text in application data independently of `Restore session`. That setting controls automatic reopening of windows left at quit or crash and keeps the existing unnamed-window session behavior. Parking, switching away from, or closing the window of a retained folder session takes a final snapshot and parks it. Closing the folder transfers the live tabs and their snapshots to the window and leaves the retained folder entry empty. Failed persistence stops either transition. Restart assignments reference the same context state and snapshots rather than a second copy. Only Save writes a document's file. The snapshot and periodic backup model follows Notepad++.

**Rationale:** Asking on quit treats an unsaved document as something to be disposed of, when the author usually means to return to it. Keeping it lets quitting, restarting for an update, or a crash cost at most a few seconds of typing, and it covers untitled documents, which have no file to write. Saving to the file automatically was the alternative ([issue #730](https://github.com/Azganoth/leafdown/issues/730)). It would write half-finished text into files that version control, sync, and other tools read, and it still could not keep an untitled document. Snapshots outside the file keep each file as the author last chose to write it, as [Markdown files remain the source of truth](#markdown-files-remain-the-source-of-truth) requires.

**Consequences:**

- A snapshot is not a save. The document stays dirty, its file is untouched, and Save still reaches the external-change, missing-file, and encoding prompts.
- Snapshots and the session record live in Leafdown's application data, never in opened folders. A snapshot holds unsaved document state, including the paired drawing when supported. Saving or discarding that generation releases its snapshot. Snapshots are not revisions and are not kept as history.
- Closing a tab or one of several windows still asks when the action would discard unsaved work. The last editor window follows the same session rules even when hosting continues in the tray.
- A file that changed or went missing between runs restores its snapshot as an unsaved document with that change recorded, so Save warns before overwriting.
- Turning `Restore session` off clears automatic restart state and unnamed snapshots, while retained folder sessions and their drafts remain available. Unnamed windows then ask about unsaved changes before closing; retained folder windows still park.
- Recovery after a crash reaches back only to the last snapshot.

### Separate bookmarks from retained folder sessions

**Decision:** A bookmark stores a name and folder destination independently of the session's stable identity, tabs, snapshots, and window ownership. Removing or editing the bookmark never deletes, relocates, closes, or discards the original session. Adding a bookmark does not navigate. Retained sessions reopen by path, and Recover drafts exposes closed sessions with unsaved work independently of bookmarks, recent history, and automatic startup restoration.

**Rationale:** A bookmark is a reversible navigation preference. Treating it as ownership of unsaved work makes an ordinary shortcut action unexpectedly destructive and prevents removing it while the folder is open.

**Consequences:**

- Existing named folders migrate to separate bookmark metadata and retained sessions without changing IDs or snapshot references.
- Unbookmarking needs neither a close operation nor a discard confirmation. Retargeting a bookmark resolves a separate session and never rebases open document paths.
- Retained drafts remain recoverable when a shortcut or directory is missing. Saving or explicitly discarding documents remains separate from bookmark management.
- Add/Edit failures remain in the dialog. Selection prepares the destination before replacing current work. Restore session continues to govern automatic window reopening.

### Use one hybrid document surface

**Decision:** The default document surface is one active hybrid WYSIWYG Markdown editor, without a permanent source/preview split or separate read/edit modes.

**Rationale:** A unified surface provides editing availability without the friction of explicit mode switching.

**Consequences:**

- The document surface supports both reading and editing workflows.
- Syntax markers display contextually based on the caret position.
- Source-only workflows cannot rely on a permanent second pane.
- A [drawing modal](#keep-one-shared-drawing-beside-the-markdown-file) is a temporary object editor for the shared drawing. Prose stays in the hybrid editor and displays read-only crops.
- A raw Markdown view, if implemented, is an explicit secondary view rather than the default surface.

### Treat marker presentation as object-specific

**Decision:** Leafdown chooses editable markers, subtle markers, persistent markers, or visual object affordances per Markdown object instead of applying one syntax-reveal rule to every object.

**Rationale:** Milkdown already provides structural editing for many block objects, while inline and source-oriented objects still benefit from local raw Markdown editing.

**Consequences:**

- The specification's marker visibility and presentation rules own the per-object behavior.
- Tables, code blocks, and horizontal rules remain visual objects rather than raw delimiter editing surfaces.
- Blockquotes and lists rely on structural presentation rather than caret marker decorations.
- Visual objects do not add marker-driven borders, code-language inputs, or other layout-changing affordances unless separately specified.
- Selection alone does not change marker visibility.

### Local-first

**Decision:** Local desktop editing works offline without an account or a service. A writer can opt into hosting selected folders through Leafdown Desktop's embedded document server. The ordinary files on that computer are authoritative for each connection. Neither mode collects telemetry.

**Rationale:** The application is built around direct user ownership of local files.

**Consequences:**

- Opening a local folder never publishes it or enrolls it in synchronization. Local assistant access through the Model Context Protocol (MCP) also requires a separate folder grant.
- Configuration, recent lists, and a kept session persist locally.
- Connected editing and remote MCP require a reachable computer running Leafdown with hosting enabled. Closing its editor windows can leave the server running. Quitting Leafdown, sleep, or shutdown takes it offline. The owner provides storage, backups, and network access.
- Loading a remote image is optional network use that only an explicit per-image action starts; nothing depends on it.
- Checking for updates is optional network use that only `Help > Check for updates` starts. It reads the public release list, sends nothing about the installation, and never checks on its own.

### User-accessible debugging

**Decision:** Leafdown intentionally exposes webview DevTools to users for local debugging and support, and writes bounded diagnostic logs to an app-owned local logs directory.

**Rationale:** Leafdown is a local-first desktop app. When a user encounters a rendering, editor, filesystem, or platform-specific problem, local inspection is the fastest way to collect useful debugging context without adding telemetry or requiring a special debug build.

**Consequences:**

- The Help menu includes an `Open DevTools` action in user builds.
- The Help menu includes a `Diagnostics...` dialog with actions to open the local logs folder and copy a concise diagnostics summary.
- DevTools availability is a support feature, not a telemetry mechanism.
- Leafdown does not upload console output, logs, document contents, or diagnostic data automatically.
- Diagnostic logs may include operation labels, error kinds, lifecycle events, timing metadata, error messages, stack traces, and local file paths needed to debug filesystem workflows.
- Diagnostic log files use JSON Lines: each line is one JSON object with backend-owned envelope fields such as UTC timestamp, diagnostic run ID, target, and level, plus event-specific diagnostic fields.
- Leafdown must not explicitly add Markdown document text to diagnostic logs or copied summaries.
- Captured browser, editor, or library error messages and stack traces may still contain user content if that content is part of the thrown error.
- Frontend diagnostic payload normalization may truncate long strings and omit unsupported diagnostic values, but it is not privacy redaction.
- Diagnostic logs live in Tauri's app log directory: `%LOCALAPPDATA%\com.azganoth.leafdown\logs` on Windows, `~/Library/Logs/com.azganoth.leafdown` on macOS, and `$XDG_DATA_HOME/com.azganoth.leafdown/logs` or `~/.local/share/com.azganoth.leafdown/logs` on Linux.
- Local log storage is bounded by a 1 MiB active log file and five retained log files.
- Documentation and release hardening must treat DevTools as intentionally available rather than development-only.

## Editor Decisions

### Render self-contained, allowlisted raw HTML

**Decision:** Render a stored raw-HTML token live only when it contains exactly one complete element accepted unchanged by the attribute-free allowlist in [Rendering](./specification.md#rendering). This supersedes the former text-only HTML policy. All other tokens retain their muted source presentation.

**Rationale:** CommonMark HTML is a token stream, and an inline HTML atom cannot own the Markdown siblings between separate opening and closing tags. Parsing into a source-located inert tree, validating the entire tree, and constructing its DOM only with element and text-node primitives prevents partially sanitized output from disagreeing with the stored source while retaining the offsets needed for exact pointer entry. [Issue #61](https://github.com/Azganoth/leafdown/issues/61) records the accepted boundary.

**Consequences:**

- The atom's authored `value` remains the sole serialization source; rendering never rewrites it.
- No attributes, URL-bearing elements, namespaced content, scripts, forms, or embedded documents are admitted. Markdown link and image resolution keep their existing ownership.
- Raw HTML uses shared in-document source projection. Clean sessions restore the original token, valid edited source returns to safe rendering, and incomplete or unsupported edits become literal text without discarding characters.
- URL-bearing HTML, configurable allowlists, and custom CSS remain deferred.

### Render math with an untrusted, bundled KaTeX

**Decision:** Render each math atom with KaTeX bundled into the app, under `trust: false`, `maxSize: 50`, `maxExpand: 1000`, `strict: "ignore"`, and a fresh macro table per render, building DOM directly with MathML beside the visual output. Every span renders as its document opens. Math is edited through its source projection, with a rendered preview beside the source.

**Rationale:** KaTeX needs no network, sets consistent typography from its own fonts, and reports parse errors with a position; with `trust: false` it turns every command that could carry a URL, class, id, style, or data attribute into inert text. Temml depends on the platform's math font, and MathJax is one to two orders of magnitude larger and slower ([issue #544](https://github.com/Azganoth/leafdown/issues/544)). In a release build, a 500-paragraph document with 950 spans opened in 929 ms, against 416 ms for the same text without math, and most of the difference was layout of the rendered math. Rendering spans in slices after the document opened did not avoid that layout; it spread it over about a second of long frames ([issue #577](https://github.com/Azganoth/leafdown/issues/577)).

**Consequences:**

- The atom's authored source remains the only serialization and clipboard input; rendered and error presentation never reach the file.
- KaTeX's fonts ship as woff2 assets served from the app origin, and it applies its inline styles through the CSSOM, so the CSP needs no new source.
- The text alternative for readers without MathML support is the TeX, set as the MathML's name, because Chromium takes no name from `alttext`.
- Configurable macros, `\require`, and KaTeX extensions beyond what ships with the renderer are not loaded.

### Render Mermaid from authored fenced code

**Decision:** Recognize fenced code whose first info-string word is `mermaid`, without case sensitivity or aliases. The code block's authored Markdown remains the only document source. Show the diagram while the selection is outside the block's code, and the editable code with the diagram below it while the caret is inside, as fenced `math` does. Clicking the diagram or arrowing into the block enters the code; the diagram renders again once edits pause. Bundle Mermaid 13 in a sandboxed opaque-origin child with a CSP denying network connections and image loads. Lock capability-bearing Mermaid settings, reject configuration directives and frontmatter for preview, and display returned SVG only as a blob image. Start with 10,000 source characters and 200 edges, one queued render at a time, and defer offscreen work. Decided in [issue #543](https://github.com/Azganoth/leafdown/issues/543), whose explicit `Edit source` and `Show diagram` modes the implementation for [issue #592](https://github.com/Azganoth/leafdown/issues/592) replaced with the caret-driven presentation.

**Rationale:** The existing code-block node already owns typing, Markdown form, clipboard, and history. A separate preview document would split the source of truth. Mermaid's `strict` level alone did not prevent authored configuration from re-enabling HTML labels, and its image syntax attempted a loopback request in the WebView2 probe. The opaque child and its CSP keep both attempts outside the app's network boundary; an inert image prevents generated links and click actions from becoming editor controls. The bundled runtime loads only when a visible diagram needs it.

Explicit modes made each diagram edit a two-control round trip that no other rendered block requires. Issue #543 had rejected a selection-driven toggle because ProseMirror can recreate a NodeView on selection updates and because a prototype trapped pointer exit. Deriving the mode from the selection in plugin state leaves nothing on the NodeView to lose. In a 2026-10-02 headless Edge probe with trusted input, clicking a paragraph that rose 352 px as a 15-line source collapsed left the caret in that paragraph, with and without pointer movement during the press. The same probe showed native arrow keys skipping the hidden code, which the plugin's arrow handling addresses.

**Consequences:**

- Source edits and file writes never derive from SVG. Fence marker, length, info spelling, indentation, whitespace, line endings, comments, and directives remain governed by the ordinary code-block round trip.
- Invalid, unsupported, failed, or over-limit diagrams remain editable source with an error; editing the source retries. A stale render result cannot replace a newer source view.
- Diagrams use the app's light or dark colors through Mermaid's `base` theme and the `system-ui` font, because neither the opaque child nor an SVG image can load the app's bundled fonts. Authored themes stay unpreviewed with other configuration.
- The code shows whenever the selection reaches into it, so a document whose initial selection falls in a diagram opens on its code.
- Mermaid offers no render cancellation signal; retiring a child frame can discard work but does not guarantee a hard CPU timeout.

**Release measurement (2026-09-29):** On Windows 11 Pro with an i5-11600K and WebView2 153, the optimized desktop E2E binary reached its first image 846 ms after opening a small diagram and 1,446 ms after opening a 180-edge flowchart. A document with 40 small diagrams reached its first image in 971 ms; only five diagrams had rendered in the initial viewport, and scrolling to the last diagram took another 2,327 ms to show its image. These are single-run end-to-end timings that include WebDriver actions, document opening, and cold runtime loading, so they are not isolated Mermaid render times. The results support the initial 10,000-character and 200-edge limits, one active render, and viewport deferral; no limit or scheduling change was warranted.

### Model definition lists as editable block containers

**Decision:** Support a Pandoc-style definition list with one single-line term and one or more definitions. A definition starts with `:` or `~`, indented by up to three spaces, followed by at least one space or tab. One blank line may separate the term from its first definition. Definition bodies accept lazy continuation and supported nested blocks. Distinct term groups require a blank line; consecutive terms sharing one definition remain ordinary Markdown. [Issue #530](https://github.com/Azganoth/leafdown/issues/530) records the accepted grammar.

**Rationale:** A term, its definitions, and the blocks inside each definition need structural editing and selection. Keeping them as ordinary paragraphs would lose their relationship on edits and saves.

**Consequences:**

- One editor-level definition-list model holds editable term and definition content; nested content reuses the ordinary block model.
- Each definition carries its authored marker, marker-to-content spacing, and compatible indentation. The list carries the compact or loose separation needed for a clean round trip.
- Shared structural selection, clipboard, history, and block operations apply to definition-list content. No dedicated Insert definition list command or multiple-term grammar is added.

### Use Milkdown Kit

**Decision:** Use Milkdown Kit as the hybrid WYSIWYG Markdown editor foundation.

**Rationale:** Milkdown offers an extensible Markdown-first editor foundation with ProseMirror integration, reducing custom core development. It was chosen over a source-first document model and over alternatives that leave that model unchanged. CodeMirror 6 inverts the problem rather than removing it: a source model makes local raw-source editing free and makes every structurally rendered object bespoke, which is the larger half of this specification. It also has no footnote support in `@lezer/markdown`, no maintained Shiki integration, and would require rendering the `text/html` clipboard payload and converting pasted HTML back to Markdown, all of which ProseMirror and Milkdown supply. Lexical keeps the same semantic document model while replacing a CommonMark parser with a transformer list that has no footnote support. TipTap and other ProseMirror abstractions cannot address a cause rooted in the document model, because the model is unchanged, and they move Markdown ownership out of an upstream Markdown-native stack into Leafdown. [Issue #152](https://github.com/Azganoth/leafdown/issues/152) records the evaluation and its evidence.

**Consequences:**

- Leverage Milkdown presets and official plugins before writing custom ProseMirror modules.
- Evaluate default plugin behaviors before applying overrides.
- Build the editor through a Leafdown-owned React wrapper around Milkdown Kit rather than depending on framework adapters that introduce unwanted editor UI packages.
- The projection cost recorded in `Use temporary source projection` is accepted as the price of the objects ProseMirror renders and edits natively.
- The commitment is to ProseMirror. Milkdown supplies the schema, the remark bridge, and the plugin framework over it, and most editor code imports its ProseMirror re-exports directly.

### Accept Milkdown GFM preset behavior

**Decision:** Use Milkdown's GFM preset for parsing, rendering, and serialization, including footnotes. Keep its defaults unless a documented Leafdown behavior requires an override.

**Rationale:** The preset supplies the supported Markdown foundation. Its canonical serializer and some input rules nevertheless lose authored form or misread typed delimiters; the overrides below retain content and safe round trips.

**Consequences:**

- Blank paragraphs use blank lines. The preset's `<br />` representation would consume authored raw HTML as editor state ([issue #193](https://github.com/Azganoth/leafdown/issues/193)).
- Preserve bare GFM URL literals and angle-bracket autolinks as authored. A bare literal falls back to angle brackets only when neighbours would hide or extend its target. Decide against the spelling the file will write, including escaped neighbours and enclosing delimiters; a `>` or trimmed `;` beside a literal may leave the bare form safe ([issues #240](https://github.com/Azganoth/leafdown/issues/240), [#300](https://github.com/Azganoth/leafdown/issues/300), [#332](https://github.com/Azganoth/leafdown/issues/332), [#334](https://github.com/Azganoth/leafdown/issues/334), and [#336](https://github.com/Azganoth/leafdown/issues/336)).
- Neither autolink form has a durable literal state: the GFM transform recognizes already-decoded text, so escaping a URL or email marker does not prevent recognition on reload. Do not emit an ineffective escape; inline code is the durable literal form ([issue #241](https://github.com/Azganoth/leafdown/issues/241)).
- Preserve the source of character references in text, destinations, and titles while it still decodes to the stored value. Adjacent references retain independent forms; repeated equal marks may merge into one text node and must be verified as whole repetitions. An invalidated reference falls back to its decoded character ([issues #262](https://github.com/Azganoth/leafdown/issues/262), [#305](https://github.com/Azganoth/leafdown/issues/305), and [#435](https://github.com/Azganoth/leafdown/issues/435)).
- Project preserved references as source. Convert a newly typed valid reference on its terminating `;`, then let projection handle further edits and undo. Document-state conversion on caret leave would also convert source a file deliberately escaped ([issues #298](https://github.com/Azganoth/leafdown/issues/298) and [#299](https://github.com/Azganoth/leafdown/issues/299)).
- Preserve ATX or setext heading form, ATX opening spacing and closing run, and setext underline length. A created heading defaults to an unclosed ATX heading with one space; a setext form falls back where its level or surrounding block structure makes it unreadable ([issue #316](https://github.com/Azganoth/leafdown/issues/316)).
- Preserve a thematic break's run and internal spacing, but fall back to `***` if it would become a setext underline or merge with a list marker, or to `___` beside a `*` bullet. Created breaks inherit the run the document's breaks agree on, and use `***` where they disagree or there are none ([issue #319](https://github.com/Azganoth/leafdown/issues/319), [issue #795](https://github.com/Azganoth/leafdown/issues/795)).
- Preserve a hard break's authored spaces or backslash where the line still reads as a break. Fall back to a backslash if a spaces run would end a blank line or absorb adjacent whitespace. A soft break carries no hard-break run ([issue #388](https://github.com/Azganoth/leafdown/issues/388)).
- Preserve indented versus fenced code, fence character and surplus length, spacing before an info string and before the metadata after its language, safe root indentation, and whether a fence was left open at its container's end. Use a closed backtick fence for newly created or invalidated forms. Indented code cannot carry an info string or begin or end with a blank line; a fence must outrun runs in its content. Do not infer a fence's own indentation from a column inside a container, where the container prefix cannot be separated reliably ([issues #320](https://github.com/Azganoth/leafdown/issues/320) and [#321](https://github.com/Azganoth/leafdown/issues/321)).
- Preserve a table's optional outer pipes when its rows can still be parsed in that form. Created tables use outer pipes; a missing pipe falls back when an edge blank cell would shift columns or a delimiter could open a list ([issue #349](https://github.com/Azganoth/leafdown/issues/349)).
- Normalize an authored single-tilde strikethrough delimiter to the preset's double tilde. Both read alike in GFM, and the mark has no delimiter attribute.
- Override the preset's strikethrough input rule so it waits for a closing run and does not include marker characters in its content ([issue #233](https://github.com/Azganoth/leafdown/issues/233)). Keep its word, colon, and slash guard. It leaves some parseable typed runs literal, because removing the guard would silently pair incomplete runs incorrectly ([issue #282](https://github.com/Azganoth/leafdown/issues/282)).
- Pair `*` and `_` runs the preset declines when their delimiter lengths or spellings differ, using as many markers as the shorter run supplies. Defer a pair whose closing run may still grow until the caret leaves it; refuse a run that could equally open an unfinished construct. Do not extend this pass to tilde runs ([issue #232](https://github.com/Azganoth/leafdown/issues/232)).
- A pending pair remains literal when saved. Moving the caret may complete it without another edit, so two saves can have different spelling while each still retains its document content and reloads correctly. Projection differs because it stands in for an existing object and must finalize before serialization.
- Write a literal delimiter run flush against a compatible mark without redundant backslashes only when the merged run provably reopens as the same document. Keep escapes for ambiguous multiple-of-three runs, competing delimiters in surrounding text, and tilde runs ([issues #353](https://github.com/Azganoth/leafdown/issues/353) and [#372](https://github.com/Azganoth/leafdown/issues/372)).

### Do not use Crepe

**Decision:** Build a custom Leafdown React editor UI directly on top of Milkdown Kit instead of using Crepe.

**Rationale:** Leafdown requires specific document styling, a custom context popup, caret-based marker logic, and custom file navigation.

**Consequences:**

- Milkdown acts as the editor foundation.
- Leafdown owns the surrounding application shell and workflows.
- Prebuilt Crepe UI styling is excluded.
- Dependencies that introduce Crepe transitively are avoided.

### Use temporary source projection

**Decision:** Use temporary source projection for supported Markdown objects: expose the active object's Markdown as editable document text, then rehydrate valid source as canonical Milkdown content or preserve invalid source as literal text.

**Rationale:** Temporary projection lets marker characters occupy ordinary ProseMirror text positions without replacing Milkdown. Decorations and widgets cannot make synthetic markers natively editable without recreating selection, deletion, clipboard, IME, and keyboard behavior. A permanent Markdown-token schema would conflict with Milkdown's CommonMark/GFM model, parser, serializer, clipboard behavior, and node and mark assumptions. The approach was selected in [issue #44](https://github.com/Azganoth/leafdown/issues/44) and [pull request #46](https://github.com/Azganoth/leafdown/pull/46), then generalized through [issue #63](https://github.com/Azganoth/leafdown/issues/63) and [pull request #64](https://github.com/Azganoth/leafdown/pull/64).

**Consequences:**

- Milkdown's canonical model remains the default; projected source is transient and never becomes saved semantic content.
- Active marker characters are ordinary unmarked document text rather than widget content. A widget may stand beside them to show what the source names, such as the character a projected reference renders, because that is read rather than edited and holds no position the source spells. Such a widget reads as the content it stands for while the source beside it keeps the marker styling, which is the same division the projection already draws.
- A clean session restores its original target exactly. Projection entry and exit are housekeeping, while user edits remain ordinary editor changes managed through an explicit projection-session history bridge.
- Projection finalizes before serialization. Valid source rehydrates semantic content; invalid source becomes the literal text it spells, so no projected character is lost except a backslash that escapes the character after it, which the file writes back.
- Marker presentation remains separate from projection lifecycle.
- Search highlights its current match rather than selecting it while the search surface is open, because a selection inside a projectable object opens its source and would reshape the text being searched with every step. Closing the surface hands the match to the selection.
- Architecture owns projection lifecycle and adapter boundaries; Specification owns supported objects and observable editing behavior.

### Offer the escape gesture only where the conversion exists

**Decision:** A caret reaching text the file keeps literal by escaping projects that escape only where deleting it converts the run to an object the editor can commit. Today that is one inline link, image, or citation group; every other escaped form shows nothing.

**Rationale:** Deleting an escape has to change something. An escape with no conversion behind it would be spelled as one deletion whose first half is silent and whose backslash returns on the next save, which is the defect [issue #245](https://github.com/Azganoth/leafdown/issues/245) blocked the gesture on rather than a smaller version of the feature. Restricting targets to plain text also keeps the gesture clear of contexts where escaping is not yet precise, so a projection never shows an escape the file will not write.

**Consequences:**

- Escaped emphasis, strikethrough, inline code, heading markers, and list markers are kept literal without a reversal gesture until a conversion exists for them.
- An escape flush against a live object, such as the `!` in `\![alt](x.png)`, is not a target, because it sits in no convertible run. Adapter precedence at that boundary is settled by scope rather than by ordering.
- Neither autolink form has a literal state, so neither has an escape to project.
- The projected source is the serializer's own output for the run, so the gesture stays honest without a second placement rule to keep in step with it.

### Carry a reference link rather than resolve it away

**Decision:** A reference link, a reference image, and their definitions are document content. The Milkdown preset's remark plugin that inlines every reference and deletes the definitions is removed, and the schema gains the nodes to hold what it used to discard: the form each reference was written in and the label it named travel on the link mark and the image node, and a definition initially survived as an atomic block that rendered the permanent source it would be written with. A reference projects that source, and a reference written as text in the current session stays text until the file is read back. The atomic definition presentation was superseded by [Edit a reference definition through synchronized fields](#edit-a-reference-definition-through-synchronized-fields). Decided in [issue #260](https://github.com/Azganoth/leafdown/issues/260) and superseded in part by [issue #421](https://github.com/Azganoth/leafdown/issues/421).

**Rationale:** A document that names one destination once and points four references at it came back with four copies of the destination and no definition. The destination survived, so nothing was unreachable, but the file grew a copy per reference and lost the one place an author had to edit to move them all. No serializer override reaches this: the references and the definitions are gone before the editor's document exists, so the fix is where they are discarded. A definition is a leaf that holds no content an author types into, so the choice was between a block that renders its permanent source and a block whose source is edited in place. References resolve when the file is read, so an editable definition would leave every reference pointing at a destination the file no longer names until the document was reopened, which is a worse failure than needing to delete a line and write a new one.

**Consequences:**

- The reference forms round-trip byte-identically, including a definition's title marker, which is the form [issue #261](https://github.com/Azganoth/leafdown/issues/261) settled for a link and an image and could not settle for a definition while no definition survived.
- A reference whose label matches no definition is not a reference. It is the literal text it spells, which is what it already was and what a Markdown reader shows.
- Each reference and each definition keeps its label as the file spelled it: its casing, its spacing, and its escapes. References still resolve against one definition however they are cased and spaced, but CommonMark matches on the label as spelled, so a backslash in a label is part of what the label names rather than the form the backslash consequence of [Preserve the form a file was written in](#preserve-the-form-a-file-was-written-in) normalizes: `[r|s]` and `[r\|s]` are two labels matching two definitions, and a table cell can spell only the second. Leafdown writes the label itself, because `mdast-util-to-markdown` writes it decoded and outside the constructs that escape a cell's `|`. A shortcut or collapsed reference whose plain text is written with fewer escapes than its label is written with the label as its text, which reads back as the same text and keeps the form. A label spelled with a bare `|` that reaches a table cell is written with the escape, which keeps the row and gives up the match, since its definition spells the pipe bare. Settled in [issue #454](https://github.com/Azganoth/leafdown/issues/454).
- Projected source is parsed on its own, so the definitions the document holds are appended to it, on the technique the footnote reference adapter already uses for the definitions it fabricates. They cannot be fabricated here: whether a bracket run is a link is exactly what a definition decides, so inventing one would turn literal text into a link.
- The literal-commit path is deliberately given no definitions, so text typed this session that spells a reference stays literal. A definition an author has not looked at should not capture a bracket run they were still writing, and the file keeps that run literal either way.
- A definition's destination form and the blank lines between adjacent definitions are the block classes [issue #251](https://github.com/Azganoth/leafdown/issues/251) settles generally, which a definition became subject to for the first time by surviving to be written at all. Both are preserved, in [issue #325](https://github.com/Azganoth/leafdown/issues/325) and [issue #324](https://github.com/Azganoth/leafdown/issues/324), so an angle-bracket destination and two definitions written on consecutive lines are written back as they were.

### Carry an image description as the source it was written with

**Decision:** An image description holds inline content, and the image node carries it as the source it was written with rather than as content the document holds. The node keeps the alt text the parser derived, which is what the image is named by, and carries the description's source beside it wherever that source says more than the text: emphasis, strong, inline code, strikethrough, a link, or a nested image. The description reaches the file as it stands, and the raw image Markdown a focused image exposes is that same source. Decided in [issue #259](https://github.com/Azganoth/leafdown/issues/259).

**Rationale:** The parser keeps only the text a description spells, so everything else in it was gone from the document on open and gone from the file after one save, with the destination of a nested image unrecoverable. Holding the description as document content would mean giving the image node inline children, which nothing delivers: the mdast image node carries no children to build them from, and the node view's whole surface is a raw Markdown input, so a description rich in the schema would still be edited as text. Carrying the source keeps what the author wrote and leaves the editing surface the one the image already had.

**Consequences:**

- Formatting and a nested image inside a description round-trip byte-identically, and the rendered image is still named by the text the description spells, which is the alt text an `img` element carries.
- A nested image is not a second image the editor renders, resolves, or blocks. It is source text on the image that holds it.
- A description spelling only escapes carries no source of its own, because the file escapes the alt text wherever it needs one. A description spelling a character reference is carried, decided in [issue #435](https://github.com/Azganoth/leafdown/issues/435): the alt text holds the character the reference names, and the mark that records a reference in text cannot reach alt text, which holds no marks.
- Editing the description in the raw image Markdown replaces it with the text typed there, which the file escapes, because reading its markers back as inline content is the parse that input does not run. A character reference is not a marker, so the input reads one as the character it names, as the parser reads the alt text, and shows an ampersand in the alt text that would open one escaped. An edited description therefore degrades a reference to its character rather than to its literal source. Editing the destination or the title leaves the description as written, and a copy through the DOM, which carries no authored attributes, falls back to the text as an edited description does.
- A description whose brackets a code span interrupts is left to its text. The source is read against the destination or the reference label the node holds, and a reading those refuse is declined rather than guessed.

### Rename a footnote definition's references with its label

**Decision:** A footnote definition's label is document content rather than an attribute the editor only renders. The definition's first child holds the label as text, `[^` and `]:` are drawn around that node as generated content, and committing a label edit renames the definition and every reference that named it in one change. An empty label, a label holding a bracket or a line ending, and a label another definition already answers to do not commit. The reverse direction is unchanged: editing a reference label renames nothing. Decided in [issue #407](https://github.com/Azganoth/leafdown/issues/407).

**Rationale:** [Carry a reference link rather than resolve it away](#carry-a-reference-link-rather-than-resolve-it-away) refused an editable definition because it would leave every reference pointing at a destination the file no longer names until the document was reopened. A footnote label is the same resolution key, so this issue had to answer that objection rather than inherit it. Renaming both sides together is the answer: the key moves atomically and nothing is left stale, which is what the earlier decision could not get from a definition whose references it did not also own. The definition is the one place an author edits to move them all, which is the property that decision was protecting. Refusing the edit where references exist would withhold the feature exactly where a rename is wanted, and orphaning them is the rejected failure itself. This decision initially left link and image reference definitions outside the mechanism on the distinction that a footnote definition already contains prose; [Edit a reference definition through synchronized fields](#edit-a-reference-definition-through-synchronized-fields) superseded that exclusion for the three fields a reference definition does hold.

**Consequences:**

- Footnote definitions move from the permanent-syntax-marker list to the editable-raw-syntax list in the Specification, and the presentation no longer depends on the caret.
- The marker runs are generated content rather than a decoration or a widget, so they hold no document position at all. A caret aimed at one resolves inside the definition, which is what [issue #197](https://github.com/Azganoth/leafdown/issues/197) fixed, and it now holds by construction rather than by a placement rule.
- [Use temporary source projection](#use-temporary-source-projection) is not the mechanism. Its guarantees are that projected source is transient, that a clean session restores its original target exactly, and that projection finalizes before serialization; an always-open presentation on every definition in the document is none of those, and the engine holds one session where this needs one per definition. The label is schema content instead, so selection, deletion, clipboard, and IME are ProseMirror's rather than recreated.
- The committed label stays on the definition and the label node holds what is being typed, so the rename is derived from the two disagreeing rather than tracked as a session. A caret leaving, `Undo` restoring the earlier text, and `Redo` restoring it again are answered identically, and the rename is never stored to be reversed. It stays out of history for the same reason: capturing it would put a redundant step behind every `Undo` of the typing that caused it.
- `Undo` returns the caret to the label along with the text, which reopens the edit, so a reversed rename settles on the next caret leave. Writing the file commits first, on the seam projection already finalizes at, so a file is never written with a label its references disagree with.
- A label is valid when `[^` and `]:` can be written around it and read back unchanged, which covers empty, whitespace-only, and bracket- or newline-bearing labels without a rule for each.
- `joinTextblocksAround` reads `isolating` only on nodes it descends through to reach a textblock, so the label needs an explicit guard against a backspace arriving from the body; a forward delete is already refused by `findCutAfter`.

### Edit a reference definition through synchronized fields

**Decision:** A link or image reference definition holds its label, destination, and optional title as three editable document-text fields. The brackets, colon, destination delimiters, title delimiters, and authored separators around them are generated chrome with no document position. Chrome follows the text while it is being typed. A committed label edit renames every reference that resolved to the definition, and a committed destination or title edit updates the resolved destination and title those references carry. While the caret is in a definition with no title, the empty title field appears through a quoted `title (optional)` ghost marker with the caret immediately after its opening quote; typing there creates the title and deleting its content removes it again. Decided in [issue #421](https://github.com/Azganoth/leafdown/issues/421).

**Rationale:** The atomic block chosen in [Carry a reference link rather than resolve it away](#carry-a-reference-link-rather-than-resolve-it-away) protected references from becoming stale but made the definition—the one source location meant to move all of them—the only place that could not be edited. The footnote-label mechanism established how a field can be ordinary ProseMirror text while its committed value remains on the parent and how a commit can move both sides together without a separate editing session. Applying that model to all three reference-definition fields answers the stale-reference objection directly. Making references dynamically consult definitions while rendering would remove the copied-value model across projection, activation, and image handling; commit-time synchronization keeps those existing boundaries and is the smaller change.

**Consequences:**

- The presentation is permanent rather than a source-projection session. Selection, clipboard, composition input, and history remain ProseMirror behavior over real text; generated chrome cannot receive the caret.
- A destination that begins needing angle brackets gains them while it is typed. A parenthesized title that begins needing another marker moves to a quote while it is typed. Authored separators, including the line endings that make a definition span two or three lines, remain chrome and round-trip unchanged.
- An absent title has a reachable position while the caret is in its definition. The ghost uses the authored title separator, so it stands as far from the destination as a filled title. Its opening quote stands before the empty field and its remaining hint stands after it, so right arrow from the destination and a click on the ghost marker place the caret between the quote and the hint text. The default quoted marker becomes real when text is typed and returns when all title text is deleted.
- A field commits when the caret leaves it and before serialization. The parent retains the committed values and authored form, so `Undo` and `Redo` can restore field text and let the same derived commit settle it again without recording a second history step.
- CommonMark-normalized label collisions and labels the definition syntax cannot write do not commit. The previous label is restored. An empty destination is writable as `<>`, and an empty title means no title.
- Only the first definition answering to a normalized label owns its references, matching CommonMark resolution. Editing a later duplicate changes that definition without redirecting references that resolve to the first.

### Use hierarchical local gutters for block selection

**Decision:** Every eligible block exposes a local gutter at its own logical start. From content outward it carries an inner selection handle, a middle insertion slot, and an outer passive source-marker slot. A Leafdown-owned selection represents an exact contiguous range in the selectable-block traversal, including endpoints under different structural parents. Complete list items own nested content, deeper list items remain selectable, blockquotes expose their container and eligible children, and tables remain atomic while native cell selection keeps precedence. The root document continues to reserve the physical gutter inside its own width; nested gutters follow existing list and quote indentation. The selection is painted with node decorations and the existing context popup anchors to the selected blocks' rendered bounds. Decided in [issue #477](https://github.com/Azganoth/leafdown/issues/477), validated in [issue #483](https://github.com/Azganoth/leafdown/issues/483), with selection implemented in [issue #478](https://github.com/Azganoth/leafdown/issues/478) and insertion in [issue #480](https://github.com/Azganoth/leafdown/issues/480).

**Rationale:** A root-only gutter makes a long list or blockquote look like one coarse target even when the author is acting on one nested item. A text selection cannot carry a structural range cleanly, and a one-node `NodeSelection` cannot represent a multi-block range. ProseMirror's custom-selection extension point can retain exact directional block endpoints while its ordinary open slices keep cross-parent copy, replacement, mapping, and history structurally valid without adding document content. Aligning each gutter to the block's rendered start lets indentation disambiguate structural depth, while retaining the reserved root width prevents the control from moving document text at narrow widths. Reusing one selection-aware popup keeps command ownership and focus behavior in the surface that already acts on selections.

**Consequences:**

- No block-selection state, gutter control, or selection decoration reaches serialized Markdown.
- The selection stores exact directional block boundaries, returns ProseMirror's open structural slice between them, and maps its bookmark through document changes and source-projection finalization.
- Extending across separate list wrappers does not promote an endpoint or absorb an adjacent list item. If a selected owning block contains selectable descendants, only the owner is painted so the presentation does not duplicate one structural selection.
- Block handles are pointer controls with no per-block tab stop. Selection changes are announced while the editor retains focus; keyboard entry and navigation consume the same selection model in their own focused interaction layer.
- One insertion button follows the pointer within the local gutter. Horizontal position chooses an eligible depth; vertical position chooses a valid sibling boundary. The insertion indicator is presentation only, and the menu commits one block at that boundary. Handle dragging suppresses the popup and moves the selected range among valid siblings through the same boundary rules as keyboard and popup movement; it does not reparent blocks across depths.
- The context popup has one selection-aware anchor and filters inline-only actions for structural selection instead of introducing a second handle menu.
- Gutters exist only for blocks in the document view, and only selected blocks carry a decoration, so the layout reads and DOM writes the gutters make on an edit, scroll, or selection change do not grow with the document. Block positions are not written into the document's DOM; finding a block's gutter starts from the gutter, which carries the position. Measured in [issue #670](https://github.com/Azganoth/leafdown/issues/670).

### Fold heading sections as editor view state

**Decision:** A heading's section is the run of following siblings in its own parent up to the next heading of the same or a higher level. Folding hides that section with node decorations; the heading marker in the outer gutter slot becomes the fold control by gaining a chevron, and a folded heading keeps its marker showing and gains a trailing unfold indicator. The outline lists folded headings and unfolds around a chosen one but carries no fold control, so it stays a navigation surface. Fold state lives in an editor plugin for the open document only. Anything that places the caret or selection inside a folded section unfolds it, while a selection that only spans one leaves it folded. Decided in [issue #518](https://github.com/Azganoth/leafdown/issues/518).

**Rationale:** Making the existing marker the control adds no gutter slot and keeps the #477 lanes, and the marker already belongs to the heading's pointer area, so a press beside the heading can only have landed on it. Keeping folds out of the document, history, and file means Save, Copy, and Undo need no fold awareness and the Markdown never carries a marker other tools would not read. Revealing on any caret placement, rather than steering each edit around hidden blocks, keeps the caret visible through navigation, search, and edits such as `Enter` at a folded heading's end or a join into hidden content, with one rule instead of per-command handling.

**Consequences:**

- The marker remains generated content rather than a focusable button; keyboard access is the `Fold or unfold section` command.
- A heading inside a list item or blockquote has a marker that reaches into its container's insertion slot, so the insertion button stays hidden while the pointer is over a fold marker.
- A fold is tracked by its heading's content start, which survives a level change and is deleted with the heading, so a fold whose heading is deleted, moved, or converted ends instead of passing to a neighbour.
- Folds reset on reopen and on reload after an outside change, since the editor is rebuilt; outline levels and folds stay independent.

### Segment sentences with the platform's Unicode rules

**Decision:** Sentence selection and deletion take their boundaries from `Intl.Segmenter` with sentence granularity, created without a locale as document statistics' word segmentation is. They read one run of a textblock at a time: text joined across marks and soft wraps, ended by the textblock's edges, hard breaks, inline atoms, and an active source projection's edges. `Select sentence` and `Delete sentence` act on the whole sentences around the caret or selection rather than extending from the caret in a direction. They ship without default shortcuts. Decided in [issue #619](https://github.com/Azganoth/leafdown/issues/619).

**Rationale:** Unicode segmentation already handles non-Latin terminators, closing quotes and brackets, combining characters, and astral characters, which a period matcher or an abbreviation list would have to reimplement and would still get wrong in some language. Its answers for ambiguous punctuation, such as a title abbreviation ending a sentence, are recorded in tests rather than corrected, because a correction would be a linguistic claim the editor cannot back for every script. Extending a selection one sentence at a time is a repeated keystroke, which a menu or palette command cannot offer, so without shortcuts directional commands would add little; one command on the whole sentence matches `Select word`. Leafdown has no established sentence bindings, and the word, line, paragraph, and structural-selection shortcuts it has keep their keys rather than giving one up to sentences.

**Consequences:**

- Boundaries can differ between runtimes whose Unicode data differs; tests pin the cases Leafdown relies on.
- A soft wrap reads as a space, since Unicode would otherwise take a line ending for a paragraph separator, and every offset stays in place.
- Inside source projection the delimiters are text, so a closing `**` after a terminator can form its own segment.

## Technical Decisions

### Use Tauri

**Decision:** Use Tauri for the desktop shell, native dialogs, filesystem access, and packaging.

**Rationale:** Leafdown is a desktop-first application requiring direct local file and directory access.

**Consequences:**

- Native file workflows are handled via Tauri/Rust APIs.
- Desktop packaging is integrated into the primary build pipeline.

### Use React, TypeScript, and Vite

**Decision:** Use React with TypeScript and Vite for the frontend.

**Rationale:** Requires a modern desktop UI shell with strong typing, fast hot-reloading, and Tauri compatibility.

**Consequences:**

- User interface layout is built as React components.
- TypeScript defines frontend types and integration contracts.
- Vite handles frontend development builds and compilation.

### Use a custom titlebar and menu shell

**Decision:** Leafdown uses its own titlebar and menu shell.

**Rationale:** The titlebar and menus should blend with Leafdown's aesthetic and command architecture rather than default OS frames.

**Consequences:**

- Window decorations are implemented as custom UI components.
- Menu commands are executed according to the application command model.
- The window controls behave as non-client area: they stay out of the tab sequence like native Win32 caption buttons, remain labeled in the accessibility tree, and leave `Alt+Space` as the keyboard path to minimize, maximize, and close.

### Gate on defect classes automation can reach

**Decision:** A gate is adopted when it catches a defect class this project produces, and rejected when it mainly produces work. Coverage floors ratchet below the measured numbers rather than setting targets.

**Rationale:** None of the substantive `fix:` commits would have been caught by the linter or the type checker. They were boundary-semantics defects: a capability scope that denied every path, clipboard formats, Windows path grammar, persisted state trusted at its type. Tests are the gate that protects this codebase.

**Consequences:**

- The `correctness` and `suspicious` categories carry the lint rules. A rule whose reports hold is satisfied by changing the code, and a rule that is right about most of its reports keeps its place with the few it is wrong about suppressed where they sit; turning one off is reserved for a rule whose reports do not hold anywhere in the repository. `no-unsafe-type-assertion` reports the boundary narrowing the ProseMirror, Tauri, and persisted-state contracts are built on; `consistent-return` would be satisfied by a `default` clause, which is the thing that stops a new union member from failing the build; `react-in-jsx-scope` is obsolete under the JSX transform the build selects. Categories past those two stay off, which is what keeps `eqeqeq` and rules like it, which argue with idioms that are correct here, from arriving at all.
- A green `cargo audit` is not evidence that dependencies are maintained. It gates on vulnerability advisories only, and the unmaintained and unsound warnings it also reports are largely GTK3 crates that never reach the Windows bundle.
- Actions are pinned by major tag rather than commit SHA.
- A full `tauri build` stays off the pull request path, and manifest version consistency is a release checklist line rather than a script.
- The pre-commit hook formats but does not apply lint fixes, so a commit cannot differ from the diff its author read.
- The pre-push hook runs the whole-program type check and lint, which reach the class the staged pre-commit pass cannot see: an edit that breaks a file it did not stage. Rust checks stay off it, because clippy costs minutes on a cold cache.
- Rust import grouping is a convention rather than a check. The rustfmt options that would enforce it are nightly-only, and stable rustfmt warns, ignores them, and exits 0, so configuring them without a second toolchain would leave a passing check that enforces nothing.
- Behavior that needs a real `AppHandle` is verified at runtime rather than against `tauri::test::mock_app`. The mock runtime cannot load on Windows without an application manifest cargo does not give test binaries, and it never dispatches custom protocols, so the asset protocol boundary stays unreachable either way; [issue #116](https://github.com/Azganoth/leafdown/issues/116) records the setup should a second such command make it worth revisiting.

### Replace saved files through a staged rename

**Decision:** Saves write the contents to a staging file beside the target, sync it, and rename it over the target. Symlinked targets are resolved first so the write goes through to the link target. Windows attributes and ACLs are not copied onto the staging file.

**Rationale:** The Markdown file on disk is authoritative. A truncating write leaves that file incomplete until the write finishes. Writing through a symlink preserves the link and updates its target. Carrying the target's attributes and ACLs across would need `ReplaceFileW`, which is Windows-only and outside `std`.

**Consequences:**

- The guarantee is atomic replacement, not crash-proof persistence: the rename's durability rests on filesystem metadata journaling.
- A save replaces the file rather than rewriting it, so non-inherited ACLs, the hidden attribute, alternate data streams, and hardlink identity do not survive it.
- Replacing a file requires delete access to the target, so a process holding the document open without delete sharing blocks a save that a truncating write would have completed.
- Each replacement requires syncing its contents. A [paired save](./architecture.md#publication-and-recovery) also persists a local journal. Atomicity applies to each rename individually.

### Keep bounded local revisions of saved Markdown

**Decision:** Keep independent raw-byte revisions in app-local data. Capture the original file before its first overwrite and record changed successful Saves. File identity and an app-assigned document ID carry history through Leafdown renames. Save as begins a separate lineage. An observed external move or replacement detaches the earlier history. Accepted in [issue #545](https://github.com/Azganoth/leafdown/issues/545) and implemented with conservative detachment in [issue #593](https://github.com/Azganoth/leafdown/issues/593).

**Rationale:** Saved source bytes retain authored encodings and line endings. Independent snapshots keep older entries recoverable when a single revision is damaged. App-local storage keeps opened folders free of history sidecars, and a file's identity prevents a different file at a reused path from seeing its earlier history.

**Consequences:**

- History can retain document paths and text removed from Markdown files. It stays local, expires under age, count, and byte limits, and can be cleared in Preferences.
- Markdown Save takes precedence when history is unavailable. Snapshot writes happen after the Markdown replacement. The small pending record for an existing lineage is written only after the Markdown staging write has synced and available space has been checked.

### Own persisted state contracts instead of a schema library

**Decision:** Persisted state is validated by a Leafdown-owned contract layer rather than Zod, Valibot, or a comparable library. A contract reports one of three outcomes for a value — valid, repaired, or invalid — and a store declares its persisted shape as a map of contracts that the `{ changed, state }` sanitizer is derived from.

**Rationale:** Schema libraries model parsing: input to output, success or failure. Persisted state needs repair with provenance, because the sanitizer has to distinguish a value it accepted from one it rewrote in order to know the file on disk is stale. Rebuilding that third outcome on top of a two-outcome parse fails in both available directions. Zod and Valibot clone arrays and objects, so change detection by identity fires on every valid load and would rewrite both preference files at every launch; detecting a rewrite through parse issues instead misses transforms entirely, so a bounded list truncated during load reports no change and the file is never repaired. Using a schema purely as a predicate avoids both faults and reduces to the predicate table it was meant to replace. Neither library's headline advantage reaches this project: bundle size is immaterial to a WebView loading from local disk, and the ecosystem is unused without a form library or a network boundary.

**Consequences:**

- Persisted state declares a contract shape, and `satisfies Record<keyof State, unknown>` makes an undeclared field a build error rather than a silently unvalidated one.
- A store's persisted key list and its sanitizer are derived from that one shape, so a field cannot be validated without also being persisted.
- A contract returns the value it was given when it accepts one, so an unchanged load neither copies state nor triggers a file rewrite.
- Nested persisted objects salvage field by field, so one corrupt sub-field costs only itself. Whether that is right for a given setting is a per-call-site choice, and an all-or-nothing variant is added when a setting needs one.
- Nested persisted state additionally needs a deep merge against store defaults before it can be used, because the persistence plugin applies loaded state through Zustand's shallow merge, which reaches only the top level.
- The layer covers persisted state only. Tauri command results stay validated at the Rust boundary.
- Extending validation is a local change with no dependency surface, and its type-checking cost stays proportional to the shapes actually declared.
- The salvage and repair behavior is Leafdown's to maintain and test.

### Expose the article navigator as a flattened tree

**Decision:** The article navigator is an ARIA `tree`, flattened rather than nested: the scrolling list carries `role="tree"`, every row is a `treeitem` child of it, one row at a time holds the tab stop, and depth travels on `aria-level` with `role="group"` omitted. The tree carries `aria-multiselectable="true"`. Selection, keyboard focus and the open document are independent.

**Rationale:** Hierarchy has to be announced, not just indented, and a flat list of buttons has nowhere to put nesting, position, or expanded state. The nested `role="group"` markup the pattern usually shows cannot be produced here, because virtualization keeps only a window of rows in the DOM and a group wrapper would have to enclose children that do not exist; `aria-level` carries the same relationship without the DOM nesting. Keeping selection separate lets users target several files while preserving the open document and its caret. The tab stop roves across rows rather than resting on the container with `aria-activedescendant`: the active descendant still has to be a rendered row, so that model does not avoid keeping the focused row alive, and it gives up the native focus ring the rows already carry.

**Consequences:**

- `aria-setsize` and `aria-posinset` are scoped to siblings under the same parent and computed in the row model, because a flat row index answers a different question and the DOM holds only a window of rows.
- Every selectable `treeitem` carries `aria-selected`, including directories and unsupported files. Selection uses the full visible row model so it survives scrolling.
- `aria-current="page"` identifies the open article. Its `data-active` marker stays visible when the selection changes.
- Moving focus alone preserves the selection and the open document.
- Rows are `treeitem`s rather than buttons, so their keyboard behavior is the tree's to implement rather than something the platform supplies.
- The row holding the tab stop has to stay rendered even when it scrolls out of the virtualized window. Unmounting it drops focus to the document body and leaves the navigator with no tab stop at all, which would take the scroll region out of the tab sequence.

### Build UI primitives on Base UI

**Decision:** The primitives in `src/components/ui/` are built on `@base-ui/react`, and the project is managed through the shadcn CLI with `components.json`. Toast notifications use Base UI Toast rather than a separate toast dependency. The wrappers remain hand-owned; the CLI is not used to regenerate them.

**Rationale:** Radix remains maintained and unblocking, so the move is elective rather than forced. It follows the base library shadcn made the default for new projects, and it ends Leafdown's reliance on Radix positioning internals: the editor context popup drove its repositioning transition off `[data-radix-popper-content-wrapper]`, an undocumented wrapper element, from a component, a stylesheet, and a test at once. Base UI positions through an element the application owns. Keeping a separate toast dependency alongside it would leave two interaction vocabularies in the same layer.

**Consequences:**

- The CLI writes kebab-case files into `src/components/ui/`, which is why component file names follow that convention rather than React's `PascalCase`.
- Base UI Toast supplies no default styling and no fixed set of toast types, so toast presentation, types, and announcement behavior are Leafdown's to own.
- Where a Base UI default disagrees with behavior Leafdown already had, the wrapper carries the override, so consult the wrapper rather than Base UI's documentation for what a primitive does here.

### Load approved remote images through a backend fetch

**Decision:** An approved remote image is fetched by the Rust backend and presented through a `blob:` object URL, so the WebView never contacts the remote host. The fetch uses `reqwest` with `native-tls`, no proxy, cookies, automatic decompression, or `Referer`, and a DNS resolver that returns only public addresses; IP literals, which bypass the resolver, are checked separately, and every redirect hop is re-validated. The only CSP change is `blob:` in `img-src`. Decided in [issue #514](https://github.com/Azganoth/leafdown/issues/514).

**Rationale:** Tauri's CSP is static, so letting the WebView load an approved image would mean `img-src https:` for the whole app, and every image-bearing path, CSS `url()` included, would reach the network with the CSP no longer a backstop. The WebView also gives the app no hook for redirects to private addresses, size limits, type checks, or its own HTTP cache, and it sends a referrer and client hints. A temporary file served through the asset protocol writes remote content to disk and needs cleanup across crashes; a custom URI scheme adds backend state and a release lifecycle; a `data:` URL is broader than `blob:`. `native-tls` uses the operating system's trust store and TLS stack and costs the least binary size of the TLS backends measured.

**Consequences:**

- Filtering at resolution means the connector dials only addresses already judged public, with no window for DNS rebinding between a check and the connection.
- A proxy would resolve names outside that filter, so networks that require a proxy cannot load remote images.
- A `blob:` URL shares the app's origin, so remote SVG is refused. Supporting it needs a separate-origin presentation such as a custom URI scheme.
- Images are decoded only by the WebView renderer, never in the Rust process.
- On Linux, `native-tls` links the system OpenSSL.

## Platform Decisions

### Windows first, cross-platform aware

**Decision:** Initial polish targets Windows while avoiding unnecessary Windows-only assumptions.

**Rationale:** Windows is the initial target OS; code should remain cross-platform compatible.

**Consequences:**

- Windows UX is optimized first.
- Operating system differences (shortcuts, paths, line endings) are handled explicitly.

### Desktop first, with browser and mobile access

**Decision:** Ship the optional Rust document server inside Leafdown Desktop. The desktop release bundles a browser build of the same React and Milkdown frontend. The server hosts that build and the connected-folder API for browsers and the installable mobile web app.

**Rationale:** Embedding the server gives the owner one installation and update path, lets all clients share the desktop's file operations, and avoids operating a Leafdown cloud. Live access depends on the host computer staying awake and connected. A standalone server could run independently on a dedicated machine but adds a second installation and configuration path. Defer that option until there is demand for headless hosting.

A browser directory picker depends on browser support and permission renewal and reaches only files on the granting device. Browser-private storage suits a cache or draft. Direct third-party drive integrations would each need their own identity, revision, and permission mappings. They remain optional future providers. [Browser file access and permissions](https://developer.chrome.com/docs/capabilities/web-apis/file-system-access)

**Consequences:**

- The initial browser build proves opening, editing, and navigation without loading Tauri. Connected editing, durable offline saves, and the mobile layout follow in stages. Native phone packaging is a separate evaluation.
- Keep one authority per connected root. A local path, a browser grant, and a service connection are distinct even when their folder names match. Leafdown neither infers a mirror nor creates per-document IDs inside Markdown.
- Both MCP integrations use the same scoped file operations and conflict rules. A local assistant can work without a running editor or account. A remote assistant can work only through the service's authorized endpoint. [Cross-platform access architecture](./architecture.md#cross-platform-document-access)

### Offer managed private addresses by consent on Windows

**Decision:** Offer [Easy setup](./hosting.md#easy-setup) with Lancert DNS and Let’s Encrypt alongside owner-managed Manual setup. Keep hosting off by default. Local desktop editing stays free, offline and independent of either provider.

**Rationale:** A writer can use an ordinary phone browser without buying a domain, configuring DNS, installing a trusted root or opening a public port. In exchange the owner accepts [public DNS records and retained registration data](https://lancert.dev/privacy), public certificate logs, [service interruptions](https://lancert.dev/terms) and possible reconnection after a private address change. The DNS operator can influence which site supplies the editor. Keep Manual setup available for owners who need control over their name or cannot use these services.

**Consequences:** Require separate consent to publish the selected address and accept the terms before each registration. Keep keys on the PC. Registration, starting the listener, granting access and remembering a browser are separate decisions. Preserve the name and port through renewal. Never treat loss of connectivity as permission to replace or disable a name. Require a recovery warning before either action because disconnected devices can hold the only copy of a draft.

### Remember a personal browser by mutual consent

Keep approval temporary by default. When the browser asks and the owner names and approves it on Desktop, remember its public signing key for 30 days. Each return still requires a deliberately running host, trusted HTTPS and a new browser session. A fixed term limits access from a forgotten device. Using it never extends that term.

The installation is the Windows user’s local Leafdown signing key, kept in [Credential Manager](https://learn.microsoft.com/en-us/windows/win32/api/wincred/ns-wincred-credentialw) on that computer. The browser pins its public key at approval. Each side proves possession on return. This allows certificate rotation while preserving the original origin, hosting configuration, folder ID and permission ceiling. Losing either key requires new approval. Revocation removes the authorization on Desktop and ends its sessions. It cannot erase offline copies.

Trust the Windows user account, browser profile and code served by the verified origin. A [nonextractable Web Crypto key stored in IndexedDB](https://www.w3.org/TR/webcrypto/) limits key export. It provides no hardware or user-presence guarantee. Anyone using the unlocked profile or controlling the page can request signatures. A hostile replacement that can serve JavaScript at the trusted origin can also replace the verification code. Keep passphrase unlock separate and recover from a known-good offline copy if control of the name is uncertain.

## Distribution Decisions

### Keep Leafdown open source

**Decision:** Leafdown source code is public and distributed under an open-source license.

**Rationale:** The codebase remains public to support community inspection and contribution.

**Consequences:**

- The repository, source code, and license verify that Leafdown is open source.
- Public contribution workflows leverage the main repository.

### Use GPL-3.0-or-later license

**Decision:** Leafdown is licensed under GNU General Public License v3.0 or later (`GPL-3.0-or-later`).

**Rationale:** Ensures the codebase remains open source, requiring modified distributions to preserve equivalent rights.

**Consequences:**

- A `LICENSE` file is maintained in the repository root.
- Metadata and About dialogs reference `GPL-3.0-or-later`.
- Contributions are accepted under the project license.

### Register file associations without claiming the default

**Decision:** The Windows installers offer Leafdown for its Markdown extensions under Open with and Default apps and never make it the default application. They register through a Leafdown-owned NSIS hook and WiX fragment rather than Tauri's file association metadata.

**Rationale:** Tauri 2.11's NSIS and WiX templates write each extension's default value. That replaces the registration another application made there, and makes Leafdown the default wherever the user has not chosen one. The NSIS template also leaves the executable path unquoted in its open command, and on reinstall it overwrites its backup of the previous default with its own class, so uninstalling restores a class that no longer exists. Microsoft's file association guidance reserves the default for the user's choice.

**Consequences:**

- Making Leafdown the default is the user's step in Windows.
- The registration follows the extension registry through lists the build script generates, so a new built-in extension needs no installer edit.
- Moving to Tauri's metadata requires its templates to stop writing the extension default.

### Notify of newer releases without installing them

**Decision:** `Help > Check for updates` reads the public GitHub release list through the Rust backend, compares versions locally, and offers to open a newer release's page in the system browser. Leafdown does not download or install updates, and it does not check automatically. The running version chooses the channel: a pre-release build is offered the newest release of any kind, and a stable build only newer stable releases, by SemVer precedence. Decided in [issue #729](https://github.com/Azganoth/leafdown/issues/729).

**Rationale:** Only the latest release receives security fixes, so users need a way to learn one exists, and a manual check is the network use Local-first allows. Tauri's updater requires signed artifacts: every installed copy pins the public key, so a lost signing key strands existing installs and a leaked one ships code to every user, a custody burden a single maintainer takes on before any benefit. Its documented static manifest endpoint resolves only the newest stable release, and on Windows it exits the process to run the installer, skipping Leafdown's Quit sequence. GitHub's latest-release endpoint skips pre-releases as well, so the check reads the release list instead.

**Consequences:**

- The request reuses the remote image fetch's client: no proxy, cookies, or `Referer`, and only public addresses. A network that requires a proxy cannot check.
- The request carries no version; its user agent names Leafdown alone. Unauthenticated requests share GitHub's limit of 60 an hour per IP address, and reaching it reports a failed check.
- Users install an update with the installer they chose, and the installed release's What's new explains it.
- Adopting Tauri's updater later is additive and needs a signing key, a manifest the alpha channel can reach, and an install that runs only after Quit has finished.

### Free app with optional donation support

**Decision:** Core functionality is free, with optional donation/support.

**Rationale:** The distribution model must not introduce friction or lockouts in the main editing workflow.

**Consequences:**

- Donation options are located in passive surfaces (Settings, Help, or About).
- All core editing functionality is available without payment.
