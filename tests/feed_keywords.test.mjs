import assert from 'node:assert/strict';
import test from 'node:test';
import { matchesFeedKeywords } from '../web/src/lib/feed-keywords.ts';

test('all mode rejects a generic need unrelated to car rental', () => {
  const terms = ['thuê xe', 'cần'];
  assert.equal(matchesFeedKeywords('Ace đi đâu cần xuất VAT ib e nhé.', terms, 'all'), false);
  assert.equal(matchesFeedKeywords('Mình CẦN thuê\nxe ngày mai.', terms, 'all'), true);
  assert.equal(matchesFeedKeywords('Ace đi đâu cần xuất VAT ib e nhé.', terms, 'any'), true);
});

test('matches literal terms at word boundaries with normalized accents', () => {
  assert.equal(matchesFeedKeywords('xem xe', ['xe'], 'all'), true);
  assert.equal(matchesFeedKeywords('xem phim', ['xe'], 'all'), false);
  assert.equal(matchesFeedKeywords('Cần xe 7+ chỗ.', ['7+', 'cần'.normalize('NFD')], 'all'), true);
  assert.equal(matchesFeedKeywords('Bài bất kỳ', [], 'all'), true);
});
