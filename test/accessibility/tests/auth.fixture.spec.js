import { test, expect } from '@playwright/test';
import { authenticate, isAuthPage } from '../helpers/auth.js';
import { authFixture, AUTH_HREF, HREF, PASSWORD } from '../fixtures/auth.js';

test('shadow-DOM sign-in, native input events, and browser-session reuse', async ({ page, context }) => {
  const fixture = await authFixture({ page, context });
  await authenticate({ ...fixture, env: { TEST_PASSWORD: PASSWORD } });
  await expect(page).toHaveURL(HREF);
  expect(fixture.requests.filter((href) => href === AUTH_HREF)).toHaveLength(1);
  await page.close();
  const next = await context.newPage();
  await next.goto(HREF);
  await authenticate({ ...fixture, page: next, env: {} });
  expect(fixture.requests.filter((href) => href === AUTH_HREF)).toHaveLength(1);
});

test('automatic redirect and a custom account', async ({ page, context }) => {
  const fixture = await authFixture({ page, context, mode: 'automatic', email: 'custom@example.com' });
  await authenticate({ ...fixture, env: { AUTH_EMAIL: 'custom@example.com', TEST_PASSWORD: PASSWORD } });
  await expect(page).toHaveURL(HREF);
});

test('re-enters an email that the sign-in page dropped while loading', async ({ page, context }) => {
  const fixture = await authFixture({ page, context, resetEmailOnce: true });
  await authenticate({ ...fixture, env: { TEST_PASSWORD: PASSWORD } });
  await expect(page).toHaveURL(HREF);
});

test('authentication popup', async ({ page, context }) => {
  const fixture = await authFixture({ page, context, mode: 'popup', email: 'legacy@example.com' });
  await authenticate({ ...fixture, env: { AUTH_EMAIL: 'legacy@example.com', TEST_PASSWORD: PASSWORD } });
  await expect(page).toHaveURL(HREF);
});

test('missing credentials fail before opening the sign-in flow', async ({ page, context }) => {
  const fixture = await authFixture({ page, context });
  await expect(authenticate({ ...fixture, env: {} })).rejects.toThrow(/requires TEST_PASSWORD/);
  expect(fixture.requests).not.toContain(AUTH_HREF);
});

test('a visible main is not proof of authentication', async ({ page, context }) => {
  await page.setContent('<main>Not signed in</main>');
  await expect(authenticate({ page, context, href: HREF, env: {}, timeout: 250 }))
    .rejects.toThrow(/Timed out waiting/);
});

test('only HTTPS Adobe authentication hosts are trusted', () => {
  const check = (href, closed = false) => isAuthPage({ url: () => href, isClosed: () => closed });
  expect(check(AUTH_HREF)).toBe(true);
  expect(check('https://sub.auth.services.adobe.com/login')).toBe(true);
  expect(check('http://auth.services.adobe.com/login')).toBe(false);
  expect(check('https://auth.services.adobe.com.evil.example/login')).toBe(false);
  expect(check('about:blank')).toBe(false);
  expect(check(AUTH_HREF, true)).toBe(false);
});
