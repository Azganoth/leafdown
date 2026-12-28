# Release Issue Template

Create a maintainer-only blank issue, apply the `Release` label, and replace the guidance below with issue-specific content.

```md
### Target

Name the release or milestone this issue coordinates.

### Goal

What should this release deliver?

### Scope

- Milestone:
- Included issues:
- Included pull requests:

### Release checklist

- [ ] Release scope confirmed.
- [ ] Required issues and pull requests complete.
- [ ] Version matches across `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, and the WiX block, which carries the same version in its four-part numeric form.
- [ ] Verification complete.
- [ ] Compared the release patches with the [confirmed BlockSuite declaration](../../licenses/blocksuite-contributions.md) and verified MPL 2.0 and GPL-3.0-or-later rights for any subsequent contributions.
- [ ] Reviewed the [distribution requirements](../../CONTRIBUTING.md#distribution-and-corresponding-source) for bundled code, fonts and grammars.
- [ ] Checked the draft's source archive and checksum against the tagged build. Rebuilt from the download and confirmed it contains the editable sources, notices and build scripts. After any retry, checked the four asset digests and preserved the source directions and workflow marker.
- [ ] Verified both installer payloads, offline license access, and source directions for this version on desktop, in both browser modes and beside the downloads.
- [ ] NSIS and MSI installers install, upgrade over the previous release, and uninstall, offering Leafdown under Open with for each built-in Markdown extension without changing its default app.
- [ ] Changelog or release notes prepared, with the release's highlights chosen, or none, and their illustrations drawn.
- [ ] Build or package published.
- [ ] Verified anonymous access to the matching source and checksum alongside every binary and web distribution.
- [ ] Pending security advisories published with patched versions set.

### Notes

Record risks, follow-up work, or other useful release context.
```
