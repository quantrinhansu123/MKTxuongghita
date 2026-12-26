import assert from 'node:assert/strict';
import test from 'node:test';

await import('../browser-extension/facebook-post-data.js');

const { parseCountToken, extractMetricCounts, parseFacebookPostDate } = globalThis.STREALFacebookPostData;

test('parses plain and compact Facebook counters', () => {
  assert.equal(parseCountToken('1.234'), 1234);
  assert.equal(parseCountToken('1,2K'), 1200);
  assert.equal(parseCountToken('2,5 triệu'), 2500000);
});

test('extracts Vietnamese Facebook engagement labels', () => {
  assert.deepEqual(extractMetricCounts([
    '25 người đã bày tỏ cảm xúc về tin này',
    '8 bình luận',
    '3 lượt chia sẻ',
  ]), { reactionCount: 25, commentCount: 8, shareCount: 3 });
});

test('extracts English Facebook engagement labels without using unrelated numbers', () => {
  assert.deepEqual(extractMetricCounts(['Excel 30 ngày', '1.2K reactions', '42 comments', '7 shares']), {
    reactionCount: 1200,
    commentCount: 42,
    shareCount: 7,
  });
});

test('extracts a reaction count when Facebook puts the number after the control label', () => {
  assert.deepEqual(extractMetricCounts([
    'Xem ai đã bày tỏ cảm xúc 1',
    '1 bình luận',
  ]), {
    reactionCount: 1,
    commentCount: 1,
    shareCount: null,
  });
});

test('extracts counters when Facebook renders the label before the number', () => {
  assert.deepEqual(extractMetricCounts([
    'Thích 1',
    'Bình luận 1',
    'Chia sẻ 2',
  ]), {
    reactionCount: 1,
    commentCount: 1,
    shareCount: 2,
  });
});

test('parses Vietnamese and numeric Facebook Page post dates', () => {
  const now = new Date(2026, 0, 5, 10, 0, 0, 0);
  assert.equal(parseFacebookPostDate('28/12/2023', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('28/12/2023 · Công khai', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('28 tháng 12, 2023', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('28 thg 12, 2023', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('Thứ Năm, 28 tháng 12, 2023 lúc 14:20', now), new Date(2023, 11, 28, 14, 20, 0, 0).toISOString());
  assert.equal(parseFacebookPostDate('28 tháng 12', now), '2025-12-28');
  assert.equal(parseFacebookPostDate('04/01', now), '2026-01-04');
  assert.equal(parseFacebookPostDate('Hôm qua', now), '2026-01-04');
  assert.equal(parseFacebookPostDate('Hôm qua lúc 09:15', now), new Date(2026, 0, 4, 9, 15, 0, 0).toISOString());
  assert.equal(parseFacebookPostDate('2 ngày', now), '2026-01-03');
  assert.equal(parseFacebookPostDate('3 giờ', now), new Date(now.getTime() - 3 * 3600_000).toISOString());
  assert.equal(parseFacebookPostDate('Vừa xong', now), now.toISOString());
});

test('parses English Facebook Page post dates and rejects unrelated text', () => {
  const now = new Date(2026, 0, 5, 10, 0, 0, 0);
  assert.equal(parseFacebookPostDate('December 28, 2023', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('28 Dec 2023 · Shared with Public', now), '2023-12-28');
  assert.equal(parseFacebookPostDate('Thursday, December 28, 2023 at 2:30 PM', now), new Date(2023, 11, 28, 14, 30, 0, 0).toISOString());
  assert.equal(parseFacebookPostDate('Yesterday at 12:00 AM', now), new Date(2026, 0, 4, 0, 0, 0, 0).toISOString());
  assert.equal(parseFacebookPostDate('2023-12-28T03:00:00Z', now), '2023-12-28T03:00:00.000Z');
  assert.equal(parseFacebookPostDate('VIỆT NHẬT IPT', now), '');
  assert.equal(parseFacebookPostDate('Excel 30 ngày', now), '');
  assert.equal(parseFacebookPostDate('31/02/2023', now), '');
});
