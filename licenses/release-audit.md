# Windows distribution audit

The 2026-12-27 review compared [GitHub releases](https://github.com/Azganoth/leafdown/releases) with remote tags, peeled annotated tags to commits and checked anonymous source downloads. The first five prereleases were public. The last two were drafts visible to maintainers.

| Version | Tagged commit | Installer assets | BlockSuite patches |
| --- | --- | --- | --- |
| [alpha.1](https://github.com/Azganoth/leafdown/releases/tag/v0.1.0-alpha.1) | 2cf0fb14 | Public | None |
| [alpha.2](https://github.com/Azganoth/leafdown/releases/tag/v0.1.0-alpha.2) | 65004383 | Public | None |
| [alpha.3](https://github.com/Azganoth/leafdown/releases/tag/v0.1.0-alpha.3) | b08fe30b | Public | None |
| [alpha.4](https://github.com/Azganoth/leafdown/releases/tag/v0.1.0-alpha.4) | 013b61a3 | Public | None |
| [alpha.5](https://github.com/Azganoth/leafdown/releases/tag/v0.1.0-alpha.5) | 75aedd0e | Public | None |
| alpha.6 | 002f8c70 | Draft | Four for BlockSuite 0.19.5 |
| alpha.7 | a8c0f162 | Draft | Four for BlockSuite 0.19.5 |

Each public source download included the GPL text, both dependency lockfiles and the Rust build script. Both installer downloads for each public version matched the SHA-256 digests reported by GitHub. The NSIS payload listings and MSI File tables contained no separate license or notice files. This inspection did not establish what notices were embedded in the executables. The release descriptions did not direct recipients to matching dependency sources or notices.

## Outstanding distribution checks

- For each public version, preserve its tagged source and audit the embedded notices and the dependencies selected by its own lockfiles. Supply missing editable sources, build instructions and credits beside the downloads. If required notices are absent from the installed app, prepare corrected installers and review remediation for recipients of earlier builds.
- Keep the older drafts unpublished pending equivalent verification. Their tagged notices identify the four historical patches. The newer drawing editor and its 23 patches belong to a different build.
- Verify anonymous access after any release changes. Never attach a newer checkout's source archive to an older binary.
