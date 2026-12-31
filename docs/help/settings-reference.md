# Settings reference

Make Leafdown comfortable to read and choose how it opens, saves, and restores your work. Open **File > Preferences...** (`Mod+,`). Changes persist across launches and are shared by your windows. **Reset all settings…** asks before restoring General, Files, Editor, and Appearance preferences across Leafdown. Choose **Cancel** to leave them as they are. Resetting does not change your documents.

![Preferences has a section list on the left and controls on the right, with a document preview beneath typography choices.](illustrations/preferences.svg)

Choose **General**, **Files**, **Editor**, or **Appearance**. In a small window the sections appear above the settings. Switches turn a behavior on or off. Choice controls select one value. When you edit a list, your changes take effect when you leave the field or close Preferences.

## General

### Arrange your workspace

- **Sidebar visibility:** Show or hide the article navigator while a folder is open. **View > Toggle sidebar** (`Mod+Shift+E`) does the same.
- **Status bar visibility:** Show or hide document status, counts, encoding, and line ending. Also available as **View > Toggle status bar**.
- **Article sort order:** Choose name, modified date, or type. **View > Sort articles by** offers the same choices.
- **Show all files:** Show project assets and allow new files with other extensions or dotfile names. Off by default; **View > Show all files** switches it too.
- **Update links when moving or renaming files** starts at **Ask every time**. Choose **Always** to apply safe changes automatically or **Never** to keep link text as written. See [File and folder workflows](file-and-folder-workflows.md) for how to review changes.

Two related settings live in the workspace itself: **View > Always on top** keeps Leafdown windows above other windows, and the outline's **H1 to H6** control chooses the deepest heading level listed (H1–H3 by default). Both choices are remembered.

To keep headings visible while you write, open the outline on the right and choose **Pin outline**. The pin stays across tabs in this window. If the editor is too narrow, the outline floats until you make room again.

### Choose language and recent history

**Language** uses the operating system language or a shipped language. English is currently available.

**Record recent files and folders** keeps up to 10 entries in each list. Turning it off stops recording new entries; use the welcome screen to remove an existing entry or **File > Open recent > Clear recent items** to clear both lists. Your files are untouched.

## Files

### Return to unfinished work

Leave **Restore session** on to reopen the windows left open at quit or crash, with their assigned contexts, tabs, and unsaved text. It is on by default. Turning it off clears automatic restart state and unnamed sessions, so the next launch starts at welcome and unnamed windows ask about unsaved changes before closing. Bookmarks and retained folder drafts remain available. Retained sessions still park when you close their window or choose **Park folder session**, even after removing their bookmarks. Parked contexts stay parked until you select them.

> **Tip:** Restoring a session does not save your Markdown files. Use **File > Save** (`Mod+S`) when you want the file on disk to contain your changes.

### Set defaults for new notes

- **Default extension for new documents:** `.md` (default) or `.markdown`. Existing `.mdown` and `.mkd` files work too.
- **Default line ending for new documents:** LF or CRLF. The default follows the operating system: CRLF on Windows, LF on macOS/Linux. To change the current note, use **Edit > Line ending** or its status-bar control.
- **Insert final newline on save:** End the last content line with a newline. On by default; trailing blank lines are preserved either way. Also available under **Edit > Line ending**.

### Choose what a folder opens

**Index file names** is an ordered list of base names. The defaults are `readme`, then `index`: Leafdown tries them when opening a folder, so put your preferred landing page first. Use names without their Markdown extension.

**Ignored directories** skips named directories and their contents during scans. Defaults include `.git`, `.hg`, `.svn`, `node_modules`, `target`, `dist`, `build`, and `.cache`. Matching ignores case on Windows and respects it on Unix-like systems. An ignored directory's notes do not appear in the navigator or folder search.

### Choose what a drop does

**When dropping a folder** and **When dropping a Markdown file** control drops from outside Leafdown over the editor. Both default to opening the item. Choose **Insert folder link** or **Insert file link** to add a link at the editor selection. The drag preview shows the configured action.

Drag an entry from the navigator onto editable text to insert a link at the indicated position. Within the navigator, drag entries to move them or hold `Ctrl` to copy them.

### Clear local document history

