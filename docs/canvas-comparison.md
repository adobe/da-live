# Native canvas comparison

The canvas comparison is a read-only, non-modal surface over the editor mount. The current editor stays mounted (temporarily inert), and the right-hand panel remains visible and interactive. `ew-comparison` owns the comparison renderer; version history imports it. Both use the shared HTML diff builder. The existing version-history modal is unchanged unless `embedded` is explicitly set.

## Inputs

- Opening a `document` or `preview` comparison first awaits the host's save of the matching loaded editor. If it reports `not-writable`, comparison opens without saving so read-only reviewers can compare. Other returned or rejected save failures remain visible errors and prevent document serialization and content reads. A source-path candidate does not save or serialize the editor.
- `document` versus `live`: after the save attempt, serialize the matching loaded editor (including edits received while saving), read live Markdown through the shared NX API, normalize both into document HTML, then compare.
- `preview` versus `live`: after the save attempt, read both existing delivered Markdown resources through the shared NX API. Opening a comparison does not refresh preview or publish; unsaved-to-preview source edits are not included in the staged comparison.
- Full DA source paths can be used as either operand. For example, compare `/org/site/.snapshots/change/page.html` against `/org/site/page.html`. Both are read through the authenticated shared source API with cache busting; only saved source is compared. Each operand may identify a different org, site, or page, subject to the user's DA permissions. A named candidate (`document` or `preview`) may also use a source baseline; a source candidate may use `live` from the host's current page.
- Source paths have the form `/org/site/document`, with an optional `.html` suffix. URLs, raw HTML, empty segments, traversal, percent escapes, backslashes, whitespace, control characters, query strings, and fragments are rejected. Source 403, 404, and other read failures remain errors, never empty content.
- Live 404 is the never-published empty baseline; other failures remain visible errors.
- Executable markup, non-content/custom elements and unsafe URL schemes are removed before rendering. Relative URLs are resolved against each operand's own delivery origin and path. Content links open separately rather than navigating the EW host.

## Host actions

`canvasBus.comparisonRequest` connects the in-process host to the existing plugin iframe protocol. `openComparison` and `closeComparison` are fire-and-forget commands; save and content-read errors appear in the host comparison surface. Candidates are `document`, `preview`, or full DA source paths; baselines are `live` or full DA source paths. The host owns the current page and request lifecycle; validated source operands select the documents to read. Other caller-supplied paths, URLs and HTML are ignored. There is no capability negotiation; deploy the supporting host before its SDK and consumers.

`saveDocument` remains a separate, acknowledged action that confirms the matching writable editor's collaboration flush, including for submission flows that do not open comparison. Comparison-open uses the same host save callback internally. During navigation, a route/editor identity mismatch rejects reads and flushes. Requests from an old iframe context are rejected rather than applied to a new page.

## Display and lifecycle

- **Show** picks the baseline, the candidate, **Both** side by side, or **Combined** (removals and additions together in one column). It opens on **Both**. Each column has a header with an icon and a label: Live, Current document, Preview, the page name, or `Snapshot: <name>` for snapshot paths; source paths show in full on hover.
- Version history puts the selected version on the left (baseline) and the current document on the right (candidate), so additions to the current document show as added. Opening a version shows its clean preview.
- **Show diff** turns change marks on or off for the side views. Combined always shows marks. Marks use the shared diff styles (`blocks/shared/version/diff-marks.css`): green for added, red with strike-through for removed, orange with a dotted underline for link or formatting changes.
- Close restores the editor's previous inert state and returns focus when focus was in the comparison.
- Close, page changes and replacement comparisons invalidate outstanding work. After awaiting save, the comparison re-checks its generation and current page context before serializing or loading content.
- Document changes mark a document comparison stale. Refresh rebuilds it.
- Preview, live, and source operands are read when comparison opens or refreshes. Comparisons do not lock either revision. Comparing sources does not navigate the editor, refresh preview, publish, or accept/reset any content.
- Only the explicit `saveDocument` action is acknowledged over the same MessagePort using the caller's request ID. Consumers that preview source content must await a successful save result before starting preview; comparison-open's internal save attempt does not refresh preview.
