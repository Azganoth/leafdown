# AGENTS.md

## Workflow And Authorization

- Use [`CONTRIBUTING.md`](./CONTRIBUTING.md) as the workflow authority. Read [Documentation And Change Authority](./CONTRIBUTING.md#documentation-and-change-authority) before durable documentation or product-behavior changes, [Branches And Commits](./CONTRIBUTING.md#branches-and-commits) before committing, [Pull Requests](./CONTRIBUTING.md#pull-requests) before opening or updating a pull request, and [Maintainer Issue Management](./CONTRIBUTING.md#maintainer-issue-management) before creating or triaging issues.
- Use [Documentation](./docs/README.md#documents) to identify the owning product or engineering document and its precedence before editing durable project guidance.
- Include maintainer triage when authorized to create an issue or pull request. Keep priority and delivery status on the issue. Report pending status changes when working locally.
- Treat planning, review, investigation, and diagnosis requests as read-only unless the user explicitly requests implementation or changes.
- When multiple commits have been agreed, complete and verify each stage before committing it.
- Never push, create or modify issues, open or merge pull requests, create tags or releases, or otherwise mutate remote GitHub state without explicit authorization.
- For release work, also read the [release workflow](./.github/workflows/release.yml) and [Release issue template](./.github/maintainer-issue-templates/release.md); `CONTRIBUTING.md` covers release coordination, not automation.

## Core Implementation Rules

- Treat package and crate manifests as the source of truth for dependency versions and available APIs.
- Prefer features supported by the installed versions and established local patterns. Modernize code being changed when appropriate, but do not modernize unrelated code without an explicit request or agreed scope.
- Consult current official documentation when API behavior is uncertain.
- Do not add code comments by default. Only comment non-obvious intent, constraints, invariants, or external quirks that cannot be reasonably inferred from the code. Never add comments that restate the code, explain obvious control flow, narrate the current task or changes made, or contain information that belongs in documentation, issues, commits, or PRs.

## Architecture Boundaries

- Frontend code lives in `src/` and follows [`src/AGENTS.md`](./src/AGENTS.md). Rust and Tauri code lives in `src-tauri/` and follows [`src-tauri/AGENTS.md`](./src-tauri/AGENTS.md).
- Follow [`docs/architecture.md`](./docs/architecture.md) for feature ownership, dependency direction, domain vocabulary, runtime responsibilities, data flow, and security boundaries. Read the relevant sections before architectural or cross-feature changes.
- Keep filesystem access and native-shell operations behind Tauri/Rust boundaries.
- Preserve established ownership and dependency direction. Prefer existing local patterns and utilities before introducing new abstractions.

## Verification And Completion

- Run the smallest relevant checks while iterating, then expand verification in proportion to the final scope and risk.
- For editor presentation changes, use focused tests to check source ranges and state while iterating, then run the appropriate full area check before completion.
- Leave desktop E2E runs to CI, which runs the suite on application-affecting pull requests. Add or update a scenario when rendered geometry or native interaction needs coverage, but do not build the E2E binary or run the suite or its scenarios locally unless the user asks. Report any added or changed scenario as not run locally.
- Use `pnpm check:frontend` for frontend-only changes, `pnpm check:backend` for Rust/Tauri-only changes, and `pnpm check` for cross-cutting changes.
- For documentation-only or repository-metadata changes, run targeted formatting or validation rather than the full application suite unless executable configuration is affected.
- Do not start browser or application verification for trivial UI or copy-only changes unless requested or the behavior depends on rendered interaction.
- Reread documentation, commit bodies, and pull request text as durable project records. Keep rationale and constraints a reader cannot recover from the diff; remove session history and accounts of how the work unfolded.
- When an accepted change supersedes existing behavior or architecture, update or replace the tests, fixtures, snapshots, and specifications that describe it while preserving coverage of behavior that remains required. Treat lower coverage floors, disabled lint rules, or reduced acceptance criteria as separate decisions supported by evidence rather than ways to make checks pass.
- Terminate any development server or temporary verification process before finishing.
- Report the checks actually run, their results, and any remaining manual verification in the final response.
