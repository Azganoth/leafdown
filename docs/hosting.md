# Desktop hosting

On Windows, open **Preferences > Files > Document hosting**, choose one folder on a local fixed drive and select **Start hosting**. Hosting starts off on every launch. A failed start releases the port and leaves the editor available. The host listens only on `127.0.0.1`. Connections from another device remain disabled.

Read access includes saved Markdown and supported linked images. **Allow creating and editing** adds document creation, updates and folder creation. **Allow moves and deletion** separately enables renaming, moving and permanent deletion. Choose permissions before starting. Only a filesystem supporting Windows transactions can offer changes. There is no unchecked fallback if a transaction fails. Back up your files before testing deletion.

Every editor window shows the same service. Close the last window to keep hosting in the tray. **Open Leafdown** follows **Restore session** and a file launch then opens the requested file. **Stop hosting** closes connections and exits if no editor window remains. **Quit Leafdown** asks about unsaved work under the usual rules. Cancelling leaves hosting on. Clients lose access during sleep or shutdown. After an interrupted request, inspect the saved file and its revision before retrying. A committed change can survive a lost response. An uncommitted filesystem transaction rolls back.

## Connect a local client

Use the API address shown in Preferences, of the form `https://127.0.0.1:<port>/api/v1/<root>`. Pin the SHA-256 digest of the server's DER certificate to the displayed fingerprint before sending a credential. Choose **Grant access** under **Connected folder access**. For a Desktop grant, send `Authorization: Bearer <token>` on each request without browser headers. Keep credentials out of URLs, logs, Markdown and command history.

For a Browser grant, exchange the code within ten minutes using the [browser session endpoint](./architecture.md#scoped-host-security). Send the returned proof with every protected fetch. Assistant grants are reserved for a separate MCP endpoint. They do not authorize document requests or change [local MCP access](./local-mcp.md).

Grants and paired sessions last up to 24 hours. **Revoke** ends one grant. Stopping hosting ends them all. After a restart, check the address and new certificate fingerprint before issuing new credentials.

Only the optional standalone build in `dist-browser/` is bundled for the web origin. Run `pnpm build:browser` before compiling Desktop. The [standalone preview](./specification.md#standalone-browser-preview) edits bundled examples even when served by Desktop. It does not use the API grant or show the shared folder. The host blocks embedded frames, so use the standalone preview server for Mermaid diagrams. Without that build, the home page returns 404 and the API still works. The server has no routes for desktop commands, preferences or host administration.

## Document API

Append the route to the API address. Encode `path` and `destination` as query values. Paths use the spelling on disk and forward slashes relative to the selected folder. For a link from `chapters/one.md` to `../images/map.png`, request `assets?path=chapters/../images/map.png`. Omit fragments. The host rejects host paths and steps above the root, links, junctions, hard-linked files, staging files and default ignored directories.

| Request | Input and result |
| --- | --- |
| `GET /directories` | List the root. Supply `?path=chapters` to list a folder. Entries contain `path` and a `directory` boolean. |
| `GET /documents?path=a.md` | Read the original bytes and a quoted strong `ETag`. |
| `GET /assets?path=images/map.png` | Read a PNG, JPEG or WebP image up to 8 MiB. |
| `PUT /directories?path=chapters` | Create a folder with `If-None-Match: *`. |
| `PUT /documents?path=a.md` | Send raw Markdown bytes. Use `If-None-Match: *` for a new file or `If-Match` with the exact saved ETag to replace it. Success returns the new ETag. |
| `POST /documents?path=a.md&destination=chapters/b.md` | Move or rename using the source ETag in `If-Match`. The destination must be free. Use `/directories` for folders. |
| `DELETE /documents?path=a.md` | Remove permanently using `If-Match`. Use `/directories` for folders. |

Markdown is limited to 5 MiB in UTF-8 or BOM-marked UTF-16. Preserve the original encoding, byte order mark, line endings and authored links. A move leaves links unchanged. Any subsequent link edit requires an independently authorized conditional PUT. Changes affect saved files only. Unsaved tabs and host-side revision history stay private.

Folder listings inspect up to 10,000 entries. Only folders with a complete revision can move or be removed. The revision covers descendants, including hidden files, with a limit of 2,048 entries and 64 MiB of Markdown. Unsupported children or denied access prevent a complete revision. Documents with a drawing companion are read-only. Moves create new entries and remove the originals in one transaction. Native filesystem metadata and retained desktop drafts do not follow a remote move.

Missing credentials return 401, denied access 403, missing entries 404, missing preconditions 428, stale or occupied entries 412, unsupported content 415 and excessive sizes 413. On 503, check the host and re-read the entry. Never retry a conflict using a newer ETag without comparing changes.
