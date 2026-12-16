// Puts test content into the local da-admin, as the user of mock-ims.mjs: the org and
// site configuration with permissions for that user, a few pages, a folder and a sheet.
//
//   DA_ADMIN     the local da-admin (http://localhost:8787)
//   TOKEN_FILE   the access token written by mock-ims.mjs
//   REVIEW_USER  the user's email (reviewer@example.com)
//   REVIEW_ORG, REVIEW_SITE  where the content goes (review, site)
import { readFileSync } from 'node:fs';

const ADMIN = process.env.DA_ADMIN || 'http://localhost:8787';
const TOKEN = readFileSync(process.env.TOKEN_FILE, 'utf8').trim();
const USER = process.env.REVIEW_USER || 'reviewer@example.com';
const ORG = process.env.REVIEW_ORG || 'review';
const SITE = process.env.REVIEW_SITE || 'site';

const sheet = (data) => ({ total: data.length, limit: data.length, offset: 0, data });
const multiSheet = (sheets) => ({
  ...Object.fromEntries(Object.entries(sheets).map(([name, data]) => [name, sheet(data)])),
  ':names': Object.keys(sheets),
  ':version': 3,
  ':type': 'multi-sheet',
});

const page = (title, body) => `<body><header></header><main><div><h1>${title}</h1>${body}</div></main><footer></footer></body>`;

async function post(path, field, value, type) {
  const form = new FormData();
  form.append(field, type ? new Blob([value], { type }) : value);
  const resp = await fetch(`${ADMIN}${path}`, { method: 'POST', body: form, headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!resp.ok) throw new Error(`POST ${path}: ${resp.status} ${await resp.text()}`);
  // eslint-disable-next-line no-console
  console.log(`POST ${path}: ${resp.status}`);
}

await post(`/config/${ORG}`, 'config', JSON.stringify(multiSheet({
  data: [],
  permissions: [
    { path: 'CONFIG', groups: USER, actions: 'write' },
    { path: '/+**', groups: USER, actions: 'write' },
  ],
})));
await post(`/config/${ORG}/${SITE}`, 'config', JSON.stringify(multiSheet({
  data: [{ key: 'editor.path', value: '' }],
  library: [],
})));

const html = 'text/html';
await post(`/source/${ORG}/${SITE}/index.html`, 'data', page('Welcome', `
  <p>The home page of the review site, served by a local da-admin.</p>
  <div class="columns"><div><div><p>Left column</p></div><div><p>Right column</p></div></div></div>
  <ul><li>First item</li><li>Second item</li></ul>`), html);
await post(`/source/${ORG}/${SITE}/about.html`, 'data', page('About', `
  <p>A page with <strong>bold</strong>, <em>italic</em> and <a href="https://www.adobe.com/">a link</a>.</p>
  <table><tr><td>Metadata</td></tr><tr><td>Title</td><td>About us</td></tr></table>`), html);
await post(`/source/${ORG}/${SITE}/blog/first-post.html`, 'data', page('First post', '<p>Blog post one.</p>'), html);
await post(`/source/${ORG}/${SITE}/blog/second-post.html`, 'data', page('Second post', '<p>Blog post two.</p>'), html);
await post(`/source/${ORG}/${SITE}/placeholders.json`, 'data', JSON.stringify({
  ...sheet([
    { Key: 'greeting', Text: 'Hello' },
    { Key: 'farewell', Text: 'Goodbye' },
  ]),
  ':type': 'sheet',
}), 'application/json');
