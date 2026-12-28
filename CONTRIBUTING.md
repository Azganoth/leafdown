# Contributing

Leafdown is an open-source project that accepts community contributions through this public repository. Development is coordinated here:

- Product docs describe intended behavior.
- Issues track actionable work, priority and delivery status.
- Pull requests contain implementation and review.
- Milestones group work toward release targets.

## Before You Contribute

### Documentation And Change Authority

Follow the document purposes and precedence defined in [`docs/README.md`](./docs/README.md).

When a change affects product behavior, keep the owning docs and implementation aligned in the same change when practical. Review the bundled user guides under `docs/help/` when the change affects behavior they explain.

Record notable user-facing changes in [`CHANGELOG.md`](./CHANGELOG.md) under `Unreleased` until they are assigned to a release version.

A release's section may name a few highlights, which What's new shows first, each beside its illustration, above the release's full changes. Put them in a `### Highlights` group before `### Added`, each under a `####` heading with a short title, followed by one or two sentences. A highlight summarizes a change that keeps its own entry under `Added`, `Changed`, or `Fixed`. To illustrate a highlight, add an SVG under [`src/features/release-notes/highlights/`](./src/features/release-notes/highlights/) and reference it on its own line after the heading, with a path from the repository root and empty alt text, such as `![](src/features/release-notes/highlights/restore-session.svg)`. Draw on a 240 by 144 canvas, in the line-drawing style of the empty states, and color every shape through the `--art-*`, `--primary`, `--primary-foreground`, `--card`, or `--foreground` custom properties with a light-theme fallback, such as `style="stroke:var(--art-line,#0a0a0a4d)"`. The app then draws it in the current theme and accent color, and GitHub shows it in the fallback colors.

If a proposed implementation would change product direction, architecture, or release scope, reach agreement in an issue before substantial implementation. Update the owning documentation as part of the accepted change.

### Bundled Help Authoring

Keep user guides as Markdown under `docs/help/`. Lead with a task, explain the result of each action, and write menu paths in bold with shortcuts in inline code. Use `Mod` for the platform's primary modifier. A command without a default shortcut should not acquire an invented one. Link to another guide with its filename, or to a section on the current page with its GitHub heading fragment.

For a source/result card, use a `text` code fence with exactly `example=commonmark`, `example=gfm`, or `example=leafdown` after the language. Use a longer outer fence when the example contains fences. The `text` language keeps formatters from rewriting extension syntax as standard Markdown. GitHub shows ordinary source; the app adds a syntax-family badge and a read-only rendering using the document editor. Put a description of the result and any menu path or shortcut in surrounding prose. Results are visual illustrations, with inert controls, no document or folder context, and no remote image loading. The source and explanation remain available to assistive technology. Keep examples small; do not rely on an actual local file, interactive control, or network resource for their meaning.

Put line drawings in `docs/help/illustrations/` and embed them as `![Description](illustrations/name.svg)`. Only these bundled SVGs render as images in Help; other image destinations show their alt text without loading. Use the empty-state drawing style and `--art-*`, `--primary`, `--primary-foreground`, `--card`, or `--foreground` colors with light-theme fallbacks. SVGs are trusted repository assets: do not include scripts, external references, or event handlers. Give informative drawings alt text and explain numbered areas in the prose; use empty alt text for purely decorative drawings.

Use an ordinary blockquote beginning with **Tip:** for advice. A list whose items each start with a link to a bundled guide becomes navigation cards in the app and remains a readable list on GitHub. Preview changes in light and dark appearances at narrow and wide sizes.

### AI-Assisted Contributions

AI assistance is allowed, but the human author remains responsible for understanding, reviewing, verifying, and explaining the contribution and for addressing review feedback. Do not submit generated changes that you cannot evaluate or maintain.

Do not provide vulnerability details, credentials, private files, personal information, or other sensitive material to external AI services.

### Contribution Terms

By submitting a contribution, you confirm that you have the right to contribute it under Leafdown's [GPL-3.0-or-later license](./LICENSE).

