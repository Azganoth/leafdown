# Reference

This reference defines Leafdown's settings, command surfaces, and command state. For command transformations and editor interaction behavior, see the [Specification](./specification.md#editor-model).

Items marked `Deferred` are approved future behavior. They are not implemented, but should inform future command, menu, and settings design.

## Settings

Global settings persist across application launches unless specified otherwise.

### General

- **Language:** System or one of the languages Leafdown ships, each listed by its own name. Default: System.
  - See [Language](./specification.md#language).
- **Record recent files and folders:** On or Off. Default: On.
  - The setting controls whether session history records opened paths; the recent lists themselves are persisted session history rather than preferences.
  - Recent files and recent folders are separate lists.
  - Recent lists are deduplicated by path, sorted by most recent first, and limited to 10 items each.
  - Each recent item records when it was last opened, and the welcome screen shows that time beside it. Reopening an item updates its time. Items recorded before times were kept show no time.
  - A single recent file or folder can be removed from its list on the welcome screen; every other entry in both lists stays where it was.
  - `Clear recent items` clears both recent lists.
- **Sidebar visibility:** Visible or hidden. Default: Visible.
  - The setting applies while a folder context is open. Without one the article navigator is not shown, and the setting is preserved rather than changed.
- **Outline levels:** H1 only through H1–H6. Default: H1–H3.
  - Set from the H1 to H6 control in the document outline's header. See the document outline in the [Interface Model](./specification.md#interface-model).
- **Status bar visibility:** Visible or hidden. Default: Visible.
  - The setting applies while a document is open. Without one the status bar is not shown, and the setting is preserved rather than changed.
- **Article sort order:** Name, modified date, or type. Default: Name.
- **Show all files:** On or Off. Default: Off.
  - Off lists articles, the directories holding them, and directories holding no file. On also lists muted project assets and their directories and enables creation with explicit extensions and dotfile names. Verified drawings stay with their Markdown owner. See the article navigator in the [Interface Model](./specification.md#interface-model).
  - Also set from View > Show all files.
- **Update links when moving or renaming files** defaults to **Ask every time**. **Always** applies safe updates automatically. **Never** keeps the original text. Applies to navigator moves and renames, including folders and assets.
- **Always on top:** On or Off. Default: Off.
  - Set from View > Always on top. See [Always On Top](./specification.md#always-on-top).

### Files

- **Default extension for new documents:** `.md` or `.markdown`. Default: `.md`.
  - Leafdown also opens and saves `.mdown` and `.mkd` files; see [Supported Content](./specification.md#supported-content).
- **Default line ending for new documents:** LF or CRLF. Default: system dependent.
  - Windows defaults to CRLF. macOS and Linux default to LF.
- **Insert final newline on save:** On or Off. Default: On.
  - Decides the line ending after the document's last line of content. Blank lines a document ends with are saved under either choice; see [Serialization And Output](./specification.md#serialization-and-output).
- **Index file names for automatic folder open:** ordered list of file base names. Default: `readme`, `index`.
- **Ignored directories for folder scans:** directory name list. Default: `.git`, `.hg`, `.svn`, `node_modules`, `target`, `dist`, `build`, `.cache`.
  - Directory name matching is case-sensitive on Unix-like systems and case-insensitive on Windows. Matching directories and their contents are recursively skipped.
- **Connect to another host** (Windows) opens a separate connected editor. Enter the full API address and Desktop token. A loopback connection also requires the public certificate from the host.
- **Document hosting** (Windows) starts off. Choose a folder, optionally allow creating and editing or moves and deletion, then choose **Start hosting**. Only this computer can connect by default. While active, view connection details or stop hosting. The tray offers Open Leafdown, Stop hosting and Quit Leafdown.
- **Allow other devices on a private network** reveals **Easy setup** and **Manual setup**. Easy setup suggests the network and private address and a port. **Review setup** shows publication and terms choices before **Register address**. **Check again** refreshes network and certificate status. **Change address** offers a replacement or **Keep saved address**. **Disable name…** requires confirmation for an inactive name. Manual setup uses the owner’s DNS name, private IPv4 address, port, trusted PEM chain and matching private key. See [Desktop hosting](./hosting.md#allow-another-device).
- **Connected folder access** appears while hosting or when a remembered device is on file. While hosting, **Open browser pairing** accepts requests for the selected folder for two minutes. Compare the number on both screens, then **Approve** or **Deny** that request. **Close pairing** clears outstanding requests. For a one-time code or other credentials, name the client and select Browser, Desktop or Assistant. Read is selected by default. Browser and Desktop offer separate write, move and delete permissions subject to the folder's limits. Assistant reads saved Markdown and can optionally create, copy and edit documents and create folders. **Grant access** displays the credential once. For an assistant it also shows the [MCP endpoint and OAuth client ID](./remote-mcp.md). **Revoke** withdraws the selected grant. Stopping hosting clears all grants. See [Scoped host security](./architecture.md#scoped-host-security).
- **Remember this device for 30 days** is off by default and available only on a browser request that asks to be remembered. Enter a device name and approve the selected folder permissions. **Remembered devices** lists the name, origin, folder, permissions and expiry. **End session** disconnects a single session. **Revoke device** ends all sessions under that enrollment and prevents renewal even after restarting. See [Remember a personal device](./hosting.md#remember-a-personal-device).
- **Restore session:** On or Off. Default: On.
  - Automatically reopens windows left at quit or crash, including their assigned retained folder sessions. Turning it off clears automatic restart state and unnamed sessions; bookmarks and retained folder drafts remain available. See [Kept Session](./specification.md#kept-session).
- **When dropping a folder:** Open or Insert folder link. Default: Open.
- **When dropping a Markdown file:** Open or Insert file link. Default: Open.
  - Both settings apply to external drops over the editor. The navigator imports copies, Welcome opens files and folders, and the tab strip opens supported Markdown files. Dragging from the navigator into editable text inserts links at the indicated position.
- **Clear all history:** Confirm permanent removal of saved Markdown revisions on this computer. See [Local Document History](./specification.md#local-document-history).
- **Assistant setup** on Windows: Choose local stdio or hosted HTTPS. Copy a configuration for a local client or follow the HTTPS setup through **Connected folder access**. See [Local assistant access](./specification.md#local-assistant-access).

### Editor

- **Auto pair brackets and quotes:** On or Off. Default: On.
- **Display line numbers for code blocks:** On or Off. Default: Off.
  - Every code block numbers its lines from 1 in a gutter beside the code. An empty line has its own number, and an empty block shows 1.
  - A soft-wrapped line keeps one number, on its first row. The gutter stays in place while long lines scroll horizontally.
  - The numbers are presentation only. They cannot be selected, and they are left out of copied text, saved Markdown, word and character counts, and what assistive technology reads. Changing the setting updates open documents without modifying them.
- **Soft wrap for code blocks:** On or Off. Default: Off.
- Both settings can also be toggled from the code block options menu. [Blocks](./specification.md#blocks) describes the controls.

- **Hex color previews** defaults to Underline. Mixed uses swatches in inline code and underlines in code blocks.

### Appearance

- **Accent color:** Neutral, Red, Orange, Amber, Emerald, Cyan, Blue, Violet, or Fuchsia. Default: Neutral.
- **Appearance theme:** System, Light, or Dark. Default: System.
- **File icons:** Neutral or Colored. Default: Neutral.
  - Sets the article navigator's file and folder icons. Colored draws folders in amber and gives articles and each other file type a color of their own, independent of the accent color. See [Interface Model](./specification.md#interface-model).
- **Document font:** Inter, IBM Plex Sans, Atkinson Hyperlegible Next, Literata, or System. Default: Inter.
  - Every font but System ships with Leafdown, so it looks the same on every platform. System uses the platform's ordinary sans-serif text font. Code and Markdown source keep their monospace font.
  - Each option in the list is shown in its own font.
- **Text size:** 14 px, 16 px, 18 px, or 20 px. Default: 16 px.
  - Sets the base size of document text. Headings, code, tables, footnotes, and other document text keep their size relative to it.
- **Line spacing:** Compact (1.5), Default (1.75), or Relaxed (2). Default: Default.
  - Applies to paragraphs, lists, and blockquotes. Headings and code blocks keep their own line height.
- Document font, text size, and line spacing apply to document content only. A preview beneath them shows a short sample set with the current choices. See [Document Typography](./specification.md#document-typography).
- **Render/editor theme:** code highlight theme and related editor rendering preferences beyond document typography. Default: Leafdown default theme. (Deferred)

## Command Surfaces

Menus, keyboard shortcuts, the context popup, and the command palette share command IDs and state. Execution follows the interaction ownership in [Architecture](./architecture.md#editor-architecture). Availability and checked states are defined in [Command State](#command-state).

### Menu Commands

Shortcuts use `Mod` as the primary platform modifier (`Ctrl` on Windows/Linux, `Command` on macOS).

#### File Menu

- **New** (`Mod+N`)
- **New window** (`Mod+Shift+N`)
- **Open...** (`Mod+O`)
- **Open folder...** (`Mod+Shift+O`)
- **Bookmarks…**: manage file and folder shortcuts, open documents or folder sessions, and recover retained drafts. Open in new window is the last row context-menu action, below a separator. Also available in the navigator header and on welcome; individual bookmarks appear in the command palette. No default shortcut.
- **Bookmark file** or **Remove bookmark** for the active saved document. Also available by right-clicking a Markdown file in the navigator. No default shortcut.
- **Open recent**
  - **Recent files**
  - **Recent folders**
  - **Clear recent items**
- **Save** (`Mod+S`)
- **Save as...** (`Mod+Shift+S`)
- **Save a copy…** (no default shortcut)
- **Open file location**
- **Reveal in sidebar**
- **Export**
  - **Export as PDF...** (Deferred)
  - **Export as HTML...**
- **Print...** (`Mod+P`, Deferred)
- **Preferences...** (`Mod+,`)
- **Close document** (`Mod+W`)
- **Reopen closed tab** (`Mod+Shift+T`)
- **Close folder**
- **Park folder session**
- **Close window** (`Alt+F4`)
- **Quit** (`Mod+Q`)

#### Edit Menu

- **Undo** (`Mod+Z`)
- **Redo** (`Mod+Y`, `Mod+Shift+Z`)
- **Cut** (`Mod+X`)
- **Copy** (`Mod+C`)
- **Paste** (`Mod+V`)
- **Copy as**
  - **Plain text**
  - **Markdown**
  - **HTML**
  - **Rich text**
- **Paste as**
  - **Plain text** (`Mod+Shift+V`)
  - **Markdown**
  - **Rich text / formatted text**
- **Delete**
  - **Delete** (`Delete`): Removes a structural block selection as one range. `Backspace` does the same while that selection is active.
  - **Delete block** (Deferred)
  - **Delete sentence**
  - **Delete word backward** (`Mod+Backspace`)
  - **Delete word forward** (`Mod+Delete`)
- **Select**
  - **Select all** (`Mod+A`): Selects the whole document immediately from the Edit menu. In a focused ordinary editor, `Mod+A` progressively selects the nearest block, its siblings, containing scopes, and then the document.
  - **Select block** (Deferred)
  - **Select sentence**
  - **Select word**
- **Jump**
  - **Go back** (`Alt+Left`) returns to the previous link location.
  - **Go forward** (`Alt+Right`) retraces a jump after going back.
  - **Jump to top** (`Mod+Home`)
  - **Jump to bottom** (`Mod+End`)
  - **Jump to selection**
  - **Jump to line start** (`Home`)
  - **Jump to line end** (`End`)
  - **Jump to footnote definition**
- **Link**
  - **Go to link** (`F12`) opens the link or jumps to its heading.
  - **Copy destination**: Copies the destination of the link in context.
  - **Remove link**: Leaves the link in context as its label's text.
  - **Choose file...**: Picks a local file and points the inline link in context at it.
- **Rename footnote**: Selects the complete label of the footnote definition in context for replacement, moving to the definition first when invoked from a reference.
- **Replace image...**: Picks a local image file and points the standalone image in context at it.
- **Move block up** (`Alt+Up`): Moves a selected sibling range within its parent.
- **Move block down** (`Alt+Down`): Moves a selected sibling range within its parent.
- **Preview color, footnote or linked document** (`Mod+Alt+P` in the focused editor): Opens a color preview with copy actions at a hex color in code. A footnote or linked document preview keeps focus in the editor. See [Links](./specification.md#links).
- **Insert block at current boundary** (`Mod+Alt+I` in the focused editor): Opens the gutter's insertion menu after the current eligible block. It holds the context popup's Insert groups, with the blocks the parent does not accept disabled; between list items, it offers a sibling list item alone.
- **Line ending**
  - **Windows line ending (CRLF)**
  - **Unix line ending (LF)**
  - **Insert final newline on save**
- **Encoding**
  - **Save with encoding**
    - **The encoding the file was read in**: Named after that encoding, such as `Windows-1252`, and shown only when it is neither form of UTF-8.
    - **UTF-8**
    - **UTF-8 with BOM**
  - **Reopen with encoding**: A submenu of the encodings a file can be reopened in, starting with UTF-8, and marking the one it was read in. Available for a saved document whose file has no byte order mark.
- **Find and replace**
  - **Find...** (`Mod+F`): Opens the search surface with its query field focused.
  - **Find next** (`F3`)
  - **Find previous** (`Shift+F3`)
  - **Replace...** (`Mod+H`): Opens the search surface with its replace row showing.
  - **Find in folder...** (`Mod+Shift+F`): Opens the folder search view in the sidebar with its query field focused.
  - **Replace in folder...** (`Mod+Shift+H`): Opens the folder search view with its replace field showing.

The search surface's own keys are `Enter` and `Shift+Enter` in the query field for the next and previous match, `Enter` in the replacement field for `Replace`, `Mod+Alt+Enter` there for `Replace all`, and `Escape` to close it. [Find And Replace](./specification.md#find-and-replace) describes the behavior.

In the folder search view, `Enter` in the query field searches at once and `ArrowDown` moves into the results. The results take one tab stop: `ArrowUp`, `ArrowDown`, `Home`, and `End` move between rows, `ArrowRight` and `ArrowLeft` expand and collapse a file or move between a match and its file, `Enter` or `Space` toggles a file or opens a match, and `Escape` closes the view. With the replace field showing, `Enter` in the replacement field plans again at once and `Mod+Alt+Enter` there runs `Replace all`. [Find In Folder](./specification.md#find-in-folder) and [Replace In Folder](./specification.md#replace-in-folder) describe the behavior.

#### Insert Menu

Separators distinguish text and metadata; Link, Image, and Footnote; lists and containers; and code, tables, and rules.

- **Paragraph**
- **Heading**
  - **Heading 1**
  - **Heading 2**
  - **Heading 3**
  - **Heading 4**
  - **Heading 5**
  - **Heading 6**
- **Frontmatter**
  - **YAML**
  - **TOML**
  - **JSON**
- **Link** (`Mod+K`)
- **Image**
- **Drawing frame...** (see [Drawing Commands](#drawing-commands))
- **Footnote**: Inserts a reference with a new generated label at the caret or after the selected text, appends its empty definition to the document, and moves the caret into the definition.
- **Ordered list**
- **Unordered list**
- **Task list**
- **Blockquote**
- **Callout**: Lists the types of the dialect the document's callouts share, or GitHub alert types when there are none or more than one dialect. After a separator, submenus labeled **GitHub alert**, **MkDocs**, **Docusaurus**, and **VitePress** offer the other dialects' types; the dialect listed first has no submenu of its own. Choosing a type inserts an empty callout in that dialect after the document block holding the selection, with no title, `!!!` for MkDocs, and a three-colon fence for Docusaurus and VitePress.
- **Code block**
- **Table**
- **Horizontal rule**

#### Format Menu

- **Strong** (`Mod+B`)
- **Emphasis** (`Mod+I`)
- **Strikethrough** (`Mod+Alt+X`)
- **Inline code** (`Mod+E`)
- **Clear inline formatting** (`Mod+\\`)
- **Paragraph** (`Mod+Alt+0`)
- **Heading**
  - **Heading 1** (`Mod+Alt+1`)
  - **Heading 2** (`Mod+Alt+2`)
  - **Heading 3** (`Mod+Alt+3`)
  - **Heading 4** (`Mod+Alt+4`)
  - **Heading 5** (`Mod+Alt+5`)
  - **Heading 6** (`Mod+Alt+6`)
- **Increase heading level**
- **Decrease heading level**
- **Ordered list** (`Mod+Alt+7`)
- **Unordered list** (`Mod+Alt+8`)
- **Task list** (`Mod+Alt+9`)
- **Increase list indent** (`Tab`)
- **Decrease list indent** (`Shift+Tab`)
- **Toggle task checked** (`Mod+Enter`)
- **Blockquote** (`Mod+Shift+B`)
- **Code block** (`Mod+Alt+C`)
- **Code block language...**: Opens the language picker for the fenced code block in context, as clicking its language badge does.
- **Callout**
  - **The callout's types**: Lists the types of the callout in context's dialect and marks the one it has. Choosing one changes the callout to it.
  - **Callout opens expanded**: Switches the MkDocs admonition in context between `???` and `???+`.
- **Table**
  - **Delete table**
  - **Add row above**
  - **Add row below**
  - **Add column before**
  - **Add column after**
  - **Move row up**
  - **Move row down**
  - **Move column left**
  - **Move column right**
  - **Delete row**
  - **Delete column**
  - **Column alignment**: Lists Default, Left, Center, and Right and marks the alignment every column in context shares. Choosing one aligns those whole columns; Default removes the alignment marker.
  - **Copy table** (Deferred)
- **Clear block formatting**

#### View Menu

- **Drawing surface** (see [Drawing Commands](#drawing-commands))
- **Command palette...** (`Mod+Shift+P`)
- **Toggle sidebar** (`Mod+Shift+E`)
- **Toggle status bar**
- **Next tab** (`Mod+Tab` / `Mod+PageDown`)
- **Previous tab** (`Mod+Shift+Tab` / `Mod+PageUp`)
- **Keep tab** (`Mod+Shift+K`)
- **Outline** (Deferred)
- **Zoom in** (`Mod+=`)
- **Zoom out** (`Mod+-`)
- **Reset zoom** (`Mod+0`)
- **Full width** (checked when all documents use the available editor width)
- **Always on top**
- **Full screen** (`F11`)
- **Fold or unfold section** (`Mod+.`)
- **Appearance**
  - **System**
  - **Light**
  - **Dark**
- **Theme** (Deferred)
- **Sort articles by**
  - **Name**
  - **Modified date**
  - **Type**
- **Show all files**
- **Collapse all folders**
- **Expand all folders**

`Go to tab 1` through `Go to tab 8` (`Mod+1` through `Mod+8`) and `Go to last tab` (`Mod+9`) are not in a menu; they are run from their shortcuts or the command palette.

`Callout...` and `Callout type...` are not in a menu either. Run from the command palette, they open the searchable callout type list for a new callout or for the callout in context.

#### Help Menu

- **What's new...**
- **Keyboard shortcuts** (`Mod+/`): Opens the [keyboard shortcuts reference](./specification.md#keyboard-shortcuts-reference).
- **Getting started**
- **Markdown reference**
- **File and folder workflows**
- **Settings reference**
- **Report issue**
- **Request feature**
- **Changelog**
- **Check for updates**: Reports whether a newer release exists and offers to open its page; see [Update check](./specification.md#update-check).
- **Support / Donate** (Deferred)
- **Open DevTools**
- **Diagnostics...**
- **About** includes **Licenses**, which shows bundled notices and, for release builds, the source archive for the running version.

`What's new...` opens on the running version's bundled release notes, led by that release's highlights when it names any, or a no-notes state when none are available, and pages to any earlier release's notes. `Changelog` shows the complete bundled changelog. Both are read-only dialogs and work without a network connection.

`Diagnostics...` opens a dialog that shows app version, platform, log location, retention settings, and local-only privacy notes. Its copied summary includes app, platform, and current diagnostic-run metadata only. The dialog can open Leafdown's app-owned local diagnostic log directory. Local logs may include user content when captured error messages or stack traces include it.

The four documentation commands have no default shortcut. Each opens its bundled page in the read-only Help dialog. See [Help](./specification.md#help) for navigation and focus behavior.

For diagnostic log format and ownership, see [Architecture](./architecture.md#backend-responsibilities).

### Command Palette

`View > Command palette...` and `Mod+Shift+P` open a searchable list of registered application and editor commands. Results show the command label, its menu path, and its registered shortcut when present. Unavailable commands remain visible; contextual reasons appear when they add useful detail.

The palette searches command labels and menu paths. Its keyboard and focus behavior is specified in [Specification](./specification.md#command-palette).

### Context Popup

The context popup is a contextual menu triggered by a pointer or keyboard selection, right-click, or `Shift+F10` and the `Menu` key within the editor.

- Right-click inside an existing selection keeps the selection.
- Right-click outside a selection uses the editor's normal pointer handling to place the caret at the clicked location; the popup does not perform a second coordinate-based caret move.
- `Escape`, typing, or clicking outside closes it, as does `Tab` while focus is inside it. Scrolling does not close it.

#### Popup Contexts

The popup offers the actions of the context it opens in, one row or submenu per group, in this order. A command unavailable within its context stays visible but disabled.

Outside tables, block movement uses separate full-width rows labeled `Move block up` and `Move block down`. Other rows with one or two actions show text: `Rename` and `Go to` for footnotes, `Language...` for a code block's language, and `Opens expanded` for a callout's authored disclosure. Paste, Replace image, and a link's actions keep their command labels, and each link action takes a row of its own. The full command name remains the accessible name.

- **Caret:** Paste; Block type; Lists & quote; Insert.
- **Text selection:** Cut, Copy, Paste, Delete; Strong, Emphasis, Inline code, Link; Block type.
- **Structural block selection:** Cut, Copy, Paste, Delete; Move block up; Move block down; Block type; Lists & quote; Insert.

`Block type` holds Paragraph and Heading 1 through Heading 6. `Lists & quote` holds Blockquote, Ordered list, Unordered list, and Task list. `Insert` groups Paragraph under Text, a compact H1 through H6 picker under Heading, Blockquote, Callout, Ordered list, Unordered list, and Task list under Lists & containers, and Image, Code block, Table, and Horizontal rule under Objects. Every heading choice retains its full accessible name. Its `Callout` has the same structure as the menu bar's `Insert > Callout`: the inferred dialect's types, a separator, and submenus for the other dialects, each type with the icon a callout of that type shows.

The construct holding the whole caret or selection narrows its context:

- **Code block or frontmatter:** Leaves out Strong, Emphasis, Inline code, and Link.
- **Table:** The popup starts with row and column scope selectors. The second row offers Add row above, Add row below, Move row up, Move row down, and Delete row in row scope, or Add column before, Add column after, Move column left, Move column right, Align left, Align center, Align right, and Delete column in column scope. These actions use icon buttons with accessible names and tooltips. An alignment button is pressed while every column in context has that alignment, and choosing a pressed one returns the columns to the default. A selection gets Cut, Copy, Paste, Delete, Strong, Emphasis, Inline code, and Link on one row. A caret gets Paste and Insert. Delete table is last and replaces the scope's delete button when both would remove the entire table. Block type and Lists & quote are omitted.

An object's actions follow the clipboard actions, each shown only while it is available:

- **Footnote:** Rename footnote, Jump to footnote definition.
- **Image:** Replace image...
- **Link:** Go to link, Copy destination, Remove link, Choose file... In a table, they share one row of icon buttons.
- **Code block** offers Copy code. Fenced blocks also offer Code block language...
- **Callout:** Callout opens expanded, which shows as pressed while the admonition is written `???+`.

A callout in context also adds a `Callout type` submenu before Block type. It lists the types `Format > Callout` lists, each with its icon, and marks the callout's type.

### Article Navigator Context Menu

Right-click a row, the folder name, or empty space. Press `Shift+F10` or `Menu` on a focused row or the folder name for the same actions. Each group after the first starts with a separator. See [Article Navigator Actions](./specification.md#article-navigator-actions).

| Target | Group 1 | Group 2 | Group 3 | Group 4 | Group 5 | Group 6 | Group 7 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Markdown file | Open, Open in background tab, Open in new window, Bookmark file or Remove bookmark | Cut, Copy, Copy as | Duplicate, Move to…, Copy to… | Open file location | Rename, Delete |  |  |
| Folder | New file, New folder | Open in new window, Bookmark folder or Remove bookmark | Find in this folder..., Replace in this folder... | Cut, Copy, Paste, Copy as | Duplicate, Move to…, Copy to… | Open folder location | Rename, Delete |
| Other file | Open externally | Cut, Copy, Copy as | Duplicate, Move to…, Copy to… | Open file location | Rename, Delete |  |  |
| Possible drawing without verified ownership | Copy as | Open file location |  |  |  |  |  |
| Multiple entries | Cut, Copy, Copy as | Duplicate, Move to…, Copy to… | Delete |  |  |  |  |
| Empty space or folder name | New file, New folder | Paste | Find in folder..., Replace in folder... | Sort articles by, Show all files, Collapse all folders, Expand all folders | Open folder location, Copy path |  |  |

Before these groups, every row offers **Select** or **Deselect**. Row and root menus offer **Selection** with **Select all** (`Mod+A`), **Select none** (`Escape`) and **Invert selection**. These commands include off-screen rows and exclude filtered and collapsed children. A selected row targets the selection, while another row targets only itself.

On Windows, **Cut** (`Mod+X`) and **Copy** (`Mod+C`) place the selection or focused entry on the system clipboard. **Paste** (`Mod+V`) accepts files at a single folder or the project root. With a cut pending, `Escape` cancels it before clearing a selection.

**Copy as** lists **Filename** for files, **Folder name** for folders or **Name** for a mixed selection, followed by **Path** and **Relative path**. After a separator, it offers **Markdown link** and **Wiki link** when the format applies to every target. Possible drawings offer name and path formats for recovery.

Drag a row or selection onto a folder to move it. Hold `Ctrl` when releasing to copy. The folder header and blank space below the rows target the project root. Hover over a folder to expand it or near either end of the list to scroll. `Escape` cancels the drag and keeps the selection.

Drag a row onto editable document text to insert links for the selected paths in tree order, including selected children. After a drop, `Mod+Z` undoes the insertion as a group.

Drop files or folders from your file manager onto a navigator folder to import copies there. Drop on the header or empty space to import into the project root. File rows reject external drops. **Show all files** reveals imported assets.

With focus in the tree, **Duplicate** (`Mod+D`) copies the selection or focused entry beside each original. **Move to…** and **Copy to…** open a searchable destination picker with **New folder** and **Browse…**. Neither has a default shortcut. A separately selected possible drawing disables Duplicate, Move to…, Copy to… and Delete. `F2` renames a single editable target. On an ordinary asset, `Delete` asks to move it to Trash and `Enter` requests the system app. Leafdown reports blocked types and unavailable applications.

The **Sort articles by** submenu selects Name, Modified date, or Type. **Show all files** reflects the current setting with a checkmark.

### Search, Welcome and Bookmark Context Menus

Right-click the row or press `Shift+F10` or `Menu` while it has focus. A separator divides adjacent groups.

| Target | First group | Second group | Third group |
| --- | --- | --- | --- |
| Search file heading | Open in new tab, Open in background tab | Reveal in sidebar, Open file location | Copy path, Copy relative path |
| Search match | Open match, Open match in new tab | Copy match | Copy path, Copy relative path |
| Recent file on Welcome | Open | Open file location, Copy path | Remove from recent files |
| Recent folder on Welcome | Open | Open folder location, Copy path | Remove from recent folders |
| Bookmark on Welcome, in the picker or in the dialog | Edit, Remove bookmark | Open in new window |  |
| Current unbookmarked folder in the picker or dialog | Bookmark folder |  |  |

**Reveal in sidebar** appears when the file is in the current tree. **Copy relative path** uses the searched folder as its base. Unavailable matches disable both opening actions and **Copy match**.

### Document Tab Context Menus

Right-click a tab or press `Shift+F10` or `Menu` on the focused tab. Actions apply to that tab. The menu shows an application shortcut only when it applies to the target.

| Group | Items in order | Availability |
| --- | --- | --- |
| Preview | Keep tab | Preview tabs. |
| File review | Review file… | Files that changed on disk or went missing. |
| Save | Save, Save as..., Save a copy… | Save is enabled for unsaved or untitled documents. Save as... and Save a copy… are always available. |
| Location | Reveal in sidebar, Open file location | Saved files. Reveal in sidebar requires a file in the current navigator. |
| Copy | Copy path, Copy relative path | Saved files. Copy relative path requires a file within the current folder. |
| Reorder | Move left, Move right | Each action requires a neighboring tab in that direction. |
| Close | Close, Close others, Close tabs to the right, Close all | Each action requires at least one applicable tab. |

The menu on unused tab-strip space offers **New document**, **Open...**, and **Close all tabs**. See [Tab actions and closing behavior](./specification.md#interface-model).

### Drawing Commands

No global shortcut or setting is added.

| Surface | Command or key | Availability and state |
| --- | --- | --- |
| Insert menu, block insertion and command palette | **Drawing frame...** | At a boundary accepting a standalone frame. Offer **New frame** or a named existing frame. |
| Tab bar, View menu and command palette | **Drawing surface** | Active document, including an untitled document or a drawing without linked frames. An unavailable drawing offers recovery. |
| Selected preview | **Open drawing**, Enter or double-click | Open fitted to the linked frame. Offer **Retry** or **Relink frame...** for a broken reference when applicable. |
| Selected preview | **Edit description...**, **Remove from page** | Affect only the selected occurrence, including unresolved references. |
| Drawing dialog | **Fit drawing**, **Zoom to selection**, **Objects** | Fit all content, fit the current selection or open the object list. |
| Selected frame | **Insert into Page** | Requires a valid prose boundary. |
| Drawing dialog | **Select / Hand**, **Frame**, **Connector**, **Link**, **Note**, **Pen / Highlighter**, **Eraser**, **Shape**, **Image** | Show the active tool and choices. Present object-specific styling and label actions on selection. |
| Drawing dialog | **Delete frame**, **More drawing actions > Delete drawing…** | Deleting a linked frame requires confirmation to remove its previews. Delete the whole drawing only after removing all references and confirming the move to Trash. |
| Drawing dialog | **Undo** (`Mod+Z`), **Redo** (`Mod+Y`, `Mod+Shift+Z`) | Require corresponding history in the focused drawing or text editor. |
| Drawing dialog | **Save** (`Mod+S`), **Save as** (`Mod+Shift+S`) | Use the owning document and its drawing. |
| Drawing dialog | **Done**, Escape | Close after nested controls or unfinished gestures have yielded focus. |

## Command State

Availability rules apply to implemented commands across menus, keyboard shortcuts, the context popup, and the command palette. Implemented commands are active by default unless disabled by context or build constraints; inactive commands are disabled rather than hidden.

A submenu trigger carries the same state as the commands behind it: it is disabled when every one of them is disabled, and enabled while at least one remains available. A submenu that would open with nothing to act on does not open.

### Contextual Availability

#### Document State

- `Save as`, `Save a copy…`, `Close document`, and all `Edit`, `Insert`, and `Format` commands are disabled when no document is open.
  - Exception: `Insert final newline on save` remains enabled because it controls a global save setting rather than active editor content.
- `Export`, `Print`, and `Outline` are disabled when no document is open.
- `Save` is disabled when no document is open, or when the document is clean, already saved, and not in the preview tab.
- `Next tab` and `Previous tab` require a second open document; they move in tab order and wrap at either end. `Go to tab 1` through `Go to tab 8` require a tab at that position, and `Go to last tab` requires an open document. `Keep tab` requires the active tab to be the preview tab.

#### Selection And Editor State

- `Cut`, `Copy`, and `Copy as` require a selection.
- `Undo` and `Redo` require available editor history.
- `Jump to selection` requires a selection.
- `Jump to footnote definition` requires a footnote reference at the caret whose label a definition in the document answers to.
- `Footnote` in the Insert menu requires a caret or text selection whose end can hold an inline footnote reference, so it is unavailable in code blocks, footnote definition labels, and structural block or node selections.
- `Insert > Frontmatter` is available only when an active document has no frontmatter block. It has no default shortcut.
- `Rename footnote` requires the caret or selection within a footnote definition label, or a footnote reference at the caret whose label exactly one definition in the document answers to.
- `Replace image...` requires a standalone inline image whose source is projected, a selection of exactly that image, or a structural block selection of one paragraph holding only that image. An image inside a link label and a reference image do not offer it.
- `Go to link`, `Copy destination`, `Remove link`, and `Choose file...` require one link holding the caret or the whole selection, including a link whose projected source still spells one complete link. `Go to link` and `Copy destination` require a destination, `Remove link` is not offered for an autolink, and `Choose file...` requires an inline Markdown link rather than a reference link, autolink, or wiki link.
- `Delete block` requires an active block.
- `Move block up` and `Move block down` require a structural block selection with an adjacent valid sibling in that direction.
- `Delete word backward`, `Delete word forward`, and `Select word` require a word at or adjacent to the caret.
- `Delete sentence` requires a text caret or selection within one run of text, which a textblock edge, hard break, inline object, or active source projection's edge ends, and that run must hold text. `Select sentence` also requires that the selection does not already cover whole sentences. Both are unavailable in code blocks, frontmatter, footnote definition labels, reference definition fields, and structural block, node, or table cell selections, and have no default shortcut.
- `Increase list indent` and `Decrease list indent` require a list item and a valid indentation change.
- `Toggle task checked` requires a task list item.
- `Copy code` in the context popup or command palette copies the body of the single code block containing the caret or selection, or the entire selected code block without its fences.
- `Code block language...` requires the caret or selection within one fenced code block, or a structural block selection of exactly one; indented code does not offer it.
- `Callout type...`, and the submenus that change a callout's type, require the caret or selection within one callout, or a structural block selection of exactly one; they act on the innermost callout holding the selection. `Callout opens expanded` also requires that callout to be an MkDocs admonition written with `???` or `???+`.
- `Clear inline formatting` requires supported inline formatting in the selection or an active marked inline element.
- `Clear block formatting` requires removable block formatting in the current or selected blocks.
- `Increase heading level` and `Decrease heading level` require a heading that can move in the requested direction.
- `Fold or unfold section` requires the caret or selection within one code block long enough to collapse, in a heading with a section to fold, or inside a heading's section; it collapses or expands that code block, or else acts on that heading, or on the innermost heading whose section holds the caret. It is unavailable while the whole document is selected.

#### Table State

- Table commands require the caret or selection inside a table.

#### File And Folder State

- `Open file location` requires an active saved document path. If the native file reveal fails because the path is missing or inaccessible, Leafdown shows an error.
- `Reveal in sidebar` requires a folder context and an active saved article in the article navigator.
- `Close folder` removes the folder context and keeps all tabs open.
- `Park folder session` requires a retained folder session and parks its tabs and drafts for reopening.
- `Reopen closed tab` requires a closed tab in the current window's history. It is available even without an open document or folder.
- `Clear recent items` requires at least one recent file or folder.
- `Toggle sidebar`, `Sort articles by`, `Show all files`, `Collapse all folders`, and `Expand all folders` require a folder context and an available article navigator.
- `Find in folder` and `Replace in folder` require a folder context, with or without an open document.

#### Search

- `Find next` and `Find previous` require a query entered for the active document. The query outlasts closing the search surface.

### Checked And Radio State

Use checkmarks for boolean command state and radio groups for mutually exclusive choices.

#### Boolean State

- `Insert final newline on save` reflects the global save setting. It remains available without an active document.
- `Toggle sidebar` reflects global sidebar visibility while it is available.
- `Toggle status bar` reflects global status bar visibility.
- `Show all files` reflects the global show-all-files setting while it is available.
- `Always on top` reflects the global always-on-top setting, which Leafdown records only after the window accepts the change.
- `Full screen` reflects current window state.
- `Callout opens expanded` reflects whether the MkDocs admonition in context is written `???+`, in the menu bar, the command palette, and the context popup.

#### Radio State

- `Line ending` is a radio group for the active document with CRLF and LF choices.
- `Save with encoding` is a radio group for the active document with, when it is neither form of UTF-8, the encoding the file was read in, then UTF-8 and UTF-8 with BOM.
- `Reopen with encoding` is a radio group marking the encoding the active file was read in.
- The types in `Format > Callout` and the context popup's `Callout type` are a radio group marking the type of the callout in context.
- `Appearance` is a radio group for the global appearance theme: `System`, `Light`, or `Dark`.
- `Theme` is a radio group for the global render/editor theme when implemented.
- `Sort articles by` is a radio group for the global article sort order.

#### Formatting State

- Other formatting commands do not expose live checked state until that behavior is intentionally designed.
