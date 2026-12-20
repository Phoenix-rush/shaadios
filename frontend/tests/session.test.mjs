import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const code = readFileSync(new URL('../src/lib/auth.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
});
const { createAuth } = await import('data:text/javascript;base64,' + Buffer.from(outputText).toString('base64'));
const config = { poolId: 'ap-south-1_demo', clientId: 'demo-client' };
const identity = { sub: 'subject-1', username: 'planner@example.org' };
const jwt = 'a.' + Buffer.from(JSON.stringify(identity)).toString('base64url') + '.b';
function success(refresh) {
  return Response.json({ AuthenticationResult: {
    AccessToken: jwt, IdToken: 'id-token', RefreshToken: refresh, ExpiresIn: 3600,
  } });
}

function setup(t) {
  const storage = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'sessionStorage', old);
    else delete globalThis.sessionStorage;
  });
  const calls = [];
  let reply = () => success('refresh-only');
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    assert.equal(url, 'https://cognito-idp.ap-south-1.amazonaws.com/');
    assert.match(opts.headers['X-Amz-Target'], /\.InitiateAuth$/);
    calls.push(JSON.parse(opts.body));
    return reply();
  });
  return { storage, calls, respond: handler => { reply = handler; } };
}
async function signedIn(t) {
  const f = setup(t);
  const client = createAuth(config);
  assert.deepEqual(await client.login('planner', 'test-secret'), identity);
  f.respond(() => success());
  return f;
}

test('anonymous visit does not call Cognito or trust a signed-in flag', async t => {
  const f = setup(t);
  f.storage.set('loggedIn', 'true');
  const client = createAuth(config);
  assert.equal(client.hasSession(), false);
  assert.equal(await client.restore(), null);
  assert.equal(f.calls.length, 0);
});

test('reload revalidates with Cognito and keeps only the refresh token across repeated reloads', async t => {
  const f = await signedIn(t);
  for (let i = 0; i < 3; i++) {
    const next = createAuth(config);
    assert.equal(next.hasSession(), true);
    await assert.rejects(next.accessToken(), /Sign in/);
    assert.deepEqual(await next.restore(), identity);
    assert.equal(await next.accessToken(), jwt);
    assert.deepEqual([...f.storage.values()], ['refresh-only']);
    assert.deepEqual(f.calls.at(-1), {
      AuthFlow: 'REFRESH_TOKEN_AUTH', ClientId: config.clientId, AuthParameters: { REFRESH_TOKEN: 'refresh-only' },
    });
  }
  assert.equal(f.calls.length, 4);
});

test('a different user pool or app client cannot restore this session', async t => {
  const f = await signedIn(t);
  for (const other of [{ poolId: 'ap-south-1_other' }, { clientId: 'other-client' }])
    assert.equal(await createAuth({ ...config, ...other }).restore(), null);
  assert.equal(f.calls.length, 1);
});

test('parallel restores share one request and persist a replacement refresh token', async t => {
  const f = await signedIn(t);
  f.respond(() => success('replacement'));
  const next = createAuth(config);
  assert.deepEqual(await Promise.all([next.restore(), next.restore()]), [identity, identity]);
  assert.deepEqual([...f.storage.values()], ['replacement']);
  assert.equal(f.calls.length, 2);
});

test('sign-out removes the refresh token even when a response arrives late', async t => {
  const f = await signedIn(t);
  const next = createAuth(config);
  let resolve;
  f.respond(() => new Promise(done => { resolve = done; }));
  const request = next.restore();
  next.logout();
  resolve(success('late-refresh'));
  assert.equal(await request, null);
  assert.equal(f.storage.size, 0);
  assert.equal(await createAuth(config).restore(), null);
  await assert.rejects(next.accessToken(), /Sign in/);
});

test('revoked or expired refresh token clears the tab and requires sign-in', async t => {
  const f = await signedIn(t);
  const next = createAuth(config);
  let expired = 0;
  const off = next.onExpired(() => expired++);
  f.respond(() => Response.json({ __type: 'NotAuthorizedException' }, { status: 400 }));
  assert.equal(await next.restore(), null);
  assert.equal(expired, 1);
  assert.equal(f.storage.size, 0);
  await assert.rejects(next.accessToken(), /Sign in/);
  off();
});

test('network failure and rate limiting permit a retry without an authenticated workspace', async t => {
  const f = await signedIn(t);
  const next = createAuth(config);
  f.respond(() => { throw new TypeError('offline'); });
  await assert.rejects(next.restore(), /offline/);
  f.respond(() => Response.json({ __type: 'TooManyRequestsException' }, { status: 400 }));
  await assert.rejects(next.restore(), e => e.code === 'TooManyRequestsException');
  await assert.rejects(next.accessToken(), /Sign in/);
  assert.equal(next.hasSession(), true);
  f.respond(() => success());
  assert.deepEqual(await next.restore(), identity);
});

test('blocked session storage still permits in-memory login and logout', async t => {
  setup(t);
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true, get() { throw new Error('storage blocked'); },
  });
  const next = createAuth(config);
  assert.equal(next.hasSession(), false);
  assert.deepEqual(await next.login('planner','test-secret'), identity);
  assert.equal(await next.accessToken(), jwt);
  next.logout();
  await assert.rejects(next.accessToken(), /Sign in/);
});

test('challenge or malformed refresh response never opens a workspace', async t => {
  const f = await signedIn(t);
  const next = createAuth(config);
  for (const body of [{ ChallengeName: 'MFA' }, { AuthenticationResult: { AccessToken: 'broken', ExpiresIn: 3600 } }]) {
    f.respond(() => Response.json(body));
    await assert.rejects(next.restore());
    await assert.rejects(next.accessToken(), /Sign in/);
  }
});
