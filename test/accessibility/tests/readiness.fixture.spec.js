import { test, expect } from '@playwright/test';
import { openPage, waitForPageReady } from '../helpers/readiness.js';
import { RECENT_SITE } from '../helpers/settings.js';

const HREF = 'https://audit.example/canvas#/org/site/demo';

async function fixture({ page, context, content = '<p>Existing fixture text</p>', editable = true, href = HREF }) {
  await context.route('**/*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `
    <!doctype html><html lang="en"><title>Readiness fixture</title><body>
    <button aria-label="Open profile menu">Profile</button><main><h1>Shell only</h1>
    <header role="group" aria-label="Editor view"><button aria-pressed="false"
      onclick="this.setAttribute('aria-pressed', 'true')">Content</button></header>
    <ew-editor-doc></ew-editor-doc></main></body></html>`,
  }));
  await page.goto(href);
  await page.locator('ew-editor-doc').evaluate((host, data) => {
    host.attachShadow({ mode: 'open' }).innerHTML = data.content === null ? '<p>Loading</p>'
      : `<div class="ProseMirror" contenteditable="${data.editable}">${data.content}</div>`;
  }, { content, editable });
}

test('requires a loaded text editor and selects the content view through its UI', async ({ page, context }) => {
  await fixture({ page, context });
  const editor = await waitForPageReady({ page, href: HREF, editable: true });
  await expect(editor).toHaveText('Existing fixture text');
  await expect(page.getByRole('button', { name: 'Content', exact: true }))
    .toHaveAttribute('aria-pressed', 'true');
});

test('does not accept an authenticated shell or loading screen as a ready editor', async ({ page, context }) => {
  await fixture({ page, context, content: null });
  await expect(waitForPageReady({ page, href: HREF, timeout: 250 })).rejects.toThrow(/loaded editor/);
});

test('does not accept a read-only document for an editable-toolbar journey', async ({ page, context }) => {
  await fixture({ page, context, editable: false });
  await expect(waitForPageReady({ page, href: HREF, editable: true, timeout: 250 }))
    .rejects.toThrow(/contenteditable/);
});

test('does not scan a blank editor or the wrong hash route', async ({ page, context }) => {
  await fixture({ page, context, content: '' });
  await expect(waitForPageReady({ page, href: HREF, timeout: 250 })).rejects.toThrow(/contain text/);
  await expect(waitForPageReady({ page, href: `${HREF}-different`, timeout: 250 }))
    .rejects.toThrow(/requested document/);
});

test('unsupported screens are coverage failures rather than shell-only successes', async ({ page, context }) => {
  const href = 'https://audit.example/config#/org/site/';
  await fixture({ page, context, href });
  await expect(waitForPageReady({ page, href })).rejects.toThrow(/No application readiness check/);
});

test('accepts browse file rows, but not an empty listing', async ({ page, context }) => {
  const rows = ['<da-file-item>doc</da-file-item>', ''];
  await context.route('**/*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><title>Browse fixture</title><body>
      <button aria-label="Open profile menu">Profile</button>
      <da-browse>${rows[new URL(route.request().url()).searchParams.get('case')]}</da-browse></body></html>`,
  }));
  const open = async (index) => {
    const href = `https://audit.example/?case=${index}#/org/site`;
    await page.goto(href);
    return waitForPageReady({ page, href, timeout: index === 1 ? 250 : 5000 });
  };
  await expect(open(0)).resolves.toBeTruthy();
  await expect(open(1)).rejects.toThrow(/non-empty/);
});

// Each case is a page body; only the last one in each list is a loaded screen.
const SCREENS = {
  form: ['<ew-form-editor><p>Loading</p></ew-form-editor>',
    '<ew-form-editor><div class="ew-form-schema-shell"><ew-form-picker data-pointer="">Schema</ew-form-picker></div></ew-form-editor>',
    '<ew-form-editor><div class="ew-form-message">Unavailable</div><p data-pointer="/title">Title</p></ew-form-editor>',
    '<ew-form-editor><p data-pointer="/title">Title</p></ew-form-editor>'],
  sheet: ['<da-sheet-tabs>Tabs</da-sheet-tabs><table><td data-x="0" data-y="0"></td></table>',
    '<da-sheet-tabs>Tabs</da-sheet-tabs><table><td data-x="0" data-y="0">key</td></table>'],
};

for (const [screen, bodies] of Object.entries(SCREENS)) {
  test(`accepts a loaded ${screen}, not its loading, empty, chooser, or message states`, async ({ page, context }) => {
    await context.route('**/*', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><title>Fixture</title><body>
        <button aria-label="Open profile menu">Profile</button>
        ${bodies[new URL(route.request().url()).searchParams.get('case')]}</body></html>`,
    }));
    for (const [index] of bodies.entries()) {
      const href = `https://audit.example/${screen}?case=${index}#/org/site/doc`;
      await page.goto(href);
      const ready = waitForPageReady({ page, href, timeout: 250 });
      if (index === bodies.length - 1) await expect(ready).resolves.toBeTruthy();
      else await expect(ready).rejects.toThrow();
    }
  });
}

test('lists the suite site as recent before opening the sites list, and needs its card', async ({ page, context }) => {
  await context.route('**/*', (route) => route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><html lang="en"><title>Sites fixture</title><body>
      <button aria-label="Open profile menu">Profile</button><da-sites></da-sites><script>
        const sites = JSON.parse(localStorage.getItem('da-sites') || '[]');
        document.querySelector('da-sites').innerHTML = sites
          .map((site) => '<li class="da-site-outer">' + site + '</li>').join('') || '<h3>No recent sites</h3>';
      </script></body></html>`,
  }));
  const href = 'https://audit.example/';
  await page.goto(href);
  await expect(waitForPageReady({ page, href, timeout: 250 })).rejects.toThrow(/recent site cards/);
  await openPage({ page, target: { href, scenario: 'sites' } });
  await expect(page.locator('.da-site-outer')).toHaveText([RECENT_SITE]);
});
