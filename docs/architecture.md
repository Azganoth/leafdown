# Architecture

This document owns component boundaries, dependency direction, runtime responsibilities, and cross-boundary data flow. [Decisions](./decisions.md) records rationale, the [Specification](./specification.md) defines product behavior, and [Engineering Patterns](./patterns.md) defines implementation tactics.

Leafdown uses Tauri with a Rust backend and a React frontend. The local filesystem is the source of truth.

## Tech Stack

- Desktop shell: Tauri
- Backend: Rust
- Frontend: React, TypeScript, Vite
- Styling: Tailwind
- State management: Zustand (persisted via Tauri storage)
- Editor engine: Milkdown Kit
- Localization: ICU MessageFormat catalogs formatted by `intl-messageformat`

## Frontend Organization

Domain code lives in `src/features/`. Each feature exposes a root `index.ts` public API and groups implementation by responsibility:

- `components/` and `hooks/` contain feature-owned React code.
- `commands/`, `services/`, and `stores/` contain domain behavior, workflows, integrations, and state.
- `plugins/` contains editor-runtime ProseMirror and Milkdown plugins, currently only in the `editor` feature.
- `utils/` contains focused code with no stronger subsystem owner.
- `tests/` contains behavior spanning multiple implementation modules.

Single-subject tests are colocated as `*.test.ts` or `*.test.tsx`; feature-level `tests/` directories are reserved for broader integration behavior.

Types are colocated with the module that owns the concept. A `types/` directory is reserved for a coherent set of shared domain contracts without a clearer owner.

Application composition lives under `src/components/` in `layout/` and `screens/`. Application commands live in `src/commands/`. Domain-agnostic UI and utilities live in `src/components/ui/` and `src/lib/`.

The `release-notes` feature owns the changelog bundled into the frontend, the highlight illustrations bundled with it, current-version selection, and persisted launch and seen-version history. It renders notes with the `help` feature's bundled-page Markdown renderer, so both Help surfaces share one link policy, and it does not access document or session state.

The `help` feature bundles guide Markdown and trusted SVG illustrations. Example code fences request the `editor` feature's read-only Markdown preview, created when the example enters view and destroyed when it leaves the page. Each preview has an isolated editor with no document path, folder context, or session bridge; its controls are inert and subsequent content and selection transactions are rejected. The authored source and surrounding explanation provide the accessible equivalent of the visual result. Only illustrations imported from `docs/help/illustrations/` are inserted as SVG; arbitrary Markdown image destinations remain text and cannot trigger a fetch.

The `session` feature owns the window's open documents and their relationship to the folder context, plus workflows spanning multiple features. Dependencies flow left to right:

`application components -> commands -> session -> domain features -> shared UI/lib`

Arrows define direction, not required intermediate dependencies: a layer may import any layer to its right. Leaf features (`diagnostics`, `document`, `editor`, `folder-context`, `folder-search`, `preferences`, and `release-notes`) do not import session, commands, or application components. Cross-feature imports use feature-root public APIs. When these layers or feature groups change, update the matching boundary lists in `oxlint.config.ts`.

Global scope does not make code shared. Domain-owned global behavior stays in its feature; only domain-agnostic reuse belongs in shared UI or `lib`.

Session and editor workflows request yes/no decisions through the shared confirmation service in `src/lib/`. The app shell renders its queued request using the shared dialog UI. Each feature keeps its own prompt wording and verifies the relevant document or link state after the decision; session versions each tab's document separately from its path, so a document saved, reloaded, or reopened at the same path cannot satisfy an older confirmation.

## Domain Vocabulary

- **Folder context:** the runtime root folder used for scanning, navigation, path resolution, and watching. It creates no metadata.
- **Article:** a supported Markdown file.
- **Article navigator:** the presentation of a folder context's articles, directories, and unsupported files.
- **Unsupported file:** a regular file in a folder context that is not an article. The article navigator lists it only while `Show all files` is on, and never opens it.
- **Window:** one Leafdown window, with its own frontend, session, and native watchers. Every window belongs to one application process, which owns settings, recent items, and the record of which window holds which document.
- **Session:** the window's open documents, each in a tab with one of them active, plus an optional folder context.
- **Tab:** one open document in a window, with the editor that holds it and that editor's state.
- **Source projection:** a temporary editable source representation of a supported Markdown object while the editor retains its canonical document model.
- **Bookmark:** an optional named shortcut to an ordinary folder, independent of its session.
- **Folder session:** application-managed tabs and snapshots for a root, active in one window or retained without an owner. Removing or retargeting a bookmark does not mutate this session.
- **Workspace:** not an application domain term; bookmarks require no workspace initialization or folder-local metadata.

## Runtime Model

The runtime tracks three primary state values:

- **Current folder context:** The directory used for article navigation and folder workflows.
- **Open documents:** The saved or untitled Markdown documents open in the window's tabs, in tab order, one of them the active document. A saved file is open in at most one tab across all windows. The session keeps each document's Markdown as it was opened or last saved; its editor holds the current text, which workflows such as Save, rename, and folder search read through the editor bridge instead of a copy refreshed on each edit. Every tab keeps its editor mounted, hidden while inactive, so its `Undo` history, caret, scroll position, and search surface outlast switching away. The editor bridge holds every mounted editor by document key; requests that scroll or focus, such as following a heading link or choosing a search match, wait until their document's editor is the one shown.
- **Active document metadata:** File metadata and a content fingerprint utilized for dirty-state and external modification checks.

## Editor Architecture

### Milkdown Responsibilities

- Managing the editor model, schema, parsing, serialization, and native command implementations.
- Providing native history, structural keymaps, clipboard serialization and fallback primitives, event listeners, and default plugins.
- Providing the installed CommonMark/GFM parsing and serialization behavior.
- Retaining raw HTML as inline atoms carrying their authored `value`; Leafdown owns their safe live presentation and source-projection adapter.
- Retaining dollar-delimited math as inline atoms carrying their complete authored source; Leafdown owns the math grammar, safe rendering, projection adapter and its rendered preview, and source-based serialization.
- Retaining bracketed Pandoc citation groups as inline atoms carrying their complete authored source; Leafdown owns the citation grammar, presentation, projection adapter, and source-based serialization, including the escape that keeps literal group text literal.
- Retaining one leading frontmatter block with an editable source body and format discriminator; Leafdown owns live YAML, TOML, and JSON validation and source-based serialization.

### Leafdown Responsibilities

- Rendering the React editor wrapper and application layout.
- Controlling the context popup, marker visibility rules, and menu integration.
- Routing semantic formatting and projection-aware history shortcuts through the same command IDs and availability rules as other command surfaces.
- Owning default editor Copy and Cut payload resolution and deletion semantics across native editor events and application command surfaces.
- Owning how a blank paragraph is represented in the file, so raw HTML stays document content instead of doubling as editor state.
- Recording the blank lines a file ends with as an attribute of the document node rather than as paragraphs. The parse counts them from the source, the root serializer writes them, and only a transaction changes them, so history undoes their removal with the content it went with and loading or saving leaves history and dirty state alone.

