# Print and PDF output

Both proposed commands could reuse the [HTML export](https://github.com/Azganoth/leafdown/issues/616) snapshot. Capture the active document once, including unsaved edits. Render a light reading page without editor controls. Check code highlighting, math, diagrams, callouts, footnotes and local images. Keep the document, dirty flag and undo history unchanged.

## Print

Consider File > Print (`Mod+P`) with native page setup. Compare print styles on the exported page with a separate renderer. Test page breaks around headings, images, code and tables. Wide content needs a readable alternative to horizontal scrolling. Decide how to handle collapsed callouts, link destinations, headers, footers and unloaded remote images.

## Export as PDF

Offer a separate native save picker suggesting a PDF filename, including for untitled documents. Compare webview PDF output, shared print rendering and a dedicated renderer on each supported platform. Decide page size, margins, font embedding, clickable links and title metadata. Verify that cancellation or failure leaves no partial file. Report completion and identify omitted content.
