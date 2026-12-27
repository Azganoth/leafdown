# Desktop hosting

On Windows, open **Preferences > Files > Document hosting**, choose one folder on a local fixed drive and select **Start hosting**. Hosting starts off on every launch. A failed start releases the port and leaves the editor available. By default the service listens only on `127.0.0.1` with a fresh local certificate.

Read access includes saved Markdown and supported linked images. **Allow creating and editing** adds document creation, updates and folder creation. **Allow moves and deletion** separately enables renaming, moving and permanent deletion. Choose permissions before starting. Only a filesystem supporting Windows transactions can offer changes. There is no unchecked fallback if a transaction fails. Back up your files before testing deletion.

Every editor window shows the same service. Close the last window to keep hosting in the tray. **Open Leafdown** follows **Restore session** and a file launch then opens the requested file. **Stop hosting** closes connections and exits if no editor window remains. **Quit Leafdown** asks about unsaved work under the usual rules. Cancelling leaves hosting on. Clients lose access during sleep or shutdown. After an interrupted request, inspect the saved file and its revision before retrying. A committed change can survive a lost response. An uncommitted filesystem transaction rolls back.

## Allow another device

Choose the folder and permissions first. Turn on **Allow other devices on a private network** and choose one of the two setup methods. Keep the PC awake and limit firewall access to the intended devices on the private network. Ask an administrator for help if needed. Never forward the port to the internet.

### Easy setup

