import { api } from '@/lib/api';

export type FacebookChromeCommentMode = 'prefill' | 'auto_submit';

export type FacebookChromeCommentResult = {
  ok: boolean;
  mode?: FacebookChromeCommentMode;
  filled?: boolean;
  submitted?: boolean;
  error?: string;
};

function versionAtLeast(current: string, minimum: string): boolean {
  const left = String(current || '').split('.').map((p) => Number(p) || 0);
  const right = String(minimum || '').split('.').map((p) => Number(p) || 0);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    if ((left[i] || 0) !== (right[i] || 0)) return (left[i] || 0) > (right[i] || 0);
  }
  return true;
}

export function pingExtensionBridge(): Promise<{ ready: boolean; version: string }> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve({ ready: false, version: '' });
      return;
    }
    const requestId = `fb_cmt_ping_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMessage);
      resolve({ ready: false, version: '' });
    }, 1500);
    function onMessage(event: MessageEvent) {
      if (event.source !== window || event.data?.source !== 'streal-tiktok-extension') return;
      if (event.data?.type !== 'STREAL_TIKTOK_BRIDGE_READY' || event.data.requestId !== requestId) return;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      resolve({ ready: true, version: String(event.data?.version || '') });
    }
    window.addEventListener('message', onMessage);
    window.postMessage({ source: 'streal-web-page', type: 'STREAL_TIKTOK_BRIDGE_PING', requestId }, window.location.origin);
  });
}

export async function sendFacebookCommentViaChrome(params: {
  postUrl: string;
  message: string;
  imageUrl?: string;
  pageId?: string;
  pageName?: string;
  mode: FacebookChromeCommentMode;
}): Promise<FacebookChromeCommentResult> {
  if (typeof window === 'undefined') {
    return { ok: false, error: 'Chỉ gửi bình luận qua Extension được trong trình duyệt Chrome.' };
  }
  const postUrl = String(params.postUrl || '').trim();
  if (!postUrl) {
    return { ok: false, error: 'Bài viết chưa có link Facebook để mở bằng Chrome.' };
  }
  const bridge = await pingExtensionBridge();
  if (!bridge.ready) {
    return { ok: false, error: 'Chưa thấy tiện ích Chrome. Hãy cài/bật Bridge 0.1.97 rồi tải lại trang.' };
  }
  if (params.pageId && !versionAtLeast(bridge.version, '0.1.97')) {
    return {
      ok: false,
      error: `Tiện ích Chrome đang ở bản ${bridge.version || 'cũ'}. Cần Bridge 0.1.97 để tự điền với Page liên kết (kể cả ô "Answer as ..."). Hãy tải bản 0.1.97, bấm Reload ở chrome://extensions rồi tải lại trang.`,
    };
  }
  if (bridge.version && !versionAtLeast(bridge.version, '0.1.95')) {
    return {
      ok: false,
      error: `Tiện ích Chrome đang ở bản ${bridge.version}. Hãy tải bản 0.1.97, giải nén đè, bấm Reload ở chrome://extensions rồi F5 trang này.`,
    };
  }
  return new Promise((resolve) => {
    const requestId = `fb_cmt_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const timer = window.setTimeout(() => {
      cleanup();
      resolve({ ok: false, error: 'Extension quá thời gian phản hồi khi mở ô bình luận Facebook.' });
    }, 75000);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.data?.source !== 'streal-tiktok-extension') return;
      if (event.data?.type !== 'STREAL_FACEBOOK_COMMENT_POST_RESPONSE' || event.data?.requestId !== requestId) return;
      cleanup();
      resolve({
        ok: event.data?.ok === true,
        mode: event.data?.mode,
        filled: Boolean(event.data?.filled),
        submitted: Boolean(event.data?.submitted),
        error: event.data?.error ? String(event.data.error) : undefined,
      });
    };
    function cleanup() {
      window.removeEventListener('message', onMessage);
      window.clearTimeout(timer);
    }
    window.addEventListener('message', onMessage);
    window.postMessage({
      source: 'streal-web-page',
      type: 'STREAL_FACEBOOK_COMMENT_POST_REQUEST',
      requestId,
      payload: {
        post_url: postUrl,
        message: params.message,
        image_url: params.imageUrl || '',
        mode: params.mode,
        page_id: params.pageId,
        page_name: params.pageName || '',
      },
    }, window.location.origin);
  });
}

export async function recordFacebookExtensionComment(params: {
  postId: string;
  groupId?: string;
  postUrl?: string;
  message: string;
  imageUrl?: string;
  pageId?: string;
  customerName?: string;
  postMessage?: string;
  status?: 'success' | 'failed';
  errorMessage?: string;
}) {
  const response = await api('/api/comment/record-extension', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      post_id: params.postId,
      group_id: params.groupId || '',
      post_url: params.postUrl || '',
      message: params.message,
      image_url: params.imageUrl || '',
      page_id: params.pageId || '',
      customer_name: params.customerName || '',
      post_message: params.postMessage || '',
      status: params.status || 'success',
      error_message: params.errorMessage || '',
    }),
  });
  return response.json().catch(() => ({ ok: false }));
}
