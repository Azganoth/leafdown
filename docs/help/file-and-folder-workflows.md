# File and folder workflows

Browse notes without losing your place, keep the documents you need, and search or export your work. Your open documents and the navigator's folder are separate: opening a file elsewhere does not replace an already open folder.

## Open and revisit

- **Open one document:** **File > Open...** (`Mod+O`) accepts `.md`, `.markdown`, `.mdown`, and `.mkd`. With no folder open, its parent becomes the navigator's folder.
- **Browse a folder:** **File > Open folder...** (`Mod+Shift+O`) scans for Markdown articles. It opens a matching root-level index file, such as `readme` or `index`, if present. Ignored directories are skipped.
- **Start a note:** **File > New** (`Mod+N`) creates an untitled tab. No file is written until you save.
- **Revisit a path:** Choose it on the welcome screen or under **File > Open recent**. Turn on **Record recent files and folders** to keep a history of standalone files and folders you open. Files inside the current folder are already available in the navigator. Right-click a recent file or folder on Welcome to open its location, copy its path or remove it from history. The remove button on the row does the same. Your files stay in place.

On Windows, Leafdown is available in File Explorer's **Open with** menu and **Settings > Apps > Default apps** after installation. Installing does not change your default app. Opening an associated file starts Leafdown or brings it forward; starting Leafdown again without a path opens a new window.

From a terminal, pass a file or folder as the first argument. For example, `leafdown.exe "C:\My Notes"` opens the folder in the navigator and previews its index file if present. Use `leafdown.exe .` to open the current directory.

## Browse from the document path

Select a folder or filename below the tabs to browse its siblings. Select a folder in the picker to see what it contains. Select a Markdown file to open it in the current tab, or middle-click to open it in another tab. Use **Go back** and **Go forward** to return to documents you were reading. If the current tab has unsaved changes, Leafdown offers to save and replace it, open the other file in a new tab, or cancel.

## Bookmark files and folders

Open **Bookmarks** in the navigator header, on Welcome or through **File > Bookmarks…**. Search by name or path. The current folder appears first. Hover over a name to see its full path. The tab count beside a closed folder tells you how many tabs it will reopen.

Choose the outline bookmark to **Bookmark folder**. To remove a shortcut, hover over the row or focus it with the keyboard, open the actions menu and choose **Remove bookmark**. Your tabs, drafts and files stay intact in every window.

To bookmark a Markdown file, right-click it in the navigator and choose **Bookmark file**. For the active saved document, use **File > Bookmark file**. Choose **Remove bookmark** in the same menu to undo this.

To bookmark a subfolder, right-click its row or focus it and press `Shift+F10`. Choose **Bookmark folder**. The shortcut uses the folder's name and appears in Bookmarks in every window. Choose **Remove bookmark** on the same row to remove the shortcut while keeping its session and drafts.

To add a shortcut anywhere on your computer, choose **Add bookmark…**, then **File** or **Folder**. Type the path or use the picker. Keep the suggested name or enter your own, then choose **Add bookmark**. The saved shortcut receives focus without opening the destination. If your search would hide it, Leafdown clears the search.

Choose a file bookmark to open a regular tab. Leafdown keeps the navigator as it was, including when opening from Welcome. If a window already has that tab, Leafdown brings it forward. If a parked session has it, Leafdown moves that tab and its unsaved edits into the receiving window. The other tabs stay parked. This also applies to **Open in new window**. Bookmarking a file alone does not keep its drafts.

File bookmarks follow renames in Leafdown, including changes to a parent folder. If Leafdown cannot open a file, the shortcut stays in the list. Right-click a bookmark on Welcome, in the picker or in the Bookmarks dialog for **Edit**, **Remove bookmark** and **Open in new window**. You can also focus the row and press `Shift+F10` or `Menu`. Editing a shortcut leaves your documents and open folder in place. If another window changes the shortcut while you edit, close the form and choose **Edit** again to see the latest details.

Choose a folder bookmark to open its session with its own tabs and drafts, including untitled notes and documents outside the root. Choose **File > Close folder** to close the navigator and keep editing every tab. Choose **File > Park folder session** to leave those tabs and drafts with the retained folder. Switching preserves the current retained session first; a failure leaves that work open. Restoring starts a fresh undo history. Entering from an unnamed session asks about its unsaved changes before replacing its tabs. A session already open elsewhere brings its window forward.

