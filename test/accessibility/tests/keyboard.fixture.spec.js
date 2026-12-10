import { test, expect } from '@playwright/test';
import { getToolbarButtons, getFocusStyles, hasVisibleFocusChange, containsDeepFocus } from '../helpers/keyboard.js';

test('orders toolbar buttons across nested roots and slots rather than putting Bold before the picker', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<focus-fixture></focus-fixture>');
  await page.locator('focus-fixture').evaluate((host) => {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<div role="toolbar" aria-label="Fixture">
      <nx-picker></nx-picker><button>Bold</button>
      <button hidden>Hidden</button><button disabled>Disabled</button>
      <nx-menu><button slot="trigger">More</button></nx-menu>
      <button aria-label="Create link">Link</button>
    </div>`;
    const picker = root.querySelector('nx-picker').attachShadow({ mode: 'open' });
    picker.innerHTML = '<nested-trigger></nested-trigger>';
    picker.querySelector('nested-trigger').attachShadow({ mode: 'open' }).innerHTML = '<button>Paragraph</button>';
    root.querySelector('nx-menu').attachShadow({ mode: 'open' }).innerHTML = '<slot name="trigger"></slot>';
  });
  const toolbar = page.getByRole('toolbar', { name: 'Fixture', exact: true });
  // Reproduce the old locator ordering, then verify the corrected order.
  await expect(toolbar.getByRole('button').filter({ visible: true }).first()).toHaveText('Bold');
  const labels = async () => Promise.all((await getToolbarButtons({ toolbar }))
    .map(({ button }) => button.textContent()));
  expect(await labels()).toEqual(['Paragraph', 'Bold', 'More', 'Link']);
  const controls = (await getToolbarButtons({ toolbar })).map(({ button }) => button);
  expect((await getToolbarButtons({ toolbar })).map(({ name }) => name))
    .toEqual(['Paragraph', 'Bold', 'More', 'Create link']);
  // A lazy render adding a same-root button must not retarget the picker locator.
  await toolbar.evaluate((element) => {
    const button = document.createElement('button');
    button.textContent = 'Comment';
    element.append(button);
  });
  await expect(controls[0]).toHaveText('Paragraph');
  await expect(controls[1]).toHaveText('Bold');
  await expect(controls.at(-1)).toHaveText('Link');
  expect(await labels()).toEqual(['Paragraph', 'Bold', 'More', 'Link', 'Comment']);
  // Do not hardcode the picker first: preserve a different rendered layout too.
  await toolbar.evaluate((element) => {
    element.querySelector('button').after(element.querySelector('nx-picker'));
  });
  expect(await labels()).toEqual(['Bold', 'Paragraph', 'More', 'Link', 'Comment']);
});

test('a permanent toolbar shadow does not count as a keyboard focus indicator', () => {
  const style = { outlineStyle: 'none', outlineWidth: '0px', outlineColor: 'black', boxShadow: '0px 4px 16px black' };
  expect(hasVisibleFocusChange({ before: [style], after: [style] })).toBe(false);
  expect(hasVisibleFocusChange({ before: [style], after: [{ ...style, outlineStyle: 'solid', outlineWidth: '2px' }] })).toBe(true);
  const transparent = { ...style, boxShadow: 'none', outlineStyle: 'solid', outlineWidth: '2px', outlineColor: 'rgba(0, 0, 0, 0)' };
  expect(hasVisibleFocusChange({ before: [], after: [transparent] })).toBe(false);
});

test('detects an actual keyboard focus ring drawn on a shadow control wrapper', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent('<focus-fixture></focus-fixture>');
  await page.locator('focus-fixture').evaluate((host) => {
    host.attachShadow({ mode: 'open' }).innerHTML = `
      <style>button { outline: none; } .wrap:focus-within { outline: 2px solid blue; }</style>
      <div role="toolbar" aria-label="Fixture"><span class="wrap"><button>Picker</button></span></div>`;
  });
  const button = page.getByRole('button', { name: 'Picker' });
  const before = await button.evaluate(getFocusStyles);
  await page.keyboard.press('Tab');
  await expect(button).toBeFocused();
  const after = await button.evaluate(getFocusStyles);
  expect(hasVisibleFocusChange({ before, after })).toBe(true);
});

test('native modal wrapping allows browser chrome but rejects background-page focus', async ({ page, context }) => {
  await context.route('**/*', (route) => route.abort());
  await page.setContent(`<button id="background">Background</button>
    <dialog aria-label="Fixture"><input aria-label="URL" autofocus>
      <input aria-label="Display text"><input aria-label="Title">
      <button>Cancel</button><button>Save</button>
    </dialog>`);
  const dialog = page.getByRole('dialog', { name: 'Fixture', exact: true });
  await page.locator('dialog').evaluate((element) => element.showModal());
  await expect(dialog.getByRole('textbox', { name: 'URL', exact: true })).toBeFocused();
  for (let index = 0; index < 5; index += 1) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => document.hasFocus())).toBe(false);
  expect(await dialog.evaluate(containsDeepFocus)).toBe(false);
  expect(await dialog.evaluate(containsDeepFocus, { allowBrowserChrome: true })).toBe(true);
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('textbox', { name: 'URL', exact: true })).toBeFocused();
  // Expose the background only in this synthetic fixture, to prove it is rejected.
  await dialog.evaluate((element) => {
    element.close();
    element.show();
  });
  await page.getByRole('button', { name: 'Background', exact: true }).focus();
  expect(await dialog.evaluate(containsDeepFocus, { allowBrowserChrome: true })).toBe(false);
});
