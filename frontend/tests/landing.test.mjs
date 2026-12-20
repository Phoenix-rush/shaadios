import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { existsSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';

let server, accountMode, html, signedInHtml;
before(async () => {
  server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    appType: 'custom',
    logLevel: 'error',
  });
  const landing = await server.ssrLoadModule('/src/Landing.tsx');
  accountMode = landing.accountMode;
  html = renderToStaticMarkup(createElement(landing.Landing));
  signedInHtml = renderToStaticMarkup(createElement(landing.Landing, { onLogout: () => {} }));
});
after(async () => { await server?.close(); });

test('only the two account routes open a form', () => {
  assert.equal(accountMode('#signin'), 'login');
  assert.equal(accountMode('#signup'), 'signup');
  for (const hash of ['', '#top', '#preview', '#faq', '#how-it-works', '#unknown']) {
    assert.equal(accountMode(hash), null);
  }
});

test('visitors can read the introduction and view the demo without a form or remote embed', () => {
  assert.match(html, /Winter wedding seating/);
  assert.match(html, /href="https:\/\/youtu\.be\/yqjFzFpeskM"/);
  assert.doesNotMatch(html, /<form|<input|<iframe/);
  assert.match(html, /href="#signin"/);
  assert.match(html, /href="#signup"/);
});

test('every in-page navigation link resolves to a section or an account route', () => {
  for (const [, hash] of html.matchAll(/href="(#[^"]+)"/g)) {
    assert.ok(accountMode(hash) || html.includes('id="' + hash.slice(1) + '"'), hash);
  }
});

test('the three example states have local assets and label the recorded result', () => {
  for (const name of ['original', 'arrivals', 'heating', 'winter-wedding']) {
    assert.ok(existsSync(new URL('../public/images/' + name + '.webp', import.meta.url)), name);
  }
  assert.equal((html.match(/aria-pressed=/g) || []).length, 3);
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 1);
  assert.match(html, /Recorded example/);
  assert.match(html, /97.75% kept their tables/);
});

test('signed-in homepage keeps the demo, offers sign-out and leads directly back to the planner', () => {
  assert.match(signedInHtml, /Watch demo/);
  assert.match(signedInHtml, /Sign out/);
  assert.equal((signedInHtml.match(/href="#planner"/g) || []).length, 3);
  assert.doesNotMatch(signedInHtml, /href="#sign(in|up)"/);
  assert.match(signedInHtml, /Open planner/);
});
