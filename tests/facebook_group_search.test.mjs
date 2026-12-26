import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { groupLink, parseGroupCount, extractGroupStats, normalizeGroupFilters, matchesGroupFilters,
  readVisibleGroups, scrollSearchResults, collect } = require('../browser-extension/facebook-group-search.js');

function anchor(href, name, metadata = '') {
  return {
    href, innerText: name, textContent: name,
    getAttribute(key) { return key === 'href' ? href : null; },
    closest() { return { innerText: metadata }; },
  };
}

function document(anchors, login = false) {
  return {
    querySelector() { return login ? {} : null; },
    querySelectorAll(selector) { return selector.startsWith('a[') ? anchors : []; },
  };
}

test('only accepts canonical numeric Facebook group URLs', () => {
  assert.deepEqual(groupLink('https://m.facebook.com/groups/1234567890123/?ref=search'), {
    id: '1234567890123', url: 'https://www.facebook.com/groups/1234567890123/',
  });
  for (const url of ['https://evil.test/groups/1234567890123/', 'https://facebook.com.evil.test/groups/1234567890123/',
    '/groups/1234567890123/posts/456/', '/groups/discover/', 'javascript:alert(1)']) {
    assert.equal(groupLink(url), null, url);
  }
});

test('reads visible group names, deduplicates, and preserves approximate member text', () => {
  const doc = document([
    anchor('/groups/1234567890123/?ref=search', 'Thuê xe Hà Nội', 'Nhóm công khai · 12,5K thành viên'),
    anchor('/groups/1234567890123/', 'duplicate'),
    anchor('/groups/2345678901234/', 'Join'),
    anchor('/groups/3456789012345/posts/456/', 'A post'),
  ]);
  const result = readVisibleGroups(doc, 'https://www.facebook.com/search/groups/?q=Hanoi');
  assert.equal(result.ok, true);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].name, 'Thuê xe Hà Nội');
  assert.equal(result.groups[0].privacy, 'PUBLIC');
  assert.equal(result.groups[0].members_text, '12,5K thành viên');
  assert.equal(result.groups[0].member_count, 12500);
});

test('refuses login, checkpoint, and unrelated pages without bypassing them', () => {
  for (const url of ['https://www.facebook.com/checkpoint/123', 'https://www.facebook.com/login/', 'https://www.facebook.com/groups/1234567890123/', 'https://evil.test/search/groups/']) {
    const result = readVisibleGroups(document([]), url);
    assert.equal(result.ok, false, url);
    assert.deepEqual(result.groups, []);
  }
  assert.equal(readVisibleGroups(document([], true), 'https://www.facebook.com/search/groups/').ok, false);
});

test('does not invent results or unknown privacy/member counts', () => {
  const empty = readVisibleGroups(document([]), 'https://www.facebook.com/search/groups/');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.groups, []);
  assert.ok(empty.warning);
  const one = readVisibleGroups(document([anchor('/groups/1234567890123/', 'Test group')]), 'https://www.facebook.com/search/groups/');
  assert.equal(one.groups[0].privacy, '');
  assert.equal(one.groups[0].members_text, '');
  assert.equal(one.groups[0].member_count, null);
});

test('respects the requested number of results', () => {
  const result = readVisibleGroups(document([
    anchor('/groups/1234567890123/', 'First'), anchor('/groups/2345678901234/', 'Second'),
  ]), 'https://www.facebook.com/search/groups/', 1);
  assert.equal(result.groups.length, 1);
});

test('prefers a group title over a preceding profile-picture accessibility label, even at the limit', () => {
  const image = anchor('/groups/1234567890123/', '');
  image.getAttribute = (key) => key === 'aria-label' ? 'Ảnh đại diện của Hội grabbike Sài Gòn' : image.href;
  const doc = document([image, anchor('/groups/1234567890123/', 'Hội grabbike Sài Gòn chính thức')]);
  const result = readVisibleGroups(doc, 'https://www.facebook.com/search/groups/', 1);
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].name, 'Hội grabbike Sài Gòn chính thức');
});

test('removes a profile-picture prefix when no title link has rendered yet', () => {
  const image = anchor('/groups/1234567890123/', 'Ảnh đại diện của Grab Hà Nội');
  assert.equal(readVisibleGroups(document([image]), 'https://www.facebook.com/search/groups/').groups[0].name, 'Grab Hà Nội');
});

