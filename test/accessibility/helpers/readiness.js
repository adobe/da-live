import { expect } from '@playwright/test';
import { RECENT_SITE } from './settings.js';

export async function waitForPageReady({ page, href, editable, timeout = 30000 }) {
  await expect(page, 'Navigation must preserve the requested document/hash').toHaveURL(href, { timeout });
  await expect(page.getByRole('button', { name: 'Open profile menu', exact: true })).toBeVisible();
  const { pathname } = new URL(href);
  if (pathname === '/canvas' || pathname === '/edit') {
    if (pathname === '/canvas') {
      // View changes only local UI state; never call private component methods.
      const contentView = page.getByRole('group', { name: 'Editor view', exact: true })
        .getByRole('button', { name: 'Content', exact: true });
      await expect(contentView).toBeVisible({ timeout });
      await contentView.click();
      await expect(contentView).toHaveAttribute('aria-pressed', 'true');
    }
    const host = pathname === '/canvas' ? 'ew-editor-doc' : 'da-editor';
    const editor = page.locator(`${host} .ProseMirror`).filter({ visible: true }).first();
    await expect(editor, 'Expected a loaded editor, not just the application shell').toBeVisible({ timeout });
    await expect(editor, 'The fixture document must contain text').toHaveText(/\S/, { timeout });
    await expect(editor).toHaveAttribute('contenteditable', editable === undefined
      ? /^(true|false)$/ : String(editable), { timeout });
    await expect(page.locator('.ew-editor-doc-error, .ew-editor-doc-placeholder')
      .filter({ visible: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: /^(Not permitted|Document not found)$/i }))
      .toHaveCount(0);
    return editor;
  }
  if (pathname === '/' && new URL(href).hash) {
    // Empty folders are a separate scenario: don't mistake a placeholder for readiness.
    await expect(
      page.locator('da-file-item').filter({ visible: true }).first(),
      'Expected a non-empty, successfully loaded browse listing',
    ).toBeVisible({ timeout });
    return page.locator('da-browse');
  }
  if (pathname === '/') {
    const sites = page.locator('da-sites');
    await expect(
      sites.locator('.da-site-outer').first(),
      'Expected recent site cards, not the empty sites list',
    ).toBeVisible({ timeout });
    return sites;
  }
  if (pathname === '/sheet') {
    await expect(page.locator('da-sheet-tabs'), 'Expected a loaded sheet').toBeVisible({ timeout });
    await expect(page.locator('[data-x="0"][data-y="0"]').first(), 'The fixture sheet must contain data')
      .toHaveText(/\S/, { timeout });
    return page.locator('da-sheet-tabs');
  }
  if (pathname === '/form') {
    // The schema chooser, a message, or the loading state is not a loaded form.
    const form = page.locator('ew-form-editor');
    await expect(form.locator('[data-pointer]').first(), 'Expected a form document with fields')
      .toBeVisible({ timeout });
    await expect(form.locator('.ew-form-message, .ew-form-schema-shell')).toHaveCount(0, { timeout });
    return form;
  }
  throw new Error(`No application readiness check implemented for ${pathname}; refusing a shell-only audit.`);
}

// Opens a target and waits for its real content. The sites list needs a recent site.
export async function openPage({ page, target }) {
  if (target.scenario === 'sites') {
    await page.addInitScript(({ origin, site }) => {
      if (window.location.origin === origin) localStorage.setItem('da-sites', JSON.stringify([site]));
    }, { origin: new URL(target.href).origin, site: RECENT_SITE });
  }
  await page.goto(target.href, { waitUntil: 'domcontentloaded' });
  return waitForPageReady({ page, href: target.href });
}
