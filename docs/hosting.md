# Desktop hosting

On Windows, open **Preferences > Files > Document hosting**, choose one folder on a local fixed drive and select **Start hosting**. Hosting starts off on every launch. A failed start releases the port and leaves the editor available. By default the service listens only on `127.0.0.1` with a fresh local certificate.

Read access includes saved Markdown and supported linked images. **Allow creating and editing** adds document creation, updates and folder creation. **Allow moves and deletion** separately enables renaming, moving and permanent deletion. Choose permissions before starting. Only a filesystem supporting Windows transactions can offer changes. There is no unchecked fallback if a transaction fails. Back up your files before testing deletion.

Every editor window shows the same service. Close the last window to keep hosting in the tray. **Open Leafdown** follows **Restore session** and a file launch then opens the requested file. **Stop hosting** closes connections and exits if no editor window remains. **Quit Leafdown** asks about unsaved work under the usual rules. Cancelling leaves hosting on. Clients lose access during sleep or shutdown. After an interrupted request, inspect the saved file and its revision before retrying. A committed change can survive a lost response. An uncommitted filesystem transaction rolls back.

## Allow another device

1. Set up a dedicated DNS name such as `books.example.org` pointing to the host's private IPv4 address. Choose a free TCP port and restrict network access to the intended devices. Keep the host awake. Leafdown does not change firewall or DNS settings. Do not forward the port to the internet.
2. Obtain a server certificate for that DNS name. Windows on the host and each connecting device must trust the issuing authority. For a private authority, transfer only the public root certificate through a trusted channel. Compare its SHA-256 fingerprint independently with the issuer before installing it in the intended trust store. Keep the authority's signing key private.
3. Before starting hosting, turn on **Allow other devices on a private network**. Enter the name, private address and port. Select the PEM certificate chain (server first, followed by intermediates) and matching unencrypted PEM private key. Keep both outside the shared folder, restrict the key to the host account and never send it to clients.
4. **Start hosting** verifies the name, chain, validity and key and starts one TLS 1.3 listener on the chosen interface. A failed check leaves hosting off. Open the displayed HTTPS origin on the other device. Confirm the exact host and port with the owner. Stop if there is a certificate warning. Resolve the trust problem before entering a credential. Stop and restart with a renewed certificate before expiry.

## Connect and edit

Choose **Grant access** under **Connected folder access**. Leave Read enabled. Use a separate grant for each client. Keep credentials out of URLs, logs, Markdown and command history.