Choose **Open in new window** on a Markdown file row to open an unowned file separately. If it is already open or has a retained draft, Leafdown brings its owning window or session forward.

Choose **Open in new window** on a folder row to keep browsing the current folder while opening the subfolder's session. This works without a bookmark. If the subfolder is already open, Leafdown brings its window forward.

Removing a folder bookmark keeps its session available when you reopen the folder path. **Recover drafts…**, below Add bookmark, lists closed sessions with unsaved text, even if they no longer have bookmarks or their folders are missing. Recovered documents remain unsaved until you save them. Bookmarks and retained drafts are independent of recent history. **Restore session** controls which windows reopen automatically at startup; turning it off does not discard retained folder drafts. Only **Save** writes a Markdown file.

## Work with tabs

Opening a file through Open, recent items, a drop, or the operating system gives it an ordinary tab after the active one. These actions switch to the existing tab if the file is already open.

Single-clicking an article in the navigator, a folder-search result, a link, or a folder's index opens a **preview tab**, named in italics. Choosing another such document can reuse that tab. Editing, saving, double-clicking the tab or navigator row, or **View > Keep tab** (`Mod+Shift+K`) makes it an ordinary tab. Unsaved work is never replaced by a preview.

![An italic preview tab beside a kept tab; choosing another article reuses only the preview.](illustrations/tabs.svg)

Drag a tab and release it in the gap as neighboring tabs slide aside, or choose **Move left** or **Move right** from its context menu. Hold the pointer near the edge of a crowded tab strip to scroll while dragging. The current document stays selected.

Each tab keeps its unsaved edits, undo history, position, and search. A dot marks unsaved changes. Use one action at a time:

- **Next tab:** **View > Next tab**, `Mod+Tab` or `Mod+PageDown`.
- **Previous tab:** **View > Previous tab**, `Mod+Shift+Tab` or `Mod+PageUp`.
- **Jump by position:** `Mod+1` through `Mod+8`; `Mod+9` selects the last tab. These commands are also in the command palette, not a menu.
- **Close the active tab:** **File > Close document**, `Mod+W`. Its close button and a middle click work too. Unsaved changes prompt before the tab closes.
- **Move a tab to its own window:** Choose **Open in new window** from its tab menu. The new window takes the document and any unsaved edits. The original window keeps its other tabs.
- **Discard edits and keep the tab open:** Choose **Discard changes…** from the **Unsaved** status bar menu or from the saved file's tab menu. Confirm to reload the saved file. For untitled drafts, close the tab to discard them. For changed or missing files, use **Review file…**.
- **Reopen a closed tab:** **File > Reopen closed tab**, `Mod+Shift+T`. The most recently closed saved file in this window returns to its former place in the tab strip when possible. Repeat to reopen earlier tabs. Leafdown opens the saved file, so any edits you discarded stay discarded.

Right-click a tab, or focus it and press `Shift+F10` or `Menu`, to save its document, find a saved file in the sidebar or file manager, copy its path, or close tabs. The current document stays selected while you manage another tab, unless you close it. **Close others** keeps the tab you opened the menu on, and **Close tabs to the right** follows the order you see. If any affected tabs have unsaved text or drawings, Leafdown names them in one prompt. Cancel keeps every tab open.

Right-click the unused space in the tab strip for **New document**, **Open...**, or **Close all tabs**. Closing all tabs keeps the folder open in the navigator.

Newly opened documents begin at the top. Heading links and search results bring their target into view instead.