Leafdown's editor integration uses Milkdown Kit directly through a Leafdown-owned React wrapper. Crepe and packages that introduce Crepe transitively are excluded from the editor foundation. Milkdown plugins and components are adopted when aligned with Leafdown's user experience.

Shortcut execution follows the layer that owns the interaction. The window-level application listener routes application command IDs, the document search commands, and reserved webview suppression. Search belongs to the document rather than to the editor's focus, so its shortcuts reach it from the search surface and anywhere else in the window, and are held back from the webview's own find bar while unavailable. Leafdown's editor keymap routes semantic editor commands and projection-aware history while the editor has focus. Milkdown, ProseMirror, and the browser retain structural editing and native clipboard gesture ownership. The shared command metadata describes labels and displayed shortcuts across these surfaces; it is not itself a global executable shortcut registry.

Focus ownership follows the same layering. A pointer-opened context popup leaves focus with the editor, which still owns the selection the popup acts on; a keyboard-opened popup takes focus, having no other route in, and returns it to the editor on close rather than leaving it on the document body. ProseMirror keeps its selection across a blur, so restoring the editor's focus restores the selection with it, and the popup holds no selection state of its own.

Syntax highlighting uses bundled Shiki assets through Leafdown's code highlight plugin. Shiki's JavaScript regular-expression engine takes about half a millisecond per line, so creating the editor state highlights only the document's first 100 lines of code, and the plugin's view highlights the remaining blocks in timer tasks of about 10 ms, each a meta-only transaction outside history, starting from the block at the top of the viewport. Idle callbacks are not used because WebView2 can stop running them for a window entirely. The pending blocks are positions mapped through every transaction; a block whose opening token a transaction deletes or replaces leaves the list, since that transaction highlights whatever replaces it, and a pending block an edit already highlighted is highlighted again in its turn, replacing its decorations. Each transaction maps the existing decorations and highlights again only the code blocks it changed, plus those inside a node whose own boundary it changed, because rebuilding the whole set costs its size times the document's top-level blocks. Code line numbers, while shown, are kept up to date the same way, and turning them on numbers every block. A raw HTML NodeView parses `value` into a source-located inert tree, validates the complete tree against the attribute-free allowlist and self-containment predicate, then constructs the corresponding DOM with element and text-node primitives. The retained source locations map pointer positions in that DOM back to exact offsets in the authored token without reparsing a string into executable markup. A rejected tree renders as muted source text. Rendering never rewrites `value`, and the schema's source-based serialization and clipboard representation remain unchanged.

A math NodeView renders its atom's TeX through the one KaTeX configuration in the math render module, which builds DOM directly and never passes an HTML string, and shows the muted source when the TeX does not parse. The atom's flow follows its paragraph: a `$$` span alone in it is the paragraph's display block. The module reads the TeX out of the source, applying a table cell's `\|` unescaping from the atom's position. Every NodeView renders as it is created, since deferring renders was measured to spread the layout they cost rather than save it. The math projection adapter supplies its preview as a rendered variant of the projection preview widget. Each edit draws the widget again, but the session keeps one preview element, and a display block's preview stands after the paragraph holding its source rather than inside it; otherwise every keystroke would lay the whole rendering out again, which for a large expression costs more than rendering it. While renders stay within a frame's budget the preview renders at once, and a costlier one keeps its rendering until typing pauses.

The code block NodeView uses that same KaTeX configuration for fenced blocks whose language is exactly `math`. Its editable `code` content remains the ProseMirror content DOM; the render is presentation owned by the view. Selection decorations reveal the code beside its preview while editing, and the schema continues to serialize the authored fence, metadata, and code content.

For fenced `mermaid` blocks, the code block NodeView retains that same content DOM. A plugin decorates each diagram holding either end of a text selection, and the NodeView shows the code of a decorated, failed, or unsupported diagram. Because native caret motion skips hidden code, the plugin moves an arrow key at a block edge into an adjacent diagram's code. While its code is shown, a diagram renders again after edits pause; otherwise it renders as soon as it is visible. Diagram blocks queue renders one at a time. The first render loads a bundled Mermaid 12 entry in a sandboxed child document with an opaque origin; the frame has no same-origin or navigation permission. The parent checks message source, opaque origin, and request identity. The child checks its parent as message source and locks Mermaid's security level, HTML labels, size and edge limits, layout, and error behavior against authored configuration. Configuration directives and frontmatter remain source but are not previewed. Its CSP denies connections, images, fonts, forms, and nested frames. Each request carries the app's color tokens and the code block background as CSS text; the child converts them to opaque colors for Mermaid's `base` theme and `classic` look, because Mermaid cannot parse the tokens' oklch form. A change to the root theme class renders visible diagrams again. The child returns SVG data sized to its view box; the parent displays it through an inert blob image and never inserts SVG into the editor DOM. The NodeView aborts or ignores stale results and revokes blob URLs. There is no same-process hard CPU timeout for Mermaid rendering.

### Clipboard Ownership

Leafdown resolves one default Copy/Cut payload from the current editor selection. For regular selections, Milkdown's ProseMirror clipboard serializer provides the Markdown plain text and semantic HTML fragment, except that Leafdown serializes a slice holding one unmarked text node itself, because Milkdown's serializer writes those characters as they are and the save path escapes them. Source projection may replace only the rich slice through its read-only semantic resolver while preserving the exact transient source selection as plain text.

Explicit HTML and rich-text copy commands reuse that semantic slice policy, remove ProseMirror clipboard metadata from exported HTML, and use semantic selection text as the rich-text plain fallback. HTML copy writes the fragment as literal plain text.

Two adapters apply that shared policy. A ProseMirror plugin owns native `copy` and `cut` events inside the Milkdown editor and writes both formats synchronously through `ClipboardEvent.clipboardData`. Edit-menu and context-popup commands use the asynchronous system Clipboard API. Both adapters delete through the same regular-or-projected Cut policy only after a successful write; asynchronous Cut also verifies that its document, selection, and projection mode have not changed while the write was pending.

Copy/Cut shortcut metadata remains available for menu labels, but those native gestures are excluded from the application keydown dispatcher. Focused controls outside Milkdown retain their native browser/WebView behavior. Leafdown supplies editor HTML fragments while the browser/WebView owns platform clipboard transport. The shared HTML ingress unwraps one qualifying ProseMirror fragment, preserving its content and structural context; unrelated external HTML remains unchanged.

### Source Projection

