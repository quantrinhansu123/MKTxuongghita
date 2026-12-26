'use client';

import React, { useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { recordFacebookExtensionComment, sendFacebookCommentViaChrome } from '@/lib/facebook-extension-comment';
import { catBg, catFg } from '@/lib/constants';
import { LeadBlock } from '@/components/LeadBlock';
import { CommentSummaryBlock } from '@/components/CommentSummaryBlock';
import type { CommentSummary, FbComment, FbPage, FbPost, FbReaction, Lead } from '@/lib/types';
import { avatarColor, escRegex, initials, timeAgo } from '@/lib/utils';

function HighlightText({ text, keywords }: { text: string; keywords: string[] }) {
  if (!keywords.length) return <>{text}</>;
  let nodes: React.ReactNode[] = [text];
  keywords.forEach((kw, kwi) => {
    if (!kw.trim()) return;
    const next: React.ReactNode[] = [];
    const re = new RegExp(`(${escRegex(kw)})`, 'gi');
    nodes.forEach((node, ni) => {
      if (typeof node !== 'string') {
        next.push(node);
        return;
      }
      node.split(re).forEach((part, pi) => {
        if (!part) return;
        if (pi % 2 === 1) {
          next.push(
            <span key={`h-${kwi}-${ni}-${pi}`} className="hl">
              {part}
            </span>,
          );
        } else {
          next.push(<React.Fragment key={`t-${kwi}-${ni}-${pi}`}>{part}</React.Fragment>);
        }
      });
    });
    nodes = next;
  });
  return <>{nodes}</>;
}

function reactionEmoji(type?: string): string {
  const key = String(type || 'LIKE').toUpperCase();
  if (key === 'LOVE') return '❤️';
  if (key === 'HAHA') return '😆';
  if (key === 'WOW') return '😮';
  if (key === 'SAD') return '😢';
  if (key === 'ANGRY') return '😡';
  if (key === 'CARE') return '🥰';
  return '👍';
}

type EngagementTab = 'comments' | 'likes' | 'shares';

function postShortId(post: FbPost): string {
  const parts = post.id.split('_');
  return parts[1] || post.id;
}

function formatSchedule(value?: string): string {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  } catch {
    return value;
  }
}

