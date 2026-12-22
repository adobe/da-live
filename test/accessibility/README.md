# Accessibility tests

Playwright + axe checks in Chromium, targeting **WCAG 2.2 Level AA** plus
supplementary best-practice rules, and keyboard journeys for the canvas editor.
A pass is not a conformance assessment: focus not being obscured, dragging
alternatives, authentication, text resize, and screen-reader behavior still need
manual review.

## Run

From the `da-live` root (Node 22.13+):

```sh
npm run test:accessibility:install   # suite dependencies and Chromium
npm run test:accessibility           # offline tooling fixtures (no app, no login)
npm run test:accessibility:live      # audit the app (needs TEST_PASSWORD)
npm run test:accessibility:report    # open the last HTML report
```

Put credentials in `test/accessibility/.env` (ignored; see `.env.example`) or
export them. Shell values win. Credentials are entered only on HTTPS Adobe
authentication hosts. CI runs the live audit on every pull request from this
repository, so running it locally is optional.

## What is audited

By default the live suite audits dedicated documents that only it uses:

| URL path | Scenario | Journey |
| --- | --- | --- |
| `/canvas#/da-testautomation/ew-a11y-test/a11y-general` | `canvas` | Loaded document, selection toolbar, link dialog, block-type picker, keyboard focus |
| `/edit#/da-testautomation/ew-a11y-test/a11y-general` | `editor` | Loaded classic editor |
| `/#/da-testautomation/ew-a11y-test` | `browse` | Browse listing |
| `/canvas#/da-testautomation/ew-a11y-test/a11y-rich` | `canvas` | Same as `a11y-general`, on content with an image, lists, links, and a block |
| `/sheet#/da-testautomation/ew-a11y-test/a11y-sheet` | `sheet` | Loaded sheet |
| `/form#/da-testautomation/ew-a11y-test/a11y-form` | `form` | Loaded form document with every field type |
| `/` | `sites` | Sites list, with `ew-a11y-test` as a recent site |

Known issues are scoped by scenario. A sites-list scan first stores
`da-testautomation/ew-a11y-test` as a recent site in the browser's local storage,
since a fresh browser has none and would show only the empty state.

Each URL is scanned in three views (`VARIANTS` in `helpers/settings.js`):

| View | Setup | Checks |
| --- | --- | --- |
| `default` | Light, 1280×1024 | Every journey above |
| `dark` | `prefers-color-scheme: dark` | Loaded page; on canvas also the selection toolbar. Covers dark-mode contrast (1.4.3, 1.4.11) |
| `narrow` | Light, 320×640 | Same scans, plus a reflow check: the page must not scroll horizontally at 320 CSS px, which equals 1280 px at 400% zoom (1.4.10) |

Each variant test first confirms the view is active (the `dark-scheme` body class,
or the 320 px viewport), so a page that ignores the setting fails rather than
being scanned in the wrong view. The reflow check is reported as the
`reflow-horizontal-scroll` rule; scroll containers inside the page (editors,
tables) are allowed.

The origin follows the E2E suite (`test/e2e/utils/env.js`):

- `GITHUB_HEAD_REF=<branch>`: `https://<branch>--da-live--adobe.aem.live`
- unset: `https://da.live`
- `A11Y_TEST_URLS`: whitespace-separated full URLs that replace the defaults.

A local dev server (`aem up`) can't be audited live: da-nx sends `localhost` sign-in
to Adobe's stage IMS, where the test account doesn't exist, and the suite only enters
credentials on production IMS. To audit unmerged app changes, push the branch and
set `GITHUB_HEAD_REF=<branch>` to audit its preview.

Only `da.live`, `da.page`, and `*--da-live--*.aem.page|live` origins are accepted, over HTTPS.
Supported routes are `/canvas`, `/edit`, `/sheet`, and `/form` (with a document
path), `/` with a hash (browse), and `/` without one (sites list). A new screen type
needs a readiness check in `helpers/readiness.js` first.

### Test documents