1. Connect the PC and phone to the same trusted network. In **Easy setup**, check the network name and private address. Select another entry if needed. Keep the suggested port unless another app needs it. An optional DHCP reservation on the router can help keep this PC’s address stable.
2. Choose **Review setup**. [Lancert](https://lancert.dev/terms) provides a public name pointing to your private address. Its [privacy notice](https://lancert.dev/privacy) explains the public DNS records, including temporary certificate challenges, and retained registration and usage data. Public certificate logs show the name. Files travel directly between devices, but the DNS service can influence which site serves the editor. Outages can interrupt connections or renewal.
3. Read the [Let’s Encrypt Subscriber Agreement](https://letsencrypt.org/repository/) and Lancert terms. To proceed, allow publication and accept the terms, then choose **Register address**. Choose **Cancel** before registering to keep your address private. Registration can publish a name even if the certificate fails. Check unfinished registrations before trying again.
4. After verification, check the folder and permissions and choose **Start hosting**. [Approve each client separately](#approve-a-browser-from-desktop). Keep the same name and port for future visits.

No domain purchase, phone certificate installation, router change, Leafdown service or subscription is required. Keep the Windows account and its private setup files and backups secure. Local editing works offline even when either provider is unavailable.

### Manual setup

1. Set up a dedicated DNS name such as `books.example.org` pointing to the host's private IPv4 address. Choose a free TCP port and restrict network access to the intended devices. Keep the host awake. Leafdown does not change firewall or DNS settings. Do not forward the port to the internet.
2. Obtain a server certificate for that DNS name. Windows on the host and each connecting device must trust the issuing authority. For a private authority, transfer only the public root certificate through a trusted channel. Compare its SHA-256 fingerprint independently with the issuer before installing it in the intended trust store. Keep the authority's signing key private.
3. Choose **Manual setup**. Enter the name, private address and port. Select the PEM certificate chain (server first, followed by intermediates) and matching unencrypted PEM private key. Keep both outside the shared folder, restrict the key to the host account and never send it to clients.
4. **Start hosting** verifies the name, chain, validity and key and starts one TLS 1.3 listener on the chosen interface. A failed check leaves hosting off. Open the displayed HTTPS origin on the other device. Confirm the exact host and port with the owner. Stop if there is a certificate warning. Resolve the trust problem before entering a credential. Stop and restart with a renewed certificate before expiry.

### Return after an interruption

- **Renewed certificate.** Wait for Desktop to say the replacement certificate is ready. Choose **Stop hosting**. Check the same folder and permissions, then **Start hosting**. This ends current sessions. Keep the app, name and port. [Remembered access](#remember-a-personal-device) can still work with the original permissions. Otherwise request new approval or a Browser code. If renewal fails, check the retry time. A valid saved certificate can still work. Keep the current listener running if Desktop cannot verify the new certificate.
- **Network unavailable.** Losing the selected address stops hosting. Reconnect to the original network, choose **Check again** and explicitly start hosting. No new name is needed if the address returns.
- **Phone cannot connect.** Check the exact name and port, Windows firewall access for this private network and whether devices can reach each other. Guest networks can isolate devices. DNS filters may block private answers. Keep protections enabled and try another trusted network or Manual setup. If the port is occupied, free it and retry. Never proceed past a certificate warning.
- **Private address changed.** The old name points to the old address. Check the network again or leave the saved setup in place. If the change is permanent, protect drafts first. You can switch to Manual setup or choose **Change address**. Choose **Keep saved address** to cancel, or review the new address, consent again and choose **Register replacement**. The saved setup changes only after verification.

### Protect drafts before changing addresses

Desktop cannot check disconnected devices. Before switching names, ports or folders, disabling a name, clearing site data or removing an installed app, check every phone, browser profile and installation.

1. If the old name might be under someone else’s control, stay offline. Use only a known-good copy already on the device. Never enter a passphrase on a suspect site.
2. If you still trust the original host, [reconnect the original copy](#work-offline) with permission to write to the same folder and verify each edit on disk. Otherwise open each pending document and choose **Export draft**. Back up linked images separately. Check the exported files before removing anything.
3. A new name or port means a separate site. Scan again or type the verified address. Install the new app separately if wanted and pair again. Preserve the old installation. Queued changes stay there. Compare each export with the current file and copy recovered text into a new document before merging it.
4. To stop an old name from working, open **Easy setup** with hosting off and choose **Disable name…** under previous registrations. Confirm only after checking control and recovery. **Permanently disable** ends DNS service for that name. Certificates, keys, backups and registration records may remain.

## Connect and edit

### Approve a browser from Desktop

1. In **Preferences > Files > Connected folder access**, check the shared folder and choose **Open browser pairing**. Pairing stays open for two minutes. Only this computer can reach a loopback address. For a phone, first [allow another device](#allow-another-device).
2. Scan the QR code with the phone camera or type the HTTPS address. Leafdown generates the QR code locally. It contains only the address and a trailing slash. Compare the name and port with Desktop. Stop on a certificate warning.
3. You can [install Leafdown Web](#install-leafdown-web) now. Open the installed app before requesting access, or stay in your browser. To keep drafts across restarts, set up an [offline copy](#work-offline) first.
4. Choose **Request access**. Compare all six digits on the device with the request on Desktop. Only approve a match you can check on the waiting device. Check the folder and leave the switches off for read-only access. Enable only the additional operations you need, then choose **Approve** beside the matching number. Each request has its own permissions.
5. Choose **Deny** for an unfamiliar request or **Cancel request** in the browser to withdraw it. After your folder opens, choose **Close pairing** to discard other waiting requests. Closing early also cancels approvals the browser has yet to collect. If the window expires or fills up, open a new one and request access again.

Approval is temporary by default. The number identifies the temporary browser in the grant list. **Disconnect** signs out. If you cannot sign out, choose **Revoke** beside that grant on Desktop. After reloading, request approval again or use a one-time code.

### Remember a personal device

1. On your own device, open the browser profile or installed app you intend to keep using. Select **Ask Desktop to remember this personal browser for 30 days** before **Request access**. Leave this off on a borrowed or shared device. Anyone using the unlocked profile can reconnect.
2. On Desktop, compare the digits and check the folder and permissions. Enable **Remember this device for 30 days**, give it a recognizable name and approve the request. Leave the switch off to approve only this session.
3. After a reload, open the same address and choose **Use remembered access**. After a restart, first start hosting the same folder on Desktop and verify the address and certificate. Each return creates a new session without opening pairing. A certificate renewal can keep the same enrollment. Reconnecting never starts hosting or extends the 30 days.

The browser needs persistent storage for its signing key. Changing profiles, switching to an installed app, clearing site data or using private browsing can leave the key unavailable. The device name, folder name and expiry are visible before unlocking an offline copy. Loopback ports can change on restart. A different address or port has separate browser storage. If verification fails, check the installation, address, folder and permissions before requesting fresh approval. Stop if you suspect someone else controls the address. Recover drafts from a known-good offline copy and never enter its passphrase on a suspect page.

**Lost device.** In **Preferences > Files > Connected folder access > Remembered devices**, choose **Revoke device** for each enrollment on the lost device, even with hosting off. This ends the associated sessions and blocks future returns. Revoke any separate temporary grants too. **End session** and **Disconnect** end just one session. Stopping hosting ends all live grants but preserves remembered devices.

On the browser connection screen, **Forget this browser** removes that enrollment locally and asks Desktop to revoke it. If the host cannot confirm, revoke it on Desktop. Revocation and forgetting leave downloaded files, exported drafts and encrypted offline copies on the device.

### Use a code or connect another client

Under **Connected folder access**, name the client, select its type and choose **Grant access**. Browser and Desktop grants include read access. Enable additional operations only as needed. Use a separate grant for each client. Keep credentials out of URLs, logs, Markdown and command history.

- For a **Browser** code, open the trusted HTTPS address, choose **Use a one-time code**, enter the code within ten minutes and choose **Pair this browser**. This works even when the pairing window is closed. Both methods create the same [temporary session](./architecture.md#scoped-host-security).
- On another Windows desktop, choose **Preferences > Files > Connect to another host**. Enter the full API address (`https://books.example.org:8443/api/v1/<root>`) and a **Desktop** access token. The connected window uses Windows certificate trust. For a same-machine loopback connection only, also copy the public Base64 DER certificate directly from the host's certificate details. Windows Credential Manager holds the token for that window. Disconnecting or closing the window removes the local credential. Revoke the grant on the host to invalidate the token.
- For an assistant, follow [Connect an MCP assistant](./remote-mcp.md). Assistant credentials work only with MCP. They cannot open the document API or change [local MCP access](./local-mcp.md).

Open a document from the navigator and choose **Save**. Focus the window or choose **Refresh access** to see changes. Use the navigator's context menu to create, move, rename or permanently delete where permitted. Enter paths relative to the shared folder with forward slashes and a Markdown extension for files. A destination must be unused. Authored links stay unchanged. Batch transfers, automatic link edits and host shell actions are unavailable.

Tap a document link on a touch screen or use **Ctrl** or **Command** while clicking it. For external HTTPS images, save the link first and choose **Load image**. The computer hosting the folder contacts the image server, which can see its network address. External images stay out of the offline copy.

If another client saves first, compare the saved text above the editor with your draft. **Replace this version with my draft** checks the displayed revision again. **Save as new file** keeps both versions. Unsaved text lives only in this window. Use **Export draft** or **Copy Markdown** before closing if you cannot save.

### Work offline

When connecting on a trusted device, select **Keep an offline copy on this device**. Give the copy a local name and a separate passphrase of at least 12 characters. The name appears on the connection screen. The passphrase stays local and cannot be reset.

1. Choose **Offline access** in the header for the whole project, or right-click a document or folder and choose **Offline access**. On touch screens use the entry’s actions menu. Check how many documents are available and the estimated space used by saved records. The host lists names without sizes, so the final size is unknown until the files arrive.
2. Choose **Download** or **Refresh downloads**. Leafdown checks the folder again and saves Markdown and linked PNG, JPEG and WebP images anywhere inside the shared project. External images, unsupported formats, links outside the project and drawings stay out. Documents with drawings remain read-only.
3. Check for **Incomplete** before leaving. **Cancel download** keeps completed files. Check any reported paths and restore access or free space before retrying. After an interruption, open **Offline access** again and download or refresh the selection. Opening documents and loading project images also saves them individually.

**Remove downloads** closes a clean document in the selection and removes the selected documents and their images from this device after confirmation. The host files, local name and folder listing stay in place. Refresh and removal skip unsaved drafts, pending saves and conflicts. Open those drafts to export them or finish recovery. Browser storage has a quota and may be cleared even when you have pending changes.

Offline access lists documents that exceed the host’s limit of 32 image checks or 8 KiB of encoded checks. You can read these documents offline. Use **Export draft** for edits that exceed the limit.

Choose **Save** after each edit you want to keep. Wait for **Saved on this device** or **Synced** before closing. Leafdown retries pending saves when the host returns. If the application has reloaded, choose the local name and **Open offline copy** with your passphrase. Opening the copy requires the application shell to be available. Select a pending draft above the navigator even if the host has moved or deleted it.

Choose **Reconnect** in the unlocked copy. Choose **Use remembered access** if offered for that copy, request fresh approval or use a new code. Opening a separate online session leaves the offline queue untouched. A writable copy or pending save needs **Create folders and write documents** for the original folder at the same HTTPS address and port. If approval fails, the folder changes or the grant is insufficient, the draft stays on the device. Export it or reconnect with the correct permissions. Confirm the pending count clears. Reconnecting with a writable grant also enables editing when you next unlock that copy offline.

For an image conflict, export the saved image and draft before choosing another file name. Moving or deleting entries and saving a new file require a connection. **Disconnect** leaves the offline copy encrypted on the device. Revoking access stops host requests but cannot retract local copies. Browser storage can be evicted or cleared. Export important drafts separately.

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
| `GET /directories` | List the root. Supply `?path=chapters` to list a folder. Entries contain `path` and a `directory` boolean. A file with a drawing companion also carries `paired: true`. |
| `GET /documents?path=a.md` | Read the original bytes and a quoted strong `ETag`. |
| `GET /assets?path=images/map.png` | Read a PNG, JPEG or WebP image up to 8 MiB. |
| `POST /remote-images?path=a.md` | Send an explicitly approved HTTPS image destination as a UTF-8 body of up to 8 KiB. Requires read access. The host checks the saved image reference and returns up to 10 MiB of PNG, JPEG, GIF or WebP. A destination absent from the saved document returns 422. |
| `PUT /directories?path=chapters` | Create a folder with `If-None-Match: *`. |
| `PUT /documents?path=a.md` | Send raw Markdown bytes. Use `If-None-Match: *` for a new file or `If-Match` with the exact saved ETag to replace it. Success returns the new ETag. |
| `POST /documents?path=a.md&destination=chapters/b.md` | Move or rename using the source ETag in `If-Match`. The destination must be free. Use `/directories` for folders. |
| `DELETE /documents?path=a.md` | Remove permanently using `If-Match`. Use `/directories` for folders. |

Markdown is limited to 5 MiB in UTF-8 or BOM-marked UTF-16. Preserve the original encoding, byte order mark, line endings and authored links. A move leaves links unchanged. Any subsequent link edit requires an independently authorized conditional PUT. Changes affect saved files only. Unsaved tabs and host-side revision history stay private.

Session responses advertise `offlineVersion: 1`. A queued update sends its UUID in `X-Leafdown-Operation` and, for loaded folder images still referenced by that edit, `X-Leafdown-Assets` containing Base64-encoded JSON pairs of relative path and unquoted SHA-256 digest (up to 32 pairs and 8 KiB encoded). A missing or changed image returns 409. Reusing the UUID with different input returns 412. An identical retry returns the recorded ETag and `X-Leafdown-Replayed: true`. Check the current revision before treating that receipt as current. Receipts remain in the host’s private application data outside the shared directory.

Folder listings inspect up to 10,000 entries. The connected navigator loads up to 10,000 entries across the root. Only folders with a complete revision can move or be removed. The revision covers descendants, including hidden files, with a limit of 2,048 entries and 64 MiB of Markdown. Unsupported children, drawings or denied access prevent a complete directory revision. A document with a drawing companion returns `X-Leafdown-Drawing: paired`. It can move with its verified drawing but cannot be saved or deleted remotely. Document moves return the destination ETag. Moves create new entries and remove the originals in one transaction. Native filesystem metadata and retained desktop drafts do not follow a remote move.

Missing credentials return 401, denied access 403, missing entries 404, missing preconditions 428, stale or occupied entries 412, unsupported content 415 and excessive sizes 413. On 503, check the host and re-read the entry. Never retry a conflict using a newer ETag without comparing changes.