function collectionFixture(batches, pageUrl) {
  let batch = 0;
  let clock = 0;
  let scrolls = 0;
  const doc = document([]);
  doc.querySelectorAll = (selector) => selector.startsWith('a[') ? batches[Math.min(batch, batches.length - 1)] : [];
  return {
    options: {
      document: doc,
      pageUrl: () => pageUrl?.(batch) || 'https://www.facebook.com/search/groups/?q=Hanoi',
      now: () => clock,
      wait: async (ms) => { clock += ms; },
      scroll: () => { scrolls += 1; batch += 1; return { moved: true, pixels: 400 }; },
    },
    scrollCount: () => scrolls,
  };
}

function groupAnchor(number) {
  return anchor(`/groups/${1234567890000 + number}/`, `Group ${number}`);
}

test('scrolls to collect more than the first three groups, preserving virtualized batches and deduplicating', async () => {
  const fixture = collectionFixture([
    [1, 2, 3].map(groupAnchor), [3, 4, 5].map(groupAnchor), [6, 7, 8].map(groupAnchor),
  ]);
  const result = await collect(7, fixture.options);
  assert.equal(result.groups.length, 7);
  assert.equal(new Set(result.groups.map((group) => group.id)).size, 7);
  assert.equal(result.stopped_reason, 'limit');
  assert.equal(result.warning, '');
  assert.equal(fixture.scrollCount(), 2);
});

test('stops after repeated no-growth scrolls and clearly labels partial results', async () => {
  const fixture = collectionFixture([[groupAnchor(1)]]);
  const result = await collect(20, fixture.options);
  assert.equal(result.groups.length, 1);
  assert.equal(result.stopped_reason, 'no_new_results');
  assert.match(result.warning, /1\/20/);
  assert.ok(fixture.scrollCount() <= 8);
});

test('bounds scrolling by a deadline instead of scrolling endlessly', async () => {
  const fixture = collectionFixture(Array.from({ length: 30 }, (_, i) => [groupAnchor(i)]));
  const result = await collect(30, fixture.options);
  assert.equal(result.stopped_reason, 'time_limit');
  assert.ok(result.groups.length < 30);
  assert.ok(fixture.scrollCount() <= 22);
});

test('stops scrolling if Facebook switches to a checkpoint', async () => {
  const fixture = collectionFixture([[groupAnchor(1)]], (batch) => batch ? 'https://www.facebook.com/checkpoint/' : 'https://www.facebook.com/search/groups/');
  const result = await collect(20, fixture.options);
  assert.equal(result.ok, false);
  assert.equal(fixture.scrollCount(), 1);
});

test('scrolls a nested results container instead of the navigation pane', () => {
  const body = {};
  const container = { parentElement: body, scrollTop: 0, scrollHeight: 2000, clientHeight: 500 };
  const first = groupAnchor(1); first.parentElement = container;
  const doc = document([first]); doc.body = body; doc.documentElement = {}; doc.scrollingElement = { scrollTop: 0 };
  scrollSearchResults(doc, { innerHeight: 900, getComputedStyle: () => ({ overflowY: 'auto' }) });
  assert.equal(container.scrollTop, 450);
  assert.equal(doc.scrollingElement.scrollTop, 0);
});

test('parses member counts in Vietnamese/English without treating missing values as zero', () => {
  for (const [text, expected] of [['73K', 73000], ['115K', 115000], ['70K', 70000], ['12,5K', 12500],
    ['1.5M', 1500000], ['10.000', 10000], ['2 triệu', 2000000], ['0', 0], [0, 0]]) {
    assert.equal(parseGroupCount(text), expected, String(text));
  }
  assert.equal(parseGroupCount('unknown'), null);
  assert.equal(parseGroupCount(''), null);
});

test('reads daily post rates only when explicitly displayed, never derives them from members or weekly posts', () => {
  const vi = extractGroupStats('Nhóm công khai · 73K thành viên · 20+ bài viết mới mỗi ngày');
  assert.equal(vi.member_count, 73000);
  assert.equal(vi.posts_per_day, 20);
  assert.match(vi.posts_per_day_text, /20\+/);
  const en = extractGroupStats('Public group · 12.5K members · 10 new posts a day');
  assert.equal(en.member_count, 12500);
  assert.equal(en.posts_per_day, 10);
  assert.equal(extractGroupStats('100K members · 700 posts a week').posts_per_day, null);
  assert.equal(extractGroupStats('1M thành viên').posts_per_day, null);
  assert.equal(extractGroupStats('0 posts/day').posts_per_day, 0);
});