- In a browser, open the displayed HTTPS origin and enter a **Browser** pairing code within ten minutes. The [session endpoint](./architecture.md#scoped-host-security) exchanges the single-use code for a secure cookie and an in-memory proof sent with every protected request. **Disconnect** clears the proof and requests sign-out. Reloading requires a fresh code. If sign-out fails or you abandon a session, revoke the grant on the host. Use a trusted DNS certificate for browser access. Never bypass a browser certificate warning.
- On another Windows desktop, choose **Preferences > Files > Connect to another host**. Enter the full API address (`https://books.example.org:8443/api/v1/<root>`) and a **Desktop** access token. The connected window uses Windows certificate trust. For a same-machine loopback connection only, also copy the public Base64 DER certificate directly from the host's certificate details. Windows Credential Manager holds the token for that window. Disconnecting or closing the window removes the local credential. Revoke the grant on the host to invalidate the token.
- For an assistant, follow [Connect an MCP assistant](./remote-mcp.md). Assistant credentials work only with MCP. They cannot open the document API or change [local MCP access](./local-mcp.md).

Open a document from the navigator and choose **Save**. Focus the window or choose **Refresh access** to see changes. Use the navigator's context menu to create, move, rename or permanently delete where permitted. Enter paths relative to the shared folder with forward slashes and a Markdown extension for files. A destination must be unused. Authored links stay unchanged. Batch transfers, automatic link edits and host shell actions are unavailable.

Unsaved drafts live in the current window. If another client saves first, compare the saved text above the editor with your draft. **Replace this version with my draft** checks the displayed revision again. **Save as new file** keeps both versions. If a file disappears, access ends or the host goes offline, use **Copy Markdown** to keep unsaved text before disconnecting or reloading. There is no offline save queue.

Grants and paired sessions last up to 24 hours. **Revoke** ends one grant. Stopping hosting ends them all. After a restart, check the address and new certificate fingerprint before issuing new credentials.

Desktop packaging builds and embeds `dist-browser/`. For development, run `pnpm build:browser` before compiling Desktop and rebuild after browser changes. Without the bundle the home page returns 404 and the API still works. The separate [standalone preview](./specification.md#standalone-browser-preview) still edits examples. The host blocks embedded frames and has no routes for desktop commands, preferences or host administration.

## Install Leafdown Web

Open the trusted HTTPS address on the device. In Safari, choose **Share > Add to Home Screen** and enable **Open as Web App** if offered. In Chromium, choose **Install app** or **Add to Home screen** from the browser menu. You can also keep using the browser tab. Launch from the home screen before pairing, as the installed app may use separate storage.

Use **Article navigator** to browse on a phone and **Back to document** to return to your draft. Tap **Select**, then tap rows to select several entries. Tap the count to inspect their paths. Use the menu at the end of a row for that entry's permitted actions. For **Move or rename**, choose **Destination folder** and check the relative path. Cancel to leave the draft and selection unchanged.

The first successful online load caches the application shell for that origin when the browser permits it. Its availability depends on device storage. The shell cannot restore a session or save a document. Save your work before closing all Leafdown tabs and installed windows to let a downloaded update take effect. Reopen at the same address, including the port.

## Document API

Append the route to the API address. Encode `path` and `destination` as query values. Paths use the spelling on disk and forward slashes relative to the selected folder. For a link from `chapters/one.md` to `../images/map.png`, request `assets?path=chapters/../images/map.png`. Omit fragments. The host rejects host paths and steps above the root, links, junctions, hard-linked files, staging files and default ignored directories.

| Request | Input and result |
| --- | --- |
| `GET /session` | Send a Desktop bearer token without browser headers to get the root ID, name, permissions and expiry. Browser clients use `/auth/session` at the origin instead. |
| `GET /directories` | List the root. Supply `?path=chapters` to list a folder. Entries contain `path` and a `directory` boolean. |
| `GET /documents?path=a.md` | Read the original bytes and a quoted strong `ETag`. |
| `GET /assets?path=images/map.png` | Read a PNG, JPEG or WebP image up to 8 MiB. |
| `PUT /directories?path=chapters` | Create a folder with `If-None-Match: *`. |
| `PUT /documents?path=a.md` | Send raw Markdown bytes. Use `If-None-Match: *` for a new file or `If-Match` with the exact saved ETag to replace it. Success returns the new ETag. |
| `POST /documents?path=a.md&destination=chapters/b.md` | Move or rename using the source ETag in `If-Match`. The destination must be free. Use `/directories` for folders. |
| `DELETE /documents?path=a.md` | Remove permanently using `If-Match`. Use `/directories` for folders. |

Markdown is limited to 5 MiB in UTF-8 or BOM-marked UTF-16. Preserve the original encoding, byte order mark, line endings and authored links. A move leaves links unchanged. Any subsequent link edit requires an independently authorized conditional PUT. Changes affect saved files only. Unsaved tabs and host-side revision history stay private.

Folder listings inspect up to 10,000 entries. The connected navigator loads up to 10,000 entries across the root. Only folders with a complete revision can move or be removed. The revision covers descendants, including hidden files, with a limit of 2,048 entries and 64 MiB of Markdown. Unsupported children, drawings or denied access prevent a complete directory revision. A document with a drawing companion returns `X-Leafdown-Drawing: paired`. It can move with its verified drawing but cannot be saved or deleted remotely. Document moves return the destination ETag. Moves create new entries and remove the originals in one transaction. Native filesystem metadata and retained desktop drafts do not follow a remote move.

Missing credentials return 401, denied access 403, missing entries 404, missing preconditions 428, stale or occupied entries 412, unsupported content 415 and excessive sizes 413. On 503, check the host and re-read the entry. Never retry a conflict using a newer ETag without comparing changes.
