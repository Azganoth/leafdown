# Give a local assistant access to Markdown

On Windows, choose a folder you are comfortable sharing with the assistant. Start with a small folder of test notes. Leafdown runs locally without an editor window, network listener, account or model. Your client may send the text it reads to a model provider. Check its data settings and keep approval prompts enabled for writes.

## Connect a client

1. Open **Preferences > Files > Assistant setup** and choose **Local (stdio)**. Use this when a client on the same Windows computer can start its own MCP process. Leave Document hosting off. For an assistant that connects through HTTPS, use [remote MCP](./remote-mcp.md).
2. Choose the folder. Leafdown shows the folder and starts with permission to list, search and read saved Markdown. Leave the optional changes off for your first test. If the drive cannot protect changes from concurrent writers, it only supports reading.
3. Choose **VS Code** or **Claude Desktop**, then choose **Copy configuration**. The JSON uses the running Leafdown executable and the selected folder. Each path is a single JSON string even if it has spaces.
4. For **VS Code (Copilot)**, paste into a new `%USERPROFILE%\.copilot\mcp-config.json` or add the `leafdown` entry under `mcpServers` in your existing file. If you set `COPILOT_HOME`, use that directory. In VS Code, select **Copilot**, start a new chat and check **MCP Servers** under **Chat: Open Customizations**. Review any server trust prompt. Restart VS Code if an open session still has the previous configuration. See [MCP servers in VS Code](https://code.visualstudio.com/docs/agent-customization/mcp-servers).
5. In **Claude Desktop**, open **Settings > Developer > Edit Config**. Paste into an empty `claude_desktop_config.json` or add the `leafdown` entry under `mcpServers`. Quit Claude Desktop completely, then reopen it. See [local servers in Claude Desktop](https://modelcontextprotocol.io/docs/2026-07-28/develop/connect-local-servers).

Keep the entries already in your client’s configuration. If you already use the name `leafdown` and want both connections, give the new entry a distinct name. Copilot expands environment variables in its configuration, so use paths without dollar signs for Copilot. For other clients that can launch stdio processes, use the generated `command` and `args` in their configuration format. A client that only accepts a server URL needs a compatible [hosted connection](./remote-mcp.md).

For manual setup without opening Desktop, use the absolute path to the Leafdown executable and the exact spelling of the folder. For a development build, run `cargo build --manifest-path src-tauri/Cargo.toml --bin leafdown` from the [configured checkout](../CONTRIBUTING.md#local-development) and use the resulting `src-tauri\target\debug\leafdown.exe`.

```json
{
  "mcpServers": {
    "notes": {
      "command": "C:\\Apps\\Leafdown\\leafdown.exe",
      "args": ["--mcp-stdio", "C:\\Writing\\Notes"]
    }
  }
}
```

Keep the configuration outside the shared folder. Use one server entry per folder and client. Restart the server after changing the arguments. To remove access, stop the Leafdown server or quit the client completely, remove that server entry, and restart the client. Check that the Leafdown tools are gone. Repeat in each client that has an entry for the folder. A client with its own filesystem or shell tools has separate access.

## Verify in the client

Save `MCP check.md` in the chosen folder with a short phrase. Ask the assistant to use only Leafdown to list the folder and report the phrase from that file. Check that the Leafdown `list` and `read` calls succeeded and the phrase matches. You can do the same from a tool inspector by calling `list` with `{"path":""}` and `read` with `{"path":"MCP check.md"}`. With a read-only entry the write tools are unavailable. A direct `create` call will be denied and leave the folder unchanged.

The generated configuration was verified on Windows with the MCP TypeScript SDK 2.6.0 stdio client and a folder path containing spaces. Complete the test in your own Copilot or Claude Desktop chat to verify server startup, any tool approvals and the assistant’s calls.

Paths are relative to the granted folder, use `/` between names and must match the spelling on disk. Pass an empty string for the root. The server excludes links, junctions, hard-linked files, staging entries and the default ignored directories, including `.git` and `node_modules`. It rejects drive roots, network shares and paths containing parent steps.

## Choose permissions

Append only the flags you need after the folder argument. For example, `["--mcp-stdio", "C:\\Writing\\Notes", "--create", "--organize"]` allows new documents and copies while protecting existing files from replacement.

| Tool | Required argument on launch | Tool inputs and result |
| --- | --- | --- |
| `list` | Folder only | `path` returns immediate folders and Markdown files. |
| `search` | Folder only | `path` and a nonempty `query` return paths containing the literal, case-sensitive text recursively. |
| `read` | Folder only | `path` returns saved text, encoding, BOM, line ending, companion presence and an opaque revision. |
| `create` | `--create` | `path` and `content` create a new UTF-8 file. |
| `create_folder` | `--organize` | `path` creates one folder under an existing parent. |
| `copy` | `--organize` | `path`, `revision` and `destination` copy saved Markdown to an unused name. Authored links stay unchanged. |
| `update` | `--update` | `path`, `revision` and the complete `content` replace an existing document. Preserve its line endings in the text supplied. Leafdown retains the encoding and BOM. |

To try organization, create a folder called `Archive`, read `Plan.md`, then copy its revision to `Archive/Plan.md`. Without `--organize`, both organization tools are unavailable. No grant enables moving, renaming, deleting, rewriting other files' links, reading assets, using the host clipboard or launching programs.

## Conflicts and limits

- Writes require local NTFS transactions. On a volume without transaction support the server offers only read tools. A transaction failure stops the write. There is no fallback that replaces an unchecked file.
- Read again on `conflict`. Compare the new text with the intended change before requesting another update. Never retry a replacement blindly. A missing revision, an occupied destination or a drawing companion prevents the write. Documents with a companion can be read but cannot be updated or copied.
- The server never reads drafts. An assistant edit changes the saved file like an external editor. In Leafdown, choose **Keep editing** to keep your unsaved text or **Save as** to preserve both versions. Save asks before overwriting a changed file. Assistant edits do not create desktop history snapshots.
- The server accepts Leafdown Markdown extensions and files up to 5 MiB in UTF-8 or BOM-marked UTF-16. It does not guess legacy encodings. Discovery reports skipped entries and signals truncation at 10,000 inspected entries or a search budget of 64 MiB. Narrow the folder if results are incomplete.
