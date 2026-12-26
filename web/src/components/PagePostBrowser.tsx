'use client';

import { useEffect, useRef, useState } from 'react';
import type { SheetData } from 'write-excel-file/browser';
import { api } from '@/lib/api';
import { recordFacebookExtensionComment, sendFacebookCommentViaChrome } from '@/lib/facebook-extension-comment';
import type { FbComment, FbPost, ManagedChannel } from '@/lib/types';

type HistoryPost = {
  facebook_page_id?: string;
  target_type?: string;
  target_id?: string;
  facebook_post_id?: string;
  content?: string;
  post_url?: string;
  published_at?: string;
};

function defaultLinkForChannel(channel?: ManagedChannel) {
  if (!channel) return '';
  if (channel.link?.trim()) return channel.link.trim();
  const id = channel.target_id?.trim() || '';
  if (!id) return '';
  return /^\d+$/.test(id)
    ? `https://www.facebook.com/profile.php?id=${encodeURIComponent(id)}`
    : `https://www.facebook.com/${encodeURIComponent(id)}`;
}

function normalizeFacebookUrl(rawValue: string) {
  const raw = rawValue.trim();
  if (!raw) return '';
  const withProtocol = /^https?:\/\//i.test(raw)
    ? raw
    : (/(?:facebook\.com|fb\.watch)/i.test(raw) ? `https://${raw}` : `https://www.facebook.com/${raw.replace(/^\/+/, '')}`);
  try {
    const parsed = new URL(withProtocol);
    if (!/(?:^|\.)facebook\.com$|(?:^|\.)fb\.watch$/i.test(parsed.hostname)) return '';
    parsed.protocol = 'https:';
    return parsed.href;
  } catch {
    return '';
  }
}