The live suite does not create its content; these must exist in
`da-testautomation/ew-a11y-test` and be **editable** by the test account
(`AUTH_EMAIL`), since the canvas journeys require an editable toolbar:

- `a11y-general`: at least one plain-text paragraph (no link or formatting on its
  first characters). The journeys double-click its first non-empty paragraph to
  open the selection toolbar.
- `a11y-rich`: the same plain-text first paragraph, plus an image with alt text,
  headings, a bulleted and a numbered list, links, and a `columns` block, so rules
  for that content apply.
- `a11y-sheet`: a sheet with data in its first cell.
- `a11y-form`: a form document using the `a11y-schema` schema
  (`/.da/forms/schemas/a11y-schema.html`), whose fields cover every form control: text,
  long text, rich text, picker, number, checkbox, date, and an array.
- The `ew-a11y-test` folder itself must list at least one item, so browse renders
  real rows rather than an empty state.

Don't edit these documents for other purposes: every run depends on them.

### Not covered

Config, permissions, media, the start page, browse dialogs (new, actions, search),
and canvas panels/chat are not audited. Keyboard journeys run only in the default
view and only on canvas. Each new screen needs a target route and a readiness
check before it can be added.

## Results

Every new violation fails, whatever its impact. Violations the app already has are
listed in `known-issues.js` (axe rule, the screens it occurs on, optionally the views,
and the start of the target path). They are reported as `KNOWN` and do not fail.

A known issue can't silently get worse. Each entry is capped at what the app does
today: `maxNodes` matching elements per scan (default 1) and, for reflow, a
`maxWidth` per screen. If a scan goes past a cap, those elements are reported as new
violations marked "known issue over its limit", with the count or width. When an
issue improves, lower its cap.

An entry that matches nothing on a scanned screen and view it applies to is reported
as `UNMATCHED`: the issue is probably fixed (or a journey stopped before reaching
it), so remove the entry. `needs-review` findings are reported but do not fail.

After a run, the console shows a table of rules and journeys with failures first.
Rules that never applied are counted separately, not as passes. Each scan attaches
its URL and full axe results to the HTML report.

## Safety

The journeys select existing text and open/dismiss the toolbar, link dialog, and
picker; they never format, type, or save. A guard blocks content-changing
ProseMirror transactions and native input/paste/drop, and fails the test if the
document changes. Changes from other collaborators arriving through Y.js are let
through. The guard is not a backend-level zero-write guarantee.

## CI

`.github/workflows/playwright-accessibility.yml` runs on pull requests, pushes to
`main`, nightly, and manually. Pull requests and pushes that only change Markdown
files or `test/e2e/` skip it. One job runs:

1. the offline tooling fixtures, without credentials;
2. on pull requests from this repository and pushes to `main`, a wait until the
   deployed branch serves the pushed commit (`wait-for-deploy.js`).
   It compares the JS and CSS files the push changed with what the preview serves,
   for up to 5 minutes. If AEM Code Sync hasn't deployed them by then, the audit
   doesn't run and the check fails, so old code is never reported as clean;
3. the live audit of the deployed branch (`main` audits `https://da.live`), using the
   `TEST_PASSWORD` secret (optional repository variables: `A11Y_AUTH_EMAIL`,
   `A11Y_AUTH_PROFILE`). It is skipped for fork PRs.

New violations, a failed sign-in or journey, or a deployment that never arrived turn
the "Accessibility audit" check red. The check is not required, so it never blocks a
merge; don't add it to branch protection. On pull requests, the job also posts the
results as one PR comment, updated on every run: the outcome, rules that failed, are
known, or need review, and each new violation with its targets. The full results are
in the `accessibility-report` artifact.

The nightly run catches regressions shipped by da-nx, which no PR here covers. In CI,
a failed sign-in or live journey is retried once and reported as `FLAKY` if it then
passes. Traces are disabled in CI because artifacts are public and traces contain
tokens. The HTML report (with failure screenshots) is kept for 30 days.
