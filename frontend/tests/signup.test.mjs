import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

const code = readFileSync(new URL('../src/lib/auth.ts', import.meta.url), 'utf8');
const { outputText } = ts.transpileModule(code, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
});
const { createAuth, loginId, CognitoError } = await import(
  'data:text/javascript;base64,' + Buffer.from(outputText).toString('base64')
);
const config = { poolId: 'ap-south-1_demo', clientId: 'public-client' };
function fixture(t, reply = {}, status = 200) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://cognito-idp.ap-south-1.amazonaws.com/');
    assert.equal(options.method, 'POST');
    const body = JSON.parse(options.body);
    assert.equal(body.ClientId, config.clientId);
    assert.equal('SecretHash' in body, false);
    calls.push([options.headers['X-Amz-Target'].split('.').at(-1), body]);
    return new Response(JSON.stringify(reply), { status });
  });
  return { auth: createAuth(config), calls };
}
test('Email identity is normalized. Existing planner handles preserve their case.', () => {
  assert.equal(loginId('  New.USER@Example.org '), 'new.user@example.org');
  assert.equal(loginId('Planner-Demo'), 'Planner-Demo');
});
test('Registration sends an email attribute, without creating a local session', async (t) => {
  const { auth, calls } = fixture(t, { UserConfirmed: false });
  const result = await auth.signUp(' A@Example.org ', 'fixture');
  assert.equal(result.UserConfirmed, false);
  assert.deepEqual(calls, [
    [
      'SignUp',
      {
        ClientId: config.clientId,
        Username: 'a@example.org',
        Password: 'fixture',
        UserAttributes: [{ Name: 'email', Value: 'a@example.org' }],
      },
    ],
  ]);
  await assert.rejects(auth.accessToken(), /Sign in/);
});
test('Reject malformed or oversized signup IDs before contacting AWS', async (t) => {
  const { auth, calls } = fixture(t);
  for (const email of ['abc', 'x @example.test', 'a@b@c.org', 'x'.repeat(128) + '@example.org'])
    await assert.rejects(auth.signUp(email, 'fixture'));
  assert.equal(calls.length, 0);
});
test('Verification preserves leading zeroes, never transfers an alias and does not sign in', async (t) => {
  const { auth, calls } = fixture(t);
  await auth.resend('A@example.org');
  await auth.confirm('A@example.org', ' 012340 ');
  assert.deepEqual(
    calls.map((x) => x[0]),
    ['ResendConfirmationCode', 'ConfirmSignUp'],
  );
  assert.deepEqual(calls[0][1], { Username: 'a@example.org', ClientId: config.clientId });
  assert.equal(calls[1][1].ConfirmationCode, '012340');
  assert.equal(calls[1][1].ForceAliasCreation, false);
  await assert.rejects(auth.accessToken(), /Sign in/);
});
test('Password recovery uses distinct Cognito operations', async (t) => {
  const { auth, calls } = fixture(t);
  await auth.forgot('Planner1');
  await auth.reset('Planner1', '018762', 'new-fixture');
  assert.deepEqual(calls, [
    ['ForgotPassword', { ClientId: config.clientId, Username: 'Planner1' }],
    [
      'ConfirmForgotPassword',
      {
        ClientId: config.clientId,
        Username: 'Planner1',
        ConfirmationCode: '018762',
        Password: 'new-fixture',
      },
    ],
  ]);
});
test('Unconfirmed sign-in keeps the workspace locked and reports a typed error', async (t) => {
  const { auth } = fixture(t, { __type: 'com.amazonaws.cognito#UserNotConfirmedException' }, 400);
  await assert.rejects(
    auth.login('someone@example.org', 'fixture'),
    (e) => e instanceof CognitoError && e.code === 'UserNotConfirmedException',
  );
  await assert.rejects(auth.accessToken(), /Sign in/);
});
test('Bad codes and delivery throttles cannot start a session', async (t) => {
  for (const code of ['CodeMismatchException', 'ExpiredCodeException', 'LimitExceededException']) {
    await t.test(code, async (c) => {
      const { auth } = fixture(c, { __type: code }, 400);
      await assert.rejects(auth.confirm('a@example.org', '000000'), (e) => e.code === code);
      await assert.rejects(auth.accessToken(), /Sign in/);
    });
  }
});