For changes to BlockSuite patches or other MPL-covered files, you also confirm that you can provide your changes under the [Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/). Keep existing copyright, license and attribution notices. Identify the upstream version, changed files and modification date in the [drawing notices](./public/blocksuite-notices.txt). Leafdown distributes the covered source under MPL 2.0 and additionally under GPL-3.0-or-later as part of the combined work under MPL section 3.3.

## Find Or Propose Work

Track actionable outcomes using single, focused issues. Maintainers shape and schedule them as described under [Maintainer Issue Management](#maintainer-issue-management).

To find appropriate work, browse [open issues](https://github.com/Azganoth/leafdown/issues). Comment on an issue before beginning substantial work so ownership and direction can be confirmed.

Use the repository's [issue chooser](https://github.com/Azganoth/leafdown/issues/new/choose) to report bugs, request features, suggest documentation improvements, or ask for support. You can submit without choosing a type, labels, priority or assignee. Report suspected security vulnerabilities privately according to [`SECURITY.md`](./SECURITY.md).

## Local Development

Windows is Leafdown's current development and polish target. Keep changes cross-platform aware; platform-specific setup for Linux and macOS is not yet documented here.

Before cloning the repository, install:

- Git
- Node.js 26.12.1 or later, or Node.js 24.22.1 through 24.x
- Rust (through `rustup`; the repository pins the toolchain version)
- [Tauri v2 prerequisites for Windows](https://v2.tauri.app/start/prerequisites/#windows)

After forking and cloning the repository, install the required toolchains and project dependencies from the repository root:

```powershell
npm install --global corepack
corepack enable pnpm
corepack install
pnpm install
rustup toolchain install
```

> Skip the first command if Corepack is already installed. Corepack installs the exact pnpm version configured by the repository. `pnpm install` then installs project dependencies, the Node version the repository pins for running its scripts, and, through Lefthook, the Git hooks defined in [`lefthook.yml`](./lefthook.yml) for basic linting and formatting checks. `rustup toolchain install` takes no toolchain argument because [`rust-toolchain.toml`](./rust-toolchain.toml) pins the version and components.

Start the desktop application with:

```powershell
pnpm tauri dev
```

> `pnpm dev` starts only the web frontend and cannot exercise Leafdown's native filesystem and shell behavior.

### Standalone browser preview

Run `pnpm build:browser`, then `pnpm preview:browser` and open the printed local URL. The browser build in `dist-browser/` is separate from the desktop build in `dist/`. It opens two bundled Markdown examples. Edit one, switch articles with the navigator, and return to see your changes. Use **Copy Markdown** to keep the text before reloading. Reloading resets both examples.

Run `pnpm test:browser` with Google Chrome installed. The frontend CI job also runs this smoke test. It rebuilds the standalone app, starts a temporary loopback preview, and drives headless Chrome without a Tauri runtime. Clipboard writes are captured in the test. The [browser limits](./docs/specification.md#standalone-browser-preview) describe which operations are available.

Run `pnpm test:connected` on Windows with Chrome to exercise the packaged browser against the embedded HTTPS service. This builds the web bundle, runs a temporary loopback host and checks a browser save, a conflicting native client update and recovery to a new file. The temporary Chrome instance trusts only the test key in addition to normal browser trust. See [Desktop hosting](./docs/hosting.md) for the private network setup.

The connected smoke test also checks installation eligibility, cached startup, phone and tablet layouts, selection and touch moves. Set `LEAFDOWN_TEST_WEBKIT=1` with Playwright WebKit installed to run the touch steps in that engine. It uses a temporary context with certificate checks disabled for the isolated loopback fixture. Set `LEAFDOWN_TEST_OFFLINE=1` to exercise a disconnected mobile restart, unlock a pending draft and verify that reconnecting with a fresh grant saves it to the host. The standalone smoke test also exercises a worker upgrade.

The connected suite uses two separate mobile browser profiles and different Markdown files to check recovery across a host restart with a new loopback certificate. It verifies one pending save per profile, one edit per file after fresh access, and manual export and recovery at a different port while retaining the original drafts. The approval test covers a different root, read-only access and remembered devices. These checks exercise browser storage and replay independently of the [isolated Lancert test](#managed-https-on-windows).

For physical verification, use the trusted private HTTPS address in [Desktop hosting](./docs/hosting.md#allow-another-device). On mobile Safari and Chromium, verify the certificate without exceptions, install and launch, pair, edit near the bottom with the software keyboard, move the caret and adjust native selection handles. Rotate the device. Select several entries, reach the last menu item, choose a destination and cancel. Confirm the selection and draft survive. Test an offline relaunch and a subsequent online update. Record devices and browser versions separately from emulation.

### Managed HTTPS on Windows

Windows x64 release builds use the [Lancert CLI 0.7.0 Windows amd64 ZIP](https://github.com/lucor/lancert-cli/releases/tag/v0.7.0). For offline packaging or a debug build with the helper, set `LEAFDOWN_LANCERT_ARCHIVE` to the local ZIP path before building. Otherwise a release build uses Windows curl and tar to fetch and extract the pinned helper when needed. Ordinary debug builds skip the download. When upgrading, verify the release archive and extracted executable against the upstream release, update both digests in `src-tauri/build.rs`, refresh the bundled license and check the state format and command flags before retesting.

Keep the [managed certificate directory](./docs/architecture.md#managed-private-certificates-on-windows) and backups private. Never log CLI output, credentials or key material. A failed renewal should leave the last verified pair intact. Check the adapter, DNS and retry time before retrying. A replacement needs fresh consent and a separate registration. Preserve the original installation for draft recovery. Permanent disablement cannot be undone.

Run the isolated test as a non-elevated Windows user with PowerShell 7.3 or newer and Node.js. Use a local build of [Lancert DNS v261221.0](https://github.com/lucor/lancert/tree/v261221.0) (`go build -o lancert-server.exe ./cmd/lancert` in that checkout), [Pebble 2.10.3](https://github.com/letsencrypt/pebble/releases/tag/v2.10.3) and its matching source checkout for the test configuration and certificates. Supply absolute paths to the downloaded CLI archive, server binaries and source directory.

```powershell
./scripts/test-lancert.ps1 -Archive $zip -LancertServer $serverExe -Pebble $pebbleExe -PebbleSource $pebbleCheckout
```

The script uses loopback ports 15353 (DNS), 18443 (Lancert API), 14000 and 15000 (Pebble). It starts both services with temporary state, runs the ignored Rust integration test and stops both services. The test binary uses only local service URLs, a synthetic adapter, the `lancert.test` zone and a loopback listener. Test trust stays inside the helper and test clients. Never install the Pebble root in Windows.

The test advances the renewal schedule, simulates wake, checks the served certificate and a stale grant across a same-origin restart, waits for expiry, then verifies recovery, replacement and retirement. It also closes a separate test process during issuance to exercise lock inheritance and interrupted registration recovery. It does not exercise a physical sleep, DHCP change or phone. Public registration and issuance require separate authorization.

### Distribution and corresponding source

Vite generates `licenses/npm.txt` for both clients and `licenses/cargo.txt` for desktop builds and development. Keep these ignored outputs and the [drawing notices](./public/blocksuite-notices.txt) with every applicable distribution. The source packager regenerates both inventories directly from the locked dependencies. Installer verification independently regenerates and compares them before checking the installed files. The frontend inventory follows the locked production graph and directly imported styles. Vite checks the modules in both production bundles. The Windows x64 inventory follows Cargo's locked release feature graph, including build dependencies. Both inventories can include packages removed during compilation. Review embedded code, fonts, generated grammars and external binaries separately when upgrading their providers.

Run `pnpm check:licenses:npm` and `pnpm check:licenses:cargo` after dependency changes. Compare changed licenses and credits to the exact registry archives and their upstream revisions. Update supplemental evidence under `licenses/` when an archive omits a notice. Confirm license choices, source availability and any restrictions on secondary licensing before updating the [npm](./licenses/npm.tsv) or [Cargo](./licenses/cargo.tsv) review records. Run `pnpm licenses:generate` to inspect the full notices or prepare for direct Cargo commands. Commit the reviewed inputs with the dependency update.

Run `pnpm licenses:report` to compare the locked dependencies with the reviewed records. CI compares them with the pull request base or previous main commit and writes the changes to the job summary. A new baseline reports the inventory size. Each row records a package name, license declaration and selection, and a fingerprint of its attribution evidence. Versions with identical terms share a row. Source checksums also count for dependencies that need a separate source review.

A mismatch fails the check. Inspect the proposed inventories and records in `target/license-review/`. Once reviewed, copy only the affected `.tsv` files into `licenses/`, check the diff and rerun the report. Builds never update the review records.

For a Windows release, start from a clean checkout with the frozen dependencies installed. Run `pnpm check`, then `pnpm package:source` with Python 3.12 or newer and Git on PATH. The second command verifies upstream archives, reapplies every BlockSuite patch, checks the result against the installed source and rereads the completed archive. It writes `Leafdown-<version>-source.tar.gz` and its SHA-256 file under `target/distribution/`. The archive separates Leafdown's files from the upstream inputs.

- `leafdown/` with the release commit, notices, patches, lockfiles, build scripts and installer configuration.
- `upstream/editable/` with additional upstream source trees and build scripts for compiled packages. The [revision manifest](./scripts/licenses/source-revisions.json) pins the original archive digests and maps them to package versions. Review new compiled runtime inputs when updating the bundle. Prefer npm provenance or the published Git revision, then verify version tags and the package manifests. For react-style-singleton 2.2.3 the reported Git revision was unavailable. Its published JavaScript matches 2.2.2 byte for byte, so the source tree uses that revision alongside the actual 2.2.3 npm archive.
- `upstream/sources.json` with the commit ID and original download checksums. The `selected` lists identify subsets extracted from upstream archives. The remaining registry files are intact under `upstream/npm/` and `upstream/cargo/`.
- `upstream/drawing/` with editable BlockSuite sources and icon modules, `upstream/design.tar.gz` with the theme sources and `upstream/textmate/` with the original and processed GPL and MPL grammars and processing scripts.

To build from the download, compare its SHA-256 with the accompanying checksum. Extract it with `python -m tarfile --filter data -e Leafdown-<version>-source.tar.gz`, substituting the downloaded filename, and open `leafdown/` inside the extracted directory. This preserves Unicode filenames in the upstream sources on Windows. Follow the development setup above. To reproduce the tagged build’s source link, set `$env:GITHUB_REF` to `refs/tags/v<version>` using the version from that release. Leave it unset for development builds so they cannot point to an older release with the same package version. Run `pnpm install --frozen-lockfile` to apply the patches automatically, then `pnpm tauri build` for Windows installers or `pnpm build:browser` for the browser client. These commands still use the package registries and build tools. The packaged upstream files let you inspect the exact inputs without installing them.

The [release workflow](./.github/workflows/release.yml) checks the tag against the application version and verifies the built assets and installer payloads before creating a draft. To repeat the installer check locally on a trusted build, run `pwsh -File scripts/licenses/verify-installers.ps1 -BundleDirectory src-tauri/target/release/bundle` on Windows with PowerShell 7.3 or later and 7-Zip. Use a directory containing only the current build. The check extracts the NSIS installer and creates an MSI administrative image. Exercise installation, upgrade and removal separately.

Keep the matching source archive and checksum freely available alongside each download, including standalone web deployments. Preserve the source directions when editing the release notes. The [BlockSuite declaration](./licenses/blocksuite-contributions.md) records redistribution rights for the 23 reviewed patches. Check subsequent contributions against the [contribution terms](#contribution-terms).

Before publishing, verify redistribution rights for other contributions and confirm that recipients have the preferred forms for modification and the necessary build instructions. Registry packages can contain generated files. Resolve any missing source or permission with the rights holder or replace the affected component before distribution.

If a release upload stops, rerun the same tagged workflow. It resumes only its own draft for that commit, skips matching assets and replaces incomplete or changed build outputs. Keep the hidden commit marker and source directions when editing the notes. A published release, a different commit, an unrelated draft or unexpected assets require manual review. See the [historical distribution audit](./licenses/release-audit.md) before revisiting older releases.

### Verification

Verify a fresh development environment with:

```powershell
pnpm check
```

While iterating on frontend tests, use `pnpm test:frontend --last-failed` to rerun failures or `pnpm test:frontend --since-last-run` to include tests whose recorded dependencies changed. Both filters use Vitest's local cache. With a cold cache, `--since-last-run` can select the full suite. With no recorded failures, `--last-failed` reports an empty selection and exits with code 1. For a specific file, pass its name without either filter. Use the full project checks before submitting.

When checking the resizable sidebar in a development build, resize across the `34rem` layout breakpoint and inspect the panel group for `data-layout-warning`. An `overfilled` group cannot fit its minimum sizes. An `underfilled` group cannot fill the available space within its maximum sizes. Check the rendered panes as well, since production builds omit this diagnostic.

Run the assembled desktop E2E suite, which requires Windows, with:

```powershell
pnpm test:e2e:desktop
```

This suite is separate from `pnpm check` and runs as its own CI job on pull requests and pushes to `main`. It builds an isolated debug binary with embedded WebDriver support, so no external WebDriver is needed. The runner defaults to one worker on port 4445. Use an already built binary for a local parallel run:

```powershell
pnpm test:e2e:desktop:run -- --workers 2
```

The runner accepts one to four workers on consecutive ports starting at 4445. Each worker gets its own application identity, persisted data, WebView2 root, fixtures, and artifacts. Independent scenarios can overlap; the `persistence`, `named-folders`, and `revision-history` scenarios keep their write and restart sequences ordered on one worker.

To run one scenario against an already built binary:

```powershell
pnpm test:e2e:desktop:run -- --scenario folder-watcher
```

Targets are `block-selection`, `callouts`, `command-palette`, `diagnostics`, `document-lifecycle`, `document-watcher`, `find-and-replace`, `keyboard-shortcuts`, `multiple-windows`, `folder-watcher`, `folder-actions`, `folder-search`, `heading-outline`, `help-pages`, `rendered-images`, `remote-images`, `rendered-html`, `rendered-math`, `rendered-mermaid`, `separator-presentation`, `missing-document-error`, `legacy-encoding`, `launch-document`, `persistence`, `revision-history`, `release-notes`, `wiki-links`, and `window-lifecycle`. Focused runs use the same isolation, evidence capture, and cleanup as the full suite. The `:run` command does not check binary freshness; run `pnpm build:e2e:desktop` when its inputs change.

For release-build Mermaid timings, build the optimized E2E binary and run the three benchmark cases in PowerShell:

```powershell
pnpm exec tauri build --no-bundle --features desktop-e2e --config e2e/desktop/tauri.conf.json
$env:LEAFDOWN_E2E_RELEASE_BINARY = (Resolve-Path src-tauri/target/release/leafdown-e2e.exe).Path
foreach ($case in @("representative", "pathological", "many")) {
  $env:LEAFDOWN_MERMAID_BENCHMARK = $case
  pnpm test:e2e:desktop:run -- --scenario rendered-mermaid
}
Remove-Item Env:LEAFDOWN_MERMAID_BENCHMARK,Env:LEAFDOWN_E2E_RELEASE_BINARY
```

The benchmark prints the time from opening a document to its first diagram image. The `many` case also reports the count rendered before scrolling and the time to show the last diagram. These timings include WebDriver and document-load costs.

Failure evidence is written under ignored `e2e/desktop/artifacts/<run>/worker-<n>/<scenario>/` directories. It includes runner and app logs, diagnostics, test errors, and a screenshot and semantic UI snapshot for failures. Workers clean their own temporary state, so another worker can finish after one fails. Local artifacts remain until manually removed and may contain sensitive paths or error text. CI uploads artifacts only on failure and retains them for seven days.

To verify the failure-evidence path, run the suite with the forced-failure flag:

```powershell
$env:LEAFDOWN_E2E_FORCE_FAILURE=1; pnpm test:e2e:desktop:run -- --workers 2; $env:LEAFDOWN_E2E_FORCE_FAILURE=$null
```

The Diagnostics scenario should fail, retain its evidence, clean its fixture and store state, and return a nonzero exit code.

Before substantial implementation, read the relevant sections of [`docs/architecture.md`](./docs/architecture.md) and [`docs/patterns.md`](./docs/patterns.md).

For documentation-only or repository-metadata changes, run targeted formatting or validation instead of the full application suite unless executable configuration is affected. For example:

```powershell
pnpm exec oxfmt --check CONTRIBUTING.md
```

## Development Workflow

For substantial work, start from an accepted issue. For a small, self-contained correction, confirm that a direct pull request is appropriate.

### Branches And Commits

- Name maintainer-owned task branches with a type prefix followed by a short kebab-case topic, using `bug/`, `feature/`, `docs/`, `chore/`, `spike/`, or `release/`. External fork branches may follow this convention but are not required to.
- Format pull request titles according to the Conventional Commits specification without the scope part (e.g., `feat: add markdown component`, `fix: handle missing file path`).
- Keep intermediate commit messages clear and meaningful, and do not prefix them according to Conventional Commits. Branches are squash merged, so only the pull request title reaches `main` and the prefix is discarded.
- Give an intermediate commit a body only when the diff does not carry the reasoning: rationale, a constraint, a rejected alternative, or a non-obvious consequence. Verification evidence, commands run, and per-file summaries belong in the pull request body, not here.
- Leave out how the work unfolded. A body that refers to a sibling commit, or to what an earlier attempt got wrong, describes a sequence the squash merge discards. A commit that exists only because of staging order, such as documentation held back until its code lands, tends to produce such a body; commit the documentation with the change it describes instead.

1. Fork the repository if needed, then create a focused branch for the change.
2. Implement the change, including relevant tests and documentation.
3. Run the checks appropriate to the affected area.
4. Open a focused pull request referencing the issue when one exists.

### Interface Text And Translations

Leafdown's interface text lives in ICU MessageFormat catalogs under `src/locales/`, one JSON file per locale. English, `en.json`, is the source; [Engineering Patterns](./docs/patterns.md#localization) covers how code uses it.

- A change that adds or changes interface text adds or changes its English message in `en.json` in the same pull request. `tsc` rejects a message ID the source catalog does not have.
- Translators edit a locale's file, such as `src/locales/de.json`, by pull request, keeping each message ID and translating only its text. A message not yet translated falls back to English on its own.
- The catalog check in `pnpm check:frontend` parses every English message, and rejects a translated message whose arguments differ from its English message or whose ID is no longer in `en.json`. Removing or renaming an English message therefore requires pruning or renaming it in every translation.
- A locale is offered in Preferences only once it is added to `SHIPPED_LOCALES` in `src/lib/i18n/localizer.ts`, and it must be complete when first added.
- Development builds offer the `en-XA` pseudo-locale under Preferences > General > Language. It accents and lengthens every message, so English text that remains plain was not translated, and text that clips or overflows needs room to grow.

## Pull Requests

Open a focused pull request and complete the repository's [`pull request template`](./.github/pull_request_template.md).

Pull request requirements:

- Reference the associated issue when one exists.
- Use `Refs #123` for partial work and `Closes #123` only when merging into `main` should complete the issue.
- Update documentation when behavior, architecture, or release scope changes.
- Update the changelog for notable user-facing changes.
- Provide meaningful verification evidence and disclose anything that was not verified.

After submission, CI runs the automated checks. Maintainers apply a [primary label](#labels), assign the pull request's owner, and review the scope, implementation, and verification evidence. Priority and delivery status stay on the issue. Contributors should address review feedback or explain unresolved trade-offs. Maintainers squash merge accepted pull requests using the pull request title as the commit title on `main`. The pull request body becomes that commit's body and is the permanent record of the change; intermediate commits do not survive the merge. That is why the pull request body carries verification evidence and intermediate commit messages do not.

Verify changes locally before merging. Use `pnpm check:frontend` for frontend-only work, `pnpm check:backend` for Rust/Tauri-only work, and `pnpm check` for cross-cutting updates. For manual testing of Markdown and the article navigator, open the committed `corpus/` directory or one of its focused scenario directories in the app. The [corpus coverage guide](./corpus/README.md#automated-and-manual-checks) distinguishes serialization, search parity, source projection, and manual rendering and interaction checks. `src/features/editor/tests/corpusRoundTrip.test.ts` explicitly registers CommonMark, GFM, EOF, selected extension, and practical fixtures: files whose forms the editor can carry must serialize byte for byte, files with intentional normalization must converge, and both must reopen as the document that wrote them. Register new fixtures deliberately; recursive search parity checks do not establish serialization identity or visual behavior.

Frontend checks enforce a coverage floor. It is a ratchet set just below the measured numbers rather than a target: a change that falls below it needs tests, not a lower floor, and the floor is raised when the measured numbers move up.

### CI Enforcement

CI and release jobs share [the setup action](./.github/actions/setup/action.yml), which uses `pnpm/setup` to install manifest-selected pnpm and Node.js, cache the package store, and require a frozen lockfile. Rust jobs provide a cache workspace mapping to also install the pinned toolchain and restore the appropriate target directory; CI saves Rust caches only on `main`.

`Workflow Checks` runs pinned actionlint, including ShellCheck, before the application jobs. It checks all workflow files, including the release workflow. Workflow linting and the gate have five minutes. Frontend and backend checks have twenty minutes each, Desktop E2E has twenty-five minutes including the Windows build and teardown, and the release build has forty-five minutes.

`Change classification and documentation checks` compares the complete PR diff or pushed range. Only the maintenance prose named by [the documentation policy](./.github/ci/docs-only.json) can skip application jobs. Bundled `docs/help/`, `CHANGELOG.md`, fixtures, executable/configuration files, and unrecognized paths require full CI. Root maintenance docs, technical Markdown, and the named contribution templates use the lightweight route; images and other extensions are not implicitly exempt. Manual runs always use full CI.

For docs-only changes, CI checks the changed surviving files with the locked formatter after a frozen install with lifecycle scripts disabled, then skips application builds/tests. The classifier and workflow linter still run. Edit `files` or the trailing-slash `markdownDirectories`/`excludedDirectories` in the policy to change the boundary; a policy change itself requires full CI. Run `node --test .github/ci/changes-checks.ts .github/ci/gate-checks.ts` for focused routing checks.

The `CI Gate` job in [the CI workflow](./.github/workflows/ci.yml) waits for change classification/docs checks, `Workflow Checks`, `Frontend Checks`, `Backend Checks`, and `Desktop E2E`. It runs even after failure or cancellation and requires a successful classifier and linter. Application jobs must succeed for full runs and be skipped for confirmed docs-only changes; missing classifier output, failed checks, and unexpected skips fail the gate.

To change the required validation, update `ci-gate.needs` with the relevant job IDs. If a job becomes conditional, update the gate's result policy in the same pull request so intentional skips are explicit and unexpected skips still fail. Keep the `CI Gate` display name stable because GitHub branch protection uses it. When migrating branch protection, retain the existing required checks until the gate passes on a pull request and is merged, then require `CI Gate` from GitHub Actions.

## Maintainer Issue Management

Maintainers set the native issue type when filing their own issues. For contributor reports, verify the type at triage and supply it if missing. Choose `Bug`, `Feature`, `Maintenance`, `Documentation`, `Spike`, `Release`, `Question` or `Tracking`. Use `Question` for support. Keep the type off the issue’s labels.

When creating maintainer-owned issues directly, use the matching reference structure as the minimum:

- [`Bug`](./.github/maintainer-issue-templates/bug.md)
- [`Feature`](./.github/maintainer-issue-templates/feature.md)
- [`Documentation`](./.github/maintainer-issue-templates/documentation.md)
- [`Maintenance`](./.github/maintainer-issue-templates/maintenance.md)
- [`Spike`](./.github/maintainer-issue-templates/spike.md)
- [`Release`](./.github/maintainer-issue-templates/release.md)
- [`Tracking`](./.github/maintainer-issue-templates/tracking.md)

Keep optional sections only when they add useful context. Use permanent links for repository code and documentation when historical context depends on a specific revision.

Use `P0` for critical work, `P1` for important near-term work, `P2` for normal work and `P3` for lower priority. Leave `Priority` empty until decided.

Use a parent tracking issue when independently actionable issues deliver one bounded outcome and share scope, decisions, dependencies, or completion criteria. Do not use parents for topical collections, releases, or open-ended backlogs. Use search filters or a release milestone as appropriate.

Keep each sub-issue understandable and deliverable on its own. The parent records only shared scope, decisions, dependencies, and completion criteria. Use GitHub's native sub-issue relationship rather than a duplicated checklist, and close the parent after all required sub-issues and group-level verification are complete.

For a spike, record the conclusion, tradeoffs, and evidence in the issue's `Outcome` section, linking prototype or verification pull requests. Update the owning documentation when the accepted outcome changes durable direction; otherwise the issue and linked pull requests remain the record.

### Labels

Maintainers apply one primary label to each new pull request based on its purpose. Choose `Bug`, `Feature`, `Maintenance`, `Documentation`, `Spike` or `Release`. A written investigation can be a `Spike` and a version change can be a `Release`. Keep `Maintenance` on Dependabot pull requests.

Use `Needs information` for missing evidence or clarification and `On hold` for an external decision or deliberate pause. Either label can apply to an issue or pull request. Record the reason and what would let work resume. Keep the issue at its current stage.

### Milestones

Milestones are reserved for concrete delivery targets, not status tracking or broad backlog categorization.

Future milestones are created only for concrete release versions (e.g., `v0.2.0`). For complex releases, coordinate the scope, checklist, and notes using a matching **Release** issue.

### Issue Status

1. Use `Draft` for proposals still under consideration. Draft issues are public. Record the motivation and open questions. Set the type when clear and normally leave priority, assignee and milestone unset.
2. Start ordinary issues in `Backlog`, normally unassigned. Move proposals here when accepted. Even fully specified work stays here until selected.
3. Move selected work with a clear outcome and acceptance criteria to `Todo`, even if a recorded impediment remains. Assign the agreed owner when authorized. Confirm existing assignments before starting.
4. Use `In progress` when work actually begins. Move to `In review` when a submitted change or investigation outcome awaits review or acceptance. Local readiness alone does not qualify.
5. Use `Done` for completed outcomes, `Not planned` for declined work and `Duplicate` with a link to the canonical issue for duplicates.

Check for automatic status changes after assignment, linking a draft or ready pull request, marking it ready for review and merging. Confirm what actually shipped before treating the issue as complete.

Link the relevant product documentation when selecting work that changes behavior. Use native blocked-by links for genuine prerequisites. Track a parent independently of each child. A child’s pull request does not put the parent in review.

## Command Reference

| Task                        | Command                 |
| --------------------------- | ----------------------- |
| Run the desktop application | `pnpm tauri dev`        |
| Run the web frontend only   | `pnpm dev`              |
| Run the desktop E2E suite   | `pnpm test:e2e:desktop` |
| Check frontend changes      | `pnpm check:frontend`   |
| Check backend changes       | `pnpm check:backend`    |
| Check the whole repository  | `pnpm check`            |
| Format the repository       | `pnpm format`           |
| Build the desktop app       | `pnpm tauri build`      |

Treat [`package.json`](./package.json) as the source of truth for individual lint, test, formatting, and build scripts. Backend checks and formatting use the pinned Rust toolchain.