Choose **Files > Clear all history** in Preferences and confirm to remove the saved revisions Leafdown kept on this computer. History can contain older document paths and text you removed from your notes. Clearing history leaves your Markdown files intact. Clear it before uninstalling if you want to remove those older copies.

### Host documents on this computer

In **Preferences > Files**, scroll to **Document hosting** on Windows. Choose a folder on a local drive. Leave both permissions off for read-only access. **Allow moves and deletion** permits permanent deletion without using the Recycle Bin. Choose **Start hosting** and check which permissions are active. Drives that cannot protect a write against other programs stay read-only.

Only this computer can connect by default. To share with a phone, turn on **Allow other devices on a private network** before starting.

- **Easy setup** suggests a network, private address and port. Choose **Review setup**. Lancert publishes the name and private address and keeps registration data even after you disable the name. Read the terms. Choose **Cancel** or allow publication, accept the terms and choose **Register address**. Registration leaves hosting off.
- **Manual setup** uses your DNS name, private address and port. Choose a trusted PEM certificate chain and the matching private key outside the shared folder. Keep the key on the host.

Choose **Start hosting**. Check that the address matches exactly. Stop if there is a certificate warning. After Easy setup renews the certificate, wait for the restart instructions. Stop hosting, check the same folder and permissions and start again. Keep your installed app. If the network drops, reconnect and choose **Check again** before restarting.

If your PC’s private address changes, **Change address** offers a new name. Before switching addresses, disabling a name or removing the old app, check each device. Desktop cannot see disconnected drafts. Sync or use **Export draft** for each pending Markdown document. Back up images separately. If the old name may be unsafe, stay offline and use only a trusted copy already on the device. Keep the old copy. For a new address, scan or type it again, install separately if wanted and pair again.

Under **Connected folder access**, check the folder and choose **Open browser pairing**. On your phone, scan or type the trusted address. If you want to install Leafdown, do that first and launch the app. Choose **Request access**. Compare all six digits on both screens. On Desktop, leave the switches off for read-only access or select the changes this browser can make. Choose **Approve** for the matching number. Deny unfamiliar requests. Pairing closes after two minutes.

Temporary access needs new approval after a reload or restart. On a personal device you can ask to be remembered before requesting access. On Desktop, check the folder and permissions, turn on **Remember this device for 30 days**, enter a device name and approve. Return to the same address and choose **Use remembered access** while hosting is on. To sync offline drafts, unlock the copy first and choose **Reconnect**.

If you lose a device, choose **Revoke device** under **Remembered devices** for each entry belonging to it. This works even when hosting is off. **End session** only disconnects one session. In the browser, **Forget this browser** removes the local key. If Desktop cannot confirm, revoke the device there too. Downloaded copies stay on the device.

For a one-time Browser code or a Desktop token, name the client, check its permissions and choose **Grant access**. The credential appears once. Keep it out of links and documents. In the browser choose **Use a one-time code** within ten minutes. Choose **Revoke** on Desktop to disconnect a client. Grants last up to 24 hours and end when hosting stops or the certificate expires.

Closing the last window leaves Leafdown in the system tray. Open Leafdown there to return to the editor. Choose **Stop hosting** in the tray or Preferences to disconnect clients. Leafdown exits if no window is open. Cancelling **Quit** keeps hosting active. Clients lose access during sleep and after shutdown. A new launch starts with hosting off.

### Connect an assistant

In **Preferences > Files > Assistant setup**, choose **Local (stdio)** if the client can launch Leafdown on this Windows computer. Choose a folder, keep the default read-only access and copy the configuration for VS Code or Claude Desktop. Follow the instructions to add it to that client and restart its server. Hosting can stay off. To remove access, stop that server, delete the client’s entry and restart the client.

Choose **Hosted (HTTPS)** if the client needs a server address. Start hosting, then choose **Assistant** in **Connected folder access** for the intended folder. Enter the displayed connection settings in a client that supports Streamable HTTP and OAuth client credentials. Enter the credential directly in the client and choose **Hide credential** in Leafdown. Choose **Revoke** to end this grant.

Use a folder of test notes to try either setup. The assistant may send saved Markdown to its provider. Expand **Test access in your assistant** for steps to confirm it can list the folder and read a file.

