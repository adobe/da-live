import { setTimeout as delay } from 'node:timers/promises';
import { expect } from '@playwright/test';

export function isAuthPage(page) {
  if (page.isClosed()) return false;
  const url = new URL(page.url());
  return url.protocol === 'https:' && (url.hostname === 'auth.services.adobe.com'
    || url.hostname.endsWith('.auth.services.adobe.com'));
}

function assertAuthPage(page) {
  if (!isAuthPage(page)) throw new Error('Refusing to enter credentials outside the HTTPS Adobe authentication domain.');
}

async function waitUntil({ check, timeout, description }) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value) return value;
    } catch (error) {
      if (!/Execution context was destroyed|Cannot find context with specified id/.test(error.message)) {
        throw error;
      }
    }
    await delay(100);
  }
  throw new Error(`Timed out waiting for ${description}.`);
}

async function findAuthPage({ page, context }) {
  for (const candidate of context.pages()) {
    if (isAuthPage(candidate) && (candidate === page || await candidate.opener() === page)) {
      return candidate;
    }
  }
  return undefined;
}

async function fillField({ page, locator, value, timeout }) {
  await locator.waitFor({ state: 'visible', timeout });
  assertAuthPage(page);
  // Match the E2E setup's IMS workaround rather than relying on framework setters.
  await locator.evaluate((element, nextValue) => {
    const { protocol, hostname } = element.ownerDocument.location;
    if (protocol !== 'https:' || !(hostname === 'auth.services.adobe.com'
      || hostname.endsWith('.auth.services.adobe.com'))) {
      throw new Error('Authentication navigated outside the trusted domain before entering credentials.');
    }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setter.call(element, nextValue);
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

async function clickAuth({ page, locator, timeout }) {
  await locator.waitFor({ state: 'visible', timeout });
  assertAuthPage(page);
  await locator.click({ timeout });
}

export async function authenticate({ page, context, href, env = process.env, timeout = 60000 }) {
  const state = await waitUntil({
    timeout,
    description: 'the Sign in button, Adobe authentication, or a signed-in profile',
    check: async () => {
      const authPage = await findAuthPage({ page, context });
      if (authPage) return { authPage };
      if (await page.getByRole('button', { name: 'Open profile menu', exact: true }).isVisible()) {
        return { signedIn: true };
      }
      if (await page.getByRole('button', { name: 'Sign in', exact: true }).isVisible()) {
        return { signIn: true };
      }
      return undefined;
    },
  });

  if (!state.signedIn) {
    const email = env.AUTH_EMAIL || 'da-test@adobetest.com';
    const password = env.TEST_PASSWORD;
    if (!password) throw new Error('Adobe sign-in requires TEST_PASSWORD.');
    if (state.signIn) await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    const authPage = state.authPage || await waitUntil({
      timeout,
      description: 'the Adobe authentication page',
      check: () => findAuthPage({ page, context }),
    });
    // IMS can re-render the email step once its scripts load and drop a value entered
    // before that ("Please enter an email address."). Re-enter it until the password
    // step appears.
    const emailField = authPage.getByLabel('Email address');
    const passwordField = authPage.getByLabel(/^(continue with )?password$/i);
    await waitUntil({
      timeout,
      description: 'the Adobe password step',
      check: async () => {
        if (await passwordField.isVisible()) return true;
        const entered = await emailField.isVisible()
          && await emailField.inputValue({ timeout: 1000 }).catch(() => email);
        if (entered !== false && entered !== email) {
          await fillField({ page: authPage, locator: emailField, value: email, timeout });
          await clickAuth({ page: authPage, locator: authPage.getByRole('button', { name: 'Continue', exact: true }), timeout });
        }
        return false;
      },
    });
    await fillField({ page: authPage, locator: passwordField, value: password, timeout });
    await clickAuth({ page: authPage, locator: authPage.locator('[data-id="PasswordPage-ContinueButton"]'), timeout });
    await clickAuth({ page: authPage, locator: authPage.getByLabel(env.AUTH_PROFILE || 'Foundation Internal', { exact: true }), timeout });
    if (authPage !== page) {
      await waitUntil({
        timeout,
        description: 'the authentication popup to return or close',
        check: () => authPage.isClosed() || new URL(authPage.url()).origin === new URL(href).origin,
      });
    }
  }
  await expect(page).toHaveURL(href, { timeout });
  await expect(page.locator('a.brand-area')).toBeVisible({ timeout });
  await expect(page.getByRole('button', { name: 'Open profile menu', exact: true }))
    .toBeVisible({ timeout });
}
