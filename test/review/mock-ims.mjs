// A stand-in for Adobe IMS, so that DA runs signed in without an Adobe account.
//
// It serves what the local da-admin asks IMS for (the signing keys, the profile and the
// organizations of the token's user), and a replacement for imslib.min.js that signs the
// browser in as that user. ims-route.mjs points a browser's requests for imslib and
// adobelogin.com here. There is one user and one token, signed with a key made at start.
//
//   IMS_PORT      port to listen on (9999, the IMS_ORIGIN of the local da-admin)
//   REVIEW_USER   the user's email (reviewer@example.com)
//   TOKEN_FILE    where to write the access token, for seeding and curl
import { createServer } from 'node:http';
import { generateKeyPairSync, sign } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const PORT = Number(process.env.IMS_PORT || 9999);
const EMAIL = process.env.REVIEW_USER || 'reviewer@example.com';
const KID = 'review';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), use: 'sig', kid: KID, alg: 'RS256' };

const b64url = (value) => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const unsigned = `${b64url({ alg: 'RS256', kid: KID })}.${b64url({
  type: 'access_token',
  user_id: EMAIL,
  created_at: String(Date.now() - 1000),
  expires_in: String(7 * 24 * 3600 * 1000),
})}`;
const token = `${unsigned}.${sign('sha256', Buffer.from(unsigned), privateKey).toString('base64url')}`;
if (process.env.TOKEN_FILE) writeFileSync(process.env.TOKEN_FILE, token);

const profile = {
  email: EMAIL,
  userId: EMAIL,
  authId: EMAIL,
  name: 'Review User',
  displayName: 'Review User',
  first_name: 'Review',
  last_name: 'User',
  account_type: 'type1',
};
const orgs = [{
  orgName: 'Review Org',
  orgRef: { ident: 'REVIEWORG', authSrc: 'AdobeOrg' },
  groups: [{ groupName: 'Authors' }],
}];

// What da-nx's ims.js uses of window.adobeIMS. Signing out sticks until signing in again.
const imslib = `(() => {
  const at = { token: ${JSON.stringify(token)}, expire: new Date(Date.now() + 86400000), sid: 'review' };
  const profile = ${JSON.stringify(profile)};
  const signedIn = () => localStorage.getItem('review-signed-out') !== 'true';
  window.adobeIMS = {
    initialize() {},
    getAccessToken: () => (signedIn() ? at : null),
    getReauthAccessToken: () => (signedIn() ? at : null),
    refreshToken: async () => at,
    validateToken: async () => signedIn(),
    isSignedInUser: () => signedIn(),
    getProfile: async () => (signedIn() ? profile : null),
    switchProfile: async () => {},
    signIn() { localStorage.removeItem('review-signed-out'); window.location.reload(); },
    signOut() { localStorage.setItem('review-signed-out', 'true'); window.location.reload(); },
  };
  setTimeout(() => window.adobeid?.onReady?.(), 0);
})();
`;

createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
  const { pathname } = new URL(req.url, 'http://localhost');
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': type });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  if (req.method === 'OPTIONS') return send(204, '', 'text/plain');
  if (pathname === '/imslib.min.js') return send(200, imslib, 'text/javascript');
  if (pathname === '/ims/keys') return send(200, { keys: [jwk] });
  const bearer = (req.headers.authorization || '').split(' ').pop();
  if (bearer !== token) return send(401, { error: 'invalid_token' });
  if (pathname === '/ims/profile/v1') return send(200, profile);
  if (pathname === '/ims/organizations/v5') return send(200, orgs);
  return send(404, { error: 'not_found', pathname });
}).listen(PORT, '127.0.0.1', () => {
  // eslint-disable-next-line no-console
  console.log(`mock IMS on http://127.0.0.1:${PORT}, signed in as ${EMAIL}`);
});