Source projection temporarily exposes supported Markdown source as editable, unmarked document text. [Specification](./specification.md#inline-content) owns the visible behavior; the engine owns the active session, projected range, local history, dirty-state integration, and finalization.

A session covers one object or a pair of adjacent objects under one adapter and one history. A clean session restores its canonical content; an edited one rehydrates valid source or commits literal text. If its range no longer holds flat text, the session ends without overwriting the content that replaced it. Restructuring finalizes projection before reading canonical content.

The engine keeps track of text written by the current session. It validates that text through the same adapters used for projected objects when the caret leaves it, but does not retroactively convert untouched escaped source. Relocation steps, such as moving a table row, and source exposed by an escape projection are not newly authored text. Undo clears the corresponding write record. Composition may change the projected range outside the engine's edit path; that change still dirties the document and enters projection-local history, but stays out of native history because committing it changes its coordinates.

Each object adapter owns target discovery, source generation, validation, rehydration, presentation spans, and selection mapping. The precedence is logical link, qualifying marked fragment, standalone image, standalone footnote reference, raw HTML, math, citation, preserved character reference, then escaped literal run. An adapter without a safe semantic mapping commits literal text. A construct just created by an input rule waits until the caret returns before projecting, so the author's next character stays outside it.

A boundary adapter runs before object precedence only at a caret between two objects. It probes each side without active plugins, then treats their combined source as one range. Committing that range parses it as the file would; otherwise a character inserted at the seam could attach to one object and invalidate it. A caret owned outright by one object still uses ordinary precedence.

An adapter may finish while the caret remains inside its range. Its commit needs a separate transaction because projected edits opt out of native history and an appended commit would be dropped with them. The resulting object can project in place, preserving the caret.

Marker presentation is independent of session lifetime. Decorations style projected text, which remains document text rather than a detached input. A standalone image, or a logical link whose entire label is one image, retains its rendered image node while source appears immediately before it. The editable source is the session range; the retained node stays outside it. Pointer entry and keyboard traversal are distinguished through restore and commit, and finalization replaces the retained node only after a valid edit. Mixed or multi-node link labels use source-only projection.

### Document Search

The search plugin keeps what the author chose, the query and its options, with the current match as a range mapped through each transaction. The matches are derived from the finished editor state and cached per document and query: they exclude the active projection range, which another plugin's state holds and a plugin's own `apply` cannot see settled. Search commands compute each move against that state and record it in a meta-only transaction that suppresses projection entry, so searching changes neither the document, history, nor dirty state. Highlights are decorations for a window of matches around the current one, because building a decoration set costs its size times the document's top-level blocks. While the surface is open, a clearance above the document lets a match on its first line scroll out from under the surface; the scroll position moves by the clearance's height as it appears and goes, so no text moves, and a match is revealed a frame after it becomes current, once the clearance is in place. Replacements are ordinary history transactions. Only closing the surface, and `Find next` or `Find previous` while it is closed, move the selection.

Document search and folder search read the same searchable text: each run of adjacent text nodes in a textblock, in document order, joined by a separator no text can hold, so one literal pattern matches every run at once and never across two. Folder search reads a file no editor holds through a second editor built by the same function as the document editor, kept on a detached root while the folder search view is open; it parses but never renders, so a file searched before it opens finds what the editor finds once it does. A match found that way is chosen in the opened editor by its place among the document's matches and the text around it, never by a source offset. A chosen match is only a decoration while focus stays in the results, so neither source projection nor the context popup reacts to it. It becomes the selection, as closing the search surface hands over the current match, when the editor takes focus other than by a pointer press, which ends it instead. It follows edits but not selection changes, since projection moves the selection by itself as a document opens.

The selection-occurrences plugin keeps no state of its own. Its decorations are derived from the document, the selection, and the projection range: a selection counts only when it is itself one of the whole-word, case-sensitive matches of its text, so search's run boundaries decide eligibility as well as the occurrences. It reads the same searchable text with frontmatter and definition labels and fields left out, cached per document, and draws the same bounded window of highlights as search. It yields to the search plugin whenever search shows a match, reading that plugin's state rather than coordinating with it.

Replacing across a folder applies the same transaction as `Replace all` to a state of its own. For a file no editor holds, that state is built from the detached editor's parser and plugins, with no view, so the plugins that commit footnote labels and reference definitions settle it as they settle a typed edit. For the open document it is a copy of the editor state, settled as a save settles it, so planning dispatches nothing. The serializer then writes the state before and after the replacement. A plan is refused when the replaced state's searchable text is not the old text with its matches replaced, so the preview never shows text the file would not hold. A file no editor holds is written by carrying only the lines that differ between the two serializations into the file as authored, through a line diff against both, and that result is kept only when it parses and serializes to exactly what a save would write; otherwise the whole serialization is written and the file is marked.

## Backend Responsibilities

The Rust backend manages:

- Native file and folder path pickers and file IO.
- Decoding a Markdown file in the encoding its byte order mark names, otherwise in the encoding the user chose or as UTF-8, and refusing a chosen encoding whose re-encoded text would not reproduce the file's bytes. Encoding saved text back strictly in the document's encoding and byte order mark form, reporting each character that encoding cannot represent instead of substituting it. Legacy encodings go through `encoding_rs`'s non-replacing encoder; UTF-8 and UTF-16 use the standard library.
- Classifying native dropped paths as folders, supported Markdown files, or unsupported items.
- Owning the built-in Markdown file extension registry, `src-tauri/markdown-file-extensions.json`, listed in omitted-extension resolution order. The build script validates it and generates the Rust constant, and the frontend imports the same file for native picker filters, so opening, saving, scanning, watching, drops, folder entries, index and wiki-link resolution, and pickers accept one set. The build script also writes the extension lists the Windows installers register file associations from, as described in [Packaging](#packaging). The new-document extension preference is a separate, narrower list.
- Holding, for each window, the documents launches asked it to open, each resolved to an absolute path against its launch's working directory: the process's first command-line argument for the first window, and the files later launches hand over. A window's frontend takes them once.
- Routing a later launch, which the single-instance plugin delivers from a second process that then exits. A document goes to the window holding it, otherwise to the most recently focused window; a launch without one opens a new window. A visible receiving window is brought forward while the launch is delivered, since Windows grants the foreground for that moment, and a window still hidden comes forward when its frontend takes its documents.
- File metadata reads and existence checks.
- Resolving Markdown link and image targets, and handing confirmed local link targets to the system default application.
- Reading an image for HTML export through the same resolution the editor renders with, bounded in size and checked for a PNG, JPEG, GIF, WebP, or SVG signature, and writing exported HTML atomically to an `.html` or `.htm` path that is not the source document.
- Fetching a user-approved remote image under the remote image policy: `https:` only, public destination addresses checked at DNS resolution and for IP literals, re-validated redirects, bounded time and size, and a PNG, JPEG, GIF, or WebP signature. Image resolution never fetches.
- Directory scanning and article-tree generation, marking each file as an article or an unsupported file and leaving out save staging files.
- Reading a folder context's articles for a search in bounded batches through the document loader, answering `unchanged` instead of the text for a file whose metadata matches the version already read, and refusing paths outside the folder context or naming symbolic links.
- Writing a folder replacement in bounded batches: checking each planned file against the metadata and fingerprint it was planned from, reading the whole file rather than trusting its metadata, and encoding its text strictly, first for every file without writing and again for each file just before its atomic write. A file that changed is left as it is, a failure is reported per file, and the same folder and symbolic-link refusals apply.
- Creating Markdown files and folders, renaming entries, and moving entries to the system Recycle Bin or Trash inside the current folder context. Each operation resolves its target's parent through the filesystem and refuses one outside the folder context, so the root itself is never renamed or trashed. It refuses names the platform cannot hold, never replaces an existing entry, and never falls back to permanent deletion.
- Filesystem watching to monitor directory changes: the folder context for the article tree, where an unsupported file matters only when it appears, vanishes, or is renamed, and each open saved document's directory, non-recursively, for events naming that file. A symlinked document is watched under its own name and its target's.
- Keeping each window's watches apart: a window holds at most one folder watch, which a newer scope replaces, and any number of document watches, each started and stopped on its own. Change and watch-error events go only to the window that owns the watch, one window's scopes never stop or replace another's, and destroying a window stops its watches.
- Inspecting an open document's file against its recorded metadata and fingerprint, reading the file's bytes only when the metadata differs.
- Intercepting window close requests to prompt for unsaved changes before exit. A request goes only to the window it names, each window has at most one pending, and a window closes on its next request when its frontend leaves one unanswered. The frontend declines through a command, so the backend learns the window from the caller. Each request says whether the close keeps the window's session, which it does while a quit is under way or when no other window remains.
- Keeping the session in the application data directory: a record of each window's state, which the frontend shapes and the backend stores without reading, and a snapshot file of unsaved text for each snapshot id the record names. Snapshot ids are restricted to characters that cannot leave the snapshots directory. Every change writes the snapshots it carries, then the record, then removes the snapshots no window refers to, under one lock. A window destroyed while its session is kept leaves its state in the record; any other leaves the record. The first window to restore takes the first kept window and opens one window for each of the others, which take theirs when they start.
- Keeping saved revisions in `revision-history` under app-local data. Each random document ID owns a directory with a versioned association record and immutable revision files. A revision holds a versioned header with matching document and revision IDs, capture time, encoding if known, byte length, and SHA-256, followed by the original bytes. Directory entries and their headers supply the listing directly. Each document has a separate recovery copy of its association record. If the primary record is missing or damaged, the same path and native identity checks apply to the recovery copy. Detachment removes both copies. Reads validate each revision separately.
- Associating history by path and native file identity, including creation time as a reuse guard. A Leafdown rename updates the matching record. Before replacing a document with existing history, a pending record names the old identity, the staged file ID, and its SHA-256. After interruption the old identity keeps the earlier association, and a matching staged ID and digest advance it. An ambiguous result detaches the association. Opening or inspecting a document reconciles its identity and detaches its history when the path is observed missing. App-data writes, Save, entry rename and Delete, and history commands serialize across windows.
- Exposing `list_document_revisions`, `read_document_revision`, `clear_document_history`, and `clear_all_document_history`. Listing returns validated metadata newest first. Reading requires a revision ID and the path of the currently associated Markdown document and returns a binary response with the exact bytes. Clearing operates only on files owned by the revision store. History errors and diagnostics carry no archived text.
- Opening another window from the first window's configuration, hidden until its frontend shows it, placed offset from the window that asked or at its monitor's work-area corner when that would not fit. The window-state plugin tracks only the first window, so later windows keep no geometry.
- Quitting by closing the windows one at a time, the caller first and then the others in the order they were first seen, each through its own close request. A destroyed window moves the quit on and a declined request ends it; a window whose request is still pending is not asked again, since a second request would close it unanswered.
- Recording, for each window, the saved documents it holds and whether each has unsaved changes. A claim checks and records a document for a window in one step, comparing paths by the frontend's path identity, so two windows cannot both open one file; a claim on a document another window holds asks that window to show it and brings it forward instead. Each change is published to every window with an increasing revision, and a destroyed window's documents are released. Renames and deletions a window makes are forwarded to the others.
- Blocking webview navigation to remote origins, and granting asset-protocol access only to resolved image paths.
- Mapping permission and IO errors.
- Writing bounded JSONL local diagnostic logs, owning diagnostic log envelope fields, and reporting the app log directory.
- Persisting configuration settings and application data.

## Frontend Responsibilities

The React frontend manages:

- User interface rendering and application commands.
- App-rendered confirmation dialogs for document and local-link decisions.
- Milkdown integration and custom editor elements.
- Application state (folder context, open documents and the active one, settings).
- Updating the article navigator in response to backend file events.
- Reconciling an open document with its file after a document watcher event.
- Path normalization and local image loading via Tauri's custom asset protocol.
- Presenting a fetched remote image through a `blob:` object URL owned by its image node view, which revokes it when the target changes or the view is destroyed and discards results that arrive after either.
- Marker visibility rules, thematic styling, and error presentation.
- Mirroring shared unexpected-error reports and feature-owned operational diagnostics into local logs as event-specific payloads, and exposing the Help diagnostics dialog.
- Showing the window once startup initialization finishes or fails, then opening the documents launches routed to it, one at a time so a later open does not cancel an earlier one, and answering intercepted close requests by destroying the window or declining the request. A window with unsaved documents comes to the front before it asks, since `Quit` asks each window in turn.
- Reporting the window's saved documents and their unsaved state to the backend, together with documents it has claimed but not yet opened, and following what other windows report: a document to show, a rename to follow, a deletion to check, and documents with unsaved changes that Replace in folder leaves alone.
- Applying the shared always-on-top setting to the window whenever another window changes it.
- Suppressing standard window-level drag-and-drop navigation and routing native file and folder drops through session workflows.

The frontend calls feature-owned Rust commands only through feature-owned Tauri API modules. See [Engineering Patterns](./patterns.md#tauri-api-modules) for the implementation rules for that boundary.

### Localization

The frontend owns all translated text. The backend returns typed error `kind`s and data, never translated prose, and each feature maps a `kind` to its own messages.

- Messages are ICU MessageFormat strings in flat JSON catalogs, one per locale under `src/locales/`, keyed by stable IDs namespaced by the owning area. English, `en.json`, is the source catalog, and its IDs type every lookup. Command labels are `command.<commandId>` and menu labels `menu.<menuId>`, so every command needs a label to compile. Catalogs are bundled; none is loaded from outside the application.
- The localizer in `src/lib/i18n/` resolves the `language` setting to a locale, and publishes an immutable snapshot holding `t` and the locale's number, relative-time, and list formatters, together with a signal that fires when the locale changes. It sets `lang` and `dir` on the document root, and falls back to English one message at a time. It does not depend on React: components read the snapshot through `useLocalization()`, and editor plugins and other code that owns persistent text subscribe to the signal and re-label.
- Domain code returns data, and presentation builds sentences from whole messages. Values enter a message only as arguments; wording that depends on one uses ICU `plural` or `select`.
- Markdown content, file and folder names, paths, document metadata, code, literal syntax, and operating-system error text are source data. They are never translated and reach the interface only as message arguments or as a notification's detail line. Command IDs, setting keys and values, error `kind`s, persisted schema keys, and IPC contracts are stable identifiers and are never localized.
- Document statistics segment words and graphemes independently of the interface language.
- The Diagnostics summary and log are written in English for bug reports; only the Diagnostics dialog around them is translated. Development-only tools are not translated.

## Data Contracts

- Session owns the open documents in tab order, the active tab, the folder context, and the document metadata used for dirty-state and external-modification checks. Each tab carries a version that changes whenever its document is replaced, which workflows check before applying a result or a decision.
- Each window reports its saved documents to the backend as a list of paths with an unsaved flag. A window claims a path before it opens a file or saves to a new path, and keeps reporting the claim until a tab holds the document or the attempt ends. The backend publishes every window's list with a revision, and each window keeps only the newest.
- Opening and saving return a fingerprint of the file's bytes beside its metadata, which together name the version of the file the document holds. The fingerprint is the SHA-256 digest of the bytes, compared only for equality. It is stable across runs and builds, so a kept session can tell a file changed between runs from one only touched. The document also records an external change: a newer version observed on disk, or a missing file.
- An opened document carries its encoding, as an encoding name and a byte order mark flag, beside its line ending. Session holds it as document state and sends it back with each save. Opening takes an optional chosen encoding name, which the backend ignores when the file has a byte order mark. Session also keeps the encoding the file holds, so the document can be converted back to it, and remounts the editor when a reopen of the same path replaces its text. The frontend labels it but never decodes or encodes text.
- Preferences own persisted settings and session history.
- A kept window's state is versioned and validated through the persisted-state contracts when it is restored; a tab that fails them is dropped and the window keeps the rest. Each dirty tab names the snapshot holding its text, and each saved tab the metadata and fingerprint of the file version its text was based on.
- Release notes own a separate persisted record of the last launched version and versions whose notes were shown. The current dialog and version are runtime state.
- The `language` setting holds `system` or a BCP 47 tag. A tag Leafdown does not ship resolves as `system` without being rewritten.
- Folder scans return a nested tree of directory, article (`file`), and `unsupportedFile` nodes, with `isEmpty` set when it holds no article. The Rust scan owns canonical child ordering; the frontend supplies the selected sort order and preserves returned order when rendering the article navigator. Leaving out unsupported files and the directories that hold only them is a frontend view of that tree, so `Show all files` changes the listing without a rescan. Only article nodes reach opening, the article filter, folder search and replace, and wiki-link completion.
- The frontend matches documents, tabs, and articles by path, so commands keep the spelling a folder was opened with rather than canonicalizing it: folder scans spell entries from the folder path they were given, and link resolution spells a target inside the folder context from that folder's path, taking the on-disk spelling only below it. A folder reached through a short name, a junction, or a symbolic link therefore yields the same path from the article navigator and from a link.

### Drawing Contracts

[Shared drawings](./specification.md#shared-drawings) extend the document, editor and session contracts. Ordinary Markdown files retain the existing single-file path. The companion is local authored content and never an article, a preference file or an input to folder search or replacement.

#### Ownership and representation

- The editor recognizes a standalone, single image paragraph with a plain `leafdown-frame:` destination followed by 1–64 ASCII letters, digits, underscores or hyphens. IDs are case-sensitive and scoped to one scene. Generate collision-checked random IDs and never recycle them. Preserve original Markdown source and description syntax on the atomic ProseMirror block. Source projection and search may expose the description but must protect the ID from incidental rewrites. Code, escaped text, ordinary images and unsupported forms never request a drawing. The scheme authorizes no resource access.
- The document feature owns the versioned scene contract and identity. Version 1 is UTF-8 JSON with a Leafdown format marker, integer version, exact owner filename, scene ID, ordered objects, frames and content-addressed raster assets. Frames store stable ID, title, finite positive-area bounds, presentation scale and stacking position. References carry no geometry. Store strokes, styles, shapes, connector endpoints, note content and local card destinations as validated values. Asset records contain MIME type, decoded byte length, digest and base64 bytes. Check actual media type, dimensions, length and digest before use. No remote fetches, raw HTML, SVG, arbitrary file paths or executable blocks. A relative card destination goes through normal link handling only on activation.
- Map supported data through a versioned BlockSuite adapter inside the editor. Keep the drawing runtime separate from Milkdown state and load it on demand. The document area bounds the modal. Leafdown supplies shared controls for frame actions, navigation, the object list and custom colors. BlockSuite Edgeless owns the native dock, object inspectors, rich text and viewport. A history change keeps the previous view inert until the replacement has applied the same camera. The pinned BlockSuite patch routes frame insertion and deletion, document search, custom color selection, object copying and media selection to host events. It adapts color values to the native settings schema, snaps stroke widths, supports two-click connectors, keeps note dimensions stable and excludes frames from the eraser. An unfinished connector stays out of the saved scene. Only documents marked for Leafdown crops opt out of automatic frame membership. The patch adds the marker option to the brush tray, omits unsupported grouping and uses a system rotation cursor and Shiki’s JavaScript engine under the desktop content security policy. The adapter maps native IDs to stable drawing IDs. Restore connector targets before their connectors and retain layer order. Persist marker identity separately from color and store note blocks with their nesting, formatting runs and task state. Older notes without blocks use the text representation. Object clipboard tokens resolve only in the originating tab and drawing. Recheck selection and scene identity before completing an asynchronous cut. Prose, clipboard and export share a separate bounded canvas renderer. Vendor snapshots never enter the sibling file. Round-trip all supported fields. Reject unsupported values before editing or writing. Never silently drop unknown data. Require explicit format migration with a recoverable original. Check distribution licenses, bundle the required fonts and preserve service identifiers in optimized builds.
- Session coordinates both histories, tab ownership, dirty generations, file operations and session drafts. The editor returns a settled, immutable scene and Markdown generation for Save, snapshot and export. It supplies a validated insertion position and an accessible focus return target to the modal. Route toolbar actions through host commands independent of translated labels. A clipboard token can recover a same-document reference only after matching the originating document. Cross-document transfer uses the visible crop and description. Never deserialize privileged scene state from untrusted HTML.
- Rust resolves the Markdown target, derives its sibling by appending `.drawing.json` to the full filename and owns both paths. Refuse sibling symlinks, reparse points, nonregular files, alias collisions, path escapes and mismatched ownership. A symlink to Markdown follows the existing save rule. Renaming or trashing a link acts on the link alone. Check the paired paths even without a reference so unlinked drawings survive. A matching filename by itself never authorizes overwrite or deletion.

#### Publication and recovery

1. Claim and serialize operations for the document and both source and destination paths across active windows and parked contexts. Record separate disk identities, metadata, byte fingerprints and explicit absence for each part. Key watcher results, prompts and completions by tab generation and both observed versions. Revalidate after asynchronous work. Group events and compare final versions after the queue drains.
2. Capture the requested generation before staging. Preserve unchanged bytes and skip their writes. Check conflicts and encoding before publication. For a single replacement retain the staged, synced rename. For two changes, paired Save as or paired rename, atomically persist a bounded write-ahead journal in application data before the first replacement. Record the operation, canonical endpoints, document identity, checksummed before and after versions including absence, and recoverable bytes. If the journal cannot be saved, change neither file.
3. Sync staged files next to their destinations. Verify expected versions at each replacement, publish the companion before Markdown and verify the complete result before retiring the journal. Rename must retain the source until both destination versions verify, then remove only matching original versions. Handle case-only renames without aliasing a live source. Commit path claims, generation baselines, watches and recent paths together. Reconcile newer edits instead of marking them clean.
4. On restart or retry, reconcile pending journals before restoring sessions or opening affected paths. Validate the journal, its allowed paths and ownership independently of its checksum. Retire a verified complete publication, or finish from a recognized intermediate state when all present bytes match the expected generation for that step. Never replay over a third version or resurrect a removed file on ambiguous evidence. Preserve conflicting data and expose recovery to a new destination. Do not replay Trash automatically. No cross-file atomicity, external writer exclusion or power-loss guarantee is implied.
5. Extend the versioned kept-tab record with both baselines and a single snapshot generation referencing both parts and assets. Read existing text-only snapshots. Publish all new snapshot data before replacing the session record and reclaim only unreferenced generations. A newer edit or failed publication keeps its draft. A journal records a save attempt and a draft records unsaved content. Extend the [local revision store](./decisions.md#keep-bounded-local-revisions-of-saved-markdown) to retain both saved byte streams, including assets, under one revision ID. Reconcile paired publication before reconciling the history association. Keep the existing Markdown byte response compatible with text-only readers. Capture the prior pair before the first overwrite and each changed successful save, including drawing-only changes. Count both parts toward retention limits. Preserve lineage on rename and start a new lineage on Save as. History failure warns without failing a successful save. Never pair an older text-only revision with the current drawing by default.

#### Rendering and limits

Use one scene per tab and at most one interactive editor for the active modal. Prose reserves the crop's aspect ratio and uses inert cached images. Key results by scene generation, frame ID, bounds, target size and theme. Prioritize visible crops, invalidate intersections with both old and new object bounds, coalesce edits and cancel stale jobs. Evict offscreen images under a bounded cache. Do not mount a BlockSuite document per visible frame. Use a bounded renderer independent of the live editor for scrolling, clipboard and HTML export. Include note, card and raster layers in z-order and clip before encoding. Export one frame at a time from the captured data through the existing offline serializer, never from editor DOM. Deduplicate repeated renders and count each emitted image toward the output budget.

Initial implementation budgets are conservative guardrails pending desktop profiling. They are independent of the Markdown loading limit.

| Resource | Guardrail |
| --- | --- |
| Companion input | 8 MiB before JSON parsing, depth 32, no compressed payload or archive expansion |
| Scene | 128 frames, 2,000 objects including note blocks, 100,000 stroke points total, coordinates within ±1,000,000 scene units and positive dimensions no larger than that range |
| Images | PNG, JPEG or WebP, 2 MiB each and 4 MiB combined before base64, 4 megapixels each and 16 megapixels total after decoding. Reject animation and mismatched headers. |
| Rendering | At most 4 megapixels per raster and 32 MiB of decoded preview cache per tab. Bound work before allocating. Allow at most 32 MiB of embedded drawing data per HTML page, counting encoded bytes. |
| Responsiveness | Preserve normal document loading and typing budgets. Target a 95th-percentile scroll interval under 33 ms for twelve cached crops over 1,000 strokes. Measure first render separately and never block prose on it. |

Validate sizes before allocation, reject duplicate identities, nonfinite values, invalid bounds, cycles and unresolved internal asset or endpoint references. Refuse over-budget edits before committing them. A failure leaves the original bytes available and prose usable. Bound journal and draft reads independently to fit all allowed input generations including encoded Markdown and any framing overhead. Never truncate a valid generation to fit a recovery record.

## Data Flow

### Open Workflow

Session activates the tab already holding the file -> Otherwise session claims the file for the window, and a window already holding it shows its tab and comes forward instead -> Backend reads target document -> Session opens it in a tab after the active one -> Session bootstraps folder context only when none exists.

### Launch Workflow

Backend records the first launch's document for the first window -> Frontend starts persisted stores, shows the window, and listens for routed launches -> Session takes the window's documents and runs the Open workflow for each in turn. A window opened later starts the same way and finds none.

A later launch: the single-instance plugin, registered before every other plugin, finds the running process, hands it the arguments and working directory, and exits -> Backend resolves the path and adds it to the documents of the window holding that file, or else of the most recently focused window, brings that window forward, and tells it -> Session takes the documents and runs the Open workflow, which activates a tab that already holds the file. A launch without a path opens a new window instead, which comes forward once it has shown itself and taken its documents.

The listener is registered before the first take, so a document routed during startup is either taken then or announced afterwards. Development runs leave the plugin out: they share the installed application's identifier, from which the plugin names the instance it looks for.

### Quit Workflow

`Quit` asks the backend to quit -> Backend orders the windows, the caller first -> Backend sends the next window a close request -> With the session kept, its frontend reports a final snapshot and destroys the window; otherwise, or when the snapshot fails, it comes forward when it has unsaved documents and asks about them, then destroys the window or declines -> A destroyed window moves the quit on, and a declined request ends it -> Destroying the last window ends the process.

### Kept Session Workflow

A window's frontend starts after its persisted stores -> With `Restore session` on, it takes its kept state from the backend, the first window opening the other kept windows -> Session claims each saved document, reads clean ones through the open path and builds dirty ones from their snapshots and kept file version, adds the tabs, checks each dirty document's file as the External Change workflow does, and loads the folder context -> The window then reports its state every 5 seconds after a change, reading each edited dirty document's settled Markdown as HTML export does -> Launch documents open after the restored tabs. With restoration off, the first window clears automatic restart state and unnamed snapshots while preserving retained folder sessions. A new window explicitly assigned a retained folder session restores it independently of that setting.

Session owns bookmark presentation, retained-folder orchestration, and their revision-ordered shared snapshot. Rust's `kept_session` owns bookmark metadata, context claims, retained state, restart eligibility, and snapshot files under one lock. The version-3 record stores bookmarks separately from folder sessions. Versions 1 and 2 remain readable; version-2 named metadata seeds bookmarks without changing context IDs or snapshot references. Legacy `namedFolders` record fields and Tauri command/event identifiers remain compatibility names. Reports continue carrying the expected session ID, including after unbookmarking, so delayed reports cannot overwrite a newly selected session. Snapshot revisions use new IDs, and atomic record replacement precedes removal of unreferenced snapshots. Failed record writes roll back in-memory changes. Bookmark removal never removes session records or snapshots; retargeting resolves or creates a separate destination session without rebasing the original's paths.

Bookmark selection validates the folder, waits for pending saves, takes a final snapshot, claims the destination, and only then replaces the frontend tabs. Explicit draft recovery may restore without a readable root. Editing and application command dispatch pause during that transition. The backend checks and reserves the destination's saved paths while holding the context lock; document claims consult parked retained folder sessions before the active-window registry. The lock order is kept-session state followed by window-document state. Low-level document open, folder options, and session task queues remain separate from context orchestration to preserve dependency direction. A context restored in the same window shares the existing kept-tab recovery path and never runs ordinary folder index opening.

Each report rewrites the session record from the process's active and parked contexts and removes snapshots they no longer refer to, so the record assumes one process. Development runs therefore keep their session in a directory of their own: they share the installed application's identifier and can run beside it, since they leave out the single-instance plugin.

### Drop Workflow

Tauri reports native paths -> Backend classifies one dropped path -> Session reads the matching persisted preference -> Session opens through the existing file or folder workflow, or inserts a path link through the active editor bridge.

### Folder Entry Workflow

The article navigator names a target row and hands the action to the application layer; it holds no filesystem or session behavior of its own. Session confirms a deletion, and asks once about the unsaved changes of open documents inside an entry it deletes -> Backend validates and changes the filesystem -> Session opens a created file in a new tab, moves every open document, recent item, and expanded folder under a renamed path, or closes the tabs of trashed documents -> Backend tells the other windows, which move their own tabs and expanded folders under a renamed path, or check the documents under a deleted one -> Session rescans the folder context -> The watcher's later refresh produces the same tree.

A deleted folder's own directory is not what a document watch observes, so a window learns of the documents a deletion removed from the window that made it rather than from its watchers.

Renames and deletions queue behind a pending save, so a save in flight cannot recreate a file at its old path. The editor is keyed by document path, so a renamed open document remounts from the Markdown its editor held, keeping its unsaved changes and its metadata snapshot for the next freshness check.

### Save Workflow

Serialize editor state to Markdown -> Encode in the document's encoding and verify metadata freshness -> Stage and sync the Markdown beside the target and record its metadata -> Read the original bytes for a first capture and, for an existing lineage, write a small pending record when both volumes have rename headroom -> Replace the Markdown file -> Remove expired revisions, advance the association, publish synced revisions, and enforce count and byte limits -> Return the staged file’s metadata and fingerprint with a separate flag if history failed -> Update the document's saved state.

[Publication and recovery](#publication-and-recovery) extends open, save, rename, session and external-change handling for documents with drawings.

### Save As Workflow

Refuse a path open in another tab -> Claim the path for the window, refusing one another window holds -> Write document to new path -> Update the tab's document path -> Bootstrap folder context when none exists, refresh the current folder context when the saved file is inside it, or leave the pinned folder context unchanged when the saved file is outside it.

### HTML Export Workflow

Pick the output path -> Read a settled snapshot of the editor state, applying the save-time finalization transactions to a copy rather than dispatching them, with the outside-folder approvals and loaded remote image bytes the image views hold -> Resolve links and wiki links, read image bytes, render diagrams, and load highlighting and KaTeX assets -> Serialize the snapshot through a `DOMSerializer` with export-only node and mark specs into a detached document, building every element with DOM primitives -> Number footnotes, assign heading anchors, and resolve fragment links -> Write the page through the backend.

### Folder Search Workflow

Session hands the folder-search engine the folder's articles in navigator order, with every open saved document read from its editor -> Backend reads the next bounded batch of files, the next batch requested while one is searched -> The engine parses each changed file to searchable text on the main thread, giving way to the interface between files, and keeps that text, within a budget, until the folder closes or changes -> Results publish as they are found -> A changed query, a closed view or folder, or `Cancel` retires the run, and a folder refresh, an edit to an open document, or a tab closing searches again with the results in place; each file keeps the results of the newest read of it.

Opening a result inspects its file against the version searched -> Session opens it through the Open workflow, with its unsaved-changes prompt -> The editor chooses the match once ready -> A file gone or a match no longer there is marked and searched again.

While the replace field shows, the same run plans a replacement: there is no result limit, a file whose kept text holds a match is read again for its text, encoding, and line ending, and each result carries the text to write and the version it was planned from, or the editor's settled Markdown for an open document. A file another window holds with unsaved changes is skipped, and planned again when that changes. Applying a complete plan asks in turn about each open document with unsaved changes the plan includes, and a save or discard there plans again instead of writing -> Backend preflights every planned file -> Session writes the files in the plan's order, leaving any file that has gained unsaved changes in another window, batching consecutive files for the backend and replacing each open document in its editor before saving it through the save queue with no prompt -> Each outcome is recorded, and the folder is planned again around the report. The folder watcher sees the writes as any atomic save, and an open document's save records the version it wrote, so neither is taken for an outside change.

### External Change Workflow

Session follows the open tabs' external-change state and owns one grouped recovery notification. It identifies a notice by tab, generation, native path identity, and external version; dismissal acknowledges that version until it resolves or another version arrives. Persistent and temporary notifications use the same shared toast manager and viewport, with persistent notices setting no timeout. Actions revalidate the tab and version before invoking the existing tab-specific Save as or reload workflow. Closing tabs, saving, and returning files retire resolved notices through the same state subscription.

The session's external-change dialog controller subscribes to tab state and shared confirmation availability. Native window focus events and an initial focus query gate its decisions: it asks only about the active document while the window is focused, and waits for other confirmations instead of queuing decisions about inactive documents. Dialog acknowledgment is separate from notification dismissal and keyed by the same tab and external-version identity. A replaced, closed, resolved, or newly changed document retires its pending decision. Reload and Save as responses revalidate their target; reload queues behind saves and renames and checks the document text and external version before and after reading. The controller captures the editor's caret and focus before opening the dialog and carries them into the replacement, so focus held by the dialog does not become the editor's restored state. The dialog's reload choice already confirms discarding unsaved edits.

Backend reports an event naming an open document to the window watching it -> Session debounces each document's events into one check -> The check queues behind pending saves and renames, which replace the file and the document's version together -> Backend compares the file's metadata, then its fingerprint, with the document's version -> Session accepts a touch's metadata, records a newer version for a clean or dirty document, or records a missing file -> A result for a document that was replaced, renamed, or closed in the meantime is discarded.

A document watch starts for each saved document a tab opens or moves to, and stops when that path leaves every tab; it checks the file once it is in place, since the file can change between being read and being watched. A reload remounts the editor, as a reopen does, and carries the caret and focus into the new editor.

## Packaging

Leafdown ships as Windows x64 NSIS and MSI installers built by the Tauri bundler. The NSIS installer installs for the current user and registers under `HKCU`; the MSI installs for all users and registers under `HKLM`.

File associations come from `src-tauri/windows/installer-hooks.nsh` for NSIS and the `src-tauri/windows/file-associations.wxs` fragment for MSI, not from Tauri's file association metadata, as recorded in [Decisions](./decisions.md#register-file-associations-without-claiming-the-default). Both include the extension list the build script generates from the registry into `src-tauri/gen/windows/`, and both register:

- the `Leafdown.Markdown` ProgID, whose open command quotes the executable path and `%1`;
- a `Leafdown.Markdown` value under each extension's `OpenWithProgids`; and
- `Capabilities` under the product's registry key, listed in `RegisteredApplications`, so Default apps can offer Leafdown.

The application mark is a folded green leaf. Its editable source, `public/app-icon.svg`, is used directly by the titlebar, About dialog, and webview favicon. The application icon set in `src-tauri/icons/` is generated from that source; Tauri's `bundle.icon` configuration supplies the executable, native window, taskbar, and shortcut icons. Regenerate with `pnpm tauri icon public/app-icon.svg --output target/app-icons`, then copy the generated top-level PNG, ICO, and ICNS files into `src-tauri/icons/`. The intermediate directory keeps mobile outputs out of the desktop icon set and leaves the separate document artwork intact.

The Windows installers use the same mark on white page headers and forest-green welcome and completion panels. `bundle.windows.nsis` selects a 150 × 57 pixel header, a 164 × 314 pixel sidebar, and the application ICO as its installer icon. `bundle.windows.wix` selects a 493 × 58 pixel banner and a 493 × 312 pixel dialog image whose right side stays white for the installer's text. The editable SVG sources and generated 24-bit BMP files live in `src-tauri/windows/installer-artwork/`. Each SVG embeds the application mark from `public/app-icon.svg`; keep those embedded copies aligned when changing the mark. Regenerate the bitmaps with ImageMagick 7 by running `./src-tauri/windows/installer-artwork/render.ps1` from PowerShell. Artwork uses no text, so installer translations remain owned by the bundler.

The document icon is a rounded white page carrying the same folded leaf as the application mark, with an overlapping green badge and white Markdown glyph. It is separate from the application icon. `bundle.resources` maps `src-tauri/icons/document.ico` to `document.ico` beside the installed executable, and both installers point the ProgID's `DefaultIcon` at that quoted path. The source and installed filenames match because the bundled WiX generator retains the source filename when mapping resources. The bundler owns installing and removing this resource; MSI also repairs it. The editable source is `src-tauri/icons/document/icon.svg`, with separate 16, 20, 24, and 32 pixel sources that strengthen the page outline and adjust the badge and glyph for small sizes. The 16 pixel badge uses an `M`; larger sizes use the full `M` and down arrow. Each source embeds the application's leaf paths and gradients so it renders without external resources. The ICO contains PNG frames rendered from those small sources plus 40, 48, 64, 128, and 256 pixel frames rendered from the master source.

Neither writes an extension's default value or its `UserChoice`. The MSI's values belong to one component, so Windows Installer restores them on repair and removes them on uninstall and major upgrade. The NSIS installer writes them on every install, and its uninstaller removes them only while the ProgID's command still names its own executable, so uninstalling a stale installation location leaves another location's registration in place.

## Security

- Prevent script execution from Markdown content.
- Render raw HTML only through the source-located parse, validate, and safe-construction boundary. Accept only a self-contained, single HTML-namespace element whose entire tree consists of allowlisted elements without attributes and text. Reject the whole fragment if sanitization would change it; never insert a reparsed or partially sanitized string. CSP remains defense in depth, not the allowlist implementation.
- Render math only through KaTeX with `trust: false`, bounded `maxSize` and `maxExpand`, and a fresh macro table per render, building DOM directly. No rendered math element carries a URL or an author-chosen class, id, style, or data attribute. KaTeX's fonts are bundled woff2 assets served from the app origin.
- Render Mermaid only in the opaque-origin sandboxed child with a restrictive CSP; never execute diagram actions or insert returned SVG as DOM. The parent CSP admits only blob images from the result, not remote image origins.
- Block automatic loading of remote images. A remote image loads only through the backend fetch after its own explicit activation, and the WebView CSP admits `blob:` images but never a remote image origin.
- Open external links in the default system browser, and keep webview navigation on the local frontend origin.
- Require confirmation before handing local non-Markdown links to the system default app.
- Bundle Shiki themes and grammars to avoid runtime network dependencies.
- Build exported HTML from the document model with DOM primitives, never from editor DOM or a reparsed string. Raw HTML and math reach it only through their safe renderers, Mermaid only as an SVG data image, and images only as data URIs. Export makes no network request, and the page's CSP admits only `data:` images and fonts and inline styles.
- Keep diagnostic logs local; never upload them automatically. Application code must not intentionally add active document text to diagnostic context, but browser, editor, or library errors may include user content. Treat logs as potentially sensitive rather than as redacted data.

## Verification Strategy

Automated tests cover Markdown round trips; editor commands and projection; file, folder, watcher, and persistence workflows; path, encoding, size, symlink, and permission boundaries; local resource resolution; safe raw HTML; safe math rendering; and context popup behavior. Rendered HTML parsing, block layout, and native interactions also need the desktop WebView.

The Windows desktop E2E suite runs separately from `pnpm check`, locally and in CI. It uses a debug binary and isolated application state, WebDriver port, fixture tree, and artifacts for each worker. Workers start a fresh application process per scenario, except the ordered persistence restart group. The runner validates `--scenario` and `--workers <1-4>`; its default is one worker. `pnpm test:e2e:desktop:run` uses an already built binary, so rebuild when binary inputs change. The suite covers document lifecycle, opening a document named on the command line, folder watching, external changes to an open document, several documents open as tabs with unsaved edits closed through the window's unsaved-documents dialog, unsaved edits kept across a quit and restored in a fresh process, a second window that shows a file already open in the first in that first window, closes on its own, and is quit with the others window by window, find and replace from the keyboard and the Edit menu, folder search from the keyboard and the Edit menu over an unsaved document in another tab, replacing across the folder through the open document's editor, math rendering, its preview, and source editing under the app's CSP, Mermaid image rendering and its opaque child network boundary, article navigator file actions through the native filesystem and Recycle Bin, backend errors, persisted settings, frame controls, diagnostics, window-close handling, and remote image request gating.

Acceptance assertions use state that outlives the action, such as saved files, editor contents, menu state, or diagnostic records. The E2E build holds toasts open when the notification itself is the outcome. Direct bridge calls corroborate diagnostics; filesystem and process access provide setup and native-boundary evidence. WebDriver dependencies and permissions stay in the E2E build, as does the allowance that lets the remote image fetch trust one runner-named host on loopback with a test certificate authority. The E2E build also replaces the opener plugin with one that records URL, path, and reveal requests as diagnostic records instead of handing them to the system shell, so the capability still gates each command but opener scopes and link-click interception are not exercised.

The manual [Markdown corpus](../corpus/README.md) covers parsing, rendering, editing, serialization, folder navigation, and local resources. Keep it aligned with the specification when supported behavior changes.
