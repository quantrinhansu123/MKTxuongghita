import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

const background = fs.readFileSync(new URL('../browser-extension/background.js', import.meta.url), 'utf8');
const start = background.indexOf('let facebookGroupSearchBusy = false;');
const end = background.indexOf('chrome.runtime.onMessage.addListener', start);
assert.ok(start >= 0 && end > start);

function fixture(result, active = true, allowed = true) {
  const created = [], updates = [];
  let calls = 0;
  const context = vm.createContext({
    URLSearchParams,
    isAllowedApiOrigin: () => allowed,
    waitForTabLoaded: async () => {},
    chrome: {
      tabs: {
        create: async (options) => { created.push(options); return { id: 9 }; },
        get: async () => ({ active }),
        update: async (...args) => { updates.push(args); },
      },
      scripting: { executeScript: async () => ++calls === 1 ? [] : [{ result }] },
    },
  });
  vm.runInContext(background.slice(start, end) + '\nglobalThis.runSearch = searchFacebookGroupsInChrome;', context);
  return { created, updates, run: () => context.runSearch(
    { payload: { keyword: 'Grab', limit: 10 } },
    { url: 'http://localhost:3000/kenh', tab: { id: 4, windowId: 2 } },
  ) };
}

test('opens Facebook visibly in the app window and restores app focus after success', async () => {
  const f = fixture({ ok: true, groups: [] });
  assert.equal((await f.run()).ok, true);
  assert.equal(f.created[0].active, true);
  assert.equal(f.created[0].windowId, 2);
  assert.match(f.created[0].url, /^https:\/\/www.facebook.com\/search\/groups\//);
  assert.equal(f.updates[0][0], 4);
  assert.equal(f.updates[0][1].active, true);
});

test('does not steal focus if user switched elsewhere or Facebook requires verification', async () => {
  const switched = fixture({ ok: true, groups: [] }, false);
  await switched.run(); assert.equal(switched.updates.length, 0);
  const checkpoint = fixture({ ok: false, error: 'checkpoint' });
  await checkpoint.run(); assert.equal(checkpoint.updates.length, 0);
});

test('rejects searches from untrusted tabs before opening Facebook', async () => {
  const f = fixture({ ok: true }, true, false);
  assert.equal((await f.run()).ok, false);
  assert.equal(f.created.length, 0);
});
