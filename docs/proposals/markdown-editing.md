# Table sizing and callout syntax

These are independent proposals. Both need round-trip tests that distinguish changes to the view from changes to the source.

## Table widths for one session

GFM represents alignment but has no column width syntax. Consider letting the reader move a boundary between adjacent columns by dragging or using the keyboard. Avoid a permanent tab stop on every cell. Keep selection and cell editing intact.

After a manual resize, suspend the [automatic fit](../../src/features/editor/plugins/tableColumns.ts) for that table until the reader restores it. Leaving a cell, editing text or switching tabs should preserve the chosen proportions. Respect minimum usable widths when the window narrows and allow horizontal scrolling when those minimums exceed the available space.

Verify that resizing leaves the dirty flag, undo history, clipboard, alignment and saved bytes unchanged. Keep widths in memory only and reset on reopen. Decide whether inserting or removing a column or reloading an externally changed file should adapt or clear the widths.

## Additional callout dialects

Before extending [the initial dialects](https://github.com/Azganoth/leafdown/issues/513), compare Obsidian aliases, custom titles, folding and nesting with MyST directives, Quarto callouts and remark directive attributes. Test conflicting type names and syntax in both Markdown extensions. For each form, document how unrelated edits preserve the original spelling, attributes and delimiters, and what should happen when a user edits an ambiguous form.