function extractPostIdFromUrl(rawUrl: string) {
  const raw = String(rawUrl || '').trim();
  if (!raw) return '';
  return raw.match(/\/(?:posts|permalink|multi_permalinks)\/([a-z0-9_-]+)(?=[/?#]|$)/i)?.[1]
    || raw.match(/[?&](?:story_fbid|fbid|multi_permalinks|v)=([a-z0-9_-]+)(?=[&#]|$)/i)?.[1]
    || raw.match(/\/share\/[pvr]\/([a-z0-9_-]+)/i)?.[1]
    || raw.match(/\/(?:reel|videos)\/([a-z0-9_-]+)/i)?.[1]
    || '';
}

function isFacebookPostUrl(rawUrl: string) {
  if (!rawUrl) return false;
  if (/fb\.watch/i.test(rawUrl)) return true;
  return Boolean(extractPostIdFromUrl(rawUrl));
}

function inferPageTargetId(pageLink: string, fallbackId = '') {
  try {
    const url = new URL(pageLink);
    const path = url.pathname.replace(/\/+$/, '');
    if (path.toLowerCase() === '/profile.php') return url.searchParams.get('id')?.trim() || fallbackId;
    const pMatch = path.match(/^\/p\/([^/]+)/i);
    if (pMatch) return pMatch[1];
    const pagesMatch = path.match(/^\/pages\/(?:[^/]+\/)*(\d+)$/i);
    if (pagesMatch) return pagesMatch[1];
    const slug = path.split('/').filter(Boolean)[0] || '';
    if (slug && !/^(groups|watch|reel|share|pages|login|home\.php|permalink\.php|photo)$/i.test(slug)) return slug;
  } catch {}
  return fallbackId;
}

const vnDayFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });

function postDateKey(value?: string) {
  const raw = (value || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const timestamp = Date.parse(raw);
  return Number.isFinite(timestamp) ? vnDayFormat.format(timestamp) : '';
}

function formatPostDate(value?: string) {
  const raw = (value || '').trim();
  const dateOnly = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) return `${dateOnly[3]}/${dateOnly[2]}/${dateOnly[1]}`;
  const parsed = new Date(raw);
  return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString('vi-VN') : raw;
}

function flattenComments(items?: FbComment[]): FbComment[] {
  if (!Array.isArray(items) || !items.length) return [];
  const flat: FbComment[] = [];
  for (const item of items) {
    flat.push(item);
    if (item.comments?.data?.length) flat.push(...flattenComments(item.comments.data));
  }
  return flat;
}

function commentProfileUrl(comment: FbComment): string {
  const direct = (comment.from?.url || '').trim();
  if (direct) return direct;
  const uid = (comment.from?.id || '').trim();
  if (!uid) return '';
  return /^\d+$/.test(uid)
    ? `https://www.facebook.com/profile.php?id=${encodeURIComponent(uid)}`
    : `https://www.facebook.com/${encodeURIComponent(uid)}`;
}

function extractPhonesFromText(text?: string): string[] {
  const raw = String(text || '');
  if (!raw) return [];
  const matches = raw.match(/(?:\+?84|0)(?:[\s.\-_/]*\d){8,9}\b/g) || [];
  const cleaned = matches
    .map((item) => item.replace(/[^\d+]/g, '').replace(/^\+?84/, '0'))
    .filter((digits) => /^0\d{9,10}$/.test(digits));
  return [...new Set(cleaned)];
}

function parseKeywords(raw: string): string[] {
  return [...new Set(
    raw
      .split(/[\n,;]+/)
      .map((item) => item.trim())
      .filter(Boolean),
  )];
}

function normalizeForMatch(value: string) {
  return value.normalize('NFC').toLocaleLowerCase('vi');
}

function stripDiacritics(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

function commentMatchedKeywords(comment: FbComment, keywords: string[]): string[] {
  if (!keywords.length) return [];
  const rawText = `${comment.from?.name || ''} ${comment.message || ''}`;
  const lower = normalizeForMatch(rawText);
  const ascii = stripDiacritics(rawText);
  return keywords.filter((kw) => {
    const kwLower = normalizeForMatch(kw);
    const kwAscii = stripDiacritics(kw);
    return lower.includes(kwLower) || (kwAscii.length >= 2 && ascii.includes(kwAscii));
  });
}

export function PagePostBrowser({ channels, extensionVersion, onComments, readPublicPage, readPublicPost }: {
  channels: ManagedChannel[];
  extensionVersion?: string;
  onComments: (post: FbPost) => void;
  readPublicPage: (id: string, link?: string, postLimit?: number) => Promise<FbPost[]>;
  readPublicPost: (post: FbPost, options?: { deep?: boolean; anyTarget?: boolean }) => Promise<FbPost>;
}) {
  const options = channels.filter((channel) => channel.target_id || channel.link);
  const [selected, setSelected] = useState(() => options[0]?.target_id || '');
  const [pageLinkInput, setPageLinkInput] = useState(() => defaultLinkForChannel(options[0]));
  const [singlePostUrl, setSinglePostUrl] = useState('');
  const [postLimit, setPostLimit] = useState(10);
  const [query, setQuery] = useState('');
  const [commentKeywordsInput, setCommentKeywordsInput] = useState('');
  const [commentFilterMode, setCommentFilterMode] = useState<'all' | 'keyword' | 'phone'>('all');
  const [viewTab, setViewTab] = useState<'posts' | 'summary'>('posts');
  const [dedupeSummary, setDedupeSummary] = useState(true);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [commentComposerOpen, setCommentComposerOpen] = useState<Record<string, boolean>>({});
  const [commentDrafts, setCommentDrafts] = useState<Record<string, string>>({});
  const [commentBusyId, setCommentBusyId] = useState('');
  const [commentFeedback, setCommentFeedback] = useState<Record<string, string>>({});
  const [prefilledDrafts, setPrefilledDrafts] = useState<Record<string, string>>({});
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [revision, setRevision] = useState(0);
  const [mode, setMode] = useState<'public' | 'post' | 'managed'>('public');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [copyStatus, setCopyStatus] = useState('');
  const [postErrors, setPostErrors] = useState<Record<string, string>>({});
  const [readingPostId, setReadingPostId] = useState('');
  const [collapsedComments, setCollapsedComments] = useState<Record<string, boolean>>({});
  const [result, setResult] = useState<{ key: string; posts: FbPost[]; error?: string } | null>(null);
  const stopRef = useRef(false);
  const scanRunRef = useRef(0);

  const selectedChannel = options.find((channel) => channel.target_id === selected) || options[0];
  const managedPage = selectedChannel?.target_id || '';

  useEffect(() => {
    if (!pageLinkInput && selectedChannel) {
      setPageLinkInput(defaultLinkForChannel(selectedChannel));
    }
  }, [selectedChannel, pageLinkInput]);

  useEffect(() => {
    if (mode !== 'managed' || !managedPage) return;
    const controller = new AbortController();
    async function loadManaged() {
      setResult(null);
      setProgress('');
      try {
        const params = new URLSearchParams({ pages: managedPage, groups: '', limit: '50', debug: '1' });
        const response = await api(`/api/posts?${params}`, { signal: controller.signal, timeoutMs: 120000 });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.error || 'Không tải được bài của Page.');
        if (!controller.signal.aborted) {
          setResult({ key: managedPage, posts: data.posts.filter((post: FbPost) => post._page_id === managedPage) });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof Error ? error.message : 'Không tải được bài.';
        try {
          const response = await api('/api/facebook-posts', { signal: controller.signal });
          const history = await response.json();
          if (!response.ok || !history.ok) throw new Error();
          const posts: FbPost[] = (history.posts as HistoryPost[]).flatMap((row) => {
            const pageId = row.facebook_page_id || (row.target_type === 'page' ? row.target_id : '');
            if (pageId !== managedPage || !row.facebook_post_id) return [];
            return [{
              id: row.facebook_post_id,
              _page_id: managedPage,
              message: row.content,
              created_time: row.published_at,
              permalink_url: row.post_url,
            }];
          });
          if (!controller.signal.aborted) {
            setResult({
              key: managedPage,
              posts,
              error: posts.length
                ? `Chưa tải được bài mới. Đang hiển thị ${posts.length} bài trong lịch sử Page. ${message}`
                : `Lịch sử hiện có chưa có bài của Page này. ${message}`,
            });
          }
        } catch {
          if (!controller.signal.aborted) setResult({ key: managedPage, posts: [], error: message });
        }
      }
    }
    void loadManaged();
    return () => controller.abort();
  }, [mode, managedPage, revision]);

  async function scanSinglePostUrl(rawUrlInput: string) {
    const normalizedUrl = normalizeFacebookUrl(rawUrlInput);
    if (!normalizedUrl || !isFacebookPostUrl(normalizedUrl)) {
      setResult({
        key: 'post',
        posts: [],
        error: 'Hãy dán link bài viết Facebook hợp lệ (ví dụ: https://www.facebook.com/.../posts/..., permalink.php?story_fbid=..., /groups/.../posts/..., /photo/?fbid=..., /reel/... hoặc /share/p/...).',
      });
      return;
    }
    const runId = ++scanRunRef.current;
    stopRef.current = false;
    setBusy(true);
    setCopyStatus('');
    setPostErrors({});
    setProgress('Đang mở bài viết trên Chrome, chuyển sang Tất cả bình luận và đọc hết phản hồi…');
    setResult({ key: normalizedUrl, posts: [] });
    try {
      const seedPost: FbPost = {
        id: extractPostIdFromUrl(normalizedUrl) || `post_${Date.now()}`,
        permalink_url: normalizedUrl,
      };
      const enriched = await readPublicPost(seedPost, { deep: true, anyTarget: true });
      if (runId !== scanRunRef.current) return;
      const cmtCount = flattenComments(enriched.comments?.data).length;
      setResult({ key: normalizedUrl, posts: [enriched] });
      setProgress(`Hoàn tất: đã đọc bài viết và ${cmtCount} bình luận.`);
    } catch (error) {
      if (runId !== scanRunRef.current) return;
      setProgress('');
      setResult({
        key: normalizedUrl,
        posts: [],
        error: error instanceof Error ? error.message : 'Không đọc được bài viết từ link đã dán.',
      });
    } finally {
      if (runId === scanRunRef.current) {
        setBusy(false);
        setReadingPostId('');
      }
    }
  }

  async function scanPublicPageFull() {
    const rawLink = pageLinkInput || defaultLinkForChannel(selectedChannel);
    const normalizedLink = normalizeFacebookUrl(rawLink);
    if (!normalizedLink) {
      setResult({ key: 'public', posts: [], error: 'Hãy nhập link Page Facebook hợp lệ (ví dụ: https://www.facebook.com/vietnhatco.com.vn).' });
      return;
    }
    if (isFacebookPostUrl(normalizedLink)) {
      setSinglePostUrl(normalizedLink);
      await scanSinglePostUrl(normalizedLink);
      return;
    }
    const matchedChannel = options.find((channel) => defaultLinkForChannel(channel).toLowerCase() === normalizedLink.toLowerCase());
    const targetId = matchedChannel?.target_id || inferPageTargetId(normalizedLink, selectedChannel?.target_id || '');
    const runId = ++scanRunRef.current;
    stopRef.current = false;
    setBusy(true);
    setCopyStatus('');
    setPostErrors({});
    setProgress('Đang mở link Page và đọc danh sách bài viết…');
    setResult({ key: normalizedLink, posts: [] });
    try {
      const scannedPosts = await readPublicPage(targetId, normalizedLink, postLimit);
      if (runId !== scanRunRef.current) return;
      let currentPosts = scannedPosts;
      setResult({ key: normalizedLink, posts: currentPosts });

      const targets = currentPosts.filter((post) => {
        if (!post.permalink_url) return false;
        if (!from && !to) return true;
        const day = postDateKey(post.created_time);
        if (!day) return true;
        return (!from || day >= from) && (!to || day <= to);
      });

      let doneCount = 0;
      for (const post of targets) {
        if (stopRef.current || runId !== scanRunRef.current) break;
        const totalCommentsSoFar = currentPosts.reduce((sum, item) => sum + flattenComments(item.comments?.data).length, 0);
        setReadingPostId(post.id);
        setProgress(`Đã quét ${currentPosts.length} bài. Đang đọc nội dung đầy đủ & bình luận bài ${doneCount + 1}/${targets.length} (đã thu ${totalCommentsSoFar} bình luận)…`);
        try {
          const enriched = await readPublicPost(post);
          if (runId !== scanRunRef.current) return;
          currentPosts = currentPosts.map((item) => (item.id === post.id ? enriched : item));
          setResult({ key: normalizedLink, posts: currentPosts });
        } catch (error) {
          if (runId !== scanRunRef.current) return;
          const errMsg = error instanceof Error ? error.message : 'Chưa đọc được chi tiết bài này.';
          setPostErrors((prev) => ({ ...prev, [post.id]: errMsg }));
        }
        doneCount += 1;
      }

      if (runId !== scanRunRef.current) return;
      const finalComments = currentPosts.reduce((sum, item) => sum + flattenComments(item.comments?.data).length, 0);
      setProgress(
        stopRef.current
          ? `Đã dừng ở bài ${doneCount}/${targets.length}. Hiện có ${currentPosts.length} bài và ${finalComments} bình luận.`
          : `Hoàn tất: đã đọc ${currentPosts.length} bài và ${finalComments} bình luận.`,
      );
    } catch (error) {
      if (runId !== scanRunRef.current) return;
      setProgress('');
      setResult({
        key: normalizedLink,
        posts: [],
        error: error instanceof Error ? error.message : 'Không đọc được Page từ link đã nhập.',
      });
    } finally {
      if (runId === scanRunRef.current) {
        setBusy(false);
        setReadingPostId('');
      }
    }
  }

  async function sendPostCommentViaChrome(post: FbPost, commentMode: 'prefill' | 'auto_submit') {
    const message = (commentDrafts[post.id] || '').trim();
    if (!message || !post.permalink_url) return;
    setCommentBusyId(post.id);
    setCommentFeedback((prev) => ({
      ...prev,
      [post.id]: commentMode === 'prefill'
        ? '⏳ Đang mở bài trên Chrome & điền sẵn bình luận…'
        : '⏳ Đang mở Chrome & tự gửi bình luận…',
    }));
    try {
      const ext = await sendFacebookCommentViaChrome({
        postUrl: post.permalink_url,
        message,
        mode: commentMode,
      });
      if (!ext.ok) {
        setCommentFeedback((prev) => ({ ...prev, [post.id]: `❌ ${ext.error || 'Chưa gửi được bình luận qua Chrome'}` }));
      } else if (commentMode === 'prefill') {
        setPrefilledDrafts((prev) => ({ ...prev, [post.id]: message }));
        setCommentFeedback((prev) => ({ ...prev, [post.id]: '✅ Đã điền sẵn trên tab Facebook — kiểm tra rồi bấm Enter để gửi!' }));
      } else {
        await recordFacebookExtensionComment({
          postId: post.id,
          groupId: post._page_id || post._group_id || '',
          postUrl: post.permalink_url,
          message,
          customerName: post.from?.name || '',
          postMessage: post.message || post.title || '',
          status: 'success',
        });
        setCommentDrafts((prev) => ({ ...prev, [post.id]: '' }));
        setPrefilledDrafts((prev) => {
          const next = { ...prev };
          delete next[post.id];
          return next;
        });
        setCommentFeedback((prev) => ({ ...prev, [post.id]: '✅ Đã tự gửi bình luận qua Chrome & lưu lịch sử!' }));
      }
    } catch {
      setCommentFeedback((prev) => ({ ...prev, [post.id]: '❌ Lỗi kết nối Extension Chrome' }));
    } finally {
      setCommentBusyId('');
    }
  }

  async function savePrefilledPostComment(post: FbPost) {
    const message = (prefilledDrafts[post.id] || commentDrafts[post.id] || '').trim();
    if (!message) return;
    setCommentBusyId(post.id);
    try {
      await recordFacebookExtensionComment({
        postId: post.id,
        groupId: post._page_id || post._group_id || '',
        postUrl: post.permalink_url || '',
        message,
        customerName: post.from?.name || '',
        postMessage: post.message || post.title || '',
        status: 'success',
      });
      setCommentDrafts((prev) => ({ ...prev, [post.id]: '' }));
      setPrefilledDrafts((prev) => {
        const next = { ...prev };
        delete next[post.id];
        return next;
      });
      setCommentFeedback((prev) => ({ ...prev, [post.id]: '✅ Đã lưu lịch sử bình luận!' }));
    } catch {
      setCommentFeedback((prev) => ({ ...prev, [post.id]: '❌ Chưa lưu được lịch sử' }));
    } finally {
      setCommentBusyId('');
    }
  }

  async function refreshSinglePost(post: FbPost) {
    if (busy || !post.permalink_url) return;
    setReadingPostId(post.id);
    setPostErrors((prev) => {
      const next = { ...prev };
      delete next[post.id];
      return next;
    });
    try {
      const enriched = await readPublicPost(post, { deep: true, anyTarget: mode === 'post' || !post._page_id });
      setResult((prev) => prev
        ? { ...prev, posts: prev.posts.map((item) => (item.id === post.id ? enriched : item)) }
        : prev);
    } catch (error) {
      const errMsg = error instanceof Error ? error.message : 'Chưa đọc được chi tiết bài viết.';
      setPostErrors((prev) => ({ ...prev, [post.id]: errMsg }));
    } finally {
      setReadingPostId('');
    }
  }

  if (mode === 'managed' && !managedPage) {
    return (
      <section className="md-toolbar-card" aria-label="Bài viết Page">
        <div className="md-toolbar-row">
          <select className="md-select" aria-label="Cách đọc Page" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="public">Page công khai · Chrome</option>
            <option value="post">Link bài viết bất kỳ · Chrome</option>
            <option value="managed">Page quản trị · API</option>
          </select>
        </div>
        <p>Chưa có Page được phân công trong Quản lý kênh. Chuyển sang <strong>Page công khai · Chrome</strong> hoặc <strong>Link bài viết bất kỳ · Chrome</strong> để dán link trực tiếp.</p>
      </section>
    );
  }

  const keywords = parseKeywords(commentKeywordsInput);
  const needle = normalizeForMatch(query.trim());
  const allPosts = result?.posts || [];

  const getFilteredCommentsForPost = (post: FbPost) => {
    const rawComments = flattenComments(post.comments?.data);
    return rawComments
      .map((comment) => {
        const matchedKeywords = commentMatchedKeywords(comment, keywords);
        const phones = extractPhonesFromText(comment.message);
        return { comment, matchedKeywords, phones };
      })
      .filter(({ comment, matchedKeywords, phones }) => {
        if (commentFilterMode === 'phone' && !phones.length) return false;
        if (commentFilterMode === 'keyword' && keywords.length && !matchedKeywords.length) return false;
        if (commentFilterMode === 'all' && keywords.length && !matchedKeywords.length) return false;
        if (needle) {
          const text = normalizeForMatch(`${comment.from?.name || ''} ${comment.message || ''} ${phones.join(' ')}`);
          const postText = normalizeForMatch([post.title, post.message, post.story, post.id, post.permalink_url].filter(Boolean).join(' '));
          if (!text.includes(needle) && !postText.includes(needle)) return false;
        }
        return true;
      });
  };

  const rows = allPosts.filter((post) => {
    if (mode !== 'post' && (from || to)) {
      const day = postDateKey(post.created_time);
      if (!day) return false;
      if ((from && day < from) || (to && day > to)) return false;
    }
    if (!needle) return true;
    const commentText = flattenComments(post.comments?.data)
      .map((c) => `${c.from?.name || ''} ${c.message || ''}`)
      .join(' ');
    const haystack = normalizeForMatch([post.title, post.message, post.story, post.id, post.permalink_url, post.from?.name, commentText]
      .filter(Boolean)
      .join(' '));
    return haystack.includes(needle);
  });

  const allLoadedComments = rows.flatMap((post) => flattenComments(post.comments?.data));
  const totalKeywordMatched = keywords.length
    ? allLoadedComments.filter((c) => commentMatchedKeywords(c, keywords).length > 0).length
    : allLoadedComments.length;
  const totalWithPhone = allLoadedComments.filter((c) => extractPhonesFromText(c.message).length > 0).length;
  const filteredCommentEntries = rows.flatMap((post) =>
    getFilteredCommentsForPost(post).map((entry) => ({
      post,
      ...entry,
      uuid: (entry.comment.from?.id || '').trim(),
      profileUrl: commentProfileUrl(entry.comment),
      phoneText: entry.phones.join(', '),
    })),
  );

  const summaryRows = dedupeSummary
    ? [...new Map(
        filteredCommentEntries.map((item) => [
          `${item.uuid || item.comment.from?.name || ''}|${normalizeForMatch(item.comment.message || '').trim()}`,
          item,
        ]),
      ).values()]
    : filteredCommentEntries;

  async function copyFilteredComments() {
    if (!summaryRows.length) return;
    const header = ['UUID', 'Link Facebook', 'Nội dung CMT', 'SĐT'].join('\t');
    const lines = summaryRows.map(({ uuid, profileUrl, comment, phoneText }) => [
      uuid,
      profileUrl,
      String(comment.message || '').replace(/\s+/g, ' ').trim(),
      phoneText,
    ].join('\t'));
    try {
      await navigator.clipboard.writeText([header, ...lines].join('\n'));
      setCopyStatus(`Đã sao chép ${summaryRows.length} dòng Tổng hợp CMT (UUID | Link Facebook | Nội dung CMT | SĐT) — dán thẳng vào Excel/Google Sheets.`);
    } catch {
      setCopyStatus('Không thể ghi vào clipboard của trình duyệt.');
    }
  }

  async function exportSummaryExcel() {
    if (!summaryRows.length || exportingExcel) return;
    setExportingExcel(true);
    try {
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      const headerCell = (value: string) => ({
        value,
        type: String,
        fontWeight: 'bold' as const,
        textColor: '#FFFFFF',
        backgroundColor: '#1D4ED8',
        align: 'center' as const,
        alignVertical: 'center' as const,
        height: 28,
        borderColor: '#B8C5D9',
        borderStyle: 'thin' as const,
      });
      const dataCell = (value: string, wrap = false) => ({
        value,
        type: String,
        wrap,
        alignVertical: 'top' as const,
        borderColor: '#D8E1EE',
        borderStyle: 'thin' as const,
      });
      const sheetData: SheetData = [
        [
          headerCell('UUID'),
          headerCell('Link Facebook'),
          headerCell('Nội dung CMT'),
          headerCell('SĐT'),
        ],
        ...summaryRows.map(({ uuid, profileUrl, comment, phoneText }) => [
          dataCell(uuid),
          dataCell(profileUrl),
          dataCell(String(comment.message || '').trim(), true),
          dataCell(phoneText),
        ]),
      ];
      const today = vnDayFormat.format(new Date());
      await writeXlsxFile(
        [
          {
            sheet: 'TongHopCMT',
            data: sheetData,
            columns: [
              { width: 24 },
              { width: 42 },
              { width: 58 },
              { width: 18 },
            ],
            stickyRowsCount: 1,
          },
        ],
        {
          fontFamily: 'Arial',
          fontSize: 11,
        },
      ).toFile(`tong-hop-cmt-${today}.xlsx`);
      setCopyStatus(`Đã xuất file Excel tong-hop-cmt-${today}.xlsx (${summaryRows.length} bình luận).`);
    } catch (error) {
      setCopyStatus(error instanceof Error ? `Lỗi xuất Excel: ${error.message}` : 'Không thể xuất file Excel.');
    } finally {
      setExportingExcel(false);
    }
  }

  return (
    <section className="md-toolbar-card" aria-label="Bài viết Page và bình luận">
      <div className="md-toolbar-row">
        <select
          className="md-select"
          aria-label="Cách đọc Facebook"
          value={mode}
          onChange={(e) => {
            stopRef.current = true;
            setBusy(false);
            setProgress('');
            setCopyStatus('');
            setResult(null);
            setMode(e.target.value as typeof mode);
          }}
        >
          <option value="public">Page công khai · Chrome</option>
          <option value="post">Link bài viết bất kỳ · Chrome</option>
          <option value="managed">Page quản trị · API</option>
        </select>

        {mode !== 'post' && options.length > 0 && (
          <select
            className="md-select"
            aria-label="Chọn Page"
            value={selected}
            onChange={(event) => {
              const nextId = event.target.value;
              setSelected(nextId);
              const found = options.find((channel) => channel.target_id === nextId);
              if (found) setPageLinkInput(defaultLinkForChannel(found));
            }}
          >
            {options.map((channel) => (
              <option key={channel.target_id} value={channel.target_id}>
                {channel.channel_name || channel.target_id}
              </option>
            ))}
          </select>
        )}

        {mode === 'public' && (
          <>
            <input
              className="md-select"
              style={{ minWidth: 280, flex: '1 1 280px' }}
              aria-label="Link Page Facebook"
              placeholder="Dán link Page hoặc link bài viết Facebook (https://www.facebook.com/...)"
              value={pageLinkInput}
              onChange={(event) => setPageLinkInput(event.target.value)}
            />
            <select
              className="md-select"
              aria-label="Số bài cần đọc"
              value={String(postLimit)}
              onChange={(event) => setPostLimit(Number(event.target.value) || 0)}
            >
              <option value="0">Tất cả bài</option>
              <option value="10">10 bài mới nhất</option>
              <option value="20">20 bài mới nhất</option>
              <option value="50">50 bài mới nhất</option>
            </select>
          </>
        )}

        {mode === 'post' && (
          <>
            <input
              className="md-select"
              style={{ minWidth: 320, flex: '1 1 360px' }}
              aria-label="Link bài viết Facebook bất kỳ"
              placeholder="Dán link bài viết Facebook bất kỳ (Page, Group, ảnh, video, reel, share…)"
              value={singlePostUrl}
              onChange={(event) => setSinglePostUrl(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !busy) void scanSinglePostUrl(singlePostUrl);
              }}
            />
            <button type="button" className="md-tool-btn" disabled={busy} onClick={() => void scanSinglePostUrl(singlePostUrl)}>
              {busy ? 'Đang đọc bài & bình luận…' : 'Đọc bài & toàn bộ bình luận'}
            </button>
          </>
        )}
      </div>

      <div className="md-toolbar-row" style={{ marginTop: 8 }}>
        <input
          className="md-select"
          style={{ minWidth: 200, flex: '1 1 200px' }}
          aria-label="Tìm trong bài viết và bình luận"
          placeholder="Tìm trong nội dung bài, tên/nội dung bình luận, ID hoặc link…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {mode !== 'post' && (
          <>
            <label>
              Từ ngày <input className="md-select" type="date" max={to || undefined} value={from} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              Đến ngày <input className="md-select" type="date" min={from || undefined} value={to} onChange={(e) => setTo(e.target.value)} />
            </label>
            {(from || to) && (
              <button type="button" className="md-ghost-btn" onClick={() => { setFrom(''); setTo(''); }}>
                Xóa lọc ngày
              </button>
            )}
          </>
        )}
        {mode === 'public' && (
          <>
            <button type="button" className="md-tool-btn" disabled={busy} onClick={() => void scanPublicPageFull()}>
              {busy ? 'Đang đọc Page…' : 'Đọc toàn bộ nội dung & bình luận'}
            </button>
            {busy && (
              <button type="button" className="md-ghost-btn" onClick={() => { stopRef.current = true; setProgress('Đang dừng sau bài hiện tại…'); }}>
                Dừng đọc
              </button>
            )}
          </>
        )}
        {mode === 'managed' && (
          <button type="button" className="md-tool-btn" onClick={() => setRevision((value) => value + 1)}>
            Tải lại bài Page
          </button>
        )}
      </div>

      {mode !== 'managed' && (
        <div className="md-toolbar-row" style={{ marginTop: 8 }}>
          <input
            className="md-select"
            style={{ minWidth: 260, flex: '1 1 280px' }}
            aria-label="Từ khóa lọc bình luận"
            placeholder="Lọc bình luận theo từ khóa (cách nhau dấu phẩy, vd: giá, ib, tư vấn, mua, địa chỉ)"
            value={commentKeywordsInput}
            onChange={(event) => {
              setCommentKeywordsInput(event.target.value);
              if (event.target.value.trim() && commentFilterMode === 'all') setCommentFilterMode('keyword');
              if (!event.target.value.trim() && commentFilterMode === 'keyword') setCommentFilterMode('all');
            }}
          />
          <button
            type="button"
            className={commentFilterMode === 'all' && !keywords.length ? 'md-tool-btn' : 'md-ghost-btn'}
            onClick={() => { setCommentFilterMode('all'); setCommentKeywordsInput(''); }}
          >
            Tất cả cmt ({allLoadedComments.length})
          </button>
          <button
            type="button"
            className={commentFilterMode === 'keyword' || (commentFilterMode === 'all' && keywords.length > 0) ? 'md-tool-btn' : 'md-ghost-btn'}
            disabled={!keywords.length}
            onClick={() => setCommentFilterMode('keyword')}
          >
            Khớp từ khóa ({totalKeywordMatched})
          </button>
          <button
            type="button"
            className={commentFilterMode === 'phone' ? 'md-tool-btn' : 'md-ghost-btn'}
            onClick={() => setCommentFilterMode(commentFilterMode === 'phone' ? 'all' : 'phone')}
          >
            Có SĐT ({totalWithPhone})
          </button>
          {summaryRows.length > 0 && (
            <>
              <button
                type="button"
                className={viewTab === 'summary' ? 'md-tool-btn' : 'md-ghost-btn'}
                onClick={() => setViewTab(viewTab === 'summary' ? 'posts' : 'summary')}
              >
                {viewTab === 'summary' ? 'Quay lại xem theo bài' : `Tổng hợp CMT (${summaryRows.length})`}
              </button>
              <button type="button" className="md-ghost-btn" onClick={() => void copyFilteredComments()}>
                Sao chép bảng ({summaryRows.length})
              </button>
              <button type="button" className="md-tool-btn" disabled={exportingExcel} onClick={() => void exportSummaryExcel()}>
                {exportingExcel ? 'Đang xuất Excel…' : 'Xuất Excel (.xlsx)'}
              </button>
            </>
          )}
        </div>
      )}

      {mode !== 'managed' && (
        <p style={{ marginTop: 8, fontSize: 12, opacity: 0.8 }}>
          Tiện ích Chrome: {extensionVersion ? `v${extensionVersion}` : 'chưa kết nối'} ·{' '}
          <a href="/api/extension/download" download>Tải bản 0.1.99</a>
        </p>
      )}
      {progress && <p role="status" style={{ marginTop: 10, fontWeight: 500 }}>{progress}</p>}
      {copyStatus && <p role="status" style={{ marginTop: 6, fontSize: 13 }}>{copyStatus}</p>}
      {result?.error && (
        <div role="status" style={{ marginTop: 8 }}>
          <p>{result.error}</p>
          {mode === 'managed' && (
            <button
              type="button"
              className="md-tool-btn"
              style={{ marginTop: 6 }}
              onClick={() => {
                setMode('public');
                setResult(null);
                if (selectedChannel) setPageLinkInput(defaultLinkForChannel(selectedChannel));
              }}
            >
              Chuyển sang Page công khai · Chrome (đọc qua link Page)
            </button>
          )}
        </div>
      )}
      {allPosts.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
          <p style={{ margin: 0, opacity: 0.8, fontSize: 13 }}>
            Hiển thị {rows.length}/{allPosts.length} bài · Đang lọc {summaryRows.length}/{allLoadedComments.length} bình luận
          </p>
          {mode !== 'managed' && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <button
                type="button"
                className={viewTab === 'posts' ? 'md-tool-btn' : 'md-ghost-btn'}
                onClick={() => setViewTab('posts')}
              >
                Theo bài viết ({rows.length})
              </button>
              <button
                type="button"
                className={viewTab === 'summary' ? 'md-tool-btn' : 'md-ghost-btn'}
                onClick={() => setViewTab('summary')}
              >
                Bảng Tổng hợp CMT ({summaryRows.length})
              </button>
            </div>
          )}
        </div>
      )}

      {mode !== 'managed' && viewTab === 'summary' && allPosts.length > 0 ? (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={dedupeSummary}
                onChange={(e) => setDedupeSummary(e.target.checked)}
              />
              Gộp trùng bình luận giống nhau cùng người
            </label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button type="button" className="md-ghost-btn" disabled={!summaryRows.length} onClick={() => void copyFilteredComments()}>
                Sao chép 4 cột ({summaryRows.length})
              </button>
              <button type="button" className="md-tool-btn" disabled={!summaryRows.length || exportingExcel} onClick={() => void exportSummaryExcel()}>
                {exportingExcel ? 'Đang xuất Excel…' : 'Xuất Excel (.xlsx)'}
              </button>
            </div>
          </div>

          {summaryRows.length > 0 ? (
            <div style={{ overflowX: 'auto', border: '1px solid rgba(148, 163, 184, 0.3)', borderRadius: 10 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                <thead>
                  <tr style={{ background: 'rgba(37, 99, 235, 0.08)', textAlign: 'left' }}>
                    <th style={{ padding: '8px 10px', borderBottom: '1px solid rgba(148, 163, 184, 0.3)', width: 44 }}>#</th>
                    <th style={{ padding: '8px 10px', borderBottom: '1px solid rgba(148, 163, 184, 0.3)', minWidth: 150 }}>UUID</th>
                    <th style={{ padding: '8px 10px', borderBottom: '1px solid rgba(148, 163, 184, 0.3)', minWidth: 230 }}>Link Facebook</th>
                    <th style={{ padding: '8px 10px', borderBottom: '1px solid rgba(148, 163, 184, 0.3)', minWidth: 280 }}>Nội dung CMT</th>
                    <th style={{ padding: '8px 10px', borderBottom: '1px solid rgba(148, 163, 184, 0.3)', minWidth: 130 }}>SĐT</th>
                  </tr>
                </thead>
                <tbody>
                  {summaryRows.map(({ post, comment, uuid, profileUrl, phones, matchedKeywords }, idx) => (
                    <tr
                      key={`${post.id}_${comment.id || idx}_${idx}`}
                      style={{ borderBottom: '1px solid rgba(148, 163, 184, 0.2)', verticalAlign: 'top' }}
                    >
                      <td style={{ padding: '8px 10px', opacity: 0.7 }}>{idx + 1}</td>
                      <td style={{ padding: '8px 10px', fontFamily: 'monospace', fontSize: 12, wordBreak: 'break-all' }}>
                        {uuid || <span style={{ opacity: 0.45 }}>—</span>}
                      </td>
                      <td style={{ padding: '8px 10px', wordBreak: 'break-all' }}>
                        {profileUrl ? (
                          <a href={profileUrl} target="_blank" rel="noreferrer" style={{ fontWeight: 500 }}>
                            {profileUrl}
                          </a>
                        ) : (
                          <span style={{ opacity: 0.45 }}>—</span>
                        )}
                        {comment.from?.name && (
                          <div style={{ fontSize: 12, opacity: 0.75, marginTop: 2 }}>{comment.from.name}</div>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'pre-wrap' }}>
                        <div>{comment.message || ''}</div>
                        {matchedKeywords.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                            {matchedKeywords.map((kw) => (
                              <span
                                key={kw}
                                style={{
                                  fontSize: 11,
                                  padding: '1px 6px',
                                  borderRadius: 999,
                                  background: 'rgba(37, 99, 235, 0.14)',
                                  color: '#1d4ed8',
                                }}
                              >
                                {kw}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '8px 10px', whiteSpace: 'nowrap' }}>
                        {phones.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {phones.map((phone) => (
                              <span
                                key={phone}
                                style={{
                                  display: 'inline-block',
                                  padding: '2px 7px',
                                  borderRadius: 999,
                                  background: 'rgba(22, 163, 74, 0.15)',
                                  color: '#15803d',
                                  fontWeight: 600,
                                  fontFamily: 'monospace',
                                }}
                              >
                                {phone}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span style={{ opacity: 0.4 }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p style={{ opacity: 0.75 }}>Chưa có bình luận nào khớp bộ lọc để tổng hợp.</p>
          )}
        </div>
      ) : mode === 'managed' && !result ? (
        <p role="status">Đang tải bài Page…</p>
      ) : rows.length ? (
        rows.map((post) => {
          const allPostComments = flattenComments(post.comments?.data);
          const filteredEntries = getFilteredCommentsForPost(post);
          const commentSummaryCount = Math.max(post.comments?.summary?.total_count || 0, allPostComments.length);
          const reactionCount = post.reactions?.summary?.total_count || 0;
          const shareCount = post.shares?.count || 0;
          const isReadingThis = readingPostId === post.id;
          const isCollapsed = Boolean(collapsedComments[post.id]);
          const postBody = (post.message || post.title || post.story || '').trim();

          return (
            <article className="stored-comment" key={post.id} style={{ marginTop: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  {post.from?.name && <strong style={{ fontSize: 13 }}>{post.from.name}</strong>}
                  {post.from?.name && !post.id.startsWith('dom_') && <small>·</small>}
                  {!post.id.startsWith('dom_') && <small>ID bài viết: {post.id}</small>}
                  {!post.id.startsWith('dom_') && post.created_time && <small>·</small>}
                  {post.created_time && <small>{formatPostDate(post.created_time)}</small>}
                  {post.permalink_url && (
                    <>
                      <small>·</small>
                      <a href={post.permalink_url} target="_blank" rel="noreferrer" style={{ fontSize: 12 }}>
                        Mở trên Facebook
                      </a>
                    </>
                  )}
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <small>
                    {reactionCount} cảm xúc · {commentSummaryCount} bình luận · {shareCount} chia sẻ
                  </small>
                  {mode !== 'managed' && post.permalink_url && (
                    <>
                      <button
                        type="button"
                        className="md-ghost-btn"
                        disabled={busy || isReadingThis}
                        onClick={() => void refreshSinglePost(post)}
                      >
                        {isReadingThis ? 'Đang đọc bài & cmt…' : 'Đọc lại bài & cmt'}
                      </button>
                      <button
                        type="button"
                        className="md-ghost-btn"
                        onClick={() => setCommentComposerOpen((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
                      >
                        {commentComposerOpen[post.id] ? 'Đóng bình luận' : '✏️ Bình luận Chrome'}
                      </button>
                    </>
                  )}
                  {mode === 'managed' && (
                    <button type="button" className="md-ghost-btn" onClick={() => onComments(post)}>
                      Xem và lọc bình luận
                    </button>
                  )}
                </div>
              </div>

              <p className="stored-comment-message" style={{ whiteSpace: 'pre-wrap', marginTop: 8 }}>
                {postBody || '[Bài không có nội dung chữ]'}
              </p>

              {postErrors[post.id] && (
                <p role="status" style={{ fontSize: 12, marginTop: 6, color: '#b45309' }}>
                  Chưa đọc đủ chi tiết bài này: {postErrors[post.id]}
                </p>
              )}

              {mode !== 'managed' && commentComposerOpen[post.id] && post.permalink_url && (
                <div style={{ marginTop: 10, padding: 10, borderRadius: 8, background: 'rgba(37, 99, 235, 0.06)', border: '1px solid rgba(37, 99, 235, 0.2)' }}>
                  <textarea
                    rows={2}
                    style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid #cbd5e1', fontFamily: 'inherit', fontSize: 13 }}
                    placeholder="Nhập nội dung bình luận gửi qua Chrome (không dùng cookie máy chủ)…"
                    value={commentDrafts[post.id] || ''}
                    onChange={(e) => setCommentDrafts((prev) => ({ ...prev, [post.id]: e.target.value }))}
                  />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 8 }}>
                    <button
                      type="button"
                      className="md-tool-btn"
                      disabled={commentBusyId === post.id || !(commentDrafts[post.id] || '').trim()}
                      onClick={() => void sendPostCommentViaChrome(post, 'prefill')}
                    >
                      🟢 Mở & điền sẵn (gửi tay)
                    </button>
                    <button
                      type="button"
                      className="md-ghost-btn"
                      disabled={commentBusyId === post.id || !(commentDrafts[post.id] || '').trim()}
                      onClick={() => void sendPostCommentViaChrome(post, 'auto_submit')}
                    >
                      🔵 Tự điền & tự gửi Chrome
                    </button>
                    {prefilledDrafts[post.id] && (
                      <button
                        type="button"
                        className="md-ghost-btn"
                        disabled={commentBusyId === post.id}
                        onClick={() => void savePrefilledPostComment(post)}
                      >
                        ✅ Đã bấm Enter · Lưu lịch sử
                      </button>
                    )}
                    {commentFeedback[post.id] && (
                      <span style={{ fontSize: 12 }}>{commentFeedback[post.id]}</span>
                    )}
                  </div>
                </div>
              )}

              {mode !== 'managed' && (
                <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(148, 163, 184, 0.25)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <strong style={{ fontSize: 13 }}>
                      Bình luận ({filteredEntries.length}
                      {filteredEntries.length !== allPostComments.length ? ` lọc / ${allPostComments.length} đã đọc` : ''}
                      {commentSummaryCount > allPostComments.length ? ` · tổng ${commentSummaryCount}` : ''})
                    </strong>
                    {filteredEntries.length > 0 && (
                      <button
                        type="button"
                        className="md-ghost-btn"
                        onClick={() => setCollapsedComments((prev) => ({ ...prev, [post.id]: !prev[post.id] }))}
                      >
                        {isCollapsed ? 'Hiện bình luận' : 'Thu gọn bình luận'}
                      </button>
                    )}
                  </div>
                  {!isCollapsed && (
                    filteredEntries.length > 0 ? (
                      <div style={{ display: 'grid', gap: 8, marginTop: 8 }}>
                        {filteredEntries.map(({ comment, matchedKeywords, phones }, idx) => (
                          <div
                            key={comment.id || `${post.id}_cmt_${idx}`}
                            style={{
                              padding: '8px 10px',
                              borderRadius: 8,
                              background: matchedKeywords.length || phones.length
                                ? 'rgba(37, 99, 235, 0.08)'
                                : 'rgba(148, 163, 184, 0.1)',
                              border: matchedKeywords.length || phones.length
                                ? '1px solid rgba(37, 99, 235, 0.25)'
                                : '1px solid transparent',
                            }}
                          >
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 12 }}>
                              {commentProfileUrl(comment) ? (
                                <a
                                  href={commentProfileUrl(comment)}
                                  target="_blank"
                                  rel="noreferrer"
                                  style={{ fontWeight: 600 }}
                                >
                                  {comment.from?.name || 'Ẩn danh'}
                                </a>
                              ) : (
                                <strong>{comment.from?.name || 'Ẩn danh'}</strong>
                              )}
                              {comment.from?.id && (
                                <small style={{ fontFamily: 'monospace', opacity: 0.7 }}>UID: {comment.from.id}</small>
                              )}
                              {comment.created_time && (
                                <small style={{ opacity: 0.75 }}>{formatPostDate(comment.created_time)}</small>
                              )}
                              {phones.map((phone) => (
                                <span
                                  key={phone}
                                  style={{
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: 'rgba(22, 163, 74, 0.15)',
                                    color: '#15803d',
                                    fontWeight: 600,
                                  }}
                                >
                                  SĐT: {phone}
                                </span>
                              ))}
                              {matchedKeywords.map((kw) => (
                                <span
                                  key={kw}
                                  style={{
                                    padding: '1px 6px',
                                    borderRadius: 999,
                                    background: 'rgba(37, 99, 235, 0.15)',
                                    color: '#1d4ed8',
                                    fontWeight: 500,
                                  }}
                                >
                                  {kw}
                                </span>
                              ))}
                            </div>
                            <p style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap', fontSize: 13 }}>
                              {comment.message || ''}
                            </p>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p style={{ fontSize: 12, opacity: 0.7, marginTop: 6 }}>
                        {isReadingThis
                          ? 'Đang tải bình luận của bài này…'
                          : allPostComments.length > 0
                            ? 'Không có bình luận nào khớp bộ lọc hiện tại.'
                            : 'Chưa có bình luận hiển thị.'}
                      </p>
                    )
                  )}
                </div>
              )}
            </article>
          );
        })
      ) : result && !busy && !(result.error && !result.posts.length) ? (
        <p>
          {from && to && from > to
            ? 'Ngày bắt đầu phải bằng hoặc trước ngày kết thúc.'
            : from || to
              ? 'Không có bài có ngày đăng xác định trong khoảng đã chọn.'
              : query.trim()
                ? 'Không có bài hoặc bình luận khớp nội dung tìm kiếm.'
                : 'Chưa có bài viết để hiển thị.'}
        </p>
      ) : null}
    </section>
  );
}
