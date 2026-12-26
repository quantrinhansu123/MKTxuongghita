export function getApiBase(): string {
  // Trình duyệt luôn gọi /api cùng origin → Vercel rewrite sang Flask (tránh CORS & URL /api/api lỗi 404).
  if (typeof window !== 'undefined') {
    return '';
  }
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured) return configured.replace(/\/$/, '');
  return '';
}

const API_TIMEOUT_MS = 30000;
export const AUTH_TIMEOUT_MS = 75000;
export const AI_TIMEOUT_MS = 120000;
export const UPLOAD_TIMEOUT_MS = 120000;
export const PUBLISH_TIMEOUT_MS = 180000;
export const AUTH_EXPIRED_EVENT = 'sale-fsolution:auth-expired';

export function formatFetchError(err: unknown, fallback = 'Không gọi được backend'): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'Máy chủ chưa phản hồi kịp. Đợi một lát rồi thử lại.';
  }
  const message = err instanceof Error ? err.message : String(err || '');
  if (/aborted|abort/i.test(message)) {
    return 'Máy chủ chưa phản hồi kịp. Đợi một lát rồi thử lại.';
  }
  return message || fallback;
}

export type ApiInit = RequestInit & { timeoutMs?: number };

export type ApiJsonResult<T = Record<string, unknown>> = {
  ok: boolean;
  status: number;
  data: T;
  error?: string;
};

export async function readResponseJson<T = Record<string, unknown>>(response: Response): Promise<ApiJsonResult<T>> {
  const status = response.status;
  const raw = await response.text().catch(() => '');
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: response.ok && status === 204,
      status,
      data: {} as T,
      error: status === 204 ? undefined : `Máy chủ phản hồi rỗng (HTTP ${status})`,
    };
  }
  try {
    const parsed = JSON.parse(trimmed) as T & { ok?: boolean; error?: string };
    if (!parsed || typeof parsed !== 'object') throw new Error('Invalid API response');
    const apiOk = response.ok && parsed?.ok !== false;
    return {
      ok: apiOk,
      status,
      data: parsed,
      error: apiOk ? undefined : (parsed?.error || `Lỗi máy chủ (HTTP ${status})`),
    };
  } catch {
    const looksHtml = /^<!doctype html|^<html/i.test(trimmed);
    const friendly =
      status === 502 || status === 503 || status === 504
        ? `Máy chủ backend đang khởi động hoặc tạm quá tải (HTTP ${status}). Đợi vài giây rồi thử lại.`
        : looksHtml
          ? `Máy chủ trả về trang HTML thay vì dữ liệu JSON (HTTP ${status}).`
          : `Phản hồi máy chủ không hợp lệ (HTTP ${status}).`;
    return {
      ok: false,
      status,
      data: {} as T,
      error: friendly,
    };
  }
}

export async function apiJson<T = Record<string, unknown>>(path: string, init?: ApiInit): Promise<ApiJsonResult<T>> {
  try {
    const response = await api(path, init);
    return await readResponseJson<T>(response);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: {} as T,
      error: formatFetchError(err),
    };
  }
}

export function api(path: string, init?: ApiInit): Promise<Response> {
  const { timeoutMs = API_TIMEOUT_MS, signal: externalSignal, ...fetchInit } = init || {};
  const base = getApiBase();
  const url = base ? `${base}${path}` : path;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  return fetch(url, {
    credentials: 'include',
    ...fetchInit,
    signal: controller.signal,
  }).then(async (response) => {
    const authPath = path.split('?', 1)[0];
    if (
      typeof window !== 'undefined'
      && response.status === 401
      && authPath !== '/api/auth/login'
      && authPath !== '/api/auth/setup'
      && authPath !== '/api/auth/status'
    ) {
      const payload = await response.clone().json().catch(() => null) as { auth_required?: boolean } | null;
      if (payload?.auth_required === true) {
        window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
      }
    }
    return response;
  }).finally(() => {
    clearTimeout(timeoutId);
    if (externalSignal) externalSignal.removeEventListener('abort', onExternalAbort);
  });
}
