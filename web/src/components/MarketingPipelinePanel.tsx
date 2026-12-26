'use client';

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { Download, X } from 'lucide-react';
import { api, AI_TIMEOUT_MS, PUBLISH_TIMEOUT_MS, UPLOAD_TIMEOUT_MS, formatFetchError } from '@/lib/api';
import { APP_BRAND } from '@/lib/app-brand';
import {
  PostTemplatesModal,
  type PostTemplateItem,
  type PostTemplateRun,
} from '@/components/PostTemplatesModal';
import { buildFacebookPostMessage } from '@/lib/facebook-post-message';
import type { ContentPipelinePost, FacebookPublishedPost, FbPage, GroupRow, StoredPostComment } from '@/lib/types';
import { PostPublishPreview } from '@/components/PostPublishPreview';
import type { SheetData } from 'write-excel-file/browser';

type PipelinePayload = {
  posts?: ContentPipelinePost[];
};

type Props = {
  data: PipelinePayload;
  busy: boolean;
  status: string;
  onReload: () => Promise<void>;
  onResearch: (sourceFilter: string) => Promise<void>;
  initialGroups?: GroupRow[];
  initialPages?: FbPage[];
  staffName?: string;
};

type PublishTarget = {
  type: 'group' | 'page';
  id: string;
  name: string;
};

type PublishResult = {
  ok: boolean;
  target: PublishTarget;
  post_id?: string;
  post_url?: string;
  error?: string;
  delivery?: string;
};

type ExtensionQueueResponse = {
  ok?: boolean;
  error?: string;
  activeRequestId?: string;
  targetCount?: number;
  alreadyStopped?: boolean;
};

type ExtensionMetricsResponse = {
  ok?: boolean;
  error?: string;
  reaction_count?: number | null;
  comment_count?: number | null;
  share_count?: number | null;
};

type ExtensionReferenceResponse = ExtensionMetricsResponse & {
  postId?: string;
  postUrl?: string;
};

type ExtensionPostReferenceResponse = {
  ok?: boolean;
  postId?: string;
  postUrl?: string;
  error?: string;
  ambiguous?: boolean;
};

type ExtensionFacebookComment = {
  comment_id?: string;
  author_id?: string;
  author_name?: string;
  message?: string;
  created_time?: string;
};

type ExtensionPostDataResponse = {
  ok?: boolean;
  postId?: string;
  postUrl?: string;
  reactionCount?: number;
  commentCount?: number;
  shareCount?: number;
  comments?: ExtensionFacebookComment[];
  error?: string;
};

type PostMediaItem = { url: string; type?: 'image' | 'video'; name?: string };

type HistoryRow = {
  id: string;
  queueRequestId?: string;
  title: string;
  content: string;
  mediaUrl: string;
  mediaUrls?: string[];
  hashtags: string;
  scheduledAt: string;
  targets: PublishTarget[];
  status: string;
  results?: PublishResult[];
  publisherName?: string;
  createdAt: string;
  facebookRecord?: FacebookPublishedPost;
};

const HISTORY_KEY = 'seeding-post-history-v2';
const PUBLISH_INTERVAL_MINUTES = 5;
const FACEBOOK_HISTORY_POLL_MS = 60 * 1000;
const VIETNAM_TIME_ZONE = 'Asia/Ho_Chi_Minh';
const historyDateKeyFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: VIETNAM_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});
const historyDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  timeZone: VIETNAM_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const PARTNER_POST_PRESETS = [
  {
    title: 'Hướng dẫn điều chỉnh ty đàn guitar xử lý rè dây',
    content: 'Video bài nói hướng dẫn người mới kiểm tra cần đàn, nhận biết tiếng rè và cách mang đàn tới shop để được cân chỉnh an toàn.',
    mediaUrl: 'https://www.tiktok.com/@guitarsaithanh/video/7350012345678901234',
    scheduledAt: '2026-06-11T09:00',
  },
  {
    title: 'Review đàn acoustic tầm 3 triệu – đáng mua không?',
    content: 'Bài review có hook ngắn, demo âm thanh, điểm mạnh/yếu và CTA inbox để nhận bảng giá/clip test từng cây.',
    mediaUrl: 'https://example.com/video/review-acoustic-3tr.mp4',
    scheduledAt: '2026-06-11T19:30',
  },
  {
    title: 'Chương trình Thanh Lý Đàn Tận Xưởng – Acoustic giảm đến 30%',
    content: 'Bài khuyến mãi ngắn, nêu rõ số lượng còn lại, ưu đãi theo khung giờ và lời kêu gọi đặt lịch đến thử đàn.',
    mediaUrl: 'https://example.com/images/thanh-ly-dan-acoustic.jpg',
    scheduledAt: '2026-06-12T10:15',
  },
];

function targetKey(target: PublishTarget) {
  return `${target.type}:${target.id}`;
}

function safeList<T>(payload: unknown): T[] {
  return Array.isArray(payload) ? payload as T[] : [];
}

function detectVideoMedia(url: string) {
  const cleanUrl = url.trim();
  if (!cleanUrl) return { mediaUrl: '', nativeVideoUrl: '' };
  const isDirectVideo = /\.(mp4|mov|m4v|webm|avi|mkv|flv|wmv|3gp|ogv)(\?|$)/i.test(cleanUrl);
  return isDirectVideo
    ? { mediaUrl: '', nativeVideoUrl: cleanUrl }
    : { mediaUrl: cleanUrl, nativeVideoUrl: '' };
}

function directMediaItem(url: string): PostMediaItem | null {
  const cleanUrl = url.trim();
  if (!cleanUrl || !/\.(jpe?g|png|webp|gif|mp4|mov|m4v|webm)(\?|$)/i.test(cleanUrl)) return null;
  return {
    url: cleanUrl,
    type: /\.(mp4|mov|m4v|webm)(\?|$)/i.test(cleanUrl) ? 'video' : 'image',
    name: cleanUrl.split('?')[0].split('/').pop() || 'facebook-media',
  };
}

function formatDateTime(value?: string) {
  if (!value) return '-';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return historyDateTimeFormatter.format(parsed);
}

function historyDateKey(value?: string) {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const parts = historyDateKeyFormatter.formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || '';
  const year = part('year');
  const month = part('month');
  const day = part('day');
  return year && month && day ? `${year}-${month}-${day}` : '';
}

function historyFingerprint(row: Pick<HistoryRow, 'title' | 'content' | 'scheduledAt' | 'targets'>) {
  const targets = [...(row.targets || [])]
    .map((target) => `${target.type}:${target.id}`)
    .sort()
    .join(',');
  return [row.title.trim(), row.content.trim(), row.scheduledAt || '', targets].join('|');
}

function displayPostStatus(status: string) {
  const value = (status || '').trim().toLowerCase();
  if (value === 'posted') return 'Đã đăng';
  if (value === 'success') return 'Đã đăng';
  if (value === 'pending') return 'Chờ Facebook xác nhận';
  if (value === 'scheduled') return 'Đã lưu lịch';
  if (value === 'partial') return 'Đã đăng một phần';
  if (value === 'failed') return 'Lỗi';
  if (value === 'draft') return 'Bản nháp';
  return status || '-';
}

function deliveryLabel(result?: PublishResult) {
  if (!result) return 'Đang chờ';
  if (result.delivery === 'legacy_unverified') return 'Chưa có link/Post ID để xác minh';
  if (result.delivery === 'cancelled') return 'Đã hủy';
  if (!result.ok) return `Lỗi: ${result.error || 'không xác định'}`;
  if (result.delivery === 'auto_resolved') return 'Đã tự tìm và gắn bài';
  if (result.delivery === 'manual_reference') return 'Đã gắn link thủ công';
  if (result.delivery === 'feed_sync') return 'Đã đồng bộ từ web';
  if (result.delivery === 'extension_verified') return 'Đã xác minh bằng extension';
  if (result.delivery === 'pending_review') return 'Chờ Facebook kiểm duyệt';
  if (result.delivery === 'published') return 'Facebook báo đã đăng';
  if (result.delivery === 'submitted') return 'Đã gửi, chưa xác định kiểm duyệt';
  if (result.delivery === 'submitting') return 'Đang gửi lên Facebook';
  if (result.delivery === 'awaiting_user') return 'Chờ nhân viên bấm Đăng';
  if (result.delivery === 'opening') return 'Đang mở Facebook';
  if (result.post_id) return 'Đã đăng';
  return result.delivery || 'Đã xử lý';
}

function facebookDestinationUrl(record: FacebookPublishedPost) {
  const targetId = String(record.target_id || '').trim();
  if (!targetId) return '';
  return record.target_type === 'group'
    ? `https://www.facebook.com/groups/${encodeURIComponent(targetId)}`
    : `https://www.facebook.com/${encodeURIComponent(targetId)}`;
}

function facebookPostObjectId(value?: string | null) {
  return String(value || '').trim().split('_').pop() || '';
}

function facebookRecordPostUrl(record?: FacebookPublishedPost | null) {
  if (!record) return '';
  const existing = String(record.post_url || '').trim();
  if (existing) return existing;
  const postId = String(record.facebook_post_id || '').trim();
  const objectId = facebookPostObjectId(postId);
  if (!objectId) return '';
  if (record.target_type === 'group' && record.target_id) {
    return `https://www.facebook.com/groups/${encodeURIComponent(record.target_id)}/posts/${encodeURIComponent(objectId)}/`;
  }
  return `https://www.facebook.com/${encodeURIComponent(postId || objectId)}`;
}

function facebookTargetUrl(target?: PublishTarget) {
  if (!target?.id) return '';
  return target.type === 'group'
    ? `https://www.facebook.com/groups/${encodeURIComponent(target.id)}`
    : `https://www.facebook.com/${encodeURIComponent(target.id)}`;
}

function normalizeFacebookHistoryText(value: string) {
  return String(value || '')
    .replace(/\u200b|\ufeff/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function historyMatchText(row: HistoryRow) {
  return normalizeFacebookHistoryText([row.title, row.content, row.hashtags].filter(Boolean).join('\n'));
}

function historyTimeDistanceMs(row: HistoryRow, post: FacebookPublishedPost) {
  const left = new Date(row.createdAt || row.scheduledAt || '').getTime();
  const right = new Date(post.published_at || post.created_at || '').getTime();
  if (!Number.isFinite(left) || !Number.isFinite(right)) return null;
  return Math.abs(left - right);
}

function facebookRecordMatchesHistory(row: HistoryRow, post: FacebookPublishedPost) {
  if (!row.targets.some((target) => target.id === post.target_id && target.type === post.target_type)) return false;
  const expected = historyMatchText(row);
  const actual = normalizeFacebookHistoryText(post.content || '');
  if (!expected || !actual) return false;
  if (expected === actual) return true;
  const shorter = Math.min(expected.length, actual.length);
  const contains = expected.includes(actual) || actual.includes(expected);
  if (!contains) return false;
  if (shorter >= 18) return true;
  const distanceMs = historyTimeDistanceMs(row, post);
  return distanceMs !== null && distanceMs <= 20 * 60 * 1000;
}

function hasConfirmedFacebookSync(post: FacebookPublishedPost) {
  const postUrl = String(post.post_url || '').trim().toLowerCase();
  const hasPostUrl = postUrl.includes('facebook.com') && !/my_pending_content|pending_posts/.test(postUrl);
  const hasMetrics = [
    post.reaction_count,
    post.comment_count,
    post.share_count,
    post.total_interactions,
  ].some((value) => value !== null && value !== undefined);
  return hasPostUrl || Boolean(post.metrics_updated_at) || hasMetrics;
}

function normalizeFacebookPublishedPost(post: FacebookPublishedPost): FacebookPublishedPost {
  if (post.status !== 'pending' || !hasConfirmedFacebookSync(post)) return post;
  const delivery = String(post.delivery || '').trim().toLowerCase();
  const pendingDelivery = ['', 'pending_review', 'submitted', 'submitting', 'opening', 'awaiting_user'].includes(delivery);
  return {
    ...post,
    status: 'success',
    delivery: pendingDelivery ? 'feed_sync' : post.delivery,
    error_message: '',
    published_at: post.published_at || post.metrics_updated_at || post.updated_at || post.created_at || null,
  };
}

function findFacebookRecordForHistory(row: HistoryRow, posts: FacebookPublishedPost[]): FacebookPublishedPost | undefined {
  if (row.facebookRecord) return row.facebookRecord;
  const reqId = row.id.replace(/^(chrome|pipeline|local)-/, '');
  const byReqId = posts.find((p) => p.source_post_id === reqId || p.external_key?.includes(reqId));
  if (byReqId) return byReqId;
  const byTarget = posts.find((p) => facebookRecordMatchesHistory(row, p));
  return byTarget;
}

function publishResultPerformance(result?: PublishResult) {
  if (!result) return 'pending';
  if (result.delivery === 'legacy_unverified') return 'pending';
  if (result.delivery === 'cancelled') return 'cancelled';
  if (!result.ok) return 'failed';
  if (!result.delivery || result.post_id || ['published', 'pending_review', 'submitted'].includes(result.delivery)) {
    return 'success';
  }
  return 'pending';
}

function historyPillClass(status: string) {
  const value = status.toLowerCase();
  if (value.includes('lỗi') || value.includes('failed') || value.includes('chưa xác nhận') || value.includes('hủy')) return 'pill-danger';
  if (value.includes('đang') || value.includes('chờ') || value.includes('khởi tạo') || value.includes('pending') || value.includes('chưa xác minh')) return 'pill-pending';
  return 'pill-ok';
}

function recoverableFacebookHistoryResults(row: HistoryRow): PublishResult[] {
  if (!row.id.startsWith('chrome-')) return [];
  const transientDeliveries = new Set(['opening', 'awaiting_user', 'submitting', 'cancelled']);
  return (row.results || []).filter((result) => {
    if (!result.target?.id) return false;
    const delivery = String(result.delivery || '').trim().toLowerCase();
    if (transientDeliveries.has(delivery)) return false;
    if (result.post_id || result.post_url) return true;
    if (['published', 'pending_review', 'submitted', 'confirmation_timeout', 'failed'].includes(delivery)) return true;
    return result.ok === false && Boolean(String(result.error || '').trim());
  });
}

function facebookHistoryTargetKey(requestId: string, target: Pick<PublishTarget, 'type' | 'id'>) {
  return `${requestId}|${target.type}:${target.id}`;
}

function canCancelFacebookQueue(row: HistoryRow) {
  if (!row.id.startsWith('chrome-')) return false;
  const status = row.status.trim().toLowerCase();
  if (row.queueRequestId && status.startsWith('lỗi khởi động')) return true;
  return [
    'đang khởi tạo',
    'đang chuẩn bị',
    'chờ bấm đăng',
    'đang gửi',
    'chưa xác nhận',
  ].some((prefix) => status.startsWith(prefix));
}

function markFacebookQueueCancelled(row: HistoryRow): HistoryRow {
  const completedDeliveries = new Set(['published', 'pending_review', 'submitted']);
  const results = row.targets.map((target) => {
    const current = row.results?.find((item) => targetKey(item.target) === targetKey(target));
    if (current && completedDeliveries.has(String(current.delivery || ''))) return current;
    return { ok: false, target, delivery: 'cancelled', error: 'Đã hủy bởi người dùng' };
  });
  return { ...row, status: 'Đã hủy bởi người dùng', results };
}

async function readPayload(res: Response) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

function apiErrorMessage(res: Response, payload: Record<string, unknown>): string {
  if (payload.auth_required) return 'Phiên đăng nhập hết hạn. Hãy tải lại trang và đăng nhập lại.';
  if (payload.error) return String(payload.error);
  if (!res.ok) return `Lỗi server (${res.status})`;
  return '';
}

function requestFacebookReferenceFromExtension(record: FacebookPublishedPost): Promise<ExtensionPostReferenceResponse> {
  const requestId = `facebook_resolve_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handleResponse);
      resolve({ ok: false, error: 'Extension không phản hồi khi tự tìm bài Facebook.' });
    }, 65000);
    const handleResponse = (event: MessageEvent) => {
      if (event.source !== window) return;
      const payload = event.data || {};
      if (payload.source !== 'streal-tiktok-extension' || payload.type !== 'STREAL_FACEBOOK_RESOLVE_POST_RESPONSE' || payload.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', handleResponse);
      resolve({
        ok: payload.ok === true,
        postId: payload.postId ? String(payload.postId) : undefined,
        postUrl: payload.postUrl ? String(payload.postUrl) : undefined,
        error: payload.error ? String(payload.error) : undefined,
        ambiguous: payload.ambiguous === true,
      });
    };
    window.addEventListener('message', handleResponse);
    window.postMessage({
      source: 'streal-web-page',
      type: 'STREAL_FACEBOOK_RESOLVE_POST_REQUEST',
      requestId,
      payload: {
        target_type: record.target_type,
        target_id: record.target_id,
        content: record.content || '',
      },
    }, window.location.origin);
  });
}

function requestFacebookPostDataFromExtension(record: FacebookPublishedPost): Promise<ExtensionPostDataResponse> {
  const requestId = `facebook_post_data_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handleResponse);
      resolve({ ok: false, error: 'Extension không phản hồi khi đọc bài Facebook.' });
    }, 85000);
    const handleResponse = (event: MessageEvent) => {
      if (event.source !== window) return;
      const payload = event.data || {};
      if (payload.source !== 'streal-tiktok-extension' || payload.type !== 'STREAL_FACEBOOK_COLLECT_POST_DATA_RESPONSE' || payload.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', handleResponse);
      resolve({
        ok: payload.ok === true,
        postId: payload.postId ? String(payload.postId) : undefined,
        postUrl: payload.postUrl ? String(payload.postUrl) : undefined,
        reactionCount: Number.isFinite(Number(payload.reactionCount)) ? Number(payload.reactionCount) : undefined,
        commentCount: Number.isFinite(Number(payload.commentCount)) ? Number(payload.commentCount) : undefined,
        shareCount: Number.isFinite(Number(payload.shareCount)) ? Number(payload.shareCount) : undefined,
        comments: safeList<ExtensionFacebookComment>(payload.comments),
        error: payload.error ? String(payload.error) : undefined,
      });
    };
    window.addEventListener('message', handleResponse);
    window.postMessage({
      source: 'streal-web-page',
      type: 'STREAL_FACEBOOK_COLLECT_POST_DATA_REQUEST',
      requestId,
      payload: {
        post_id: record.facebook_post_id || '',
        post_url: record.post_url || '',
        content: record.content || '',
        target_type: record.target_type,
        target_id: record.target_id,
      },
    }, window.location.origin);
  });
}

