import { test, expect } from '@playwright/test';
import { waitForPageReady } from '../helpers/readiness.js';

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
  const href = 'https://audit.example/sheet#/org/site/data';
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
