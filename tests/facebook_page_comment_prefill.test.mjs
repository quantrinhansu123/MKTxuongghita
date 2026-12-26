import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

const background = fs.readFileSync(new URL('../browser-extension/background.js', import.meta.url), 'utf8');
const bgStart = background.indexOf('async function commentFacebookPostWithChrome(');
const bgEnd = background.indexOf('async function collectFacebookPostData(', bgStart);
assert.ok(bgStart >= 0 && bgEnd > bgStart, 'commentFacebookPostWithChrome function bounds not found');

const contentScript = fs.readFileSync(new URL('../browser-extension/facebook-content.js', import.meta.url), 'utf8');
const csStart = contentScript.indexOf('  const COMMENT_BOX_SELECTOR =');
const csEnd = contentScript.indexOf('  chrome.runtime.onMessage.addListener', csStart);
assert.ok(csStart >= 0 && csEnd > csStart, 'facebook-content comment section bounds not found');

function createBackgroundFixture({ iUser = null, sendResponse = { ok: true, final: true, mode: 'prefill', filled: true, submitted: false, keepTabOpen: true } } = {}) {
  const sentMessages = [];
  const removedTabs = [];
  const createdTabs = [];
  const context = vm.createContext({
    URL,
    waitForTabLoaded: async () => {},
    sleep: async () => {},
    sendTabMessage: async (tabId, message) => {
      sentMessages.push({ tabId, message });
      return sendResponse;
    },
    chrome: {
      tabs: {
        create: async (opts) => { createdTabs.push(opts); return { id: 42 }; },
        remove: async (id) => { removedTabs.push(id); },
        update: async () => {},
      },
      cookies: {
        getAllCookieStores: async () => [{ id: 'store-1', tabIds: [42] }],
        get: async ({ name }) => (name === 'i_user' && iUser ? { name: 'i_user', value: iUser } : null),
      },
      runtime: {
        getManifest: () => ({ content_scripts: [] }),
      },
      scripting: {
        executeScript: async () => [],
      },
    },
  });
  vm.runInContext(`${background.slice(bgStart, bgEnd)}\nglobalThis.runComment = commentFacebookPostWithChrome;`, context);
  return {
    sentMessages,
    removedTabs,
    createdTabs,
    run: (payload) => context.runComment({ payload }, { tab: { id: 1, windowId: 1 } }),
  };
}

function createContentFixture({ ariaLabel = '', ariaPlaceholder = '', parentText = '', formText = '', formChildren = [] } = {}) {
  const filledValues = [];
  const statuses = [];
  const form = {
    innerText: formText,
    textContent: formText,
    getAttribute: () => '',
    querySelectorAll: () => formChildren,
    querySelector: () => null,
  };
  const editor = {
    isConnected: true,
    innerText: '',
    textContent: '',
    parentElement: {
      innerText: parentText,
      textContent: parentText,
      getAttribute: () => '',
    },
    getAttribute: (name) => {
      if (name === 'aria-label') return ariaLabel;
      if (name === 'aria-placeholder') return ariaPlaceholder;
      return '';
    },
    closest: (sel) => (sel === 'form' ? form : null),
    scrollIntoView: () => {},
    focus: () => {},
    click: () => {},
  };
  const mainRoot = {
    querySelectorAll: () => [editor],
  };
  const context = vm.createContext({
    location: { pathname: '/groups/123/posts/456/' },
    COMPOSER_TITLES: ['tạo bài viết', 'create post', 'bạn viết gì đi', "what's on your mind"],
    normalize: (value) => String(value || '').replace(/\s+/g, ' ').trim(),
    isVisible: () => true,
    nodeText: (node) => String(`${node?.getAttribute?.('aria-label') || ''} ${node?.innerText || node?.textContent || ''}`).replace(/\s+/g, ' ').trim().toLowerCase(),
    sleep: async () => {},
    setEditorText: async (_editor, message) => { filledValues.push(message); return true; },
    showStatus: (text, type) => { statuses.push({ text, type }); },
    isCommentAriaLabel: () => false,
    document: {
      querySelectorAll: (sel) => (sel === '[role="dialog"]' ? [] : [editor]),
      querySelector: (sel) => (sel === '[role="main"]' ? mainRoot : null),
    },
  });
  vm.runInContext(`${contentScript.slice(csStart, csEnd)}\nglobalThis.findEditor = findFacebookCommentEditor;\nglobalThis.runComment = commentOnFacebookPost;`, context);
  return {
    editor,
    filledValues,
    statuses,
    findEditor: () => context.findEditor(),
    run: (payload) => context.runComment(payload),
  };
}