function readClipboardFromExtension(): Promise<string> {
  const requestId = `clipboard_read_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handleResponse);
      reject(new Error('Extension không phản hồi khi đọc clipboard'));
    }, 6000);
    function handleResponse(event: MessageEvent) {
      if (event.source !== window) return;
      const payload = event.data || {};
      if (payload.source !== 'streal-tiktok-extension' || payload.type !== 'STREAL_CLIPBOARD_READ_RESPONSE' || payload.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', handleResponse);
      if (!payload.ok || !String(payload.value || '').trim()) {
        reject(new Error(payload.error || 'Clipboard chưa có link'));
        return;
      }
      resolve(String(payload.value).trim());
    }
    window.addEventListener('message', handleResponse);
    window.postMessage({
      source: 'streal-web-page',
      type: 'STREAL_CLIPBOARD_READ_REQUEST',
      requestId,
    }, window.location.origin);
  });
}

function applyTargetRows(
  groupRows: GroupRow[],
  pageRows: FbPage[],
  setGroups: (rows: GroupRow[]) => void,
  setPages: (rows: FbPage[]) => void,
  setSelectedGroups: (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => void,
  setSelectedPages: (updater: (prev: Record<string, boolean>) => Record<string, boolean>) => void,
) {
  setGroups(groupRows);
  setPages(pageRows);
  setSelectedGroups((prev) => {
    const next: Record<string, boolean> = {};
    groupRows.forEach((group) => {
      next[group.id] = prev[group.id] ?? true;
    });
    return next;
  });
  setSelectedPages((prev) => {
    const next: Record<string, boolean> = {};
    pageRows.forEach((page) => {
      next[page.id] = prev[page.id] ?? false;
    });
    return next;
  });
}

export function MarketingPipelinePanel({
  data,
  busy,
  status,
  onReload,
  initialGroups = [],
  initialPages = [],
  staffName = '',
}: Props) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [postMedia, setPostMedia] = useState<PostMediaItem[]>([]);
  const [scheduledAt, setScheduledAt] = useState('');
  const [hashtags, setHashtags] = useState('');
  const [newHashtagInput, setNewHashtagInput] = useState('');
  const [savedHashtags, setSavedHashtags] = useState<string[]>([]);
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [pages, setPages] = useState<FbPage[]>([]);
  const [selectedGroups, setSelectedGroups] = useState<Record<string, boolean>>({});
  const [selectedPages, setSelectedPages] = useState<Record<string, boolean>>({});
  const [captionVariants, setCaptionVariants] = useState<Record<string, string>>({});
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [facebookPosts, setFacebookPosts] = useState<FacebookPublishedPost[]>([]);
  const [facebookHistoryBusy, setFacebookHistoryBusy] = useState<Record<string, boolean>>({});
  const [facebookManualLinks, setFacebookManualLinks] = useState<Record<string, string>>({});
  const [facebookComments, setFacebookComments] = useState<Record<string, StoredPostComment[]>>({});
  const [facebookReplyDrafts, setFacebookReplyDrafts] = useState<Record<string, string>>({});
  const [facebookReplyStatus, setFacebookReplyStatus] = useState<Record<string, string>>({});
  const [facebookReplyBusy, setFacebookReplyBusy] = useState<Record<string, boolean>>({});
  const [expandedComments, setExpandedComments] = useState('');
  const [localStatus, setLocalStatus] = useState('');
  const [loadingTargets, setLoadingTargets] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [assistedQueueBusy, setAssistedQueueBusy] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [cancellingHistoryIds, setCancellingHistoryIds] = useState<Record<string, boolean>>({});
  const [historyFromDate, setHistoryFromDate] = useState('');
  const [historyToDate, setHistoryToDate] = useState('');
  const [historyExporting, setHistoryExporting] = useState(false);
  const [historyExportError, setHistoryExportError] = useState('');
  const [facebookImportPageId, setFacebookImportPageId] = useState('');
  const [syncingFacebookPages, setSyncingFacebookPages] = useState(false);
  const [importingFacebookPosts, setImportingFacebookPosts] = useState(false);
  const assistedQueueRequestRef = useRef('');
  const assistedQueuePayloadRef = useRef<{ requestId: string; title: string; content: string; hashtags: string; mediaUrls: string[]; targets: PublishTarget[] } | null>(null);
  const localFacebookHistoryRecoveryRef = useRef<Set<string>>(new Set());
  const persistAssistedHistoryRef = useRef<(status: string, results?: PublishResult[], error?: string) => Promise<FacebookPublishedPost[]>>(async () => []);
  const resolveAndSyncFacebookPostRef = useRef<(record: FacebookPublishedPost, options?: { automatic?: boolean; allowManualFallback?: boolean; forceReference?: boolean }) => Promise<void>>(async () => {});
  const DEFAULT_POST_GOALS = useMemo(
    () => [
      'Kéo lead / SĐT',
      'Tăng nhận diện thương hiệu',
      'Chốt đơn trực tiếp',
      'Tăng tương tác',
      'Giới thiệu sản phẩm mới',
    ],
    [],
  );
  const [postTemplates, setPostTemplates] = useState<PostTemplateItem[]>([]);
  const [goalOptions, setGoalOptions] = useState<string[]>([
    'Kéo lead / SĐT',
    'Tăng nhận diện thương hiệu',
    'Chốt đơn trực tiếp',
    'Tăng tương tác',
    'Giới thiệu sản phẩm mới',
  ]);
  const [selectedGoals, setSelectedGoals] = useState<string[]>([]);
  const [newGoalInput, setNewGoalInput] = useState('');
  const [activeTemplateId, setActiveTemplateId] = useState('');
  const [templatesModalOpen, setTemplatesModalOpen] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateSaveBanner, setTemplateSaveBanner] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const templatesMutatedRef = useRef(false);
  const [viewingHistoryRow, setViewingHistoryRow] = useState<HistoryRow | null>(null);
  const [editingHistoryRow, setEditingHistoryRow] = useState<HistoryRow | null>(null);
  const [editHistoryForm, setEditHistoryForm] = useState({ title: '', content: '', postUrl: '' });
  const [historyCrudBusy, setHistoryCrudBusy] = useState(false);

  function openEditHistoryRow(row: HistoryRow) {
    setViewingHistoryRow(null);
    setEditingHistoryRow(row);
    const existingUrl = row.facebookRecord ? facebookRecordPostUrl(row.facebookRecord) : '';
    setEditHistoryForm({
      title: row.title || '',
      content: row.content || '',
      postUrl: existingUrl,
    });
  }

  async function saveEditedHistoryRow() {
    if (!editingHistoryRow) return;
    setHistoryCrudBusy(true);
    try {
      const nextTitle = editHistoryForm.title.trim() || editingHistoryRow.title || 'Bài đăng';
      const nextContent = editHistoryForm.content.trim();
      const nextUrl = editHistoryForm.postUrl.trim();
      if (editingHistoryRow.facebookRecord?.id) {
        const res = await api(`/api/facebook-posts/${encodeURIComponent(editingHistoryRow.facebookRecord.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: nextTitle, content: nextContent, post_url: nextUrl }),
        });
        const payload = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
        if (!res.ok || !payload.ok) {
          setLocalStatus(`❌ Không lưu được thay đổi: ${payload.error || `HTTP ${res.status}`}`);
          window.alert(`Không lưu được thay đổi: ${payload.error || `HTTP ${res.status}`}`);
          return;
        }
        if (payload.post) {
          const normalized = normalizeFacebookPublishedPost(payload.post);
          setFacebookPosts((prev) => prev.map((item) => (item.id === normalized.id ? normalized : item)));
        }
      } else if (editingHistoryRow.id) {
        await api(`/api/content-pipeline/posts/${encodeURIComponent(editingHistoryRow.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: nextTitle, content: nextContent }),
        }).catch(() => null);
      }
      setHistory((prev) => prev.map((item) => (
        item.id === editingHistoryRow.id
          ? { ...item, title: nextTitle, content: nextContent }
          : item
      )));
      setEditingHistoryRow(null);
      setLocalStatus('✅ Đã cập nhật bài đăng trong lịch sử.');
    } finally {
      setHistoryCrudBusy(false);
    }
  }

  async function deleteHistoryRow(row: HistoryRow) {
    if (!window.confirm(`Xóa bài "${row.title || 'Bài đăng'}" khỏi lịch sử?`)) return;
    setHistoryCrudBusy(true);
    try {
      if (row.facebookRecord?.id) {
        await api(`/api/facebook-posts/${encodeURIComponent(row.facebookRecord.id)}`, { method: 'DELETE' }).catch(() => null);
        setFacebookPosts((prev) => prev.filter((item) => item.id !== row.facebookRecord!.id));
      } else if (row.id) {
        await api(`/api/content-pipeline/posts/${encodeURIComponent(row.id)}`, { method: 'DELETE' }).catch(() => null);
      }
      setHistory((prev) => prev.filter((item) => item.id !== row.id));
      if (viewingHistoryRow?.id === row.id) setViewingHistoryRow(null);
      setLocalStatus('Đã xóa bài đăng khỏi lịch sử.');
    } finally {
      setHistoryCrudBusy(false);
    }
  }
  const postTemplatesRef = useRef<PostTemplateItem[]>([]);
  const goalOptionsRef = useRef<string[]>(goalOptions);
  useEffect(() => { postTemplatesRef.current = postTemplates; }, [postTemplates]);
  useEffect(() => { goalOptionsRef.current = goalOptions; }, [goalOptions]);

  const persistPostTemplates = useCallback(async (nextTemplates: PostTemplateItem[], nextGoals?: string[]): Promise<{ ok: boolean; warning?: string; error?: string }> => {
    templatesMutatedRef.current = true;
    const resolvedGoals = nextGoals || goalOptionsRef.current;
    setPostTemplates(nextTemplates);
    postTemplatesRef.current = nextTemplates;
    if (nextGoals) {
      setGoalOptions(nextGoals);
      goalOptionsRef.current = nextGoals;
    }
    try {
      window.localStorage.setItem('kddt_post_templates_v1', JSON.stringify({
        templates: nextTemplates,
        goalOptions: resolvedGoals,
      }));
    } catch { /* ignore */ }
    try {
      const res = await api('/api/post-templates', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ templates: nextTemplates, goalOptions: resolvedGoals }),
      });
      const payload = await res.json().catch(() => ({ ok: false }));
      if (!res.ok || !payload?.ok) {
        return { ok: false, error: payload?.error || `HTTP ${res.status}` };
      }
      return { ok: true, warning: payload?.warning };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối server' };
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    try {
      const raw = window.localStorage.getItem('kddt_post_templates_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.templates)) {
          setPostTemplates(parsed.templates);
          postTemplatesRef.current = parsed.templates;
        }
        if (Array.isArray(parsed?.goalOptions) && parsed.goalOptions.length) {
          const initGoals = [...new Set([...DEFAULT_POST_GOALS, ...parsed.goalOptions])];
          setGoalOptions(initGoals);
          goalOptionsRef.current = initGoals;
        }
      }
    } catch { /* ignore */ }
    void Promise.all([
      api('/api/post-templates', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      api('/api/campaigns', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
    ]).then(([tplData, cmpData]) => {
      if (cancelled || templatesMutatedRef.current) return;
      const campaignGoals = Array.isArray(cmpData?.campaigns)
        ? cmpData.campaigns.map((c: { goal?: string }) => String(c?.goal || '').trim()).filter(Boolean)
        : [];
      const savedGoals = Array.isArray(tplData?.goalOptions) ? tplData.goalOptions : [];
      const mergedGoals = [...new Set([...DEFAULT_POST_GOALS, ...savedGoals, ...campaignGoals])];
      setGoalOptions(mergedGoals);
      goalOptionsRef.current = mergedGoals;
      if (tplData?.ok && Array.isArray(tplData.templates)) {
        setPostTemplates(tplData.templates);
        postTemplatesRef.current = tplData.templates;
        try {
          window.localStorage.setItem('kddt_post_templates_v1', JSON.stringify({
            templates: tplData.templates,
            goalOptions: mergedGoals,
          }));
        } catch { /* ignore */ }
      }
    });
    return () => { cancelled = true; };
  }, [DEFAULT_POST_GOALS]);

  function togglePostGoal(goal: string) {
    setSelectedGoals((prev) => (prev.includes(goal) ? prev.filter((item) => item !== goal) : [...prev, goal]));
  }

  function addCustomGoalOption() {
    const trimmed = newGoalInput.trim();
    if (!trimmed) return;
    const nextGoals = goalOptions.includes(trimmed) ? goalOptions : [...goalOptions, trimmed];
    setSelectedGoals((prev) => (prev.includes(trimmed) ? prev : [...prev, trimmed]));
    setNewGoalInput('');
    void persistPostTemplates(postTemplatesRef.current, nextGoals);
  }

  function parseHashtagTokens(raw: string): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const part of String(raw || '').split(/[\s,;]+/)) {
      const cleaned = part.trim().replace(/^#+/, '');
      if (!cleaned) continue;
      const tag = '#' + cleaned;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
    }
    return out;
  }

  const activeHashtags = useMemo(() => parseHashtagTokens(hashtags), [hashtags]);
  const allHashtagChips = useMemo(() => {
    const seen = new Set<string>();
    const merged: string[] = [];
    for (const tag of [...savedHashtags, ...activeHashtags]) {
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(tag);
    }
    return merged;
  }, [savedHashtags, activeHashtags]);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem('kddt_saved_hashtags_v1');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          setSavedHashtags(parseHashtagTokens(parsed.join(' ')));
        }
      }
    } catch { /* ignore */ }
  }, []);

  function persistSavedHashtags(nextList: string[]) {
    setSavedHashtags(nextList);
    try {
      window.localStorage.setItem('kddt_saved_hashtags_v1', JSON.stringify(nextList));
    } catch { /* ignore */ }
  }

  function addCustomHashtag() {
    const incoming = parseHashtagTokens(newHashtagInput);
    if (!incoming.length) return;
    const nextActive = parseHashtagTokens([...activeHashtags, ...incoming].join(' '));
    setHashtags(nextActive.join(' '));
    const nextSaved = parseHashtagTokens([...savedHashtags, ...incoming].join(' '));
    persistSavedHashtags(nextSaved);
    setNewHashtagInput('');
  }

  function toggleHashtagChip(tag: string) {
    const key = tag.toLowerCase();
    const exists = activeHashtags.some((item) => item.toLowerCase() === key);
    const nextActive = exists
      ? activeHashtags.filter((item) => item.toLowerCase() !== key)
      : [...activeHashtags, tag];
    setHashtags(nextActive.join(' '));
  }

  function removeHashtagChip(tag: string) {
    const key = tag.toLowerCase();
    const nextActive = activeHashtags.filter((item) => item.toLowerCase() !== key);
    setHashtags(nextActive.join(' '));
    const nextSaved = savedHashtags.filter((item) => item.toLowerCase() !== key);
    persistSavedHashtags(nextSaved);
  }

  function saveCurrentAsTemplate(extraRun?: PostTemplateRun, showFeedback = false): PostTemplateItem | null {
    const pendingTags = parseHashtagTokens(newHashtagInput);
    let effectiveHashtags = hashtags;
    if (pendingTags.length) {
      const mergedActive = parseHashtagTokens([...activeHashtags, ...pendingTags].join(' '));
      effectiveHashtags = mergedActive.join(' ');
      setHashtags(effectiveHashtags);
      const mergedSaved = parseHashtagTokens([...savedHashtags, ...pendingTags].join(' '));
      persistSavedHashtags(mergedSaved);
      setNewHashtagInput('');
    }
    const resolvedName = title.trim() || content.trim().split(/\r?\n/)[0]?.slice(0, 60).trim() || '';
    if (!resolvedName && !content.trim()) {
      if (showFeedback) {
        const msg = 'Vui lòng nhập Tên bài hoặc Nội dung trước khi lưu mẫu.';
        setLocalStatus(msg);
        setTemplateSaveBanner({ kind: 'warn', text: msg });
      }
      return null;
    }
    const finalName = resolvedName || 'Bài đăng chưa đặt tên';
    const now = new Date().toISOString();
    const list = postTemplatesRef.current;
    const byName = list.find((item) => item.name.trim().toLowerCase() === finalName.toLowerCase());
    const byActive = activeTemplateId
      ? list.find((item) => item.id === activeTemplateId && item.name.trim().toLowerCase() === finalName.toLowerCase())
      : undefined;
    const existing = byActive || byName;
    let savedItem: PostTemplateItem;
    let nextList: PostTemplateItem[];
    if (existing) {
      const nextRuns = extraRun
        ? [extraRun, ...(existing.runs || []).filter((r) => r.id !== extraRun.id)]
        : (existing.runs || []);
      savedItem = {
        ...existing,
        name: finalName,
        goals: [...selectedGoals],
        content,
        mediaUrl,
        media: [...postMedia],
        hashtags: effectiveHashtags,
        runs: nextRuns,
        updatedAt: now,
      };
      nextList = [savedItem, ...list.filter((item) => item.id !== existing.id)];
    } else {
      savedItem = {
        id: `tpl_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
        name: finalName,
        goals: [...selectedGoals],
        content,
        mediaUrl,
        media: [...postMedia],
        hashtags: effectiveHashtags,
        runs: extraRun ? [extraRun] : [],
        createdAt: now,
        updatedAt: now,
      };
      nextList = [savedItem, ...list];
    }
    setActiveTemplateId(savedItem.id);
    if (showFeedback) {
      setSavingTemplate(true);
      setTemplateSaveBanner({ kind: 'ok', text: `Đang lưu mẫu bài "${savedItem.name}"...` });
    }
    void persistPostTemplates(nextList).then((result) => {
      if (!showFeedback) return;
      setSavingTemplate(false);
      if (result.ok) {
        const actionWord = existing ? 'Đã cập nhật' : 'Đã lưu mới';
        const msg = result.warning
          ? `✅ ${actionWord} mẫu "${savedItem.name}" (${result.warning})`
          : `✅ ${actionWord} mẫu "${savedItem.name}" vào Danh sách bài (${nextList.length} mẫu).`;
        setLocalStatus(msg);
        setTemplateSaveBanner({ kind: 'ok', text: msg });
      } else {
        const msg = `⚠️ Đã lưu tạm trên trình duyệt, nhưng server chưa ghi được (${result.error || 'lỗi kết nối'}). Hãy thử lại hoặc tải lại trang.`;
        setLocalStatus(msg);
        setTemplateSaveBanner({ kind: 'err', text: msg });
      }
    });
    return savedItem;
  }

  const updateTemplateRunRef = useRef<(runId: string, status: string, results?: PublishResult[]) => void>(() => {});
  updateTemplateRunRef.current = (runId: string, status: string, results?: PublishResult[]) => {
    const list = postTemplatesRef.current;
    let changed = false;
    const nextList = list.map((tpl) => {
      if (!(tpl.runs || []).some((r) => r.id === runId)) return tpl;
      changed = true;
      return {
        ...tpl,
        updatedAt: new Date().toISOString(),
        runs: (tpl.runs || []).map((r) => (
          r.id === runId
            ? {
                ...r,
                status,
                results: results?.length
                  ? results.map((item) => ({
                      targetName: item.target.name,
                      targetType: item.target.type,
                      delivery: item.delivery,
                      postUrl: item.post_url || '',
                      error: item.error,
                    }))
                  : r.results,
              }
            : r
        )),
      };
    });
    if (changed) void persistPostTemplates(nextList);
  };

  function handleSelectTemplateForRepost(tpl: PostTemplateItem) {
    setActiveTemplateId(tpl.id);
    setTitle(tpl.name || '');
    setSelectedGoals(tpl.goals || []);
    setContent(tpl.content || '');
    setMediaUrl(tpl.mediaUrl || '');
    setPostMedia(tpl.media || []);
    setHashtags(tpl.hashtags || '');
    setLocalStatus(`Đã chọn lại bài "${tpl.name}" — chọn nhóm/Page rồi bấm Đăng qua Chrome để đăng lại.`);
  }

  function handleDeleteTemplate(id: string) {
    const nextList = postTemplatesRef.current.filter((item) => item.id !== id);
    if (activeTemplateId === id) setActiveTemplateId('');
    void persistPostTemplates(nextList);
    setLocalStatus('Đã xóa mẫu bài khỏi danh sách.');
  }

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(HISTORY_KEY);
      if (raw) setHistory(safeList<HistoryRow>(JSON.parse(raw)));
    } catch {
      setHistory([]);
    }
  }, []);

  useEffect(() => {
    void loadTargets();
    void loadFacebookHistory();
  }, []);

  useEffect(() => {
    void loadFacebookHistory();
  }, [data.posts]);

  useEffect(() => {
    if (!pages.length) {
      setFacebookImportPageId('');
      return;
    }
    setFacebookImportPageId((current) => (
      pages.some((page) => page.id === current) ? current : pages[0].id
    ));
  }, [pages]);

  useEffect(() => {
    const refreshHistory = () => {
      if (document.visibilityState === 'visible') void loadFacebookHistory();
    };
    const timer = window.setInterval(refreshHistory, FACEBOOK_HISTORY_POLL_MS);
    window.addEventListener('focus', refreshHistory);
    document.addEventListener('visibilitychange', refreshHistory);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshHistory);
      document.removeEventListener('visibilitychange', refreshHistory);
    };
  }, []);

  async function loadFacebookHistory() {
    try {
      const response = await api('/api/facebook-posts');
      const payload = await response.json().catch(() => ({ posts: [] }));
      if (response.ok && payload.ok && Array.isArray(payload.posts)) {
        setFacebookPosts(payload.posts.map(normalizeFacebookPublishedPost));
      }
    } catch {
      // The pipeline/local history remains available when the migration is not installed yet.
    }
  }

  function upsertFacebookPost(post?: FacebookPublishedPost | null) {
    if (!post?.id) return;
    const normalized = normalizeFacebookPublishedPost(post);
    const postId = normalized.id;
    setFacebookPosts((prev) => [normalized, ...prev.filter((item) => item.id !== postId)]);
  }

  function upsertFacebookPosts(posts: FacebookPublishedPost[]) {
    if (!posts.length) return;
    const normalizedById = new Map(
      posts.map((post) => {
        const item = normalizeFacebookPublishedPost(post);
        return [item.id, item] as const;
      }),
    );
    const normalized = [...normalizedById.values()];
    const savedIds = new Set(normalized.map((item) => item.id));
    setFacebookPosts((prev) => [...normalized, ...prev.filter((item) => !savedIds.has(item.id))]);
  }

  useEffect(() => {
    const persistedTargets = new Set(
      facebookPosts
        .filter((item) => item.source === 'chrome_extension' && item.source_post_id)
        .map((item) => facebookHistoryTargetKey(String(item.source_post_id), {
          type: item.target_type,
          id: item.target_id,
        })),
    );
    const recoveries = history.map((row) => {
      const requestId = row.id.startsWith('chrome-') ? row.id.slice('chrome-'.length) : '';
      const results = recoverableFacebookHistoryResults(row).filter((result) => {
        const key = facebookHistoryTargetKey(requestId, result.target);
        return requestId && !persistedTargets.has(key) && !localFacebookHistoryRecoveryRef.current.has(key);
      });
      return { row, requestId, results };
    }).filter((item) => item.requestId && item.results.length).slice(0, 5);

    recoveries.forEach(({ row, requestId, results }) => {
      const recoveryKeys = results.map((result) => facebookHistoryTargetKey(requestId, result.target));
      recoveryKeys.forEach((key) => localFacebookHistoryRecoveryRef.current.add(key));
      void api('/api/facebook-posts/extension-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: requestId,
          content: buildFacebookPostMessage({ title: row.title, content: row.content, hashtags: row.hashtags }),
          hashtags: row.hashtags,
          media_urls: row.mediaUrls?.length ? row.mediaUrls : row.mediaUrl ? [row.mediaUrl] : [],
          targets: results.map((result) => result.target),
          status: 'recovered',
          results: results.map((item) => ({ ...item, ...item.target, target: undefined })),
        }),
      }).then(async (response) => {
        const payload = await response.json().catch(() => ({ posts: [] }));
        const saved = safeList<FacebookPublishedPost>(payload.posts);
        if (response.ok && payload.ok && saved.length) {
          upsertFacebookPosts(saved);
          return;
        }
        recoveryKeys.forEach((key) => localFacebookHistoryRecoveryRef.current.delete(key));
      }).catch(() => {
        recoveryKeys.forEach((key) => localFacebookHistoryRecoveryRef.current.delete(key));
      });
    });
  }, [facebookPosts, history]);

  async function persistAssistedHistory(status: string, results: PublishResult[] = [], error = ''): Promise<FacebookPublishedPost[]> {
    const snapshot = assistedQueuePayloadRef.current;
    if (!snapshot) return [];
    try {
      const response = await api('/api/facebook-posts/extension-result', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          request_id: snapshot.requestId,
          content: buildFacebookPostMessage({
            title: snapshot.title,
            content: snapshot.content,
            hashtags: snapshot.hashtags,
          }),
          hashtags: snapshot.hashtags,
          media_urls: snapshot.mediaUrls,
          targets: snapshot.targets,
          status,
          error,
          results: results.map((item) => ({ ...item, ...item.target, target: undefined })),
        }),
      });
      const payload = await response.json().catch(() => ({ posts: [] }));
      const saved = safeList<FacebookPublishedPost>(payload.posts);
      if (response.ok && payload.ok && saved.length) {
        upsertFacebookPosts(saved);
      } else {
        await loadFacebookHistory();
      }
      return saved;
    } catch {
      // Keep local history; a later backend publish/list refresh can recover the UI.
      return [];
    }
  }
  persistAssistedHistoryRef.current = persistAssistedHistory;

  useEffect(() => {
    try {
      window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, 80)));
    } catch {
      // Local history is a convenience only; posting flow must not fail because storage is full.
    }
  }, [history]);

  useEffect(() => {
    const handleFacebookQueueProgress = (event: MessageEvent) => {
      if (event.source !== window) return;
      const payload = event.data || {};
      if (payload.source !== 'streal-tiktok-extension') return;
      if (payload.type !== 'STREAL_FACEBOOK_GROUP_QUEUE_PROGRESS') return;
      if (payload.requestId !== assistedQueueRequestRef.current) return;
      const completed = Number(payload.completedCount || 0);
      const total = Number(payload.targetCount || 0);
      const targetType: PublishTarget['type'] = payload.targetType === 'page' ? 'page' : 'group';
      const targetId = String(payload.targetId || payload.groupId || '');
      const targetName = String(payload.targetName || payload.groupName || targetId || 'Facebook');
      const target: PublishTarget = { type: targetType, id: targetId, name: targetName };
      const historyId = `chrome-${payload.requestId}`;
      const updateHistory = (nextStatus: string, result?: PublishResult, finalResults?: PublishResult[]) => {
        setHistory((prev) => prev.map((row) => {
          if (row.id !== historyId) return row;
          let results = finalResults || row.results || [];
          if (result?.target.id) {
            results = [...results.filter((item) => targetKey(item.target) !== targetKey(result.target)), result];
          }
          return { ...row, status: nextStatus, results };
        }));
      };
      if (payload.status === 'opening') {
        updateHistory(`Đang chuẩn bị ${Number(payload.currentNumber || completed + 1)}/${total}`, {
          ok: true, target, delivery: 'opening',
        });
        setLocalStatus(`Đang mở ${targetName} (${Number(payload.currentNumber || completed + 1)}/${total})...`);
      } else if (payload.status === 'ready') {
        const attached = Number(payload.mediaAttachedCount || 0);
        updateHistory(`Chờ bấm Đăng ${Number(payload.currentNumber || completed + 1)}/${total}`, {
          ok: true, target, delivery: 'awaiting_user',
        });
        setLocalStatus(
          attached
            ? `Đã điền caption và chọn ${attached} media tại ${targetName}. Kiểm tra preview rồi tự bấm Đăng.`
            : `Đã điền caption tại ${targetName}. Kiểm tra rồi tự bấm Đăng.`
        );
      } else if (payload.status === 'auto_ready') {
        const attached = Number(payload.mediaAttachedCount || 0);
        updateHistory(`Đang tự động đăng ${Number(payload.currentNumber || completed + 1)}/${total}`, {
          ok: true, target, delivery: 'submitting',
        });
        setLocalStatus(
          attached
            ? `Đã điền caption và xác nhận ${attached} media tại ${targetName}. Extension đang tự bấm Đăng.`
            : `Đã điền caption tại ${targetName}. Extension đang tự bấm Đăng.`
        );
      } else if (payload.status === 'submitting') {
        updateHistory(`Đang gửi ${completed + 1}/${total}`, {
          ok: true, target, delivery: 'submitting',
        });
        setLocalStatus(`Đang chờ Facebook xác nhận bài tại ${targetName}...`);
      } else if (payload.status === 'confirmed') {
        const outcome = ['published', 'pending_review'].includes(payload.outcome) ? payload.outcome : 'submitted';
        updateHistory(`Đã gửi ${completed}/${total}`, {
          ok: true, target, delivery: outcome,
          post_id: payload.postId ? String(payload.postId) : undefined,
          post_url: payload.postUrl ? String(payload.postUrl) : undefined,
        });
        const outcomeText = outcome === 'pending_review'
          ? 'đang chờ kiểm duyệt'
          : outcome === 'published' ? 'đã đăng' : 'đã gửi thao tác đăng';
        setLocalStatus(`Đã ghi nhận ${targetName}: ${outcomeText} (${completed}/${total}). Đang chuyển nơi tiếp theo...`);
      } else if (payload.status === 'resolving_references') {
        updateHistory(`Đang tự tìm link cho ${Number(payload.missingCount || 0)} bài`, undefined);
        setLocalStatus(`Đã đăng xong; extension đang tự mở lại nơi đăng để gắn link cho ${Number(payload.missingCount || 0)} bài còn thiếu.`);
      } else if (payload.status === 'done') {
        const finalResults: PublishResult[] = safeList<Record<string, unknown>>(payload.results).map((item) => ({
          ok: item.ok !== false,
          target: {
            type: item.type === 'page' ? 'page' : 'group',
            id: String(item.id || ''),
            name: String(item.name || item.id || ''),
          },
          delivery: String(item.delivery || 'submitted'),
          post_id: item.post_id ? String(item.post_id) : undefined,
          post_url: item.post_url ? String(item.post_url) : undefined,
          error: item.error ? String(item.error) : undefined,
        }));
        updateHistory(`Hoàn tất ${completed}/${total} · kiểm tra trạng thái từng nơi`, undefined, finalResults);
        void persistAssistedHistoryRef.current('done', finalResults).then((saved) => {
          saved.forEach((record) => {
            if (record.target_type === 'group' && record.delivery === 'pending_review') return;
            void resolveAndSyncFacebookPostRef.current(record, { automatic: true, allowManualFallback: false });
          });
        });
        setAssistedQueueBusy(false);
        setLocalStatus(`Hoàn tất đăng hỗ trợ ${completed}/${total} nơi. Xem trạng thái chi tiết trong lịch sử.`);
        updateTemplateRunRef.current(historyId, 'published', finalResults);
      } else if (payload.status === 'cancelled') {
        setHistory((prev) => prev.map((row) => row.id === historyId ? markFacebookQueueCancelled(row) : row));
        assistedQueueRequestRef.current = '';
        setAssistedQueueBusy(false);
        setLocalStatus('Đã hủy hàng đợi đăng Facebook. Các Group/Page còn lại sẽ không được mở tiếp.');
        updateTemplateRunRef.current(historyId, 'cancelled');
        void persistAssistedHistoryRef.current('cancelled', [], 'Người dùng đã hủy hàng đợi');
      } else if (payload.status === 'confirmation_timeout') {
        updateHistory(`Chưa xác nhận tại ${targetName}`, {
          ok: false, target, delivery: 'confirmation_timeout', error: 'Facebook chưa đóng hộp soạn bài sau 45 giây.',
        });
        setLocalStatus(`Facebook chưa xác nhận bài tại ${targetName}. Kiểm tra lỗi rồi bấm Đăng lại.`);
        void persistAssistedHistoryRef.current('failed', [{ ok: false, target, delivery: 'confirmation_timeout', error: 'Facebook chưa xác nhận thao tác đăng.' }]);
      } else if (payload.status === 'error') {
        updateHistory(`Lỗi tại ${targetName}`, {
          ok: false, target, delivery: 'failed', error: String(payload.error || 'không chuẩn bị được bài viết'),
        });
        setAssistedQueueBusy(false);
        setLocalStatus(`Extension dừng tại ${targetName}: ${payload.error || 'không chuẩn bị được bài viết'}`);
        updateTemplateRunRef.current(historyId, 'failed');
        void persistAssistedHistoryRef.current('failed', [{ ok: false, target, delivery: 'failed', error: String(payload.error || 'Không chuẩn bị được bài viết') }], String(payload.error || 'Không chuẩn bị được bài viết'));
      }
    };
    window.addEventListener('message', handleFacebookQueueProgress);
    return () => window.removeEventListener('message', handleFacebookQueueProgress);
  }, []);

  const selectedTargets = useMemo<PublishTarget[]>(() => {
    const groupTargets = groups
      .filter((group) => group.id && selectedGroups[group.id])
      .map((group) => ({ type: 'group' as const, id: group.id, name: group.name || group.id }));
    const pageTargets = pages
      .filter((page) => page.id && selectedPages[page.id])
      .map((page) => ({ type: 'page' as const, id: page.id, name: page.name || page.id }));
    return [...groupTargets, ...pageTargets];
  }, [groups, pages, selectedGroups, selectedPages]);

  const importedHistory = useMemo<HistoryRow[]>(() => {
    return (data.posts || []).map((post) => ({
      id: `pipeline-${post.id}`,
      title: post.article_title || 'Bản nháp content',
      content: post.content || '',
      mediaUrl: post.article_url || '',
      mediaUrls: post.media_urls || [],
      hashtags: post.hashtags || '',
      scheduledAt: post.scheduled_at || '',
      targets: (post.scheduled_targets || []).map((target) => ({
        type: target.type === 'page' ? 'page' : 'group',
        id: target.id || '-',
        name: target.name || target.id || '-',
      })),
      status: post.status === 'scheduled' && post.publish_interval_minutes
        ? `Đang chờ ${post.scheduled_target_index || 0}/${post.scheduled_targets?.length || 0} · ${post.publish_interval_minutes} phút/lượt`
        : post.status || 'draft',
      results: (post.publish_results || []).map((item) => ({
        ok: !!item.ok,
        target: { type: item.type === 'page' ? 'page' : 'group', id: item.id || '', name: item.name || item.id || '' },
        post_id: item.post_id,
        error: item.error,
        delivery: item.delivery,
      })),
      publisherName: post.created_by_staff_name || 'Không xác định',
      createdAt: post.created_at || post.updated_at || '',
    }));
  }, [data.posts]);

  const persistedFacebookHistory = useMemo<HistoryRow[]>(() => facebookPosts.map((post) => ({
    id: `facebook-${post.id}`,
    title: post.content?.split('\n').find(Boolean)?.slice(0, 100) || post.target_name || 'Bài Facebook',
    content: post.content || '',
    mediaUrl: post.media_urls?.[0] || '',
    mediaUrls: post.media_urls || [],
    hashtags: '',
    scheduledAt: '',
    targets: [{ type: post.target_type, id: post.target_id, name: post.target_name || post.target_id }],
    status: post.legacy_unverified ? 'Chưa xác minh · lịch sử cũ' : post.status,
    results: [{
      ok: post.legacy_unverified ? false : post.status !== 'failed',
      target: { type: post.target_type, id: post.target_id, name: post.target_name || post.target_id },
      post_id: post.facebook_post_id || undefined,
      error: post.error_message || undefined,
      delivery: post.legacy_unverified ? 'legacy_unverified' : post.delivery,
    }],
    publisherName: post.created_by_staff_name || post.created_by_staff_username || 'Không xác định',
    createdAt: post.published_at || post.created_at || '',
    facebookRecord: post,
  })), [facebookPosts]);

  const visibleHistory = useMemo(() => {
    const importedKeys = new Set([...persistedFacebookHistory, ...importedHistory].map(historyFingerprint));
    const persistedChromeIds = new Set(facebookPosts.filter((item) => item.source === 'chrome_extension').map((item) => `chrome-${item.source_post_id}`));
    const persistedPipelineIds = new Set(facebookPosts.filter((item) => ['content_pipeline', 'scheduled_pipeline'].includes(item.source || '')).map((item) => `pipeline-${item.source_post_id}`));
    const persistedRecordIds = new Set(facebookPosts.map((item) => item.id));
    const seen = new Set<string>();
    return [...persistedFacebookHistory, ...importedHistory, ...history].map((row) => {
      if (row.facebookRecord) return row;
      const facebookRecord = findFacebookRecordForHistory(row, facebookPosts);
      return facebookRecord ? { ...row, facebookRecord } : row;
    }).filter((row) => {
      if (!row.id.startsWith('facebook-') && row.facebookRecord?.id && persistedRecordIds.has(row.facebookRecord.id)) return false;
      if (row.id.startsWith('pipeline-') && importedKeys.has(historyFingerprint(row)) && persistedFacebookHistory.some((item) => historyFingerprint(item) === historyFingerprint(row))) return false;
      if (persistedPipelineIds.has(row.id)) return false;
      if (row.id.startsWith('local-') && importedKeys.has(historyFingerprint(row))) return false;
      if (persistedChromeIds.has(row.id)) return false;
      if (seen.has(row.id)) return false;
      seen.add(row.id);
      return true;
    });
  }, [facebookPosts, history, importedHistory, persistedFacebookHistory]);

  const invalidHistoryRange = Boolean(historyFromDate && historyToDate && historyFromDate > historyToDate);
  const filteredHistory = useMemo(() => {
    if (invalidHistoryRange) return [];
    return visibleHistory.filter((row) => {
      if (!historyFromDate && !historyToDate) return true;
      const dateKey = historyDateKey(row.createdAt);
      if (!dateKey) return false;
      if (historyFromDate && dateKey < historyFromDate) return false;
      if (historyToDate && dateKey > historyToDate) return false;
      return true;
    });
  }, [historyFromDate, historyToDate, invalidHistoryRange, visibleHistory]);
  const expandedFacebookRecord = useMemo(
    () => facebookPosts.find((item) => item.id === expandedComments),
    [expandedComments, facebookPosts],
  );

  async function loadTargets() {
    setLoadingTargets(true);
    setLocalStatus('');
    const errors: string[] = [];
    let groupRows: GroupRow[] = [];
    let pageRows: FbPage[] = [];

    try {
      const res = await api('/api/channels/publish-targets', { timeoutMs: 30000 });
      const payload = await readPayload(res);
      let storageLabel = '';
      if (!res.ok || payload.auth_required) {
        const msg = apiErrorMessage(res, payload);
        errors.push(msg || 'Không tải được nhóm/Page từ DB.');
      } else if (payload.ok === false) {
        errors.push(String(payload.error || 'Không tải được nhóm/Page từ DB.'));
      } else {
        groupRows = safeList<GroupRow>(payload.groups).filter((item) => item?.id);
        pageRows = safeList<FbPage>(payload.pages).filter((item) => item?.id);
        storageLabel = payload.storage === 'supabase' ? 'Supabase' : 'local';
        if (payload.storage === 'local' && !groupRows.length && !pageRows.length) {
          errors.push('Chưa có kênh trong DB. Vào Quản lý nhóm để thêm nhóm/Page.');
        }
      }

      if (groupRows.length || pageRows.length) {
        applyTargetRows(groupRows, pageRows, setGroups, setPages, setSelectedGroups, setSelectedPages);
        const parts = [
          groupRows.length ? `${groupRows.length} nhóm` : '',
          pageRows.length ? `${pageRows.length} Page` : '',
        ].filter(Boolean);
        setLocalStatus(parts.length && storageLabel ? `Đã tải ${parts.join(', ')} từ ${storageLabel}.` : parts.length ? `Đã tải ${parts.join(', ')}.` : '');
      } else if (initialGroups.length || initialPages.length) {
        applyTargetRows(
          initialGroups.filter((item) => item?.id),
          initialPages.filter((item) => item?.id),
          setGroups,
          setPages,
          setSelectedGroups,
          setSelectedPages,
        );
      } else {
        setGroups([]);
        setPages([]);
      }

      if (errors.length) {
        setLocalStatus(errors.join(' '));
      }
    } catch (error) {
      if (initialGroups.length || initialPages.length) {
        applyTargetRows(
          initialGroups.filter((item) => item?.id),
          initialPages.filter((item) => item?.id),
          setGroups,
          setPages,
          setSelectedGroups,
          setSelectedPages,
        );
      } else {
        setGroups([]);
        setPages([]);
      }
      setLocalStatus(`Lỗi kết nối khi tải nhóm/Page từ DB: ${formatFetchError(error)}`);
    } finally {
      setLoadingTargets(false);
    }
  }

  async function syncFacebookPagesFromActiveLogin() {
    if (syncingFacebookPages) return;
    setSyncingFacebookPages(true);
    setLocalStatus('Đang lấy các Page từ cookie Facebook đang lưu...');
    try {
      const response = await api('/api/channels/sync-facebook-pages', { method: 'POST', timeoutMs: 60000 });
      const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không lấy được Facebook Page');
      const syncedPages = safeList<{ target_id?: string; channel_name?: string; channel_type?: string; platform?: string }>(payload.channels)
        .filter((item) => String(item.platform || '').toLowerCase() === 'facebook'
          && ['page', 'fanpage'].includes(String(item.channel_type || '').toLowerCase())
          && item.target_id);
      await loadTargets();
      if (syncedPages.length) {
        setFacebookImportPageId((current) => current || String(syncedPages[0].target_id));
      }
      setLocalStatus(`Đã đồng bộ ${syncedPages.length} Facebook Page từ phiên đăng nhập hiện có.${payload.warning ? ` ${payload.warning}` : ''}`);
    } catch (error) {
      setLocalStatus(`Không kết nối được Facebook: ${formatFetchError(error)}`);
    } finally {
      setSyncingFacebookPages(false);
    }
  }

  async function importFacebookPagePosts() {
    if (!facebookImportPageId || importingFacebookPosts) return;
    setImportingFacebookPosts(true);
    setLocalStatus('Đang kéo 30 bài gần nhất và lưu vào lịch sử Facebook...');
    try {
      const response = await api('/api/facebook-pages/posts/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ page_id: facebookImportPageId, limit: 30 }),
        timeoutMs: 90000,
      });
      const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không kéo được bài từ Facebook');
      const posts = safeList<FacebookPublishedPost>(payload.posts);
      upsertFacebookPosts(posts);
      const commentsByPost = payload.comments_by_post && typeof payload.comments_by_post === 'object'
        ? payload.comments_by_post as Record<string, StoredPostComment[]>
        : {};
      setFacebookComments((previous) => ({ ...previous, ...commentsByPost }));
      if (posts[0]?.id) setExpandedComments(posts[0].id);
      setLocalStatus(`Đã kéo ${Number(payload.count || posts.length)} bài, ${Number(payload.comment_count || 0)} bình luận và nhận diện SĐT trong ${Number(payload.phone_comment_count || 0)} bình luận từ ${payload.page?.name || 'Facebook Page'}.${payload.warning ? ` ${payload.warning}` : ''}`);
    } catch (error) {
      setLocalStatus(`Không kéo được bài Facebook: ${formatFetchError(error)}`);
    } finally {
      setImportingFacebookPosts(false);
    }
  }

  function loadPreset(item: typeof PARTNER_POST_PRESETS[number]) {
    setTitle(item.title);
    setContent(item.content);
    setMediaUrl(item.mediaUrl);
    setPostMedia([]);
    setScheduledAt(item.scheduledAt);
    setLocalStatus('Đã nạp bài mẫu từ đối tác vào form. Có thể chỉnh lại rồi Đăng ngay hoặc Đặt lịch.');
  }

  function setAllTargets(checked: boolean) {
    setSelectedGroups(Object.fromEntries(groups.map((group) => [group.id, checked])));
    setSelectedPages(Object.fromEntries(pages.map((page) => [page.id, checked])));
  }

  function buildMessage(target?: PublishTarget) {
    const variant = target ? captionVariants[targetKey(target)] : '';
    return buildFacebookPostMessage({
      title,
      content: variant || content,
      hashtags,
    });
  }

  async function copyAndOpenTarget(target: PublishTarget) {
    const message = buildMessage(target);
    const facebookUrl = target.type === 'group'
      ? `https://www.facebook.com/groups/${target.id}`
      : `https://www.facebook.com/${target.id}`;
    window.open(facebookUrl, '_blank', 'noopener,noreferrer');
    try {
      await navigator.clipboard.writeText(message);
      setLocalStatus(`Đã sao chép caption và mở ${target.name || target.id}. Dán nội dung để đăng trực tiếp trên Facebook.`);
    } catch {
      setLocalStatus(`Đã mở ${target.name || target.id}, nhưng trình duyệt chặn sao chép. Hãy copy nội dung trong ô caption.`);
    }
  }

  async function startAssistedGroupQueue() {
    const assistedTargets = selectedTargets;
    if (!assistedTargets.length) {
      setLocalStatus('Chọn ít nhất một Facebook Group hoặc Page để đăng qua Chrome.');
      return;
    }
    const requestId = `facebook_queue_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    assistedQueueRequestRef.current = requestId;
    setAssistedQueueBusy(true);
    setLocalStatus(`Đang gửi ${assistedTargets.length} nơi sang Chrome Extension...`);
    const directMedia = directMediaItem(mediaUrl);
    const assistedMedia = postMedia.length ? postMedia : directMedia ? [directMedia] : [];
    const linkPreviewUrl = !assistedMedia.length ? mediaUrl.trim() : '';
    assistedQueuePayloadRef.current = {
      requestId,
      title,
      content,
      hashtags,
      mediaUrls: assistedMedia.map((item) => item.url),
      targets: assistedTargets,
    };
    const historyId = `chrome-${requestId}`;
    setHistory((prev) => [{
      id: historyId,
      title,
      content,
      mediaUrl,
      mediaUrls: assistedMedia.map((item) => item.url),
      hashtags,
      scheduledAt: '',
      targets: assistedTargets,
      status: 'Đang khởi tạo qua Chrome',
      results: [],
      publisherName: staffName || 'Không xác định',
      createdAt: new Date().toISOString(),
    }, ...prev.filter((row) => row.id !== historyId)].slice(0, 80));

    const response = await new Promise<ExtensionQueueResponse>((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', handleResponse);
        resolve({ ok: false, error: 'Không thấy extension phản hồi. Hãy cập nhật Seeding Fsolution Bridge lên 0.1.50 và tải lại trang.' });
      }, 6000);
      function handleResponse(event: MessageEvent) {
        if (event.source !== window) return;
        const payload = event.data || {};
        if (payload.source !== 'streal-tiktok-extension') return;
        if (payload.type !== 'STREAL_FACEBOOK_GROUP_QUEUE_RESPONSE' || payload.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener('message', handleResponse);
        resolve(payload);
      }
      window.addEventListener('message', handleResponse);
      window.postMessage({
        source: 'streal-web-page',
        type: 'STREAL_FACEBOOK_GROUP_QUEUE_REQUEST',
        requestId,
        payload: {
          tasks: assistedTargets.map((target, index) => ({
            taskId: `${requestId}_${index}`,
            type: target.type,
            id: target.id,
            name: target.name,
            message: [buildMessage(target), linkPreviewUrl].filter(Boolean).join('\n\n'),
            media: assistedMedia,
          })),
        },
      }, window.location.origin);
    });

    if (!response.ok) {
      setHistory((prev) => prev.map((row) => row.id === historyId
        ? {
            ...row,
            queueRequestId: String(response.activeRequestId || ''),
            status: `Lỗi khởi động: ${response.error || 'extension không phản hồi'}`,
          }
        : row));
      assistedQueueRequestRef.current = '';
      setAssistedQueueBusy(false);
      setLocalStatus(`Không khởi động được đăng qua Chrome: ${response.error || 'extension không phản hồi'}`);
      return;
    }
    void persistAssistedHistory('pending');
    saveCurrentAsTemplate({
      id: historyId,
      at: new Date().toISOString(),
      mode: 'chrome',
      targets: assistedTargets,
      status: 'submitting',
      publisherName: staffName || 'Không xác định',
    });
    setLocalStatus(
      `Đã giao ${response.targetCount || assistedTargets.length} nơi cho Chrome. `
      + 'Extension sẽ tự bấm Đăng, ghi trạng thái và chuyển sang nơi kế tiếp sau khi Facebook xác nhận.'
    );
  }

  async function cancelAssistedGroupQueue(row: HistoryRow) {
    const requestId = row.queueRequestId
      || (row.id.startsWith('chrome-') ? row.id.slice('chrome-'.length) : '');
    if (!requestId || cancellingHistoryIds[row.id]) return;
    if (!window.confirm('Hủy hàng đợi này? Các Group/Page chưa xử lý sẽ không được mở tiếp.')) return;

    setCancellingHistoryIds((prev) => ({ ...prev, [row.id]: true }));
    setLocalStatus('Đang yêu cầu Chrome hủy hàng đợi Facebook...');
    try {
      const response = await new Promise<ExtensionQueueResponse>((resolve) => {
        const timer = window.setTimeout(() => {
          window.removeEventListener('message', handleResponse);
          resolve({ ok: false, error: 'Không thấy extension phản hồi. Hãy cập nhật Seeding Fsolution Bridge lên 0.1.50 và tải lại trang.' });
        }, 6000);
        function handleResponse(event: MessageEvent) {
          if (event.source !== window) return;
          const payload = event.data || {};
          if (payload.source !== 'streal-tiktok-extension') return;
          if (payload.type !== 'STREAL_FACEBOOK_GROUP_QUEUE_CANCEL_RESPONSE' || payload.requestId !== requestId) return;
          window.clearTimeout(timer);
          window.removeEventListener('message', handleResponse);
          resolve(payload);
        }
        window.addEventListener('message', handleResponse);
        window.postMessage({
          source: 'streal-web-page',
          type: 'STREAL_FACEBOOK_GROUP_QUEUE_CANCEL_REQUEST',
          requestId,
        }, window.location.origin);
      });

      if (!response.ok) {
        setLocalStatus(`Không hủy được hàng đợi: ${response.error || 'extension không phản hồi'}`);
        return;
      }
      setHistory((prev) => prev.map((item) => item.id === row.id ? markFacebookQueueCancelled(item) : item));
      if (assistedQueueRequestRef.current === requestId) {
        assistedQueueRequestRef.current = '';
        setAssistedQueueBusy(false);
      }
      setLocalStatus(response.alreadyStopped
        ? 'Hàng đợi cũ không còn chạy; đã cập nhật dòng lịch sử thành Đã hủy.'
        : 'Đã hủy hàng đợi. Các Group/Page còn lại sẽ không được mở tiếp.');
    } finally {
      setCancellingHistoryIds((prev) => {
        const next = { ...prev };
        delete next[row.id];
        return next;
      });
    }
  }

  async function exportPostHistoryExcel() {
    if (invalidHistoryRange || !filteredHistory.length || historyExporting) return;
    setHistoryExporting(true);
    setHistoryExportError('');
    try {
      const { default: writeXlsxFile } = await import('write-excel-file/browser');
      const header = (value: string) => ({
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
      const textCell = (value: unknown, wrap = false) => ({
        value: String(value ?? ''),
        type: String,
        format: '@',
        wrap,
        alignVertical: 'top' as const,
        borderColor: '#D9E1EC',
        borderStyle: 'thin' as const,
      });
      const numberCell = (value: number, backgroundColor = '') => ({
        value,
        type: Number,
        align: 'center' as const,
        alignVertical: 'center' as const,
        backgroundColor: backgroundColor || undefined,
        borderColor: '#D9E1EC',
        borderStyle: 'thin' as const,
      });
      const percentageCell = (value: number) => ({
        value,
        type: Number,
        format: '0.0%',
        align: 'center' as const,
        alignVertical: 'center' as const,
        borderColor: '#D9E1EC',
        borderStyle: 'thin' as const,
      });

      const historySheet: SheetData = [
        [
          header('STT'),
          header('Thời gian'),
          header('Người đăng'),
          header('Tiêu đề'),
          header('Nội dung'),
          header('Media'),
          header('Lịch đăng'),
          header('Nơi đăng'),
          header('Trạng thái'),
          header('Kết quả từng nơi'),
          header('Reaction'),
          header('Comment'),
          header('Share'),
          header('Tổng tương tác'),
        ],
        ...filteredHistory.map((row, index) => {
          const fbMatch = row.facebookRecord || facebookPosts.find((post) => `facebook-${post.id}` === row.id);
          return [
            numberCell(index + 1),
            textCell(formatDateTime(row.createdAt)),
            textCell(row.publisherName || 'Không xác định'),
            textCell(row.title || 'Bài đăng', true),
            textCell(row.content || '', true),
            textCell(row.mediaUrls?.length ? `${row.mediaUrls.length} media` : row.mediaUrl || ''),
            textCell(formatDateTime(row.scheduledAt)),
            textCell(row.targets.map((target) => target.name || target.id).join(', '), true),
            textCell(displayPostStatus(row.status), true),
            textCell(row.targets.map((target) => {
              const result = row.results?.find((item) => targetKey(item.target) === targetKey(target));
              return `${target.name || target.id}: ${deliveryLabel(result)}`;
            }).join(' · '), true),
            fbMatch?.reaction_count != null ? numberCell(fbMatch.reaction_count) : textCell('—'),
            fbMatch?.comment_count != null ? numberCell(fbMatch.comment_count) : textCell('—'),
            fbMatch?.share_count != null ? numberCell(fbMatch.share_count) : textCell('—'),
            fbMatch?.total_interactions != null ? numberCell(fbMatch.total_interactions) : textCell('—'),
          ];
        }),
      ];

      type PublisherStats = {
        name: string;
        posts: number;
        completedPosts: number;
        targets: number;
        successfulTargets: number;
        failedTargets: number;
        cancelledTargets: number;
        pendingTargets: number;
        totalReactions: number;
        totalComments: number;
        totalShares: number;
      };
      const statsByPublisher = new Map<string, PublisherStats>();
      filteredHistory.forEach((row) => {
        const name = row.publisherName || 'Không xác định';
        const key = name.trim().toLocaleLowerCase('vi') || 'không xác định';
        const stats = statsByPublisher.get(key) || {
          name,
          posts: 0,
          completedPosts: 0,
          targets: 0,
          successfulTargets: 0,
          failedTargets: 0,
          cancelledTargets: 0,
          pendingTargets: 0,
          totalReactions: 0,
          totalComments: 0,
          totalShares: 0,
        };
        stats.posts += 1;
        stats.targets += row.targets.length;
        let rowSuccessfulTargets = 0;
        row.targets.forEach((target) => {
          const result = row.results?.find((item) => targetKey(item.target) === targetKey(target));
          const state = publishResultPerformance(result);
          if (state === 'success') {
            stats.successfulTargets += 1;
            rowSuccessfulTargets += 1;
          } else if (state === 'failed') {
            stats.failedTargets += 1;
          } else if (state === 'cancelled') {
            stats.cancelledTargets += 1;
          } else {
            stats.pendingTargets += 1;
          }
        });
        if (rowSuccessfulTargets > 0 || /^(đã đăng|hoàn tất)/i.test(row.status.trim())) stats.completedPosts += 1;

        // Accumulate metrics from matched facebook posts
        const fbMatch = row.facebookRecord || facebookPosts.find((post) => `facebook-${post.id}` === row.id);
        if (fbMatch) {
          stats.totalReactions += fbMatch.reaction_count ?? 0;
          stats.totalComments += fbMatch.comment_count ?? 0;
          stats.totalShares += fbMatch.share_count ?? 0;
        }

        statsByPublisher.set(key, stats);
      });
      const publisherStats = [...statsByPublisher.values()].sort((left, right) => left.name.localeCompare(right.name, 'vi'));
      const totals = publisherStats.reduce((sum, item) => ({
        posts: sum.posts + item.posts,
        completedPosts: sum.completedPosts + item.completedPosts,
        targets: sum.targets + item.targets,
        successfulTargets: sum.successfulTargets + item.successfulTargets,
        failedTargets: sum.failedTargets + item.failedTargets,
        cancelledTargets: sum.cancelledTargets + item.cancelledTargets,
        pendingTargets: sum.pendingTargets + item.pendingTargets,
        totalReactions: sum.totalReactions + item.totalReactions,
        totalComments: sum.totalComments + item.totalComments,
        totalShares: sum.totalShares + item.totalShares,
      }), {
        posts: 0,
        completedPosts: 0,
        targets: 0,
        successfulTargets: 0,
        failedTargets: 0,
        cancelledTargets: 0,
        pendingTargets: 0,
        totalReactions: 0,
        totalComments: 0,
        totalShares: 0,
      });
      const performanceSheet: SheetData = [
        [
          header('Người đăng'),
          header('Tổng bài'),
          header('Bài hoàn tất'),
          header('Tổng nơi đăng'),
          header('Nơi thành công'),
          header('Nơi lỗi'),
          header('Nơi đã hủy'),
          header('Nơi đang chờ'),
          header('Tỷ lệ thành công'),
          header('Tổng Reaction'),
          header('Tổng Comment'),
          header('Tổng Share'),
          header('TB tương tác/bài'),
        ],
        ...publisherStats.map((item) => [
          textCell(item.name),
          numberCell(item.posts),
          numberCell(item.completedPosts),
          numberCell(item.targets),
          numberCell(item.successfulTargets, '#DCFCE7'),
          numberCell(item.failedTargets, '#FEE2E2'),
          numberCell(item.cancelledTargets, '#FEF3C7'),
          numberCell(item.pendingTargets),
          percentageCell(item.targets ? item.successfulTargets / item.targets : 0),
          numberCell(item.totalReactions),
          numberCell(item.totalComments),
          numberCell(item.totalShares),
          numberCell(item.posts ? Math.round((item.totalReactions + item.totalComments + item.totalShares) / item.posts) : 0),
        ]),
        [
          { ...textCell('TỔNG'), fontWeight: 'bold' as const, backgroundColor: '#DBEAFE' },
          numberCell(totals.posts, '#DBEAFE'),
          numberCell(totals.completedPosts, '#DBEAFE'),
          numberCell(totals.targets, '#DBEAFE'),
          numberCell(totals.successfulTargets, '#DCFCE7'),
          numberCell(totals.failedTargets, '#FEE2E2'),
          numberCell(totals.cancelledTargets, '#FEF3C7'),
          numberCell(totals.pendingTargets, '#DBEAFE'),
          percentageCell(totals.targets ? totals.successfulTargets / totals.targets : 0),
          numberCell(totals.totalReactions, '#DBEAFE'),
          numberCell(totals.totalComments, '#DBEAFE'),
          numberCell(totals.totalShares, '#DBEAFE'),
          numberCell(totals.posts ? Math.round((totals.totalReactions + totals.totalComments + totals.totalShares) / totals.posts) : 0, '#DBEAFE'),
        ],
      ];

      await writeXlsxFile([
        {
          sheet: 'Lịch sử đăng bài',
          data: historySheet,
          columns: [
            { width: 7 }, { width: 21 }, { width: 24 }, { width: 32 }, { width: 55 },
            { width: 30 }, { width: 21 }, { width: 42 }, { width: 28 }, { width: 60 },
            { width: 14 }, { width: 14 }, { width: 12 }, { width: 18 },
          ],
          stickyRowsCount: 1,
          orientation: 'landscape' as const,
          showGridLines: false,
        },
        {
          sheet: 'Hiệu suất Sale',
          data: performanceSheet,
          columns: [
            { width: 28 }, { width: 14 }, { width: 16 }, { width: 18 }, { width: 18 },
            { width: 14 }, { width: 16 }, { width: 16 }, { width: 20 },
            { width: 16 }, { width: 16 }, { width: 14 }, { width: 20 },
          ],
          stickyRowsCount: 1,
          orientation: 'landscape' as const,
          showGridLines: false,
        },
      ], {
        fontFamily: 'Arial',
        fontSize: 11,
      }).toFile(`lich-su-dang-bai_${historyFromDate || 'tat-ca'}_${historyToDate || 'tat-ca'}.xlsx`);
    } catch (error) {
      setHistoryExportError(error instanceof Error ? error.message : 'Không xuất được file Excel');
    } finally {
      setHistoryExporting(false);
    }
  }

  async function collectFacebookMetricsWithExtension(record: FacebookPublishedPost): Promise<ExtensionMetricsResponse> {
    if (!record.post_url) return { ok: false, error: 'Bài chưa có permalink Facebook để extension mở.' };
    const requestId = `facebook_metrics_${record.id}_${Date.now()}`;
    return new Promise<ExtensionMetricsResponse>((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', handleResponse);
        resolve({ ok: false, error: 'Extension không phản hồi. Hãy cập nhật bản 0.1.50 và tải lại tab F-Solution/Facebook.' });
      }, 60000);
      function handleResponse(event: MessageEvent) {
        if (event.source !== window) return;
        const payload = event.data || {};
        if (payload.source !== 'streal-tiktok-extension') return;
        if (payload.type !== 'STREAL_FACEBOOK_POST_METRICS_RESPONSE' || payload.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener('message', handleResponse);
        resolve(payload);
      }
      window.addEventListener('message', handleResponse);
      window.postMessage({
        source: 'streal-web-page',
        type: 'STREAL_FACEBOOK_POST_METRICS_REQUEST',
        requestId,
        payload: { postUrl: record.post_url, message: record.content || '' },
      }, window.location.origin);
    });
  }

  async function findFacebookReferenceWithExtension(record: FacebookPublishedPost): Promise<ExtensionReferenceResponse> {
    const requestId = `facebook_reference_${record.id}_${Date.now()}`;
    return new Promise<ExtensionReferenceResponse>((resolve) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener('message', handleResponse);
        resolve({ ok: false, error: 'Extension không phản hồi. Hãy cập nhật bản 0.1.50 và tải lại tab F-Solution/Facebook.' });
      }, 60000);
      function handleResponse(event: MessageEvent) {
        if (event.source !== window) return;
        const payload = event.data || {};
        if (payload.source !== 'streal-tiktok-extension') return;
        if (payload.type !== 'STREAL_FACEBOOK_POST_REFERENCE_RESPONSE' || payload.requestId !== requestId) return;
        window.clearTimeout(timer);
        window.removeEventListener('message', handleResponse);
        resolve(payload);
      }
      window.addEventListener('message', handleResponse);
      window.postMessage({
        source: 'streal-web-page',
        type: 'STREAL_FACEBOOK_POST_REFERENCE_REQUEST',
        requestId,
        payload: {
          targetType: record.target_type,
          targetId: record.target_id,
          message: record.content || '',
        },
      }, window.location.origin);
    });
  }

  async function fetchFacebookMetrics(record: FacebookPublishedPost): Promise<FacebookPublishedPost> {
    const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/refresh`, { method: 'POST' });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không cập nhật được tương tác');
    upsertFacebookPost(payload.post as FacebookPublishedPost);
    return payload.post as FacebookPublishedPost;
  }

  async function fetchFacebookComments(record: FacebookPublishedPost) {
    const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/comments`, { method: 'POST' });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không lấy được comment');
    const comments = safeList<StoredPostComment>(payload.comments);
    setFacebookComments((prev) => ({ ...prev, [record.id]: comments }));
    return { count: Number(payload.count || comments.length), comments };
  }

  async function saveFacebookReference(
    record: FacebookPublishedPost,
    postUrl: string,
    delivery = 'manual_reference',
    options: { verifiedContent?: boolean; verifyWithFeed?: boolean } = {},
  ): Promise<FacebookPublishedPost> {
    const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/reference`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_url: postUrl.trim(),
        delivery,
        verified_content: options.verifiedContent !== false,
        verify_with_feed: options.verifyWithFeed === true,
      }),
    });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không gắn được link bài Facebook');
    upsertFacebookPost(payload.post as FacebookPublishedPost);
    return payload.post as FacebookPublishedPost;
  }

  async function attachManualFacebookReference(record: FacebookPublishedPost, suppliedPostUrl = '') {
    if (facebookHistoryBusy[record.id]) return;
    const postUrl = String(suppliedPostUrl || facebookManualLinks[record.id] || '').trim();
    if (!postUrl) {
      setLocalStatus('Dán permalink bài Facebook trước khi bấm Gắn link.');
      return;
    }
    setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: true }));
    setLocalStatus('Đang xác minh permalink bằng feed Facebook và lưu...');
    try {
      let validation: ExtensionPostDataResponse | null = null;
      let resolved: FacebookPublishedPost;
      try {
        resolved = await saveFacebookReference(record, postUrl, 'manual_reference', {
          verifiedContent: false,
          verifyWithFeed: true,
        });
      } catch (feedVerifyError) {
        validation = await requestFacebookPostDataFromExtension({
          ...record,
          facebook_post_id: null,
          post_url: postUrl,
        });
        if (!validation.ok) {
          throw new Error(`feed: ${formatFetchError(feedVerifyError)} · extension: ${validation.error || 'không mở được permalink Facebook'}`);
        }
        const verifiedPostUrl = validation.postUrl || postUrl;
        resolved = await saveFacebookReference(record, verifiedPostUrl, 'manual_reference');
      }
      setFacebookManualLinks((prev) => ({ ...prev, [record.id]: '' }));
      try {
        const feedResult = await saveFacebookFeedData(resolved, true);
        setLocalStatus(`Đã gắn permalink và đồng bộ từ feed Facebook: ${feedResult.post.total_interactions ?? 0} tương tác, ${feedResult.count} comment.`);
      } catch (feedError) {
        if (validation?.ok) {
          try {
            const browserResult = await saveFacebookBrowserData(resolved, validation);
            setLocalStatus(`Đã gắn permalink, chuyển sang Đã đăng và lưu ${browserResult.count} comment từ giao diện Facebook.`);
          } catch (browserError) {
            setLocalStatus(`Đã gắn permalink và chuyển sang Đã đăng; chưa đọc được tương tác: feed: ${formatFetchError(feedError)} · extension: ${formatFetchError(browserError)}`);
          }
        } else {
          setLocalStatus(`Đã gắn permalink và chuyển sang Đã đăng; chưa đọc được tương tác từ feed: ${formatFetchError(feedError)}`);
        }
      }
    } catch (error) {
      setLocalStatus(`Không gắn được permalink: ${formatFetchError(error)}`);
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
    }
  }

  async function pasteAndAttachFacebookReference(record: FacebookPublishedPost) {
    if (facebookHistoryBusy[record.id]) return;
    try {
      let postUrl = '';
      try {
        postUrl = String(await navigator.clipboard.readText()).trim();
      } catch {}
      if (!postUrl) postUrl = await readClipboardFromExtension();
      if (!postUrl) throw new Error('Clipboard chưa có link Facebook');
      setFacebookManualLinks((prev) => ({ ...prev, [record.id]: postUrl }));
      await attachManualFacebookReference(record, postUrl);
    } catch (error) {
      setLocalStatus(`Không dán được link từ clipboard: ${formatFetchError(error)}`);
    }
  }

  async function saveFacebookBrowserData(record: FacebookPublishedPost, extension: ExtensionPostDataResponse) {
    const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/browser-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_url: extension.postUrl || facebookRecordPostUrl(record),
        verified_content: extension.ok === true,
        reaction_count: extension.reactionCount,
        comment_count: extension.commentCount,
        share_count: extension.shareCount,
        comments: extension.comments || [],
      }),
    });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Server không lưu được dữ liệu extension');
    const comments = safeList<StoredPostComment>(payload.comments);
    upsertFacebookPost(payload.post as FacebookPublishedPost);
    setFacebookComments((prev) => ({ ...prev, [record.id]: comments }));
    return { post: payload.post as FacebookPublishedPost, count: Number(payload.count || comments.length), comments };
  }

  async function saveFacebookFeedData(record: FacebookPublishedPost, includeComments = true) {
    const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/feed-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ include_comments: includeComments }),
    });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'Server không đồng bộ được từ feed Facebook');
    const comments = safeList<StoredPostComment>(payload.comments);
    const post = payload.post as FacebookPublishedPost;
    upsertFacebookPost(post);
    setFacebookComments((prev) => ({ ...prev, [record.id]: comments, [post.id]: comments }));
    const count = Number(payload.total_count ?? payload.count ?? comments.length);
    return { post, count, comments };
  }

  async function restoreFacebookRecordFromHistory(row: HistoryRow): Promise<FacebookPublishedPost | null> {
    if (row.facebookRecord) return row.facebookRecord;
    if (!row.targets.length) return null;
    const reqId = row.id.replace(/^(chrome|pipeline|local)-/, '') || `history_${Date.now()}`;
    const isFailed = historyPillClass(row.status) === 'pill-danger';
    const response = await api('/api/facebook-posts/extension-result', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request_id: reqId,
        content: buildFacebookPostMessage({
          title: row.title,
          content: row.content,
          hashtags: row.hashtags,
        }),
        hashtags: row.hashtags,
        media_urls: row.mediaUrls?.length ? row.mediaUrls : row.mediaUrl ? [row.mediaUrl] : [],
        targets: row.targets,
        status: isFailed ? 'failed' : 'success',
        results: (row.results || []).map((item) => ({ ...item, ...item.target, target: undefined })),
      }),
    });
    const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
    const saved = safeList<FacebookPublishedPost>(payload.posts);
    if (!response.ok || !payload.ok || !saved.length) return null;
    upsertFacebookPosts(saved);
    return saved[0];
  }

  async function autoAttachHistoryReference(row: HistoryRow) {
    if (facebookHistoryBusy[row.id]) return;
    setFacebookHistoryBusy((prev) => ({ ...prev, [row.id]: true }));
    setLocalStatus('Đang đồng bộ record Facebook...');
    try {
      const record = await restoreFacebookRecordFromHistory(row);
      if (!record) return;
      await resolveAndSyncFacebookPost(record, {
        automatic: false,
        allowManualFallback: true,
        forceReference: Boolean(record.facebook_post_id),
      });
    } catch (error) {
      setLocalStatus(`Không tự tìm được link: ${formatFetchError(error)}`);
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [row.id]: false }));
    }
  }

  async function fetchFacebookBrowserData(record: FacebookPublishedPost) {
    if (!record.post_url && !record.facebook_post_id) throw new Error('Bài chưa có permalink/Post ID Facebook để đồng bộ.');
    try {
      if (!record.post_url) throw new Error('Bài chưa có permalink Facebook để extension mở.');
      const extension = await requestFacebookPostDataFromExtension(record);
      if (!extension.ok) throw new Error(extension.error || 'Extension không đọc được dữ liệu bài Facebook');
      let resolved = record;
      if (!resolved.facebook_post_id && extension.postUrl) {
        resolved = await saveFacebookReference(resolved, extension.postUrl, 'extension_reference');
      }
      return saveFacebookBrowserData(resolved, extension);
    } catch (extensionError) {
      try {
        return await saveFacebookFeedData(record, true);
      } catch (feedError) {
        throw new Error(`extension: ${formatFetchError(extensionError)} · feed: ${formatFetchError(feedError)}`);
      }
    }
  }

  async function resolveAndSyncFacebookPost(
    record: FacebookPublishedPost,
    options: { automatic?: boolean; allowManualFallback?: boolean; forceReference?: boolean } = {},
  ) {
    if (facebookHistoryBusy[record.id]) return;
    const automatic = options.automatic === true;
    const allowManualFallback = options.allowManualFallback !== false;
    const forceReference = options.forceReference === true;
    setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: true }));
    if (!automatic) setLocalStatus('Đang tự tìm bài Facebook, gắn permalink và rà soát comment...');
    const errors: string[] = [];
    try {
      if (record.target_type === 'group') {
        try {
          const feedResult = await saveFacebookFeedData(record, true);
          if (!automatic) {
            setExpandedComments(feedResult.post.id);
            setLocalStatus(`Đã đồng bộ từ feed Facebook như mục Quản lý: ${feedResult.post.total_interactions ?? 0} tương tác, ${feedResult.count} comment.`);
          }
          return;
        } catch (feedError) {
          errors.push(`feed: ${formatFetchError(feedError)}`);
        }
      }
      let resolved = forceReference ? { ...record, facebook_post_id: null, post_url: '' } : record;
      let verifiedGroupData: ExtensionPostDataResponse | null = null;
      if (!resolved.facebook_post_id && resolved.target_type === 'page') {
        const response = await api(`/api/facebook-posts/${encodeURIComponent(record.id)}/resolve`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ force: forceReference }),
        });
        const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
        if (response.ok && payload.ok && payload.post) {
          resolved = payload.post as FacebookPublishedPost;
          upsertFacebookPost(resolved);
        } else if (payload.error) {
          errors.push(String(payload.error));
        }
      }

      if (!resolved.facebook_post_id) {
        const extensionResult = automatic
          ? await findFacebookReferenceWithExtension(record)
          : await requestFacebookReferenceFromExtension(record);
        if (extensionResult.ok && extensionResult.postUrl) {
          let verifiedPostUrl = extensionResult.postUrl;
          if (record.target_type === 'group') {
            verifiedGroupData = await requestFacebookPostDataFromExtension({
              ...record,
              facebook_post_id: null,
              post_url: verifiedPostUrl,
            });
            if (!verifiedGroupData.ok) {
              throw new Error(verifiedGroupData.error || 'Extension chưa xác minh được nội dung permalink vừa tìm thấy');
            }
            verifiedPostUrl = verifiedGroupData.postUrl || verifiedPostUrl;
          }
          resolved = await saveFacebookReference(
            record,
            verifiedPostUrl,
            automatic ? 'auto_resolved' : 'manual_reference',
          );
          errors.length = 0;
        } else if (extensionResult.error) {
          errors.push(extensionResult.error);
        }
      }

      if (!resolved.facebook_post_id) {
        if (!automatic) {
          const manualHint = allowManualFallback ? ' Dán permalink vào ô Gắn link của bài này để xử lý chắc chắn.' : '';
          setLocalStatus(`Chưa tự tìm được link: ${errors.at(-1) || 'Facebook không trả permalink.'}.${manualHint}`);
        }
        return;
      }

      let synced = resolved;
      let browserFallbackAttempted = false;
      let commentCount: number | null = null;
      if (resolved.target_type === 'group') {
        browserFallbackAttempted = true;
        try {
          const browserResult = verifiedGroupData
            ? await saveFacebookBrowserData(resolved, verifiedGroupData)
            : await fetchFacebookBrowserData(resolved);
          synced = browserResult.post;
          commentCount = browserResult.count;
        } catch (browserError) {
          errors.push(`extension: ${formatFetchError(browserError)}`);
        }
      } else {
        try {
          synced = await fetchFacebookMetrics(resolved);
        } catch (error) {
          const graphError = formatFetchError(error);
          browserFallbackAttempted = true;
          try {
            const browserResult = await fetchFacebookBrowserData(resolved);
            synced = browserResult.post;
            commentCount = browserResult.count;
          } catch (browserError) {
            errors.push(`tương tác: ${graphError}`);
            errors.push(`extension: ${formatFetchError(browserError)}`);
          }
        }
      }
      if (commentCount === null) {
        try {
          const result = await fetchFacebookComments(synced);
          commentCount = result.count;
        } catch (error) {
          const graphError = formatFetchError(error);
          if (!browserFallbackAttempted) {
            browserFallbackAttempted = true;
            try {
              const browserResult = await fetchFacebookBrowserData(synced);
              synced = browserResult.post;
              commentCount = browserResult.count;
            } catch (browserError) {
              errors.push(`comment: ${graphError}`);
              errors.push(`extension: ${formatFetchError(browserError)}`);
            }
          } else {
            errors.push(`comment: ${graphError}`);
          }
        }
      }
      const summary = commentCount === null ? '' : `, đã rà ${commentCount} comment`;
      setLocalStatus(errors.length
        ? `Đã tự gắn bài${summary}; một số dữ liệu chưa đọc được (${errors.join(' · ')}).`
        : `Đã tự gắn link, cập nhật tương tác${summary}.`);
    } catch (error) {
      if (!automatic) setLocalStatus(`Không tự gắn/đồng bộ được: ${formatFetchError(error)}`);
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
    }
  }
  resolveAndSyncFacebookPostRef.current = resolveAndSyncFacebookPost;
  async function refreshFacebookMetrics(record: FacebookPublishedPost) {
    setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: true }));
    setLocalStatus('Đang cập nhật tương tác từ Facebook...');
    if (record.target_type === 'group') {
      try {
        const feedResult = await saveFacebookFeedData(record, true);
        setLocalStatus(`Đã đồng bộ từ feed Facebook như mục Quản lý: ${feedResult.post.total_interactions ?? 0} tương tác, ${feedResult.count} comment.`);
      } catch (error) {
        setLocalStatus('Feed Facebook chưa trả dữ liệu, extension đang mở bài để đọc trực tiếp...');
        try {
          const browserResult = await fetchFacebookBrowserData(record);
          setLocalStatus(`Đã đọc trực tiếp bài Group: ${browserResult.post.total_interactions ?? 0} tương tác, ${browserResult.count} comment.`);
        } catch (browserError) {
          setLocalStatus(`Không cập nhật được tương tác Group. Feed: ${formatFetchError(error)} · Extension: ${formatFetchError(browserError)}`);
        }
      } finally {
        setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
      }
      return;
    }
    try {
      await fetchFacebookMetrics(record);
      setLocalStatus('Đã cập nhật like/reaction, comment và share từ dữ liệu Facebook hiện có.');
    } catch (error) {
      const graphError = formatFetchError(error);
      setLocalStatus('Facebook API không cấp metrics; extension đang mở bài để đọc trực tiếp...');
      try {
        const browserResult = await fetchFacebookBrowserData(record);
        setLocalStatus(`Đã đọc trực tiếp bài Facebook: ${browserResult.post.total_interactions ?? 0} tương tác, ${browserResult.count} comment.`);
      } catch (browserError) {
        setLocalStatus(`Không cập nhật được tương tác. API: ${graphError} · Extension: ${formatFetchError(browserError)}`);
      }
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
    }
  }

  async function attachFacebookReference(record: FacebookPublishedPost) {
    if (record.post_url && record.status !== 'success') {
      await attachManualFacebookReference(record, record.post_url);
      return;
    }
    await resolveAndSyncFacebookPost(record, {
      automatic: false,
      allowManualFallback: true,
      forceReference: Boolean(record.facebook_post_id),
    });
  }

  async function autoAttachFacebookReference(record: FacebookPublishedPost) {
    setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: true }));
    setLocalStatus('Đang tự tìm bài khớp nội dung trên Facebook...');
    try {
      const reference = await findFacebookReferenceWithExtension(record);
      if (!reference.ok || !reference.postUrl) throw new Error(reference.error || 'Không tìm thấy link bài Facebook');
      await saveFacebookReference(record, reference.postUrl, 'extension_reference');
      setLocalStatus('Đã tự tìm và gắn link bài Facebook.');
    } catch (error) {
      setLocalStatus(`Không tự tìm được link: ${formatFetchError(error)}`);
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
    }
  }

  async function collectFacebookComments(record: FacebookPublishedPost) {
    setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: true }));
    setLocalStatus('Đang thu thập comment Facebook...');
    if (record.target_type === 'group') {
      try {
        const feedResult = await saveFacebookFeedData(record, true);
        setExpandedComments(feedResult.post.id);
        setLocalStatus(`Đã lấy ${feedResult.count} comment Group và tự tạo/cập nhật lead cho từng commenter.`);
      } catch (error) {
        setLocalStatus('Feed Facebook chưa trả comment, extension đang mở bài để đọc trực tiếp...');
        try {
          const browserResult = await fetchFacebookBrowserData(record);
          setExpandedComments(browserResult.post.id);
          setLocalStatus(`Đã đọc ${browserResult.count} comment Group và tự tạo/cập nhật lead cho từng commenter.`);
        } catch (browserError) {
          setLocalStatus(`Không lấy được comment Group. Feed: ${formatFetchError(error)} · Extension: ${formatFetchError(browserError)}`);
        }
      } finally {
        setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
      }
      return;
    }
    try {
      const result = await fetchFacebookComments(record);
      setExpandedComments(record.id);
      setLocalStatus(`Đã lưu ${result.count} comment và tự tạo/cập nhật lead; người chưa có SĐT vẫn vào danh sách tiềm năng.`);
    } catch (error) {
      const graphError = formatFetchError(error);
      setLocalStatus('Facebook API không cấp comment; extension đang mở bài để đọc trực tiếp...');
      try {
        const browserResult = await fetchFacebookBrowserData(record);
        setExpandedComments(record.id);
        setLocalStatus(`Đã đọc ${browserResult.count} comment trực tiếp và tự tạo/cập nhật lead cho từng commenter.`);
      } catch (browserError) {
        setLocalStatus(`Không lấy được comment. API: ${graphError} · Extension: ${formatFetchError(browserError)}`);
      }
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [record.id]: false }));
    }
  }

  async function createLeadFromFacebookComment(recordId: string, comment: StoredPostComment) {
    if (!comment.post_id || !comment.comment_id) return;
    setFacebookHistoryBusy((prev) => ({ ...prev, [`comment-${comment.comment_id}`]: true }));
    try {
      const response = await api('/api/leads/from-comments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: comment.source || 'facebook', post_id: comment.post_id, comment_id: comment.comment_id, include_without_phone: true }),
      });
      const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không tạo được Lead');
      setFacebookComments((prev) => ({ ...prev, [recordId]: (prev[recordId] || []).map((item) => item.comment_id === comment.comment_id ? { ...item, lead_exists: true } : item) }));
      setLocalStatus(payload.new_count ? 'Đã tạo Lead từ commenter.' : 'Commenter đã có trong CRM, không tạo bản ghi trùng.');
    } catch (error) {
      setLocalStatus(`Không tạo được Lead: ${formatFetchError(error)}`);
    } finally {
      setFacebookHistoryBusy((prev) => ({ ...prev, [`comment-${comment.comment_id}`]: false }));
    }
  }

  async function replyToFacebookComment(record: FacebookPublishedPost | undefined, comment: StoredPostComment) {
    const commentId = String(comment.comment_id || '').trim();
    const key = commentId || `${comment.author_name || 'comment'}-${comment.created_time || ''}`;
    const message = String(facebookReplyDrafts[key] || '').trim();
    if (!commentId) {
      setFacebookReplyStatus((prev) => ({ ...prev, [key]: 'Comment này chưa có ID để trả lời.' }));
      return;
    }
    if (!message) {
      setFacebookReplyStatus((prev) => ({ ...prev, [key]: 'Nhập nội dung trả lời.' }));
      return;
    }
    setFacebookReplyBusy((prev) => ({ ...prev, [key]: true }));
    setFacebookReplyStatus((prev) => ({ ...prev, [key]: 'Đang gửi trả lời...' }));
    try {
      const response = await api('/api/post-comments/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          comment_id: commentId,
          post_id: comment.post_id || record?.facebook_post_id || '',
          group_id: comment.group_id || record?.target_id || '',
          post_url: comment.post_url || record?.post_url || '',
          message,
          page_id: record?.facebook_page_id || (record?.target_type === 'page' ? record.target_id : ''),
          source: comment.source || (record?.target_type === 'page' ? 'facebook_page' : 'facebook'),
          depth: comment.depth || 0,
          customer_name: comment.author_name || '',
          customer_need: comment.message || record?.content || '',
        }),
        timeoutMs: 60000,
      });
      const payload = await response.json().catch(() => ({ ok: false, error: `Server lỗi ${response.status}` }));
      if (!response.ok || !payload.ok) throw new Error(payload.error || 'Không gửi được trả lời');
      setFacebookReplyDrafts((prev) => ({ ...prev, [key]: '' }));
      setFacebookReplyStatus((prev) => ({ ...prev, [key]: payload.warning ? `Đã trả lời. ${payload.warning}` : 'Đã trả lời trực tiếp từ web.' }));
      setLocalStatus('Đã trả lời comment trực tiếp từ web.');
    } catch (error) {
      setFacebookReplyStatus((prev) => ({ ...prev, [key]: `Không gửi được: ${formatFetchError(error)}` }));
    } finally {
      setFacebookReplyBusy((prev) => ({ ...prev, [key]: false }));
    }
  }

  function renderFacebookCommentsPanel(record?: FacebookPublishedPost) {
    const recordId = record?.id || expandedComments;
    const comments = facebookComments[recordId] || [];
    const commentMetric = record?.comment_count ?? comments.length;
    const metrics = record
      ? `❤️ ${record.reaction_count ?? '—'} · 💬 ${commentMetric || '—'} · ↗ ${record.share_count ?? '—'}`
      : '';
    return (
      <div className="facebook-comment-results">
        <div className="seeding-history-head">
          <div>
            <div className="seeding-section-title">Comment bài đã chọn</div>
            <small>{record?.target_name || record?.target_id || 'Facebook'}{metrics ? ` · ${metrics}` : ''}</small>
          </div>
          <button type="button" className="table-icon-button" aria-label="Đóng khung comment" onClick={() => setExpandedComments('')}>×</button>
        </div>
        <div className="data-table-wrap">
          <table className="data-table">
            <thead><tr><th>Người comment</th><th>Nội dung</th><th>Facebook</th><th>SĐT</th><th>Nguồn SĐT</th><th>Trạng thái</th><th>Hành động</th></tr></thead>
            <tbody>
              {comments.length ? comments.map((comment, index) => {
                const commentIdentity = comment.comment_id || `${comment.author_name || 'comment'}-${comment.created_time || index}`;
                const replyKey = `${commentIdentity}-${index}`;
                return (
                  <tr key={replyKey}>
                    <td>{comment.author_name || 'Ẩn danh'}</td>
                    <td>{comment.message || '—'}</td>
                    <td>{comment.author_url ? <a href={comment.author_url} target="_blank" rel="noreferrer">Mở profile</a> : '—'}</td>
                    <td>{comment.phones?.join(', ') || comment.phone || 'Chưa có'}</td>
                    <td>{comment.phones_auto?.length ? 'Facebook Comment' : comment.phones_manual?.length ? 'Nhân viên cập nhật' : 'Chưa có'}</td>
                    <td>{comment.lead_exists ? 'Đã có trong CRM' : comment.phones?.length || comment.phone ? 'Có SĐT' : 'Lead tiềm năng · chưa có SĐT'}</td>
                    <td>
                      <div className="facebook-comment-actions">
                        <button type="button" disabled={comment.lead_exists || !!facebookHistoryBusy[`comment-${comment.comment_id}`]} onClick={() => void createLeadFromFacebookComment(recordId, comment)}>{comment.lead_exists ? 'Đã có CRM' : 'Tạo Lead'}</button>
                        <input
                          type="text"
                          placeholder="Trả lời comment..."
                          value={facebookReplyDrafts[replyKey] || ''}
                          onChange={(event) => setFacebookReplyDrafts((prev) => ({ ...prev, [replyKey]: event.target.value }))}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') {
                              event.preventDefault();
                              void replyToFacebookComment(record, comment);
                            }
                          }}
                        />
                        <button type="button" disabled={!!facebookReplyBusy[replyKey]} onClick={() => void replyToFacebookComment(record, comment)}>
                          {facebookReplyBusy[replyKey] ? 'Đang gửi...' : 'Trả lời'}
                        </button>
                        {facebookReplyStatus[replyKey] ? <small>{facebookReplyStatus[replyKey]}</small> : null}
                      </div>
                    </td>
                  </tr>
                );
              }) : <tr><td colSpan={7} className="table-empty">Bài chưa có comment hoặc Facebook không cấp quyền đọc.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  function appendHistory(row: Omit<HistoryRow, 'id' | 'createdAt'>) {
    setHistory((prev) => [{
      ...row,
      publisherName: row.publisherName || staffName || 'Không xác định',
      id: `local-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      createdAt: new Date().toISOString(),
    }, ...prev].slice(0, 80));
  }

  async function generatePostCaptions() {
    const base = content.trim() || title.trim();
    if (!base) {
      setLocalStatus('Nhập tiêu đề hoặc nội dung gốc trước khi dùng AI viết bài.');
      return;
    }
    if (!selectedTargets.length) {
      setLocalStatus('Chọn ít nhất một nhóm hoặc Page để AI tạo biến thể theo nơi đăng.');
      return;
    }
    setGenerating(true);
    setLocalStatus('');
    try {
      const res = await api('/api/ai/caption-variants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          content: base,
          targets: selectedTargets.map((target) => ({ id: target.id, name: target.name, type: target.type })),
        }),
        timeoutMs: AI_TIMEOUT_MS,
      });
      const payload = await readPayload(res);
      if (!res.ok || !payload.ok) throw new Error(payload.error || 'AI chưa tạo được biến thể');
      const next: Record<string, string> = {};
      safeList<{ id?: string; type?: string; caption?: string }>(payload.captions).forEach((item) => {
        const type = item.type === 'page' ? 'page' : 'group';
        if (item.id && item.caption) next[`${type}:${item.id}`] = item.caption;
      });
      setCaptionVariants(next);
      setLocalStatus(`Đã tạo ${Object.keys(next).length} biến thể nội dung.${payload.warning ? ` ${payload.warning}` : ''}`);
    } catch (err: unknown) {
      setLocalStatus(`Lỗi AI viết bài: ${formatFetchError(err) || 'Không tạo được biến thể'}`);
    } finally {
      setGenerating(false);
    }
  }

  async function publishNow() {
    const baseMessage = buildMessage();
    if (!baseMessage) {
      setLocalStatus('Nhập nội dung bài viết trước khi đăng.');
      return;
    }
    if (!selectedTargets.length) {
      setLocalStatus('Chọn ít nhất một nhóm hoặc Page để đăng.');
      return;
    }
    if (selectedTargets.some((target) => target.type === 'group')) {
      setLocalStatus('Facebook Group chỉ đăng được qua Chrome. Dùng nút Đăng qua Chrome; API chỉ còn hỗ trợ Page.');
      return;
    }
    setPublishing(true);
    setLocalStatus(
      selectedTargets.length > 1
        ? `Đang xếp hàng ${selectedTargets.length} nơi, mỗi lượt cách nhau ${PUBLISH_INTERVAL_MINUTES} phút...`
        : 'Đang đăng bài...'
    );
    try {
      // Tự động phát hiện video URL để gửi native_video_url thay vì link preview
      const mediaUrls = postMedia.map((item) => item.url).filter(Boolean);
      const detectedMedia = detectVideoMedia(mediaUrl);
      const body = {
        title,
        message: baseMessage,
        media_url: mediaUrls.length ? '' : detectedMedia.mediaUrl,
        native_video_url: mediaUrls.length ? '' : detectedMedia.nativeVideoUrl,
        media_urls: mediaUrls,
        targets: selectedTargets.map((t) => ({
          type: t.type,
          id: t.id,
          name: t.name,
          message: buildMessage(t),
        })),
        stagger_minutes: selectedTargets.length > 1 ? PUBLISH_INTERVAL_MINUTES : 0,
      };
      const res = await api('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: PUBLISH_TIMEOUT_MS,
      });
      const payload = await readPayload(res);

      if (payload.queued) {
        appendHistory({
          title,
          content,
          mediaUrl,
          mediaUrls,
          hashtags,
          scheduledAt: '',
          targets: selectedTargets,
          status: `Đang chờ 0/${payload.target_count || selectedTargets.length} · ${payload.interval_minutes || PUBLISH_INTERVAL_MINUTES} phút/lượt`,
          results: [],
        });
        setLocalStatus(
          `Đã xếp hàng ${payload.target_count || selectedTargets.length} nơi. `
          + `Lượt đầu chạy trong khoảng 30 giây, các lượt sau cách nhau ${payload.interval_minutes || PUBLISH_INTERVAL_MINUTES} phút.`
        );
      } else if (payload.results) {
        const results: PublishResult[] = (payload.results as Record<string, unknown>[]).map((r) => ({
          ok: r.ok !== false,
          target: { type: r.type === 'page' ? 'page' : 'group', id: String(r.id || ''), name: String(r.name || '') },
          post_id: r.post_id ? String(r.post_id) : undefined,
          error: r.error ? String(r.error) : undefined,
        }));
        const okCount = results.filter((item) => item.ok).length;
        const failCount = results.length - okCount;
        const errorLines = results
          .filter((item) => !item.ok)
          .map((item) => `${item.target.name || item.target.id}: ${item.error || 'Lỗi không xác định'}`);
        appendHistory({
          title,
          content,
          mediaUrl,
          mediaUrls,
          hashtags,
          scheduledAt: '',
          targets: selectedTargets,
          status: failCount ? `Đã đăng ${okCount}, lỗi ${failCount}` : 'Đã đăng',
          results,
        });
        setLocalStatus(
          failCount
            ? `Đã đăng ${okCount}/${results.length} nơi, lỗi ${failCount}. ${errorLines.join(' · ')}`
            : `Đã đăng ${okCount}/${results.length} nơi.`
        );
      } else {
        const error = payload.error || 'Lỗi không xác định từ server.';
        appendHistory({
          title, content, mediaUrl, mediaUrls, hashtags, scheduledAt: '', targets: selectedTargets,
          status: `Lỗi: ${error}`,
          results: selectedTargets.map((target) => ({ ok: false, target, error })),
        });
        setLocalStatus(error);
      }
    } catch (err: unknown) {
      const error = `Lỗi kết nối: ${formatFetchError(err)}`;
      appendHistory({
        title,
        content,
        mediaUrl,
        mediaUrls: postMedia.map((item) => item.url).filter(Boolean),
        hashtags,
        scheduledAt: '',
        targets: selectedTargets,
        status: error,
        results: selectedTargets.map((target) => ({ ok: false, target, error })),
      });
      setLocalStatus(error);
    } finally {
      setPublishing(false);
      void onReload();
      void loadFacebookHistory();
    }
  }

  async function scheduleDraft() {
    const message = buildMessage();
    if (!message || !title.trim() || !content.trim()) {
      setLocalStatus('Nhập đủ tiêu đề và nội dung bài viết trước khi đặt lịch.');
      return;
    }
    if (!scheduledAt) {
      setLocalStatus('Chọn ngày giờ cần đăng.');
      return;
    }
    if (!selectedTargets.length) {
      setLocalStatus('Chọn ít nhất một nhóm hoặc Page để đặt lịch.');
      return;
    }
    if (selectedTargets.some((target) => target.type === 'group')) {
      setLocalStatus('Không thể đặt lịch nền cho Group vì Groups API đã ngừng hỗ trợ. Hãy dùng Đăng qua Chrome khi tới giờ.');
      return;
    }
    setPublishing(true);
    setLocalStatus('Đang lưu lịch đăng lên backend...');
    try {
      const mediaUrls = postMedia.map((item) => item.url).filter(Boolean);
      const detectedMedia = detectVideoMedia(mediaUrl);
      const res = await api('/api/content-pipeline/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          content,
          media_url: mediaUrls.length ? '' : detectedMedia.mediaUrl,
          native_video_url: mediaUrls.length ? '' : detectedMedia.nativeVideoUrl,
          media_urls: mediaUrls,
          hashtags,
          scheduled_at: scheduledAt,
          targets: selectedTargets.map((t) => ({
            type: t.type,
            id: t.id,
            name: t.name,
            message: buildMessage(t),
          })),
          publish_interval_minutes: selectedTargets.length > 1 ? PUBLISH_INTERVAL_MINUTES : 0,
          status: 'scheduled',
        }),
        timeoutMs: 60000,
      });
      const payload = await readPayload(res);
      if (!res.ok || !payload.ok) throw new Error(payload.error || 'Không lưu được lịch đăng');
      setLocalStatus(
        selectedTargets.length > 1
          ? `Đã lưu lịch. Tới giờ hệ thống đăng lần lượt, mỗi nơi cách nhau ${PUBLISH_INTERVAL_MINUTES} phút.`
          : 'Đã lưu lịch đăng. Backend sẽ tự kiểm tra và đăng khi tới giờ.'
      );
      void onReload();
    } catch (err: unknown) {
      setLocalStatus(`Lỗi đặt lịch: ${formatFetchError(err)}`);
    } finally {
      setPublishing(false);
    }
  }

  async function uploadImageFile(files?: FileList | null) {
    const selected = Array.from(files || []);
    if (!selected.length) return;
    if (postMedia.length + selected.length > 10) {
      setLocalStatus('Tối đa 10 file cho một bài đăng.');
      return;
    }
    setUploadingImage(true);
    setLocalStatus(`Đang upload ${selected.length} file ảnh/video...`);
    try {
      const form = new FormData();
      selected.forEach((file) => form.append('media', file));
      const res = await api('/api/uploads/post-media', { method: 'POST', body: form, timeoutMs: UPLOAD_TIMEOUT_MS });
      const payload = await readPayload(res);
      if (!res.ok || !payload.ok || !Array.isArray(payload.media)) throw new Error(payload.error || 'Không upload được ảnh/video');
      const uploaded: PostMediaItem[] = payload.media.map((item: PostMediaItem) => ({
        url: item.url,
        type: item.type === 'video' ? 'video' : 'image',
        name: item.name || '',
      }));
      setPostMedia((prev) => [...prev, ...uploaded].slice(0, 10));
      setLocalStatus('Đã upload media. Bấm Đăng qua Chrome để đăng ảnh/video thật lên Facebook.');
    } catch (err: unknown) {
      setLocalStatus(`Lỗi upload ảnh/video: ${formatFetchError(err)}`);
    } finally {
      setUploadingImage(false);
    }
  }

  function checkLinks() {
    if (postMedia.length) {
      setLocalStatus(`Đã có ${postMedia.length} media upload từ máy. Khi đăng, Facebook sẽ nhận dạng ảnh/video thật, không phải link preview.`);
      return;
    }
    const url = mediaUrl.trim();
    if (!url) {
      setLocalStatus('Chưa nhập link ảnh/video để kiểm tra.');
      return;
    }
    try {
      const parsed = new URL(url);
      const isVideo = /\.(mp4|mov|m4v|webm)(\?|$)/i.test(parsed.pathname) || /youtube|youtu\.be|tiktok|facebook|fb\.watch|fb\.gg|reel|short/i.test(parsed.hostname);
      setLocalStatus(
        isVideo
          ? 'Link video hợp lệ. Hệ thống sẽ tự động đăng native video nếu backend có quyền upload; nếu không sẽ fallback link preview.'
          : 'Link hợp lệ. Khi đăng link dán tay, Facebook sẽ hiển thị dạng link preview.'
      );
    } catch {
      setLocalStatus('Link ảnh/video chưa đúng định dạng URL.');
    }
  }

  const targetCount = selectedTargets.length;
  const previewAuthor = selectedTargets[0]?.name || APP_BRAND.name;
  const previewHint = selectedTargets[0]
    ? (selectedTargets[0].type === 'page' ? 'Facebook Page' : 'Facebook Group')
    : 'Facebook';

  return (
    <section className="module-panel marketing-panel seeding-studio">
      <div className="module-head">
        <div>
          <div className="module-kicker">Bài viết</div>
          <h2>Bài viết chuẩn</h2>
          <p className="module-subline">
            Đồng bộ theo khung đối tác: tiêu đề, nội dung, ảnh/video thật, lịch đăng và chọn nơi đăng trong một màn hình.
          </p>
        </div>
        <div className="module-actions">
          <button
            type="button"
            className="btn-cancel"
            disabled={syncingFacebookPages || busy}
            onClick={() => void syncFacebookPagesFromActiveLogin()}
          >
            {syncingFacebookPages ? 'Đang kết nối...' : 'Lấy Page Facebook'}
          </button>
          <select
            className="facebook-import-page-select"
            aria-label="Chọn Facebook Page để kéo bài"
            value={facebookImportPageId}
            disabled={!pages.length || importingFacebookPosts}
            onChange={(event) => setFacebookImportPageId(event.target.value)}
          >
            <option value="">Chọn Facebook Page</option>
            {pages.map((page) => <option key={page.id} value={page.id}>{page.name || page.id}</option>)}
          </select>
          <button
            type="button"
            className="seeding-template-open-btn"
            onClick={() => setTemplatesModalOpen(true)}
          >
            📚 Danh sách bài ({postTemplates.length})
          </button>
          <button type="button" className="btn-cancel" disabled={busy} onClick={() => void onReload()}>
            Tải lịch sử
          </button>
        </div>
      </div>

      <div className="seeding-layout">
        <div className="seeding-compose-card">
          <div className="seeding-section-head-row">
            <div className="seeding-section-title">📄 Bài viết chuẩn</div>
            <button
              type="button"
              className="seeding-template-open-btn"
              onClick={() => setTemplatesModalOpen(true)}
            >
              📚 Danh sách ({postTemplates.length})
            </button>
          </div>

          <div className="seeding-compose-split">
            <div className="seeding-compose-form">
          <label className="seeding-field">
            <span>Tên bài</span>
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="VD: Giới thiệu xốp hơi 3 lớp — Đợt 1"
            />
          </label>

          <div className="seeding-field">
            <span>Mục tiêu</span>
            <div className="seeding-goals-box">
              <div className="seeding-goals-list">
                {goalOptions.map((goal) => {
                  const checked = selectedGoals.includes(goal);
                  return (
                    <label key={goal} className={`seeding-goal-check${checked ? ' checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePostGoal(goal)}
                      />
                      <span>{goal}</span>
                    </label>
                  );
                })}
              </div>
              <div className="seeding-goal-add-row">
                <input
                  type="text"
                  placeholder="Thêm mục tiêu mới (vd: Tuyển đại lý miền Bắc)..."
                  value={newGoalInput}
                  onChange={(event) => setNewGoalInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      addCustomGoalOption();
                    }
                  }}
                />
                <button type="button" onClick={addCustomGoalOption}>+ Thêm mới</button>
              </div>
            </div>
          </div>

          <label className="seeding-field">
            <span>Nội dung</span>
            <textarea
              className="seeding-textarea"
              value={content}
              onChange={(event) => setContent(event.target.value)}
              placeholder="Nội dung bài đăng..."
            />
          </label>

          <label className="seeding-field">
            <span>Ảnh/video từ máy hoặc link preview</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime"
              multiple
              disabled={uploadingImage}
              onChange={(event) => {
                void uploadImageFile(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
            <input
              value={mediaUrl}
              onChange={(event) => setMediaUrl(event.target.value)}
              placeholder="Dán YouTube/TikTok/link nếu muốn đăng dạng link preview"
            />
            {postMedia.length ? (
              <div className="post-media-grid">
                {postMedia.map((item, idx) => (
                  <div className="post-media-item" key={`${item.url}-${idx}`}>
                    {item.type === 'video' ? <video src={item.url} muted controls /> : <img src={item.url} alt="" />}
                    <button
                      type="button"
                      aria-label="Xoá media"
                      disabled={publishing}
                      onClick={() => setPostMedia((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ✕
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
            {mediaUrl ? <small className="seeding-media-hint">Link preview hiện tại: <a href={mediaUrl} target="_blank" rel="noreferrer">Mở link</a></small> : null}
          </label>

          <div className="seeding-form-grid">
            <label className="seeding-field">
              <span>Đặt lịch đăng</span>
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={(event) => setScheduledAt(event.target.value)}
              />
            </label>
            <div className="seeding-field">
              <span>Hashtags</span>
              <div className="seeding-hashtags-box">
                {allHashtagChips.length > 0 ? (
                  <div className="seeding-hashtag-chips">
                    {allHashtagChips.map((tag) => {
                      const active = activeHashtags.some((item) => item.toLowerCase() === tag.toLowerCase());
                      return (
                        <div key={tag} className={`seeding-hashtag-chip${active ? ' active' : ''}`}>
                          <button
                            type="button"
                            className="seeding-hashtag-chip-toggle"
                            onClick={() => toggleHashtagChip(tag)}
                            title={active ? 'Bỏ chọn hashtag này' : 'Chọn hashtag này cho bài viết'}
                          >
                            {tag}
                          </button>
                          <button
                            type="button"
                            className="seeding-hashtag-chip-remove"
                            aria-label={`Xoá ${tag}`}
                            onClick={() => removeHashtagChip(tag)}
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                <div className="seeding-goal-add-row">
                  <input
                    type="text"
                    value={newHashtagInput}
                    onChange={(event) => setNewHashtagInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        addCustomHashtag();
                      }
                    }}
                    placeholder="Nhập hashtag mới (vd: #xophoi)..."
                  />
                  <button type="button" onClick={addCustomHashtag}>+ Thêm mới</button>
                </div>
              </div>
            </div>
          </div>

          <div className="seeding-toolbar">
            <button
              type="button"
              className="btn-cancel"
              disabled={assistedQueueBusy || !selectedTargets.length}
              onClick={() => void startAssistedGroupQueue()}
            >
              {assistedQueueBusy ? 'Chrome đang xử lý...' : '🧭 Đăng qua Chrome'}
            </button>
            <button type="button" className="btn-cancel" disabled={publishing} onClick={() => void scheduleDraft()}>
              ⏰ Đặt lịch
            </button>
            <button type="button" className="btn-cancel" disabled={generating || !targetCount} onClick={() => void generatePostCaptions()}>
              {generating ? 'AI đang viết...' : '🤖 AI viết bài'}
            </button>
            <button
              type="button"
              className="btn-cancel seeding-save-template-btn"
              disabled={savingTemplate}
              onClick={() => saveCurrentAsTemplate(undefined, true)}
            >
              {savingTemplate ? '⏳ Đang lưu...' : '💾 Lưu mẫu'}
            </button>
          </div>

          {templateSaveBanner ? (
            <div className={`seeding-save-banner ${templateSaveBanner.kind}`} role="status">
              <span>{templateSaveBanner.text}</span>
              <div className="seeding-save-banner-actions">
                <button type="button" onClick={() => setTemplatesModalOpen(true)}>
                  📚 Mở Danh sách bài ({postTemplates.length})
                </button>
                <button type="button" className="close-x" aria-label="Đóng thông báo" onClick={() => setTemplateSaveBanner(null)}>
                  ×
                </button>
              </div>
            </div>
          ) : null}

          {Object.keys(captionVariants).length ? (
            <div className="seeding-caption-variants">
              <div className="seeding-section-title">Biến thể nội dung theo từng nơi đăng</div>
              {selectedTargets.map((target) => (
                <div key={targetKey(target)} className="caption-variant-card">
                  <span>{target.type === 'page' ? 'Page' : 'Nhóm'} · {target.name}</span>
                  <textarea
                    value={captionVariants[targetKey(target)] || ''}
                    onChange={(event) => setCaptionVariants((prev) => ({
                      ...prev,
                      [targetKey(target)]: event.target.value,
                    }))}
                    placeholder="AI sẽ tạo caption riêng cho nơi đăng này"
                  />
                  <div className="caption-variant-actions">
                    <button type="button" className="btn-cancel" onClick={() => void copyAndOpenTarget(target)}>
                      📋 Sao chép &amp; mở Facebook
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
            </div>

            <aside className="seeding-compose-preview">
              <PostPublishPreview
                authorName={previewAuthor}
                authorHint={previewHint}
                title={title}
                content={content}
                hashtags={hashtags}
                mediaUrl={mediaUrl}
                postMedia={postMedia}
                scheduledAt={scheduledAt}
              />
            </aside>
          </div>
        </div>

        <aside className="seeding-target-card">
          <div className="seeding-target-head">
            <div>
              <b>Chọn nhóm/Page để đăng</b>
              <span>{targetCount} nơi đang chọn</span>
            </div>
            <div className="seeding-target-actions">
              <button type="button" onClick={() => setAllTargets(true)}>Tất cả</button>
              <button type="button" onClick={() => setAllTargets(false)}>Bỏ chọn</button>
            </div>
          </div>

          <div className="seeding-target-list">
            {groups.map((group) => (
              <label key={`group-${group.id}`} className="seeding-target-row">
                <input
                  type="checkbox"
                  checked={!!selectedGroups[group.id]}
                  onChange={(event) => setSelectedGroups((prev) => ({ ...prev, [group.id]: event.target.checked }))}
                />
                <span>
                  <b>{group.name || group.id}</b>
                  <small>Facebook Group</small>
                </span>
              </label>
            ))}
            {pages.map((page) => (
              <label key={`page-${page.id}`} className="seeding-target-row">
                <input
                  type="checkbox"
                  checked={!!selectedPages[page.id]}
                  onChange={(event) => setSelectedPages((prev) => ({ ...prev, [page.id]: event.target.checked }))}
                />
                <span>
                  <b>{page.name || page.id}</b>
                  <small>Facebook Page</small>
                </span>
              </label>
            ))}
            {loadingTargets && !groups.length && !pages.length ? (
              <div className="seeding-empty-target">Đang tải nhóm/Page...</div>
            ) : null}
            {!loadingTargets && !groups.length && !pages.length ? (
              <div className="seeding-empty-target">
                Chưa có nhóm/Page trong DB. Vào mục <b>Kênh</b> để thêm nhóm/Page, rồi tải lại trang.
              </div>
            ) : null}
          </div>

          <div className="target-note">
            File ảnh/video upload từ máy sẽ đăng dạng media thật; link YouTube/TikTok hoặc link dán tay sẽ đăng dạng link preview.
            Facebook Page vẫn hỗ trợ đăng qua API; Group dùng hoàn toàn phiên Chrome vì Groups API đã ngừng hỗ trợ.
            Với <b>Đăng qua Chrome</b>, extension xử lý lần lượt, bắt permalink ngay từ phản hồi đăng hoặc DOM, lưu từng kết quả về hệ thống rồi mới chuyển nơi tiếp theo. Nếu Facebook báo lỗi hoặc chặn thao tác, hàng đợi sẽ dừng.
          </div>
        </aside>
      </div>

      <div className="seeding-history">
        <div className="seeding-history-head">
          <div className="seeding-section-title">📋 Lịch sử đăng bài</div>
          <div className="history-actions seeding-history-actions">
            <label className="history-date-field">
              <span>Từ ngày</span>
              <input
                type="date"
                value={historyFromDate}
                max={historyToDate || undefined}
                onChange={(event) => setHistoryFromDate(event.target.value)}
              />
            </label>
            <label className="history-date-field">
              <span>Đến ngày</span>
              <input
                type="date"
                value={historyToDate}
                min={historyFromDate || undefined}
                onChange={(event) => setHistoryToDate(event.target.value)}
              />
            </label>
            {historyFromDate || historyToDate ? (
              <button
                type="button"
                className="table-icon-button history-clear-button"
                title="Xóa bộ lọc ngày"
                onClick={() => {
                  setHistoryFromDate('');
                  setHistoryToDate('');
                  setHistoryExportError('');
                }}
              >
                <X size={17} aria-hidden="true" />
              </button>
            ) : null}
            <button
              type="button"
              className="history-export-button"
              disabled={invalidHistoryRange || !filteredHistory.length || historyExporting}
              onClick={() => void exportPostHistoryExcel()}
            >
              <Download size={17} aria-hidden="true" />
              <span>{historyExporting ? 'Đang xuất...' : 'Xuất Excel'}</span>
            </button>
          </div>
        </div>
        <div className={`history-filter-meta${invalidHistoryRange ? ' error' : ''}`}>
          {invalidHistoryRange
            ? 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'
            : `Hiển thị ${filteredHistory.length}/${visibleHistory.length} bài đăng${historyFromDate || historyToDate ? ' trong khoảng đã chọn' : ''}.`}
        </div>
        <div className="data-table-wrap seeding-history-scroll">
          <table className="data-table seeding-history-table">
            <thead>
              <tr>
                <th>Tiêu đề</th>
                <th>Nội dung</th>
                <th>Link ảnh/video</th>
                <th>Lịch đăng</th>
                <th>Nơi đăng</th>
                <th>Người đăng</th>
                <th>Trạng thái</th>
                <th>Tương tác</th>
                <th>Hành động</th>
              </tr>
            </thead>
            <tbody>
              {filteredHistory.length ? filteredHistory.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <b>{row.title || 'Bài đăng'}</b>
                        <small>{formatDateTime(row.createdAt)}</small>
                      </td>
                      <td>{row.content || '-'}</td>
                      <td>
                        {row.mediaUrls?.length
                          ? `${row.mediaUrls.length} media`
                          : row.mediaUrl ? <a href={row.mediaUrl} target="_blank" rel="noreferrer">Mở link</a> : '-'}
                      </td>
                      <td>{formatDateTime(row.scheduledAt)}</td>
                      <td>{row.targets.length ? row.targets.map((target) => target.name).join(', ') : '-'}</td>
                      <td>{row.publisherName || 'Không xác định'}</td>
                      <td>
                        <span className={historyPillClass(row.status)}>
                          {displayPostStatus(row.status)}
                        </span>
                        {row.targets.length ? (
                          <small className="publish-error-detail">
                            {row.targets.map((target) => {
                              const result = row.results?.find((item) => targetKey(item.target) === targetKey(target));
                              return `${target.name}: ${deliveryLabel(result)}`;
                            }).join(' · ')}
                          </small>
                        ) : null}
                        {canCancelFacebookQueue(row) ? (
                          <button
                            type="button"
                            className="seeding-history-cancel"
                            disabled={!!cancellingHistoryIds[row.id]}
                            onClick={() => void cancelAssistedGroupQueue(row)}
                          >
                            {cancellingHistoryIds[row.id]
                              ? 'Đang hủy...'
                              : row.queueRequestId ? 'Hủy hàng đợi cũ' : 'Hủy hàng đợi'}
                          </button>
                        ) : null}
                      </td>
                      <td>
                        {row.facebookRecord ? (
                          <div className="facebook-metrics-cell">
                            <span>❤️ {row.facebookRecord.reaction_count ?? '—'}</span>
                            <span>💬 {row.facebookRecord.comment_count ?? '—'}</span>
                            <span>↗ {row.facebookRecord.share_count ?? '—'}</span>
                            <b>Tổng {row.facebookRecord.total_interactions ?? '—'}</b>
                            <small>{row.facebookRecord.legacy_unverified
                              ? 'Lịch sử cũ chưa có link/Post ID'
                              : row.facebookRecord.metrics_updated_at ? `Cập nhật ${formatDateTime(row.facebookRecord.metrics_updated_at)}` : 'Chưa đồng bộ'}</small>
                          </div>
                        ) : (
                          <div className="facebook-metrics-cell">
                            <span>❤️ —</span>
                            <span>💬 —</span>
                            <span>↗ —</span>
                            <b>Tổng —</b>
                            <small>Chưa đồng bộ</small>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="history-simple-actions">
                          <button
                            type="button"
                            className="history-act-btn view"
                            onClick={() => setViewingHistoryRow(row)}
                          >
                            Xem
                          </button>
                          <button
                            type="button"
                            className="history-act-btn edit"
                            onClick={() => openEditHistoryRow(row)}
                          >
                            Sửa
                          </button>
                          <button
                            type="button"
                            className="history-act-btn delete"
                            disabled={historyCrudBusy}
                            onClick={() => void deleteHistoryRow(row)}
                          >
                            Xóa
                          </button>
                        </div>
                      </td>
                    </tr>
              )) : (
                <tr>
                  <td colSpan={9} className="table-empty">
                    {visibleHistory.length ? 'Không có bài đăng trong khoảng ngày đã chọn' : 'Chưa có bài đăng nào'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {expandedComments ? (
          <div
            className="facebook-comment-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Comment bài đã chọn"
            onMouseDown={(event) => {
              if (event.target === event.currentTarget) setExpandedComments('');
            }}
          >
            <div className="facebook-comment-modal">
              {renderFacebookCommentsPanel(expandedFacebookRecord)}
            </div>
          </div>
        ) : null}
      </div>

      {viewingHistoryRow ? (
        <div
          className="modal-overlay open"
          style={{ zIndex: 1060 }}
          onClick={(e) => e.target === e.currentTarget && setViewingHistoryRow(null)}
          role="presentation"
        >
          <div className="modal modal-wide">
            <div className="modal-hd">
              <span>📋 Chi tiết bài đăng</span>
              <span className="modal-close" onClick={() => setViewingHistoryRow(null)} role="presentation">✕</span>
            </div>
            <div className="cmp-detail-grid">
              <div className="cmp-detail-full">
                <label>Tiêu đề</label>
                <div className="cmp-detail-value strong">{viewingHistoryRow.title || 'Bài đăng'}</div>
              </div>
              <div>
                <label>Thời gian</label>
                <div className="cmp-detail-value">{formatDateTime(viewingHistoryRow.createdAt)}</div>
              </div>
              <div>
                <label>Người đăng</label>
                <div className="cmp-detail-value">{viewingHistoryRow.publisherName || 'Không xác định'}</div>
              </div>
              <div>
                <label>Nơi đăng</label>
                <div className="cmp-detail-value">
                  {viewingHistoryRow.targets.length ? viewingHistoryRow.targets.map((t) => t.name).join(', ') : '—'}
                </div>
              </div>
              <div>
                <label>Trạng thái</label>
                <div className="cmp-detail-value">
                  <span className={historyPillClass(viewingHistoryRow.status)}>{displayPostStatus(viewingHistoryRow.status)}</span>
                </div>
              </div>
              <div className="cmp-detail-full">
                <label>Nội dung</label>
                <p className="cmp-detail-text">{viewingHistoryRow.content || '—'}</p>
              </div>
              {viewingHistoryRow.facebookRecord ? (() => {
                const rec = viewingHistoryRow.facebookRecord!;
                const url = facebookRecordPostUrl(rec) || facebookDestinationUrl(rec);
                const hasRef = Boolean(facebookRecordPostUrl(rec) || rec.facebook_post_id);
                return (
                  <div className="cmp-detail-full">
                    <label>Facebook &amp; Tương tác</label>
                    <div className="history-detail-fb-bar">
                      <span>❤️ {rec.reaction_count ?? '—'} · 💬 {rec.comment_count ?? '—'} · ↗ {rec.share_count ?? '—'}</span>
                      {url ? <a href={url} target="_blank" rel="noreferrer" className="pt-link-btn">Mở trên Facebook</a> : null}
                      {hasRef ? (
                        <>
                          <button type="button" className="pt-detail-btn" disabled={!!facebookHistoryBusy[rec.id]} onClick={() => void refreshFacebookMetrics(rec)}>Cập nhật tương tác</button>
                          <button type="button" className="pt-detail-btn" disabled={!!facebookHistoryBusy[rec.id]} onClick={() => { setViewingHistoryRow(null); void collectFacebookComments(rec); }}>Xem comment</button>
                        </>
                      ) : (
                        <button type="button" className="pt-detail-btn" disabled={!!facebookHistoryBusy[rec.id]} onClick={() => void attachFacebookReference(rec)}>Tìm link từ web</button>
                      )}
                    </div>
                  </div>
                );
              })() : null}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-cancel" onClick={() => setViewingHistoryRow(null)}>Đóng</button>
              <button type="button" className="btn-submit" onClick={() => openEditHistoryRow(viewingHistoryRow)}>Sửa</button>
            </div>
          </div>
        </div>
      ) : null}

      {editingHistoryRow ? (
        <div
          className="modal-overlay open"
          style={{ zIndex: 1060 }}
          onClick={(e) => e.target === e.currentTarget && !historyCrudBusy && setEditingHistoryRow(null)}
          role="presentation"
        >
          <div className="modal modal-wide">
            <div className="modal-hd">
              <span>✏️ Sửa lịch sử bài đăng</span>
              <span className="modal-close" onClick={() => !historyCrudBusy && setEditingHistoryRow(null)} role="presentation">✕</span>
            </div>
            <div className="cmp-form-grid">
              <label className="cmp-field cmp-field-full">
                <span>Tiêu đề</span>
                <input
                  type="text"
                  value={editHistoryForm.title}
                  disabled={historyCrudBusy}
                  onChange={(e) => setEditHistoryForm((prev) => ({ ...prev, title: e.target.value }))}
                />
              </label>
              <label className="cmp-field cmp-field-full">
                <span>Nội dung</span>
                <textarea
                  rows={4}
                  value={editHistoryForm.content}
                  disabled={historyCrudBusy}
                  onChange={(e) => setEditHistoryForm((prev) => ({ ...prev, content: e.target.value }))}
                />
              </label>
              {editingHistoryRow.facebookRecord ? (
                <label className="cmp-field cmp-field-full">
                  <span>Link bài Facebook (tuỳ chọn)</span>
                  <input
                    type="url"
                    placeholder="https://www.facebook.com/..."
                    value={editHistoryForm.postUrl}
                    disabled={historyCrudBusy}
                    onChange={(e) => setEditHistoryForm((prev) => ({ ...prev, postUrl: e.target.value }))}
                  />
                </label>
              ) : null}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-cancel"
                disabled={historyCrudBusy}
                onClick={() => {
                  setTitle(editHistoryForm.title);
                  setContent(editHistoryForm.content);
                  setEditingHistoryRow(null);
                  setLocalStatus('Đã nạp bài lên khung soạn để đăng lại.');
                }}
              >
                Nạp lên khung soạn
              </button>
              <button type="button" className="btn-cancel" disabled={historyCrudBusy} onClick={() => setEditingHistoryRow(null)}>Huỷ</button>
              <button type="button" className="btn-submit" disabled={historyCrudBusy} onClick={() => void saveEditedHistoryRow()}>
                {historyCrudBusy ? 'Đang lưu...' : 'Lưu thay đổi'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <PostTemplatesModal
        open={templatesModalOpen}
        templates={postTemplates}
        goalOptions={goalOptions}
        historyRows={visibleHistory}
        onClose={() => setTemplatesModalOpen(false)}
        onSelectForRepost={handleSelectTemplateForRepost}
        onDeleteTemplate={handleDeleteTemplate}
      />

      <div className="seeding-status-line">{localStatus || status}</div>
      {historyExportError ? <div className="module-status history-export-error">{historyExportError}</div> : null}
    </section>
  );
}
