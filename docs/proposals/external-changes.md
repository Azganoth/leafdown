# Comparing unsaved edits with an external change

The [existing recovery dialog](../help/file-and-folder-workflows.md#save-and-external-changes) already offers reload, saving elsewhere and continued editing. This proposal adds a read-only way to inspect a conflict before choosing. It leaves the recovery choices intact.

Compare the Markdown that Save would write with the recorded disk version, including markers, whitespace and line endings. Offer comparison only for a dirty tab with a recorded external change and readable text. If the file is missing, too large or no longer decodes, explain why comparison is unavailable and retain the applicable recovery choices.

The recorded fingerprint identifies a version without storing its bytes. Decide whether to capture bytes at detection or read on demand and verify the fingerprint. If either side changes, flag the comparison as stale and require an explicit refresh. Never substitute newer content silently.

Reuse the [revision comparison](https://github.com/Azganoth/leafdown/issues/594) once available. Test word detail, three lines of context, keyboard navigation and accessible change labels. Share its disclosed line-only virtualized fallback above 1 MiB or 20,000 lines. Decide where the comparison opens and how focus returns to the conflict.

Test across active tabs, background tabs and separate windows. Opening, navigating and closing must leave selection, undo history, dirty state, files and revisions untouched. Invalidate stale choices on save, reload, rename, close or another external change. Cancellation or failure must preserve both versions. Comparison offers no merge or partial application.