test('applies member range, daily post minimum, and explicit unknown-metric policy', () => {
  const filters = normalizeGroupFilters({ min_members: 10000, max_members: 100000, min_posts_per_day: 5 });
  assert.equal(matchesGroupFilters({ id: '1', member_count: 50000, posts_per_day: 10 }, filters), true);
  assert.equal(matchesGroupFilters({ id: '1', member_count: 5000, posts_per_day: 10 }, filters), false);
  assert.equal(matchesGroupFilters({ id: '1', member_count: 200000, posts_per_day: 10 }, filters), false);
  assert.equal(matchesGroupFilters({ id: '1', member_count: 50000, posts_per_day: 2 }, filters), false);
  assert.equal(matchesGroupFilters({ id: '1', member_count: 50000, posts_per_day: null }, filters), false);
  assert.equal(matchesGroupFilters({ id: '1', member_count: 50000, posts_per_day: null }, { ...filters, include_unknown: true }), true);
  assert.equal(matchesGroupFilters({ id: '1', member_count: null, posts_per_day: null }, normalizeGroupFilters()), true);
});

test('validates filter ranges and excludes already saved group IDs', () => {
  const filters = normalizeGroupFilters({ exclude_ids: ['1234567890123', '1234567890123', 'invalid'] });
  assert.equal(filters.exclude_ids.length, 1);
  assert.equal(matchesGroupFilters({ id: '1234567890123' }, filters), false);
  for (const invalid of [{ min_members: -1 }, { min_members: '100' }, { min_members: NaN },
    { min_members: 100, max_members: 10 }, { exclude_ids: '123' }, { exclude_ids: Array(2001).fill('1') }]) {
    assert.throws(() => normalizeGroupFilters(invalid));
  }
});

test('keeps scanning past existing/rejected groups until it finds enough new matching groups', async () => {
  const withStats = (id, members, posts) => anchor(`/groups/${1234567890000 + id}/`, `Group ${id}`, `${members} members · ${posts} posts a day`);
  const fixture = collectionFixture([
    [withStats(1, 20000, 50), withStats(2, 500, 50)],
    [withStats(3, 5000, 1), withStats(4, 10000, 10)],
    [withStats(5, 20000, 20)],
  ]);
  fixture.options.filters = { exclude_ids: ['1234567890001'], min_members: 1000, min_posts_per_day: 5 };
  const result = await collect(2, fixture.options);
  assert.deepEqual(result.groups.map((group) => group.id), ['1234567890004', '1234567890005']);
  assert.equal(result.scanned_count, 5);
  assert.equal(result.excluded_existing_count, 1);
  assert.equal(result.excluded_filter_count, 2);
  assert.equal(fixture.scrollCount(), 2);
});

test('does not count shortcut groups in the left sidebar as search results', () => {
  const side = groupAnchor(1);
  const actual = groupAnchor(2);
  const main = { querySelectorAll: () => [actual] };
  const doc = document([side, actual]);
  doc.querySelector = (selector) => selector === '[role="main"]' ? main : null;
  const result = readVisibleGroups(doc, 'https://www.facebook.com/search/groups/');
  assert.deepEqual(result.groups.map((group) => group.id), ['1234567890002']);
});

test('resolves visible vanity links from Group JSON without importing unrelated payload groups', () => {
  const visible = anchor('/groups/HanoiRentals/', 'Hanoi Rentals');
  const script = { tagName: 'SCRIPT', textContent: JSON.stringify({ data: [
    { __typename: 'Group', id: '1234567890123', url: 'https://www.facebook.com/groups/HanoiRentals/' },
    { __typename: 'Group', id: '2345678901234', url: 'https://www.facebook.com/groups/unrelated/' },
  ] }) };
  const doc = document([visible]);
  doc.querySelectorAll = (selector) => selector.startsWith('script') ? [script] : [visible];
  const result = readVisibleGroups(doc, 'https://www.facebook.com/search/groups/');
  assert.equal(result.groups.length, 1);
  assert.equal(result.groups[0].id, '1234567890123');
  assert.equal(result.unresolved_group_links, 0);
});

test('reports unresolved vanity links and a stalled scroll instead of claiming Facebook has no more groups', async () => {
  const fixture = collectionFixture([[anchor('/groups/not-resolved/', 'Needs ID')]]);
  fixture.options.scroll = () => ({ moved: false, pixels: 0 });
  const result = await collect(10, fixture.options);
  assert.equal(result.stopped_reason, 'scroll_stalled');
  assert.equal(result.diagnostics.scroll_moves, 0);
  assert.equal(result.diagnostics.unresolved_group_links, 1);
});
