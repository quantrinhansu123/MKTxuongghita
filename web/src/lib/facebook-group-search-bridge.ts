export type FacebookGroupResult = {
  id: string;
  name: string;
  url: string;
  member_count?: number | null;
  members_text?: string;
  posts_per_day?: number | null;
  posts_per_day_text?: string;
  privacy?: string;
};

export type FacebookGroupSearchFilters = {
  exclude_ids?: string[];
  min_members?: number | null;
  max_members?: number | null;
  min_posts_per_day?: number | null;
  include_unknown?: boolean;
};

export function matchesFacebookGroupFilters(group: FacebookGroupResult, filters: FacebookGroupSearchFilters): boolean {
  if (filters.exclude_ids?.includes(group.id)) return false;
  if (filters.min_members != null || filters.max_members != null) {
    if (group.member_count == null) { if (!filters.include_unknown) return false; }
    else if ((filters.min_members != null && group.member_count < filters.min_members)
      || (filters.max_members != null && group.member_count > filters.max_members)) return false;
  }
  if (filters.min_posts_per_day != null) {
    if (group.posts_per_day == null) { if (!filters.include_unknown) return false; }
    else if (group.posts_per_day < filters.min_posts_per_day) return false;
  }
  return true;
}

type BridgeResponse = {
  ok?: boolean;
  error?: string;
  warning?: string;
  capabilities?: string[];
  groups?: FacebookGroupResult[];
  scanned_count?: number;
  excluded_existing_count?: number;
  excluded_filter_count?: number;
  diagnostics?: { scroll_attempts: number; scroll_moves: number; unresolved_group_links: number; hidden_page: boolean };
};

function bridgeRequest(requestType: string, responseType: string, payload: unknown, signal: AbortSignal, timeout: number): Promise<BridgeResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    const requestId = crypto.randomUUID();
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      signal.removeEventListener('abort', onAbort);
    };
    const onAbort = () => { cleanup(); reject(new DOMException('Aborted', 'AbortError')); };
    const onMessage = (event: MessageEvent) => {
      if (event.source !== window || event.origin !== window.location.origin) return;
      const data = event.data;
      if (data?.source !== 'streal-tiktok-extension' || data.type !== responseType || data.requestId !== requestId) return;
      cleanup();
      resolve(data as BridgeResponse);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Extension chưa phản hồi. Cài/cập nhật bản 0.1.75 trở lên, tải lại trang rồi thử lại.'));
    }, timeout);
    window.addEventListener('message', onMessage);
    signal.addEventListener('abort', onAbort, { once: true });
    window.postMessage({ source: 'streal-web-page', type: requestType, requestId, payload }, window.location.origin);
  });
}

export async function searchFacebookGroupsInBrowser(keyword: string, limit: number, signal: AbortSignal, filters: FacebookGroupSearchFilters = {}): Promise<BridgeResponse> {
  const ready = await bridgeRequest('STREAL_TIKTOK_BRIDGE_PING', 'STREAL_TIKTOK_BRIDGE_READY', {}, signal, 1500);
  if (!ready.capabilities?.includes('facebook_group_search_foreground')) {
    throw new Error('Cập nhật Extension 0.1.75 trở lên để sửa tải thêm group/nhận diện khung cuộn, rồi tải lại trang.');
  }
  const result = await bridgeRequest('STREAL_FACEBOOK_GROUP_SEARCH_REQUEST', 'STREAL_FACEBOOK_GROUP_SEARCH_RESPONSE', { keyword, limit, filters }, signal, 60000);
  if (!result.ok) throw new Error(result.error || 'Không đọc được kết quả tìm kiếm trên Chrome.');
  const seen = new Set<string>();
  const groups = (Array.isArray(result.groups) ? result.groups : []).filter((group) => {
    if (!/^\d{10,20}$/.test(group.id) || typeof group.name !== 'string' || !group.name.trim() || seen.has(group.id)) return false;
    seen.add(group.id);
    return true;
  }).slice(0, limit).map((group) => ({
    ...group, name: group.name.slice(0, 160), url: `https://www.facebook.com/groups/${group.id}/`,
  }));
  return { ok: true, groups, warning: result.warning || '', scanned_count: result.scanned_count,
    excluded_existing_count: result.excluded_existing_count, excluded_filter_count: result.excluded_filter_count,
    diagnostics: result.diagnostics };
}