To compare documents side by side, see [Work in more than one window](#work-in-more-than-one-window).

## Work in more than one window

1. Choose **File > New window** (`Mod+Shift+N`).
2. Open another folder or document there. Tabs, folder, navigator, folder search, and zoom belong to each window. Settings and recent items are shared.
3. Arrange the windows side by side with your operating system.

A file is open in only one window at a time. Opening it in the foreground brings its existing tab and window forward. A file opened from the operating system otherwise goes to the Leafdown window you used last.

Renaming a file or folder moves its open tabs in every window and preserves edits. Deleting closes its tabs in the deleting window; other windows keep their text and mark the file missing. Folder replacement skips a file with unsaved edits in another window and reports it.

**File > Close window** (`Alt+F4`) closes one window. **File > Quit** (`Mod+Q`) closes them all. Retained folder sessions always park their tabs and drafts; failed persistence keeps the window open. For unnamed sessions, **Restore session** keeps windows and unsaved edits at quit or when closing the last window, and closing a window while others remain asks as usual. With restoration off, unnamed unsaved changes prompt before closing. Canceling a quit stops there, leaving that window and those not yet asked open.

## Work in the article navigator

Click empty space in the list to clear selected entries.

Click a Markdown file once to preview it. Double-click it or choose **Open** from its menu to keep it open.

To read a file later, middle-click it or choose **Open in background tab**. Open several files this way and their tabs appear to the right of your current tab, in the order you opened them. Your caret stays put. After you switch tabs, the next background tab opens beside the newly selected tab. If the file already has a tab, Leafdown keeps that tab in place, even if it was a preview. If another window or folder session has the file, you’ll see a notice and stay where you are. The first tab in an empty window becomes active.

A dot at the right edge marks any article with unsaved changes in this window. Expand folders to reach nested notes. Move with the arrow keys and press `Enter` to open the focused article. **View > Collapse all folders** and **Expand all folders** change the tree at once.

Right-click a folder and choose **New file** or **New folder** to create inside it. To create at the top level, right-click the folder name above the tree or the blank space below the last row. Scroll past the last row if needed. Enter a name and press `Enter`. A new Markdown file opens in an ordinary tab.

The top-level menu also lets you search, replace, sort articles, show all files, and collapse or expand all folders. Left-click the folder name for **Bookmarks**.

Right-click a row or press `Shift+F10` or `Menu` on it for more actions.

- **Rename** (`F2`) selects the name before the extension. Changing an asset’s extension asks for confirmation and leaves its contents unchanged.
- **Delete:** Confirm before moving an entry to the system Recycle Bin or Trash. Leafdown does not permanently delete it on its own.
- **Open file location / Open folder location:** Reveal it in the system file manager.
- **Copy as:** Copy the filename or folder name, **Path** for the absolute path, or **Relative path** for a path from the open folder. The root menu has **Copy path**.

Turn on **View > Show all files** to work with images, PDFs, and other project files. Click once to select a file without disturbing your preview. Double-click, press `Enter`, or choose **Open externally** to use the default app. If Leafdown blocks the file type or no app is available, choose **Open file location** to inspect it. Press `Delete` on an asset to review the Trash prompt.

With this setting on, **New file** keeps names like `notes.txt` and `.gitignore`. These files start empty and selected. A plain name still creates a Markdown document. The article filter and folder search only match Markdown.

Drawings stay with their Markdown documents. If Leafdown cannot verify a pairing, use **Open file location** or **Copy as > Path** on the possible drawing to locate it for recovery.

Empty folders remain visible, including one you just created. **File > Reveal in sidebar** locates the active document when it belongs to this folder.

### Paste files into a folder

On Windows, select files or folders in the article navigator or File Explorer. Choose **Copy** (`Mod+C`) to make copies or **Cut** (`Mod+X`) to move them. Leafdown dims cut entries and leaves them in place. Press `Escape` in the tree to cancel a cut you made there.

Right-click one destination folder and choose **Paste**. To paste at the top level, right-click the project name or empty space. You can also focus a folder or the project name and press `Mod+V`. If an imported image or other asset is hidden, turn on **View > Show all files**.

You can paste into File Explorer too. Save edits first and keep a Markdown file and its drawing together. When you paste in Explorer, Windows handles any name conflicts. To keep open tabs and revisions with a move, paste in Leafdown. If only some entries move, check the results before pasting the remaining entries.

### Duplicate a file or folder

Right-click an entry and choose **Duplicate**, or press `Mod+D` in the tree. Leafdown puts the copy beside the original and selects the name for editing. Type a name and press `Enter`, or press `Escape` to keep a name like `Chapter - Copy.md` or `Chapter - Copy (2).md`. Select several entries first to make copies together. The copies stay selected and your current tab stays open.

Choose **Save first** to include unsaved text and drawing edits, or **Copy saved contents** to leave those edits in the original tabs. For changes in another window, save there and choose **Continue** here. Leafdown opens any closed folder sessions that need your attention. The copy has its own drawing and revision history.

Folders include hidden files and assets, even with **Show all files** off. Leafdown skips symbolic links. Choose **Exclude ignored folders** to leave out folders such as `.git` and `node_modules`. If you cancel during a large copy, completed copies stay in place.

### Move files and folders

Drag a file, folder or selection onto a folder in the article navigator to move it. Hold `Ctrl` as you release to copy it. To put items at the top level of the project, drop them on the folder header or in the blank space below the last row.

Pause over a closed folder to expand it. To scroll, hold the pointer near the top or bottom of the list. Check the highlighted destination, action and item count before you release. A selected folder and everything inside it count as one item. Press `Escape` to cancel.

To pick a destination from a list, right-click one or more entries and choose **Move to…**. Search for the destination, use **Browse…** to go outside the project, or choose **New folder**. Check the destination and choose **Move**. Choosing the original folder leaves the item where it is.

Your open tabs, unsaved text and drawings, bookmarks and saved revisions follow the move. The current project stays open even when you move an item outside it. Folders include hidden and ignored files.

If names collide, choose **Keep both**, **Skip**, or **Merge** for folders. **Replace** is available only for eligible files. **Cancel** stops further moves. Check the results before trying again. If both locations still contain files, compare them before deleting anything.

### Review link changes

Move or rename a file, image or folder in the navigator. Leafdown checks saved Markdown in the current folder for links to the items and for relative paths inside moved articles. For example, moving a note into a subfolder can change `![Map](map.png)` to `![Map](../map.png)`. Moving both together keeps the original link.

Choose **Review changes…** to compare destinations by document. **Cancel** leaves everything in place. Choose **Update links** to proceed with the edits, or **Move without updating** or **Rename without updating** to keep the original text. Change this choice under **File > Preferences... > General > Update links when moving or renaming files**.

Save drafts first if you want their links updated. Leafdown skips documents with unsaved changes, documents open in other windows, files opened with a different encoding and files that changed during review. Check the reported paths if a target was missing, a wiki name matched several extensions, or only part of a move succeeded. Check links outside the project and in ignored folders yourself. Copying files and moving them in another app leave links alone.

### Copy to another folder

Right-click a file, folder or selection and choose **Copy to…**. Search for a folder in the project or choose **Browse…** to pick one elsewhere. To create a folder, select its parent, choose **New folder**, enter the name and choose **Create**. Check the destination and item count, then choose **Copy**. Press `Escape` to return to the tree.

Like **Duplicate**, this copies saved contents, including verified drawings. Copying into the original folder adds ` - Copy` to the name. Your current document stays open.

If a name is taken, choose **Keep both** for a new name or **Skip** to leave that item out. **Merge** combines two folders and checks each child separately. **Replace** overwrites a file. Close any document using the destination first. Leafdown protects existing drawing companions from replacement. To repeat a choice for similar conflicts, check **Apply to all remaining conflicts of this kind**.

**Cancel** stops the remaining work. Check the listed paths before trying again. Items already copied stay in the destination, including any files added during a merge.

### Select several entries

Hold `Mod` and click each file or folder you want to select without opening it. Hold `Shift` and click the other end of a range. Use `Mod+Shift` to add a range. The short bar on the left still marks the open article.

With focus in the tree, press `Mod+A` to select all visible rows, even those off screen. Hold `Shift` while moving with the arrow keys to select a range. In a multi-selection, press `Space` to toggle the focused row or `Escape` to clear the selection. Filtering and collapsing folders remove hidden rows from the selection.

Right-click a selected row or press `Shift+F10` or `Menu` on it. Choose **Select** or **Deselect** to add or remove that row. On any row or the folder name, open **Selection** to choose **Select all**, **Select none**, or **Invert selection**. Inverting selects previously unselected visible entries and clears the rest. A plain click on an article or folder clears the selection and starts a new range there. Press `F2` to rename one entry.

To move the selection to the Recycle Bin or Trash, press `Delete` and review the paths. A folder includes everything inside it, even hidden files. A Markdown file includes its verified drawing. If **Delete** is unavailable, deselect any possible drawing companions outside selected folders.

Leafdown asks once about all affected unsaved tabs. Cancel either prompt to keep everything. If a move fails, check the paths in the report before retrying. Other entries may already have moved.

### Copy a link to paste into your writing

Right-click a file, folder, or selected row and choose **Copy as > Markdown link**. Paste the link into the document you were working in. Leafdown uses that document's folder to write a relative link when possible. An untitled document gets an absolute link.

Choose **Copy as > Wiki link** for compatible Markdown files when the active document is saved. For several selected entries, Leafdown offers the formats that work for all of them and copies one entry per line in tree order. See [Markdown reference](markdown-reference.md) for using the copied links.

## Search the folder

1. Type in the sidebar to search **Both** file names and text. Open the search icon to limit results to **Name** or **Text**. **Edit > Find and replace > Find in folder...** (`Mod+Shift+F`) opens **Text** with your last search.
2. Type your query. **Match case** and **Whole word** narrow matches. Search covers the folder's Markdown articles and includes open documents' unsaved edits.
3. Choose a result to open its file and highlight the match. The arrow keys move between result rows; `Enter` opens a match.
4. Press `Escape` to return to the navigator and document, with the match selected.

In **Both**, each matching file appears once. Choose a file that matches by name alone to open it.

Right-click a file heading to open it in a regular tab, reveal it in the sidebar or open its location. Middle-click a heading or match to open the file in the background while you keep browsing results.

Right-click a match and choose **Open match in new tab** to keep the highlighted result in a regular tab. **Copy match** copies just the matching text. Both headings and matches let you copy the full path or the path relative to the searched folder. For keyboard access, press `Shift+F10` or `Menu` on the row. Press `Escape` to dismiss the menu and return to that row.

Files too large to search or not valid UTF-8 or UTF-16 are skipped and listed. To search only the active note, use **Edit > Find and replace > Find...** (`Mod+F`).

Choose **Search options > File filters** below the search field to narrow the Markdown files searched. For example, enter `guides/**/*.md` in **Include** and `**/archive/**` in **Exclude**. Paths are relative to the open folder. Choose **File filters** again or press `Escape` from a filter field to collapse the section. Active filters still apply when collapsed. Right-click a folder in the navigator and choose **Find in this folder...** or **Replace in this folder...** to fill **Include** for that folder and its subfolders.

## Replace across the folder

1. Choose **Edit > Find and replace > Replace in folder...** (`Mod+Shift+H`), or choose **Search options > Replace** below the search field.
2. Enter the search text and **Replace with** text. The preview strikes out each match and shows its replacement beside it.
3. Review the complete preview. Even in **Both**, replacement changes only document text. File names stay the same. Use **File filters** to narrow which files will be replaced. Editing a field updates the preview before any file is written.
4. Choose the **Replace all** icon beside the replacement field once the preview is complete. If a previewed open document has unsaved edits, save or discard them when asked. The preview refreshes before writing.

Leafdown writes files in turn and reports results. A file changed since the preview, one that cannot be written, or one edited in another window is skipped and listed; other files can still be replaced. Normally only lines with replacements change. A warning-marked file is written as Save would write it and can also change formatting elsewhere, such as table padding.

> **Tip:** Back up or commit your notes before a replacement you may want to reverse. Undo affects only an open document; it cannot undo the whole folder operation.

## Drop a file or folder

Drag a file or folder from the navigator into your note. Release where the insertion line appears to add a link with the item's name. Turn on **Show all files** to link to a PDF, image or other project file.

To add several links, select the rows first and drag any selected row. The links appear in the order shown in the navigator. Press `Escape` to cancel the drag or `Mod+Z` to undo the whole group. The files stay in place.

To add files to your project, drag them from your file manager onto a folder in the navigator. Drop on the navigator header or empty space to copy them into the project root. You can bring in files and folders together. The preview shows where they will go, and dropping onto a file row leaves the project as it was.

Import keeps the originals in place and leaves your document open. When names conflict, choose how to handle them in the copy dialog. Turn on **Show all files** to see imported images, PDFs, and other assets.

Drop one Markdown file onto the tab strip to open it. Drop one Markdown file or folder onto Welcome to open it. Under **File > Preferences... > Files**, choose whether a drop onto the editor opens the item or inserts a link at the editor selection.

Links from either source use a relative path when the saved document and target share a filesystem root. An untitled document or a target on another drive gets an absolute path. Names such as `Plan #2.md` use a full file URL so the `#` stays part of the name.

## Links and images

Relative paths begin at the saved document's location. For example, `notes/today.md` can link to a sibling with `[Tomorrow](tomorrow.md)` and to an image one folder up with `![Seedling](../images/seedling.png)`. Save an untitled note before expecting relative paths to resolve.

Place the caret in a link and press `F12`, or hold `Mod` and click it. For example, `[Install](#installation)` jumps to **Installation** here and `[Install](guide.md#installation)` goes there in `guide.md`. For a second heading with the same name, use `#installation-1`.

In the desktop workspace, press `Alt+Left` to return to where you followed a link and `Alt+Right` to go forward again. Both commands are under **Edit > Jump**. The shortcuts work even when the linked file replaced a preview tab.

Local Markdown links open in Leafdown and keep the navigator's folder pinned. Hover a link, or press `Mod+Alt+P` with the caret in it, to preview its target or named heading. Non-Markdown local links ask before opening with the system default app. Web links open in your browser.

Local images render when available. Remote HTTPS images remain placeholders until **Load image** is chosen; opening a document does not request them. Images outside the folder may need approval. See [Markdown reference](markdown-reference.md) for syntax.

## Export as HTML

1. Open the document you want to share; unsaved edits are included.
2. Choose **File > Export > Export as HTML...** (no default shortcut).
3. Choose the output location, then review any reported omissions.

The result is one HTML page that works in a browser offline. Local images, math, diagrams, and highlighted code are embedded. A remote or outside-folder image is included only if you loaded it in the document first. Exporting does not save or change the Markdown file.

## Save and external changes

Use **File > Save** (`Mod+S`) for the current file, or **File > Save as...** (`Mod+Shift+S`) for another path. Save as cannot overwrite a file open in another tab and does not switch the navigator's folder.

If you replace an existing file, Leafdown checks its contents again before writing. A change during confirmation asks you to decide again. This also applies when a local or connected assistant changes the file through MCP. The assistant sees only the saved file. Choose **Keep editing** to preserve your draft or **Save as** to give it another name.

Choose **File > Save a copy…** to keep working in the original. To copy another tab without switching to it, right-click that tab and choose **Save a copy…**. Choose a different name in the save dialog. The copy includes unsaved edits and the full drawing, even frames you haven’t used. It has its own history and stays closed. An untitled draft stays untitled, and you still need to save any changes to the original.

If Leafdown offers to use UTF-8, the choice affects only the copy. If a drawing is unavailable, copying just the Markdown leaves its frame references in place. After an interrupted save, open the destination to let Leafdown recover it, or save another copy under a different name.

Changed saves add a revision to local history. A save can still succeed when Leafdown cannot add the revision. To remove older copies, choose **Preferences > Files > Clear all history**.

Leafdown watches every open file, including those outside the pinned folder:

- **File changed on disk:** Your document stays as it is. When you return to its tab or window, a dialog offers **Reload from disk**, **Save as**, and **Keep editing**. Reloading discards unsaved edits, as the dialog explains.
- **File removed:** The document remains available. When you return to it, a dialog offers **Save as** or **Keep editing**.

**Keep editing** and Escape leave your text and the file untouched. The same disk version does not ask again, but another external change does. Saving over an external change still asks first, and saving a missing file offers Save as. A changed background tab waits until you select it; a change to the document you are already editing opens the dialog immediately while Leafdown is focused.

An amber filename and icon mark a file that changed or went missing. Hover over the tab to see its status, then choose **Review file…** from its context menu. Use the status bar warning to review all affected files. Choose **Show**, **Save as…**, or, for changed files, **Reload from disk…**. Leafdown asks before discarding unsaved edits. Closing the panel keeps the warnings and save protections in place.

Saving retains the file's trailing blank lines, though they are not displayed as empty document lines. Selecting everything and replacing or deleting it removes those lines too.

Continue with [Settings reference](settings-reference.md) for restoration, folder scanning, and file defaults.
