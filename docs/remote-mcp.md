# Connect an assistant to a hosted folder

Use a confidential MCP client that supports Streamable HTTP and [OAuth client credentials](https://modelcontextprotocol.io/extensions/auth/oauth-client-credentials). It must be able to protect a client secret and verify the host's HTTPS certificate. Review where the assistant sends document text. Start with a folder of test notes.

## Set up the connection

1. On Windows, open **Preferences > Files > Assistant setup** and choose **Hosted (HTTPS)**. [Start hosting](./hosting.md) from **Document hosting** below. Keep Leafdown running and the host awake. A loopback address works only on that computer. An assistant on another device requires a host configured for private network access and a certificate trusted by the client. A cloud service outside that network cannot reach it. Never forward the port or turn off certificate verification. Use [local stdio](./local-mcp.md) if the client can launch Leafdown on the same Windows computer and you want hosting to stay off.
2. In **Connected folder access**, check the folder, name the client and choose **Assistant**. Leave editing off for read-only access. If the host permits changes and the drive supports transactions, you can also allow creating, copying and editing documents and creating folders.
3. Select **Grant access**. For loopback, pin the displayed certificate for this origin after checking its SHA-256 fingerprint. For a network host, verify the certificate chain and exact host name. Enter the displayed **MCP endpoint and OAuth resource** as the server URL and resource. Enter the **Expected OAuth issuer** and request `read` or, with write permission, `read write`. Enter the **OAuth client ID** and **OAuth client secret** directly in the client and use its credential storage. Keep secrets out of documents, URLs, prompts, logs and shell history.
4. Select **Hide credential**. Open **Assistant connection settings** on the grant to see the endpoint, issuer and allowed scope again. If you lose the secret, revoke the old grant before replacing it.

Closing the last window leaves hosting active in the tray. **Open Leafdown** restores the editor. **Revoke** withdraws the grant and all its tokens. **Stop hosting** or a completed quit ends all access. After restarting, verify the new certificate and set up a new grant.

## Verify in the client

Save `MCP check.md` in the shared folder with a short phrase. Ask the assistant to use only Leafdown to list the folder and report the phrase from that file. Check the two successful tool calls and compare the phrase, or run `list` with `{"path":""}` and `read` with `{"path":"MCP check.md"}` in the client’s tool inspector. A successful HTTPS connection confirms host reachability. Listing and reading through the client confirms the grant works.

On a read-only connection, write tools are unavailable. A direct `create` call should return HTTP 403 and leave the folder unchanged. To test a grant that allows writes, create a separate test note, read its revision, and use that revision to update it. Open it in Leafdown to confirm the saved text. After choosing **Revoke**, a new call from that client should fail authentication.

If the host is unreachable, check that it is awake, hosting is on, and the client can reach and trust the displayed address. If the client offers only browser sign-in or dynamic client registration, use a client that supports a pre-registered confidential client and the exact resource. When only the access token expires, the client can request a fresh token. A revoked or expired grant requires a new grant and credentials.

### Reference client using the MCP TypeScript SDK

For a programmatic client, install `@modelcontextprotocol/client@2.6.0` in your client project. Use the [SDK client credentials provider](https://ts.sdk.modelcontextprotocol.io/v2/clients/machine-auth) with the displayed endpoint, issuer and client ID. Supply the client secret from your credential store at runtime. For a private network host, configure certificate trust in the client runtime before connecting.

For a loopback test, use a dedicated Node.js 24.5 or newer process. Under **Connected folder access**, expand **Certificate fingerprint (SHA-256)** and **Public certificate (Base64 DER)**. Pass those two values from Desktop to this helper before the process makes any HTTPS requests. It trusts only that certificate in the test process and keeps hostname verification active. Repeat after restarting hosting.

```js
import { X509Certificate } from "node:crypto";
import { setDefaultCACertificates } from "node:tls";

export function trustLoopbackCertificate(base64Der, expectedFingerprint) {
  const certificate = new X509Certificate(Buffer.from(base64Der, "base64"));
  const normalize = (value) => value.replace(/[\s:]/g, "").toLowerCase();
  if (normalize(certificate.fingerprint256) !== normalize(expectedFingerprint)) {
    throw new Error("The certificate fingerprint differs from Desktop.");
  }
  setDefaultCACertificates([certificate.toString()]);
}
```

Call `checkLeafdown` with the settings for a read-only grant.

```js
import {
  Client,
  ClientCredentialsProvider,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

export async function checkLeafdown({ endpoint, issuer, clientId, clientSecret }) {
  const authProvider = new ClientCredentialsProvider({
    clientId,
    clientSecret,
    expectedIssuer: issuer,
    scope: "read",
  });
  const transport = new StreamableHTTPClientTransport(new URL(endpoint), {
    authProvider,
    onInsufficientScope: "throw",
  });
  const client = new Client({ name: "Leafdown setup check", version: "1.0.0" });
  try {
    await client.connect(transport);
    const list = await client.callTool({ name: "list", arguments: { path: "" } });
    const read = await client.callTool({ name: "read", arguments: { path: "MCP check.md" } });
    if (list.isError || read.isError) {
      throw new Error("Leafdown could not list or read the test note.");
    }
    return { list, read };
  } finally {
    await client.close();
  }
}
```

Compare the returned test note with the saved file. The reference client was verified against a scoped loopback HTTPS grant from Leafdown Desktop on Windows. For a chat app, configure the app and verify an approved test call there.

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
