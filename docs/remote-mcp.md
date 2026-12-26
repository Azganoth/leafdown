# Connect an assistant to a hosted folder

Use a confidential MCP client that supports Streamable HTTP and [OAuth client credentials](https://modelcontextprotocol.io/extensions/auth/oauth-client-credentials). It must be able to protect a client secret and verify the host's HTTPS certificate. Review where the assistant sends document text. Start with a folder of test notes.

## Set up the connection

1. On Windows, [start hosting](./hosting.md) from **Preferences > Files > Document hosting**. Keep Leafdown running and the host awake. The client must be able to reach the displayed HTTPS origin. A loopback address works only on that computer. An assistant on another device requires a host configured for private network access and a certificate trusted by the client. A cloud service outside that network cannot reach it. Never forward the port or turn off certificate verification.
2. In **Connected folder access**, check the folder, name the client and choose **Assistant**. Leave editing off for read-only access. If the host permits changes and the drive supports transactions, you can also allow creating, copying and editing documents and creating folders.
3. Select **Grant access**. For loopback, pin the displayed certificate for this origin after checking its SHA-256 fingerprint. For a network host, verify the certificate chain and exact host name. Configure the displayed **MCP endpoint** as the server URL and resource, the HTTPS origin as the expected OAuth issuer, and the **OAuth client ID** and **OAuth client secret** as client credentials. Protect secrets in credential storage. Keep them out of documents, URLs, prompts, logs and shell history. Select **Hide credential**.
4. Request scope `read` or, with permission, `read write`. Ask the assistant to list the root using an empty path, search for a phrase and read a matching file. To try a write, create a new note, read its revision and update that revision. Open it in Leafdown to check the saved text.

Closing the last window leaves hosting active in the tray. **Open Leafdown** restores the editor. **Revoke** withdraws the grant and all its tokens. **Stop hosting** or a completed quit ends all access. After restarting, verify the new certificate and set up a new grant. If you lose the secret, revoke the old grant before replacing it.

## How the client authenticates

- An unauthenticated request returns HTTP 401 with a Bearer challenge pointing to `/.well-known/oauth-protected-resource/mcp/{root}`. Follow it to the issuer and its `/.well-known/oauth-authorization-server` metadata. Only use the configured HTTPS origin.
- POST an `application/x-www-form-urlencoded` request to `/oauth/token` with HTTP Basic client authentication (`client_secret_basic`). Include `grant_type=client_credentials`, `resource` equal to the full endpoint URL (including `/mcp/{root}`), and `scope` as above. Omitting the scope selects read access. Interactive sign-in, browser cookies, dynamic registration and refresh tokens are unsupported.
- Send `Authorization: Bearer <access_token>` on each MCP request. A client secret cannot serve as a bearer token. Tokens last at most 15 minutes, bounded by the grant and certificate. Reuse a token until expiry, then repeat the exchange. Each grant permits eight concurrent tokens. If you receive 429, wait for a token to expire. Grants last up to 24 hours.
- POST one JSON-RPC message at a time with `Content-Type: application/json` and `Accept: application/json, text/event-stream`. Initialize with `2025-11-25` or `2025-06-18`, then send the negotiated `MCP-Protocol-Version` on subsequent requests. Send `notifications/initialized` before calling `tools/list`. Responses use JSON, notifications receive an empty 202, and GET returns 405. There is no session ID or server event stream.
- On 401, check the grant and renew an expired token. On 403, check the requested operation and scope. A browser Origin, cookies or a different Host will also fail. Desktop credentials and browser pairing codes cannot authorize MCP.

## Compare local and remote tools

Both transports use the [same paths, inputs, results, limits and conflict rules](./local-mcp.md#choose-permissions). Use exact root-relative names with forward slashes.

| Tools                    | Local stdio  | Hosted Streamable HTTP                |
| ------------------------ | ------------ | ------------------------------------- |
| `list`, `search`, `read` | Folder grant | `read`                                |
| `create`                 | `--create`   | `read write`                          |
| `update`                 | `--update`   | `read write` and the current revision |
| `create_folder`, `copy`  | `--organize` | `read write` on a writable root       |

Copy requires the saved source revision and a free destination in the same folder tree. It preserves bytes and authored links. Documents with drawing companions remain readable but cannot be copied or updated. Neither transport offers moves, rename, deletion, assets, native paths, shell or clipboard access. If another client moves a file, editing a referring document requires its own write permission and current revision.

On `conflict`, read again and compare changes. Check for a drawing companion or an occupied destination. After a lost response, inspect the file before retrying. An assistant sees only saved content. A dirty editor keeps its draft and prompts before overwriting a changed file.
