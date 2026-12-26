# Give a local assistant access to Markdown

On Windows, choose a folder you are comfortable sharing with the assistant. Start with a small folder of test notes. Leafdown runs locally without an editor window, network listener, account or model. Your client may send the text it reads to a model provider. Check its data settings and keep approval prompts enabled for writes.

## Connect a client

For an assistant that connects to Desktop through HTTPS, use [remote MCP](./remote-mcp.md). Each connection needs its own grant.

In the client's MCP settings, add a stdio server. Use the absolute path to your Leafdown executable and the exact spelling of an existing folder on a local fixed drive. For a development build, run `cargo build --manifest-path src-tauri/Cargo.toml --bin leafdown` from the [configured checkout](../CONTRIBUTING.md#local-development) and use the resulting `src-tauri\target\debug\leafdown.exe`. Adjust the paths in this example for your machine.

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

Keep the configuration outside the shared folder. Use one server entry per folder and client. Restart the server after changing the arguments. Stop it and remove its entry to revoke access. Opening a folder in the editor grants nothing. These permissions govern this server only. A client with its own filesystem or shell tools has separate access.

Ask the assistant to list the root, search for a phrase and read a matching file. Paths are relative to the granted folder, use `/` between names and must match the spelling on disk. Pass an empty string for the root. The server excludes links, junctions, hard-linked files, staging entries and the default ignored directories, including `.git` and `node_modules`. It rejects drive roots, network shares and paths containing parent steps.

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
