import { expect } from '@playwright/test';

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
  if (pathname === '/') {
    // Empty folders are a separate scenario: don't mistake a placeholder for readiness.
    await expect(
      page.locator('da-file-item').filter({ visible: true }).first(),
      'Expected a non-empty, successfully loaded browse listing',
    ).toBeVisible({ timeout });
    return page.locator('da-browse');
  }
  throw new Error(`No application readiness check implemented for ${pathname}; refusing a shell-only audit.`);
}