test('background rejects Page auto_submit before opening Facebook', async () => {
  const fixture = createBackgroundFixture({ iUser: '111222333' });
  const result = await fixture.run({
    post_url: 'https://www.facebook.com/groups/123/posts/456/',
    message: 'Xin chào',
    mode: 'auto_submit',
    page_id: '111222333',
  });
  assert.equal(result.ok, false);
  assert.equal(fixture.createdTabs.length, 0);
  assert.equal(fixture.sentMessages.length, 0);
});

test('background forwards expected Page info and cookie actor to content script even when i_user is empty (Linked Page)', async () => {
  const fixture = createBackgroundFixture({ iUser: null });
  const result = await fixture.run({
    post_url: 'https://www.facebook.com/groups/123/posts/456/',
    message: 'Xin chào anh chị',
    mode: 'prefill',
    page_id: '111222333',
    page_name: 'Nhung Việt Nhật IPT',
  });
  assert.equal(result.ok, true);
  assert.equal(fixture.sentMessages.length, 1);
  assert.equal(fixture.sentMessages[0].message.payload.expected_page_id, '111222333');
  assert.equal(fixture.sentMessages[0].message.payload.expected_page_name, 'Nhung Việt Nhật IPT');
  assert.equal(fixture.sentMessages[0].message.payload.cookie_actor_id, '');
  assert.equal(fixture.removedTabs.length, 0);
});

test('content script finds and prefills "Answer as Nhung Việt Nhật IPT" box for Linked Page without i_user cookie', async () => {
  const fixture = createContentFixture({
    ariaLabel: 'Answer as Nhung Việt Nhật IPT',
    parentText: 'Answer as Nhung Việt Nhật IPT',
    formText: 'Answer as Nhung Việt Nhật IPT',
  });
  assert.equal(fixture.findEditor(), fixture.editor);
  const result = await fixture.run({
    message: 'Bên em có sẵn ạ',
    mode: 'prefill',
    expected_page_id: '111222333',
    expected_page_name: 'Nhung Việt Nhật IPT',
    cookie_actor_id: '',
  });
  assert.equal(result.ok, true);
  assert.equal(result.filled, true);
  assert.deepEqual(fixture.filledValues, ['Bên em có sẵn ạ']);
});

test('content script finds "Answer as ..." box when placeholder is only on parent sibling element', async () => {
  const fixture = createContentFixture({
    ariaLabel: '',
    ariaPlaceholder: '',
    parentText: 'Answer as Nhung Việt Nhật IPT',
    formText: 'Answer as Nhung Việt Nhật IPT',
  });
  assert.equal(fixture.findEditor(), fixture.editor);
  const result = await fixture.run({
    message: 'Inbox em nhé',
    mode: 'prefill',
    expected_page_id: '111222333',
    expected_page_name: 'Nhung Việt Nhật IPT',
    cookie_actor_id: '',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(fixture.filledValues, ['Inbox em nhé']);
});

test('content script rejects prefill when comment box is set to a different actor and i_user does not match', async () => {
  const fixture = createContentFixture({
    ariaLabel: 'Answer as Nguyễn Văn A',
    parentText: 'Answer as Nguyễn Văn A',
    formText: 'Answer as Nguyễn Văn A',
  });
  const result = await fixture.run({
    message: 'Inbox em nhé',
    mode: 'prefill',
    expected_page_id: '111222333',
    expected_page_name: 'Nhung Việt Nhật IPT',
    cookie_actor_id: '',
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /Nhung Việt Nhật IPT/);
  assert.match(result.error, /Answer as Nguyễn Văn A/);
  assert.equal(fixture.filledValues.length, 0);
});

test('content script prefills when cookie i_user matches selected Page even if editor label has generic placeholder', async () => {
  const fixture = createContentFixture({
    ariaLabel: 'Write a comment...',
    parentText: 'Write a comment...',
    formText: 'Write a comment...',
  });
  const result = await fixture.run({
    message: 'Liên hệ hotline bên em ạ',
    mode: 'prefill',
    expected_page_id: '111222333',
    expected_page_name: 'Nhung Việt Nhật IPT',
    cookie_actor_id: '111222333',
  });
  assert.equal(result.ok, true);
  assert.deepEqual(fixture.filledValues, ['Liên hệ hotline bên em ạ']);
});