export function PostCard({
  activeFacebookCookieId,
  post,
  groupNames,
  category,
  keywords,
  leads,
  commentSummary,
  selected,
  onToggleSelect,
  commentsRead,
  onOpenLightbox,
  onSummarizeComments,
  onExploreComments,
  onCommentSent,
  onMarkProcessed,
}: {
  activeFacebookCookieId: string;
  post: FbPost;
  groupNames: Record<string, string>;
  category?: string;
  keywords: string[];
  leads?: Lead[];
  commentSummary?: CommentSummary;
  selected?: boolean;
  onToggleSelect?: (postId: string, checked: boolean) => void;
  commentsRead?: { count: number; readAt?: string } | null;
  onOpenLightbox: (src: string) => void;
  onSummarizeComments?: (post: FbPost) => Promise<string>;
  onExploreComments?: (post: FbPost) => void;
  onCommentSent?: (postId: string) => Promise<void>;
  onMarkProcessed?: (post: FbPost) => void | Promise<void>;
}) {
  const authorName = post.from?.name || 'Ẩn danh';
  const reactions = post.reactions?.summary?.total_count ?? 0;
  const shares = post.shares?.count ?? 0;
  const cData = post.comments || {};
  const cList = cData.data || [];
  const cCount = cData.summary?.total_count ?? cList.length;
  const text = post.message || '';
  const long = text.length > 300;
  const pid = postShortId(post);
  const gid = post._group_id || '';
  const pageIdFromPost = post._page_id || '';
  const gName = gid && groupNames[gid] ? groupNames[gid] : post._group_name || gid;
  const pageName = post._page_name || pageIdFromPost;

  // ── Bài viết chuẩn: structured fields ──
  const structuredTitle = (post.title || '').trim();
  const structuredContent = (post.content || '').trim();
  const bodyText = structuredContent || text;
  const bodyLong = bodyText.length > 300;
  const mediaUrl = (post.image_url || '').trim();
  const scheduleStr = formatSchedule(post.scheduled_at);
  const videoUrls = (post.video_urls || []).filter(Boolean);

  const [expanded, setExpanded] = useState(false);
  const [cmtOpen, setCmtOpen] = useState(false);
  const commentInput = useRef<HTMLTextAreaElement>(null);
  const [cmtMsg, setCmtMsg] = useState('');
  const [sending, setSending] = useState(false);
  const [commentMode, setCommentMode] = useState<'chrome_prefill' | 'chrome_auto' | 'server' | 'page'>(() => {
    if (typeof window === 'undefined') return 'chrome_prefill';
    const saved = window.localStorage.getItem('kddt_fb_comment_mode');
    return saved === 'chrome_auto' || saved === 'server' || saved === 'page' ? saved : 'chrome_prefill';
  });
  const [pendingPrefill, setPendingPrefill] = useState<{ message: string; image: string; actorId: string } | null>(null);
  const [pageId, setPageId] = useState('');
  const [commentPages, setCommentPages] = useState<FbPage[]>([]);
  const [pageListStatus, setPageListStatus] = useState('');
  useEffect(() => {
    if (!cmtOpen || commentMode !== 'page') return;
    const controller = new AbortController();
    setPageId('');
    setCommentPages([]);
    setPageListStatus('Đang lấy Page liên kết…');
    void (async () => {
      try {
        const response = await api('/api/pages?purpose=comment', { cache: 'no-store', signal: controller.signal });
        if (!response.ok) throw new Error('Page list unavailable');
        const { pages } = await response.json() as { pages: FbPage[] };
        if (controller.signal.aborted) return;
        setCommentPages(pages);
        setPageListStatus(pages.length ? '' : 'Facebook chưa trả Page được cấp quyền cho tài khoản đang kết nối.');
      } catch {
        if (!controller.signal.aborted) setPageListStatus('Không tải được danh sách Page. Mở lại ô bình luận để thử lại.');
      }
    })();
    return () => controller.abort();
  }, [activeFacebookCookieId, cmtOpen, commentMode]);
  const [summaryBusy, setSummaryBusy] = useState(false);
  const [summaryMsg, setSummaryMsg] = useState('');
  const [markMsg, setMarkMsg] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const [engagementOpen, setEngagementOpen] = useState(false);
  const [engagementTab, setEngagementTab] = useState<EngagementTab>('comments');
  const [engagementLoading, setEngagementLoading] = useState(false);
  const [engagementError, setEngagementError] = useState('');
  const [engagementWarning, setEngagementWarning] = useState('');
  const [engagementComments, setEngagementComments] = useState<FbComment[]>([]);
  const [engagementReactions, setEngagementReactions] = useState<FbReaction[]>([]);
  const [engagementShareCount, setEngagementShareCount] = useState<number | null>(null);
  const [replyOpenById, setReplyOpenById] = useState<Record<string, boolean>>({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [replySendingById, setReplySendingById] = useState<Record<string, boolean>>({});
  const [replyStatusById, setReplyStatusById] = useState<Record<string, string>>({});
  const [replyImageUrls, setReplyImageUrls] = useState<Record<string, string>>({});
  const [replyImageUploadingById, setReplyImageUploadingById] = useState<Record<string, boolean>>({});
  const cardRef = useRef<HTMLDivElement>(null);
  const postLeads = leads || [];
  const postPhones = [...new Set([
    ...(post.phones || []),
    ...(post.phone_matches || []).map((item) => item.phone).filter(Boolean),
  ])];
  const visibleCommentSummary =
    commentSummary &&
    (Boolean(commentSummary.summary?.trim()) ||
      !((commentSummary.fetched_comment_count ?? 0) === 0 && cCount > 0))
      ? commentSummary
      : undefined;

  useEffect(() => {
    function applySelectedCommentTemplate(event: Event) {
      const detail = (event as CustomEvent<{ text?: string }>).detail;
      const activeComposer = cardRef.current?.querySelector<HTMLTextAreaElement>('[data-comment-reply-active="true"]');
      const activeKey = activeComposer?.dataset.commentReplyKey;
      if (!activeComposer || !activeKey || !detail?.text) return;
      setReplyDrafts((prev) => ({ ...prev, [activeKey]: detail.text || '' }));
    }
    window.addEventListener('comment-template-selected', applySelectedCommentTemplate);
    return () => window.removeEventListener('comment-template-selected', applySelectedCommentTemplate);
  }, []);

  const atts = (post.attachments?.data || []).map((a, i) => {
    if (a.type === 'photo') {
      const src = a.media?.image?.src || '';
      return src ? (
        <div key={i} className="attachment">
          <img src={src} alt="" loading="lazy" onClick={() => onOpenLightbox(src)} />
        </div>
      ) : null;
    }
    if (a.type === 'video') {
      const src = a.media?.source || '';
      return src ? (
        <div key={i} className="attachment attachment-link">
          🎥{' '}
          <a href={src} target="_blank" rel="noreferrer">
            Xem video
          </a>
        </div>
      ) : null;
    }
    if (a.type === 'share' || a.type === 'link') {
      const url = a.url || '';
      return url ? (
        <div key={i} className="attachment attachment-link">
          🔗{' '}
          <a href={url} target="_blank" rel="noreferrer">
            {url.substring(0, 60)}…
          </a>
        </div>
      ) : null;
    }
    return null;
  });

  async function confirmPrefillHistory() {
    if (!pendingPrefill) return;
    setSending(true);
    try {
      await recordFacebookExtensionComment({
        postId: post.id,
        groupId: gid || pageIdFromPost,
        postUrl: post.permalink_url || '',
        message: pendingPrefill.message,
        imageUrl: pendingPrefill.image,
        pageId: pendingPrefill.actorId,
        customerName: authorName,
        postMessage: bodyText,
        status: 'success',
      });
      const ta = commentInput.current;
      if (ta) ta.value = '';
      setImageUrl('');
      setPendingPrefill(null);
      setCmtMsg('✅ Đã lưu lịch sử bình luận!');
      await onCommentSent?.(post.id);
    } catch {
      setCmtMsg('❌ Chưa lưu được lịch sử');
    } finally {
      setSending(false);
      setTimeout(() => setCmtMsg(''), 4000);
    }
  }

  async function sendComment() {
    const ta = commentInput.current;
    const message = ta?.value.trim() || '';
    const image = imageUrl.trim();
    if (!message && !image) {
      setCmtMsg('Nhập nội dung hoặc chọn ảnh bình luận.');
      ta?.focus();
      return;
    }
    const selectedPage = commentMode === 'page' ? commentPages.find((page) => page.id === pageId) : undefined;
    if (commentMode === 'page' && !selectedPage) return;
    setSending(true);
    setPendingPrefill(null);

    if (commentMode !== 'server') {
      const targetUrl = (post.permalink_url || '').trim()
        || (gid ? `https://www.facebook.com/groups/${encodeURIComponent(gid)}/posts/${encodeURIComponent(post.id)}/` : `https://www.facebook.com/${encodeURIComponent(post.id)}`);
      setCmtMsg(
        (commentMode === 'chrome_prefill' || commentMode === 'page')
          ? '⏳ Đang mở bài viết trên Chrome và điền sẵn bình luận…'
          : '⏳ Đang mở Chrome, điền và tự gửi bình luận…',
      );
      try {
        const ext = await sendFacebookCommentViaChrome({
          postUrl: targetUrl,
          message,
          imageUrl: image,
          pageId: selectedPage?.id,
          pageName: selectedPage?.name,
          mode: commentMode === 'chrome_auto' ? 'auto_submit' : 'prefill',
        });
        if (!ext.ok) {
          setCmtMsg('❌ ' + (ext.error || 'Extension chưa gửi được bình luận'));
        } else if (commentMode !== 'chrome_auto' && !ext.filled) {
          setCmtMsg('Bridge chưa xác nhận đã điền nội dung. Kiểm tra ô bình luận trong tab Facebook vừa mở.');
        } else if (commentMode !== 'chrome_auto') {
          setPendingPrefill({ message, image, actorId: selectedPage?.id || '' });
          setCmtMsg(
            selectedPage
              ? `✅ Đã điền sẵn bằng Page "${selectedPage.name}" trên tab Facebook — kiểm tra rồi bấm Enter để gửi!`
              : '✅ Đã điền sẵn trên tab Facebook — kiểm tra rồi bấm Enter để gửi!',
          );
        } else {
          await recordFacebookExtensionComment({
            postId: post.id,
            groupId: gid || pageIdFromPost,
            postUrl: targetUrl,
            message,
            imageUrl: image,
            pageId: pageId || pageIdFromPost,
            customerName: authorName,
            postMessage: bodyText,
            status: 'success',
          });
          if (ta) ta.value = '';
          setImageUrl('');
          setCmtMsg(image ? '✅ Đã tự gửi bình luận kèm ảnh qua Chrome!' : '✅ Đã tự gửi bình luận qua Chrome & lưu lịch sử!');
          await onCommentSent?.(post.id);
        }
      } catch {
        setCmtMsg('❌ Lỗi kết nối Extension Chrome');
      }
      setSending(false);
      if (commentMode === 'chrome_auto') setTimeout(() => setCmtMsg(''), 5000);
      return;
    }

    setCmtMsg('⏳ Đang gửi qua máy chủ…');
    try {
      const r = await api('/api/comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          post_id: post.id,
          group_id: gid || pageIdFromPost,
          post_url: post.permalink_url || '',
          message,
          image_url: image,
          page_id: '',
          customer_name: authorName,
          post_message: bodyText,
        }),
      });
      const d = await r.json();
      if (d.ok) {
        if (ta) ta.value = '';
        setImageUrl('');
        setCmtMsg(image ? '✅ Đã bình luận kèm ảnh!' : '✅ Đã bình luận — đã xử lý');
        await onCommentSent?.(post.id);
      } else {
        const code = [d.facebook_code, d.facebook_subcode].filter(value => value != null).join('/');
        const detail = Number(d.facebook_code) === 368
          ? 'Facebook đang tạm chặn thao tác này theo chính sách. Hãy chờ rồi thử lại sau.'
          : d.user_message || d.error || 'Facebook chưa xác nhận bình luận.';
        setCmtMsg(`❌ Chưa gửi được bình luận${code ? ` (Facebook #${code})` : ''}: ${detail}`);
      }
    } catch {
      setCmtMsg('❌ Lỗi kết nối');
    }
    setSending(false);
    setTimeout(() => setCmtMsg(''), 4000);
  }

  async function uploadCommentImage(file?: File) {
    if (!file) return;
    setUploadingImage(true);
    setCmtMsg('⏳ Đang upload ảnh...');
    try {
      const fd = new FormData();
      fd.append('image', file);
      const r = await api('/api/uploads/comment-image', {
        method: 'POST',
        body: fd,
      });
      const d = await r.json();
      if (d.ok && d.image_url) {
        setImageUrl(d.image_url);
        setCmtMsg('✅ Đã upload ảnh');
      } else {
        setCmtMsg('❌ ' + (d.error || 'Upload ảnh lỗi'));
      }
    } catch {
      setCmtMsg('❌ Lỗi upload ảnh');
    }
    setUploadingImage(false);
    setTimeout(() => setCmtMsg(''), 3500);
  }

  async function openEngagement(tab: EngagementTab) {
    if (engagementOpen && engagementTab === tab) {
      setEngagementOpen(false);
      return;
    }
    setEngagementTab(tab);
    setEngagementOpen(true);
    setEngagementError('');
    setEngagementWarning('');

    if (tab === 'comments' && cList.length) {
      setEngagementComments(cList);
    }
    if (tab === 'shares') {
      setEngagementShareCount(shares);
    }

    setEngagementLoading(true);
    try {
      const r = await api('/api/post-engagement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ post, kind: tab, limit: 100 }),
        timeoutMs: 60000,
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        if (tab === 'comments' && cList.length) {
          setEngagementComments(cList);
          setEngagementWarning(d.error || 'Không tải thêm được comment từ Facebook.');
        } else if (tab === 'shares') {
          setEngagementShareCount(shares);
        } else {
          setEngagementError(d.error || 'Không tải được dữ liệu tương tác.');
        }
        return;
      }
      if (Array.isArray(d.comments)) setEngagementComments(d.comments);
      if (Array.isArray(d.reactions)) setEngagementReactions(d.reactions);
      if (d.share_count !== undefined && d.share_count !== null) {
        setEngagementShareCount(Number(d.share_count));
      }
      if (d.warning) setEngagementWarning(String(d.warning));
    } catch {
      if (tab === 'comments' && cList.length) {
        setEngagementComments(cList);
        setEngagementWarning('Không kết nối được backend, hiển thị comment có sẵn.');
      } else if (tab === 'shares') {
        setEngagementShareCount(shares);
      } else {
        setEngagementError('Lỗi kết nối khi tải dữ liệu tương tác.');
      }
    } finally {
      setEngagementLoading(false);
    }
  }

  function appendReply(comments: FbComment[], parentId: string, reply: FbComment): FbComment[] {
    return comments.map((item) => {
      if (item.id === parentId) {
        const existingReplies = item.comments?.data || [];
        return {
          ...item,
          comments: {
            ...(item.comments || {}),
            data: [...existingReplies, reply],
            summary: {
              ...(item.comments?.summary || {}),
              total_count: (item.comments?.summary?.total_count || existingReplies.length) + 1,
            },
          },
        };
      }
      const children = item.comments?.data || [];
      if (!children.length) return item;
      return {
        ...item,
        comments: {
          ...(item.comments || {}),
          data: appendReply(children, parentId, reply),
        },
      };
    });
  }

  async function sendCommentReply(comment: FbComment, key: string, depth = 0) {
    const commentId = comment.id || '';
    const message = (replyDrafts[key] || '').trim();
    const imageUrl = (replyImageUrls[key] || '').trim();
    if (!commentId) {
      setReplyStatusById((prev) => ({ ...prev, [key]: 'Không có ID comment để trả lời.' }));
      return;
    }
    if (!message && !imageUrl) {
      setReplyStatusById((prev) => ({ ...prev, [key]: 'Nhập nội dung hoặc tải ảnh lên.' }));
      return;
    }
    setReplySendingById((prev) => ({ ...prev, [key]: true }));
    setReplyStatusById((prev) => ({ ...prev, [key]: 'Đang gửi trả lời...' }));
    try {
      const r = await api('/api/post-comments/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          comment_id: commentId,
          post_id: post.id,
          group_id: gid || pageIdFromPost,
          post_url: post.permalink_url || '',
          message,
          image_url: imageUrl,
          page_id: pageIdFromPost || pageId,
          source: pageIdFromPost ? 'facebook_page' : 'facebook',
          depth,
          customer_name: comment.from?.name || authorName,
          customer_need: comment.message || bodyText,
        }),
        timeoutMs: 60000,
      });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setReplyStatusById((prev) => ({ ...prev, [key]: d.error || 'Không gửi được trả lời.' }));
        return;
      }
      const reply: FbComment = {
        id: d.comment_id || `local-reply-${Date.now()}`,
        from: { name: 'Bạn' },
        message,
        image_url: imageUrl,
        created_time: new Date().toISOString(),
      };
      setEngagementComments((prev) => appendReply(prev, commentId, reply));
      setReplyDrafts((prev) => ({ ...prev, [key]: '' }));
      setReplyImageUrls((prev) => ({ ...prev, [key]: '' }));
      setReplyOpenById((prev) => ({ ...prev, [key]: false }));
      cardRef.current?.querySelector('[data-comment-reply-active="true"]')?.removeAttribute('data-comment-reply-active');
      setReplyStatusById((prev) => ({ ...prev, [key]: d.warning ? `Đã gửi. ${d.warning}` : 'Đã gửi trả lời.' }));
      await onCommentSent?.(post.id);
    } catch {
      setReplyStatusById((prev) => ({ ...prev, [key]: 'Lỗi kết nối khi gửi trả lời.' }));
    } finally {
      setReplySendingById((prev) => ({ ...prev, [key]: false }));
      window.setTimeout(() => {
        setReplyStatusById((prev) => ({ ...prev, [key]: '' }));
      }, 5000);
    }
  }

  async function uploadReplyImage(file: File | undefined, key: string) {
    if (!file) return;
    setReplyImageUploadingById((prev) => ({ ...prev, [key]: true }));
    setReplyStatusById((prev) => ({ ...prev, [key]: 'Đang tải ảnh lên...' }));
    try {
      const fd = new FormData();
      fd.append('image', file);
      const r = await api('/api/uploads/comment-image', { method: 'POST', body: fd });
      const d = await r.json();
      if (!r.ok || !d.ok || !d.image_url) {
        setReplyStatusById((prev) => ({ ...prev, [key]: d.error || 'Tải ảnh lên thất bại.' }));
        return;
      }
      setReplyImageUrls((prev) => ({ ...prev, [key]: d.image_url }));
      setReplyStatusById((prev) => ({ ...prev, [key]: 'Đã tải ảnh lên. Ảnh sẽ được gửi cùng câu trả lời.' }));
    } catch {
      setReplyStatusById((prev) => ({ ...prev, [key]: 'Lỗi kết nối khi tải ảnh lên.' }));
    } finally {
      setReplyImageUploadingById((prev) => ({ ...prev, [key]: false }));
      window.setTimeout(() => setReplyStatusById((prev) => ({ ...prev, [key]: '' })), 5000);
    }
  }

  function activateReplyComposer(textarea: HTMLTextAreaElement, key: string) {
    document.querySelectorAll('[data-comment-reply-active="true"]').forEach((node) => {
      node.removeAttribute('data-comment-reply-active');
    });
    textarea.setAttribute('data-comment-reply-active', 'true');
    textarea.dataset.commentReplyKey = key;
  }

  function renderFacebookComment(comment: FbComment, index: number, depth = 0) {
    const name = comment.from?.name || 'Ẩn danh';
    const key = comment.id || `cmt-${depth}-${index}`;
    const replies = comment.comments?.data || [];
    const isReplyOpen = Boolean(replyOpenById[key]);
    const isSendingReply = Boolean(replySendingById[key]);
    const isUploadingReplyImage = Boolean(replyImageUploadingById[key]);
    return (
      <div key={key} className={`comment${depth ? ' comment-reply' : ''}`}>
        <div className="comment-av">{initials(name)}</div>
        <div className="comment-content">
          <div className="comment-bubble">
            <div className="comment-name">{name}</div>
            <div className="comment-msg">{comment.message || '[Không có nội dung chữ]'}</div>
            {comment.image_url ? <img className="comment-reply-image" src={comment.image_url} alt="Ảnh đính kèm bình luận" loading="lazy" /> : null}
            {comment.created_time ? (
              <small style={{ color: '#64748b', fontSize: 11 }}>{timeAgo(comment.created_time)}</small>
            ) : null}
          </div>
          <div className="comment-actions">
            <button
              type="button"
              className="comment-reply-toggle"
              disabled={!comment.id}
              onClick={() => setReplyOpenById((prev) => ({ ...prev, [key]: !prev[key] }))}
            >
              Trả lời
            </button>
            {replyStatusById[key] ? <span className="comment-reply-status">{replyStatusById[key]}</span> : null}
          </div>
          {isReplyOpen ? (
            <div className="comment-inline-reply">
              <textarea
                data-comment-reply-key={key}
                value={replyDrafts[key] || ''}
                onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [key]: e.target.value }))}
                onFocus={(e) => activateReplyComposer(e.currentTarget, key)}
                placeholder={`Trả lời ${name}...`}
                rows={2}
              />
              {replyImageUrls[key] ? (
                <div className="comment-reply-image-preview">
                  <img src={replyImageUrls[key]} alt="Ảnh sẽ gửi kèm" />
                  <button type="button" onClick={() => setReplyImageUrls((prev) => ({ ...prev, [key]: '' }))}>Bỏ ảnh</button>
                </div>
              ) : null}
              <div className="comment-inline-reply-actions">
                <label className="comment-reply-upload">
                  {isUploadingReplyImage ? 'Đang tải ảnh...' : 'Tải ảnh'}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    disabled={isUploadingReplyImage || isSendingReply}
                    onChange={(e) => {
                      void uploadReplyImage(e.currentTarget.files?.[0], key);
                      e.currentTarget.value = '';
                    }}
                  />
                </label>
                <button className="comment-reply-send" type="button" onClick={() => void sendCommentReply(comment, key, depth)} disabled={isSendingReply || isUploadingReplyImage}>
                  {isSendingReply ? 'Đang gửi...' : 'Gửi trả lời'}
                </button>
                <button type="button" onClick={() => setReplyOpenById((prev) => ({ ...prev, [key]: false }))}>
                  Hủy
                </button>
              </div>
            </div>
          ) : null}
          {replies.length ? <div className="comment-replies">{replies.map((reply, i) => renderFacebookComment(reply, i, depth + 1))}</div> : null}
        </div>
      </div>
    );
  }

  function renderEngagementPanel() {
    if (!engagementOpen) return null;
    const title =
      engagementTab === 'comments'
        ? `Bình luận (${engagementComments.length || cCount})`
        : engagementTab === 'likes'
          ? `Người thích (${engagementReactions.length || reactions})`
          : `Chia sẻ (${engagementShareCount ?? shares})`;

    return (
      <div className="post-engagement-panel">
        <div className="post-engagement-head">
          <b>{title}</b>
          <button type="button" className="post-engagement-close" onClick={() => setEngagementOpen(false)}>
            Đóng
          </button>
        </div>
        {engagementLoading ? <div className="post-engagement-loading">Đang tải...</div> : null}
        {engagementError ? <div className="post-engagement-error">{engagementError}</div> : null}
        {engagementWarning ? <div className="post-engagement-note">{engagementWarning}</div> : null}
        {!engagementLoading && engagementTab === 'comments' ? (
          engagementComments.length ? (
            <div className="comments-list">
              {engagementComments.map((comment, index) => renderFacebookComment(comment, index))}
            </div>
          ) : (
            <div className="post-engagement-empty">Chưa có bình luận.</div>
          )
        ) : null}
        {!engagementLoading && engagementTab === 'likes' ? (
          engagementReactions.length ? (
            <div className="reaction-list">
              {engagementReactions.map((item, index) => (
                <div key={item.id || `like-${index}`} className="reaction-item">
                  <span className="reaction-type">{reactionEmoji(item.type)}</span>
                  <span className="reaction-name">{item.name || 'Ẩn danh'}</span>
                </div>
              ))}
            </div>
          ) : (
            <div className="post-engagement-empty">Không lấy được danh sách người thích.</div>
          )
        ) : null}
        {!engagementLoading && engagementTab === 'shares' ? (
          <div className="post-engagement-note">
            Tổng lượt chia sẻ: <b>{engagementShareCount ?? shares}</b>.
            <br />
            Facebook thường không cung cấp danh sách người share qua API.
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className={`card${selected ? ' card-selected' : ''}${commentsRead ? ' card-comments-read' : ''}`} ref={cardRef}>
      <div className="card-header">
        {onToggleSelect ? (
          <label className="post-select-box" title="Chọn bài để đọc bình luận hàng loạt">
            <input
              type="checkbox"
              checked={Boolean(selected)}
              onChange={(e) => onToggleSelect(post.id, e.target.checked)}
              aria-label={`Chọn bài viết của ${authorName}`}
            />
          </label>
        ) : null}
        <div className="avatar" style={{ background: avatarColor(authorName) }}>
          {initials(authorName)}
        </div>
        <div className="author-info">
          <div className="author-name">{authorName}</div>
          <div className="post-meta">
            <span className="meta-time">{timeAgo(post.created_time)}</span>
            <span className="meta-dot" />
            {post.is_hidden ? (
              <span className="badge badge-pending">⏳ Chờ duyệt</span>
            ) : (
              <span className="badge badge-ok">✅ Đã đăng</span>
            )}
            {gid ? (
              <>
                <span className="meta-dot" />
                <span className="badge badge-group" title={`${gName}\nID: ${gid}`}>
                  📋 {gName}
                </span>
              </>
            ) : null}
            {pageIdFromPost ? (
              <>
                <span className="meta-dot" />
                <span className="badge badge-group" title={`${pageName}\nID: ${pageIdFromPost}`}>
                  📄 {pageName}
                </span>
              </>
            ) : null}
            {category ? (
              <>
                <span className="meta-dot" />
                <span className="badge badge-cat" style={{ background: catBg(category), color: catFg(category) }}>
                  🏷️ {category}
                </span>
              </>
            ) : null}
            {postLeads.length ? (
              <>
                <span className="meta-dot" />
                <span className="badge badge-lead">🧲 {postLeads.length} lead</span>
              </>
            ) : null}
            {visibleCommentSummary ? (
              <>
                <span className="meta-dot" />
                <span className="badge badge-reply">📊 Đã tóm tắt</span>
              </>
            ) : null}
            {commentsRead ? (
              <>
                <span className="meta-dot" />
                <span
                  className="badge badge-read-cmt"
                  title={commentsRead.readAt ? `Đã đọc lúc ${new Date(commentsRead.readAt).toLocaleString('vi-VN')}` : 'Đã đọc bình luận bài này'}
                >
                  ✓ Đã đọc CMT ({commentsRead.count})
                </span>
              </>
            ) : null}
          </div>
        </div>
      </div>
      {structuredTitle ? (
        <div className="card-body" style={{ paddingBottom: 8 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
            Tiêu đề
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, lineHeight: 1.35, color: '#111827' }}>{structuredTitle}</div>
        </div>
      ) : null}
      {bodyText ? (
        <div className="card-body">
          {structuredContent ? (
            <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
              Nội dung
            </div>
          ) : null}
          <div className={`post-text${bodyLong && !expanded ? ' collapsed' : ''}`} id={`pt-${pid}`}>
            <HighlightText text={bodyText} keywords={keywords} />
          </div>
          {bodyLong && !expanded ? (
            <span className="see-more" onClick={() => setExpanded(true)} role="button" tabIndex={0}>
              Xem thêm ▾
            </span>
          ) : null}
        </div>
      ) : null}
      {postPhones.length ? (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 13, color: '#166534' }}>SĐT tìm thấy:</strong>
            {postPhones.map((phone) => (
              <a
                key={`${post.id}-${phone}`}
                href={`tel:${phone}`}
                title={post.phone_matches?.filter((item) => item.phone === phone).map((item) => item.source === 'comment' ? `Bình luận: ${item.author_name || 'ẩn danh'}` : 'Nội dung bài').join('\n') || 'Nội dung bài'}
                style={{ color: '#166534', background: '#dcfce7', borderRadius: 999, padding: '4px 9px', fontWeight: 700, fontSize: 13 }}
              >
                {phone}
              </a>
            ))}
          </div>
        </div>
      ) : null}
      {mediaUrl ? (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>
            Link ảnh / media
          </div>
          <div className="attachment attachment-link">
            🖼️{' '}
            <a href={mediaUrl} target="_blank" rel="noreferrer">
              {mediaUrl}
            </a>
          </div>
        </div>
      ) : null}
      {scheduleStr ? (
        <div className="card-body" style={{ paddingTop: 0, paddingBottom: 4 }}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 12, background: '#f3f4f6', color: '#374151', fontSize: 13, fontWeight: 600 }}>
            <span>🗓️</span>
            <span>Lịch đăng: {scheduleStr}</span>
          </div>
        </div>
      ) : null}
      {videoUrls.length ? (
        <div className="card-body" style={{ paddingTop: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: '#6b7280', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 8 }}>
            Video đi kèm
          </div>
          <div style={{ display: 'grid', gap: 8 }}>
            {videoUrls.map((url, index) => (
              <div key={`${post.id}-video-${index}`} className="attachment attachment-link">
                🎥{' '}
                <a href={url} target="_blank" rel="noreferrer">
                  {url}
                </a>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {atts.some(Boolean) ? <div className="card-body" style={{ paddingTop: 0 }}>{atts}</div> : null}
      <div className="card-stats">
        <button
          type="button"
          className={`stat stat-clickable${engagementOpen && engagementTab === 'likes' ? ' active' : ''}`}
          onClick={() => void openEngagement('likes')}
          title="Xem người thích"
        >
          <span className="stat-icon">❤️</span> {reactions}
        </button>
        <button
          type="button"
          className={`stat stat-clickable${engagementOpen && engagementTab === 'comments' ? ' active' : ''}`}
          onClick={() => void openEngagement('comments')}
          title="Xem bình luận"
        >
          <span className="stat-icon">💬</span> {cCount}
        </button>
        <button
          type="button"
          className={`stat stat-clickable${engagementOpen && engagementTab === 'shares' ? ' active' : ''}`}
          onClick={() => void openEngagement('shares')}
          title="Xem lượt chia sẻ"
        >
          <span className="stat-icon">↗️</span> {shares}
        </button>
      </div>
      {renderEngagementPanel()}
      <LeadBlock items={postLeads} />
      {visibleCommentSummary ? <CommentSummaryBlock item={visibleCommentSummary} /> : null}
      <div className="card-footer">
        <div className="post-link">
          <a href={post.permalink_url || '#'} target="_blank" rel="noreferrer">
            🔗 Xem trên Facebook
          </a>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          {onSummarizeComments ? (
            <button
              type="button"
              className="btn-reply-ai"
              disabled={summaryBusy}
              onClick={async () => {
                setSummaryBusy(true);
                setSummaryMsg('⏳ Đang đọc comment và gọi AI...');
                try {
                  const msg = await onSummarizeComments(post);
                  setSummaryMsg(msg || '');
                } catch {
                  setSummaryMsg('❌ Lỗi kết nối server');
                } finally {
                  setSummaryBusy(false);
                  setTimeout(() => setSummaryMsg(''), 9000);
                }
              }}
            >
              {summaryBusy ? '⏳ Đang tóm tắt...' : pageIdFromPost ? '📊 Tóm tắt CMT Page' : '📊 Tóm tắt CMT'}
            </button>
          ) : null}
          {onExploreComments ? (
            <button type="button" className="btn-reply-ai" onClick={() => onExploreComments(post)}>
              {pageIdFromPost ? '📥 Lấy CMT Page' : '🔎 Lọc CMT'}
            </button>
          ) : null}
          {onMarkProcessed ? (
            <button
              type="button"
              className="btn-mark-processed"
              onClick={() => onMarkProcessed(post)}
            >
              ✅ Đã xử lý
            </button>
          ) : null}
          <button type="button" className="btn-write-comment" onClick={() => setCmtOpen((o) => !o)}>
            {cmtOpen ? '✖ Đóng' : '✏️ Bình luận'}
          </button>
        </div>
        {summaryMsg ? <div className="comment-msg-result">{summaryMsg}</div> : null}
        {markMsg ? <div className="comment-msg-result">{markMsg}</div> : null}
      </div>
      <div className={`comment-box${cmtOpen ? ' open' : ''}`}>
        <textarea ref={commentInput} className="comment-textarea" rows={2} placeholder="Nhập bình luận..." data-cmt={post.id} />
        <div className="comment-file-row">
          <label className={`btn-image-upload${uploadingImage ? ' disabled' : ''}`}>
            📎 Upload ảnh
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              disabled={uploadingImage}
              onChange={(e) => void uploadCommentImage(e.target.files?.[0])}
            />
          </label>
          <span className="comment-file-hint">JPG, PNG, WEBP, GIF tối đa 8MB</span>
        </div>
        <input
          className="comment-image-input"
          value={imageUrl}
          onChange={(e) => setImageUrl(e.target.value)}
          placeholder="URL ảnh public sau khi upload hoặc dán link ảnh"
        />
        {imageUrl ? (
          <div className="comment-image-preview">
            <img src={imageUrl} alt="Ảnh bình luận" />
            <button type="button" onClick={() => setImageUrl('')}>
              Gỡ ảnh
            </button>
          </div>
        ) : null}
        <div className="comment-row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <select
            className="comment-as"
            aria-label="Cách gửi bình luận"
            value={commentMode}
            onChange={(e) => {
              const next = e.target.value as typeof commentMode;
              setPageId('');
              setPendingPrefill(null);
              setCmtMsg('');
              setCommentMode(next);
              if (typeof window !== 'undefined') window.localStorage.setItem('kddt_fb_comment_mode', next);
            }}
          >
            <option value="chrome_prefill">🟢 Chrome · Điền sẵn (gửi tay)</option>
            <option value="chrome_auto">🔵 Chrome · Tự gửi luôn</option>
            <option value="server">⚙️ Máy chủ · Cookie/API</option>
            <option value="page">📄 Bình luận bằng Page</option>
          </select>
          {commentMode === 'page' ? (
            <select
              className="comment-as"
              aria-label="Chọn Page liên kết"
              disabled={sending || !commentPages.length}
              value={pageId}
              onChange={(e) => {
                setPageId(e.target.value);
                setPendingPrefill(null);
                setCmtMsg('');
              }}
            >
              <option value="">Chọn Page liên kết</option>
              {commentPages.map((p) => (
                <option key={p.id} value={p.id}>
                  📄 {p.name}
                </option>
              ))}
            </select>
          ) : null}
          {commentMode === 'page' && pageListStatus ? <span role="status">{pageListStatus}</span> : null}
          <button type="button" className="btn-send" disabled={sending || (commentMode === 'page' && !pageId)} onClick={() => void sendComment()}>
            {sending
              ? 'Đang xử lý…'
              : (commentMode === 'chrome_prefill' || commentMode === 'page')
                ? 'Mở & điền sẵn'
                : commentMode === 'chrome_auto'
                  ? 'Tự gửi Chrome'
                  : 'Gửi'}
          </button>
          {pendingPrefill ? (
            <button type="button" className="btn-mark-processed" disabled={sending} onClick={() => void confirmPrefillHistory()}>
              ✅ Đã bấm Enter · Lưu lịch sử
            </button>
          ) : null}
          <span className="comment-msg-result">{cmtMsg}</span>
        </div>
      </div>
    </div>
  );
}
