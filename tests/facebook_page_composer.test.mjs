import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';

const contentScript = fs.readFileSync(new URL('../browser-extension/facebook-content.js', import.meta.url), 'utf8');
const start = contentScript.indexOf('  const POST_SUBMIT_LABELS =');
const end = contentScript.indexOf('  function findComposerTrigger()', start);
assert.ok(start >= 0 && end > start, 'composer detection section bounds not found');

function makeNode({ tag = 'DIV', attrs = {}, text = '', children = [], parent = null } = {}) {
  const node = {
    tagName: tag,
    isConnected: true,
    innerText: text,
    textContent: text,
    parentElement: parent,
    children,
    getAttribute(name) { return attrs[name] ?? null; },
    hasAttribute(name) { return Object.prototype.hasOwnProperty.call(attrs, name); },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (selector === '[role="article"]' && cur.getAttribute('role') === 'article') return cur;
        if (selector === '[role="dialog"]' && cur.getAttribute('role') === 'dialog') return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    querySelectorAll(selector) {
      const results = [];
      const visit = (el) => {
        for (const child of el.children || []) {
          const matches = selector.split(',').some((raw) => {
            const sel = raw.trim();
            if (sel === '[role="heading"]') return child.getAttribute('role') === 'heading';
            if (sel === 'h1' || sel === 'h2' || sel === 'h3') return child.tagName.toLowerCase() === sel;
            if (sel === '[contenteditable="true"][role="textbox"]') return child.getAttribute('contenteditable') === 'true' && child.getAttribute('role') === 'textbox';
            if (sel === '[contenteditable="true"]') return child.getAttribute('contenteditable') === 'true';
            if (sel === 'button') return child.tagName === 'BUTTON';
            if (sel === '[role="button"]') return child.getAttribute('role') === 'button';
            if (sel === '[role="dialog"]') return child.getAttribute('role') === 'dialog';
            return false;
          });
          if (matches && !results.includes(child)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    },
  };
  for (const child of children) child.parentElement = node;
  return node;
}

test('detects Facebook full-screen Page composer without [role="dialog"]', () => {
  const editor = makeNode({
    attrs: { contenteditable: 'true', role: 'textbox', 'aria-placeholder': "What's on your mind?" },
    text: '',
  });
  const editorWrap = makeNode({ text: "What's on your mind?", children: [editor] });
  const heading = makeNode({ tag: 'SPAN', text: 'Create post' });
  const mediaZone = makeNode({ attrs: { role: 'button' }, text: 'Add photos or videos or drag and drop' });
  const postBtn = makeNode({ attrs: { role: 'button', 'aria-label': 'Post' }, text: 'Post' });
  const leftPanel = makeNode({
    text: "Create post What's on your mind? Add photos or videos Post audience Share to groups Schedule Post",
    children: [heading, editorWrap, mediaZone, postBtn],
  });
  const body = makeNode({ tag: 'BODY', text: leftPanel.textContent, children: [leftPanel] });

  const context = vm.createContext({
    COMPOSER_TITLES: ['tạo bài viết', 'create post'],
    COMMENT_PHRASES: ['viết bình luận', 'write a comment'],
    normalize: (value) => String(value || '').replace(/\s+/g, ' ').trim(),
    isVisible: () => true,
    nodeText: (node) => String(`${node?.getAttribute?.('aria-label') || ''} ${node?.innerText || node?.textContent || ''}`).replace(/\s+/g, ' ').trim().toLowerCase(),
    isCommentControl: () => false,
    editorContainsMessage: () => false,
    state: { editor: null },
    document: {
      documentElement: null,
      body,
      querySelectorAll: (sel) => body.querySelectorAll(sel),
    },
  });
  vm.runInContext(`${contentScript.slice(start, end)}\nglobalThis.findDialog = findComposerDialog;\nglobalThis.findEditor = findComposerEditor;\nglobalThis.score = composerDialogScore;`, context);

  const detected = context.findDialog();
  assert.equal(detected, leftPanel);
  assert.ok(context.score(detected) >= 100);
  assert.equal(context.findEditor(detected), editor);
});
