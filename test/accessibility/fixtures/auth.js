export const HREF = 'https://audit.example/canvas#/org/site/demo';
export const AUTH_HREF = 'https://auth.services.adobe.com/login';
export const PASSWORD = 'fixture-password';

function appHtml(mode) {
  return `<!doctype html><html lang="en"><title>Audit fixture</title><body>
    <nx-nav></nx-nav><main><h1>Audit content</h1></main>
    <script>
      const signedIn = localStorage.getItem('signed-in');
      const nav = document.querySelector('nx-nav').attachShadow({ mode: 'open' });
      nav.innerHTML = '<a class="brand-area" href="/">Author</a><nx-profile></nx-profile>';
      const profile = nav.querySelector('nx-profile').attachShadow({ mode: 'open' });
      profile.innerHTML = signedIn
        ? '<button aria-label="Open profile menu">Profile</button>' : '<button>Sign in</button>';
      profile.querySelector('button').onclick = () => {
        if (${JSON.stringify(mode)} === 'popup') window.open('${AUTH_HREF}');
        else location.href = '${AUTH_HREF}';
      };
      if (!signedIn && ${JSON.stringify(mode)} === 'automatic') location.href = '${AUTH_HREF}';
    </script></body></html>`;
}

function authHtml(email, resetEmailOnce) {
  return `<!doctype html><html lang="en"><title>IMS fixture</title><body>
    <div id="form"><label>Email address<input></label><button>Continue</button></div>
    <script>
      const form = document.querySelector('#form');
      function track(input) {
        const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
        Object.defineProperty(input, 'value', {
          get: () => native.get.call(input), set: () => { throw new Error('Use native setter'); },
        });
        ['input', 'change'].forEach((type) => input.addEventListener(type, () => {
          input.dataset[type] = 'received';
        }));
      }
      function filled(expected) {
        const input = document.querySelector('input');
        return input.value === expected && input.dataset.input && input.dataset.change;
      }
      track(document.querySelector('input'));
      // Simulates IMS loading its scripts after the email was entered and dropping it.
      let resets = ${resetEmailOnce ? 1 : 0};
      document.querySelector('button').onclick = () => {
        if (resets) {
          resets -= 1;
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
            .set.call(document.querySelector('input'), '');
          return;
        }
        if (!filled(${JSON.stringify(email)})) return;
        form.innerHTML = '<label>Continue with password<input type="password"></label>'
          + '<button data-id="PasswordPage-ContinueButton">Continue</button>';
        track(document.querySelector('input'));
        document.querySelector('button').onclick = () => {
          if (!filled('${PASSWORD}')) return;
          form.innerHTML = '<button aria-label="Foundation Internal">Business profile</button>';
          document.querySelector('button').onclick = () => { location.href = 'https://audit.example/complete'; };
        };
      };
    </script></body></html>`;
}

export async function authFixture(options) {
  const { page, context, mode = 'manual', email = 'da-test@adobetest.com' } = options;
  const { resetEmailOnce = false } = options;
  const requests = [];
  await context.route('**/*', (route) => {
    const href = route.request().url();
    requests.push(href);
    const url = new URL(href);
    if (url.origin === 'https://audit.example') {
      const body = url.pathname === '/complete' ? `<!doctype html><script>
        localStorage.setItem('signed-in', 'true');
        if (opener) { opener.location.reload(); close(); } else location.replace('${HREF}');
      </script>` : appHtml(mode);
      return route.fulfill({ contentType: 'text/html', body });
    }
    if (href === AUTH_HREF) {
      return route.fulfill({ contentType: 'text/html', body: authHtml(email, resetEmailOnce) });
    }
    return route.abort();
  });
  await page.goto(HREF);
  return { page, context, href: HREF, timeout: 5000, requests };
}