For the setup checklist and reference client, see [the hosted MCP guide](https://github.com/Azganoth/leafdown/blob/main/docs/remote-mcp.md).

### Connect to a shared folder

On Windows, use **Preferences > Files > Connect to another host**. Enter the API address and a Desktop token. If connecting to this computer over loopback, copy the public certificate from the host's fingerprint details too.

In a browser, open the trusted HTTPS address and choose **Request access** while pairing is open on Desktop. Compare the number with the owner before they approve. If you received a Browser code instead, choose **Use a one-time code** and enter it within ten minutes.

Use **Save** to send your changes to the host. **Refresh access** checks for other edits. Right-click an entry to see available actions. Use paths such as `Notes/Trip.md` inside the shared folder. Moving a document leaves links unchanged. If another client changed the file, compare the new text with your draft or use **Save as new file**. Unsaved drafts last only in this window.

Switching documents keeps your draft and its undo history in the current window. On touch screens, tap a Markdown or wiki link to follow it. To view an external HTTPS image, save the document and choose **Load image**. The computer hosting the folder requests the image.

Select **Keep an offline copy on this device** when connecting to keep opened documents and loaded images from the folder. Choose a local name and a separate passphrase you can remember. The passphrase cannot be reset. Choose **Save** and wait for **Saved on this device** or **Synced** before closing.

Before a trip, choose **Offline access** in the header for the whole project or in a folder or document’s actions menu for a smaller download. Choose **Download** or **Refresh downloads**. Check for incomplete files before disconnecting. Linked project PNG, JPEG and WebP images travel with the text. External images and drawings stay out. Documents with drawings are read-only.

Choose **Remove downloads** to free space on this device. Host files stay in place. Refresh and removal skip unsaved drafts, pending saves and conflicts.

After a restart, choose your copy on the connection screen and enter its passphrase. **Open offline copy** lets you edit saved documents without contacting the host. **Reconnect** with a new grant for the same address and folder to send pending saves. Once you connect with write access, use a writable grant to reconnect. If the file moved or changed, select your draft above the navigator. **Export draft** keeps a separate Markdown file even if access ends. Browser storage can be cleared, so keep a separate copy of important edits.

## Editor

### Reduce typing

**Auto pair brackets and quotes** inserts a matching closing character while you type. It is on by default. Turn it off if you prefer to type both sides yourself.

### Read code more easily

**Display line numbers for code blocks** numbers lines beside code. Numbers never become saved or copied text. A wrapped line still has only one number.

**Soft wrap for code blocks** wraps long lines visually instead of requiring horizontal scrolling. It does not insert newlines into your code. Both settings are off by default. You can also change them in a code block’s options menu.

**Hex color previews** defaults to **Underline**. Choose **Mixed** for swatches in inline code and underlines in code blocks.

## Appearance

### Choose colors

**Appearance theme** follows System or selects Light or Dark. **View > Appearance** offers the same choices. **Accent color** selects Neutral, Red, Orange, Amber, Emerald, Cyan, Blue, Violet, or Fuchsia.

**File icons** chooses Neutral gray icons or Colored icons with amber folders and a color for each file type. This is separate from the accent color.

### Tune document reading

1. Choose a **Document font**: Inter, IBM Plex Sans, Atkinson Hyperlegible Next, Literata, or System. All except System are bundled for offline use; code keeps its monospace font.
2. Choose **Text size**: 14, 16, 18, or 20 px. Headings and other document elements scale with it.
3. Choose **Line spacing**: Compact, Default, or Relaxed. It changes paragraphs, lists, and quotes; headings and code keep their own line height.
4. Read the sample beneath those controls to compare your choices before returning to the document.

Choose **View > Full width** to give text, tables, code and images more room. Leafdown remembers this choice for all documents. Turn it off to restore the centered column.

These choices affect document typography, not the interface font or saved Markdown. To enlarge the whole interface instead, use **View > Zoom in** (`Mod+=`), **Zoom out** (`Mod+-`), or **Reset zoom** (`Mod+0`).

Continue with [Getting started](getting-started.md) or [File and folder workflows](file-and-folder-workflows.md). The [repository Reference](https://github.com/Azganoth/leafdown/blob/main/docs/reference.md) contains the complete settings and command inventory.
