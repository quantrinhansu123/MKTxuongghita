'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { PagePostBrowser } from '@/components/PagePostBrowser';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import { CommentTemplatesSidebar } from '@/components/CommentTemplatesSidebar';
import { CookieRefreshGuide } from '@/components/CookieRefreshGuide';
import { PostCard } from '@/components/PostCard';
import { SaleSetupPanel } from '@/components/SaleSetupPanel';
import type { StaffPayload } from '@/components/StaffCookiePanel';
import { APP_BRAND } from '@/lib/app-brand';
import type { ViewKey } from '@/lib/app-routes';
import type {
  CommentSummary,
  FacebookCookieContext,
  FbPost,
  Lead,
  ManagedChannel,
  StaffAccount,
  StaffFacebookCookie,
} from '@/lib/types';
import { classifyFacebookFeedError, facebookGroupIdFromChannel } from '@/lib/utils';
import type { FeedKeywordMode } from '@/lib/feed-keywords';
import './manage-dashboard.css';

type JoinPrompt = { id: string; name: string };

function postGroupId(post: FbPost): string {
  return String(post._group_id || post.group_id || '').trim();
}

function isInvalidFacebookDisplayName(name?: string): boolean {
  const text = String(name || '').trim().toLowerCase();
  if (!text) return true;
  if (text.includes('đăng nhập') && text.includes('facebook')) return true;
  if (text.includes('log in') && text.includes('facebook')) return true;
  return text === 'facebook' || text === 'login' || text === 'log in';
}

function pickFacebookDisplayName(...candidates: Array<string | undefined>): string {
  for (const candidate of candidates) {
    const value = String(candidate || '').trim();
    if (value && !isInvalidFacebookDisplayName(value)) return value;
  }
  return '';
}

function buildFacebookCookiesFromStaff(staff?: StaffAccount | null): StaffFacebookCookie[] {
  if (!staff) return [];
  const rows = staff.facebook_cookies || [];
  if (rows.length) {
    const activeId = staff.active_cookie_id || rows[0]?.id || '';
    return rows.map((item, index) => ({
      ...item,
      id: item.id || `fb_${index}`,
      active: item.id === activeId || (!activeId && index === 0),
    }));
  }
  if (staff.facebook_user_id || staff.cookie_masked || staff.active_facebook_name) {
    return [{
      id: staff.active_cookie_id || 'primary',
      label: 'Cookie chính',
      facebook_user_id: staff.facebook_user_id,
      facebook_name: staff.active_facebook_name,
      cookie_masked: staff.cookie_masked,
      active: true,
    }];
  }
  return [];
}

function renderFacebookAccountBar(props: {
  cookies: StaffFacebookCookie[];
  activeId?: string;
  activeName: string;
  activeUserId: string;
  busy?: boolean;
  loading?: boolean;
  error?: string;
  warning?: string;
  onSwitch?: (cookieId: string) => void;
  onRefresh?: () => void;
  onConnectChrome?: () => void;
  compact?: boolean;
}) {
  const {
    cookies,
    activeId,
    activeName,
    activeUserId,
    busy,
    loading,
    error,
    warning,
    onSwitch,
    onRefresh,
    onConnectChrome,
    compact,
  } = props;
  const resolvedActiveId = activeId || cookies.find((item) => item.active)?.id || cookies[0]?.id || '';
  const activeCookie = cookies.find((item) => item.id === resolvedActiveId) || cookies[0];
  const hasCookie = Boolean(activeCookie?.cookie_masked || activeCookie?.cookie || activeUserId);
  const displayName =
    pickFacebookDisplayName(activeCookie?.facebook_name, activeName, activeCookie?.label) ||
    (activeUserId || activeCookie?.facebook_user_id
      ? `Facebook ID ${activeUserId || activeCookie?.facebook_user_id}`
      : hasCookie ? 'Đã nhận cookie Facebook' : 'Chưa có cookie Facebook');
  const displayUserId = activeCookie?.facebook_user_id || activeUserId || '';
  const showError = Boolean(error) || (!hasCookie && isInvalidFacebookDisplayName(activeCookie?.facebook_name) && isInvalidFacebookDisplayName(activeName));
  return (
    <div className={`md-fb-account-bar${compact ? ' compact' : ''}`}>
      <div className="md-fb-cookie-current">
        <i className="fa-brands fa-facebook" />
        <div className="md-fb-cookie-current-body">
          <p className="md-fb-cookie-label">Tài khoản Facebook đang dùng</p>
          <p className="md-fb-cookie-name">{loading && !displayName ? 'Đang đọc tên tài khoản...' : displayName}</p>
          {displayUserId ? <small className="md-fb-cookie-id">ID: {displayUserId}</small> : null}
          {showError ? <small className="md-fb-cookie-error">{error || 'Cookie hết hạn hoặc chưa đọc được tên — bấm «Làm mới tên» hoặc lấy cookie mới từ Chrome.'}</small> : null}
          {!showError && warning ? <small className="md-fb-cookie-warning">{warning}</small> : null}
          {cookies.length ? (
            <div className="md-fb-cookie-list" role="tablist" aria-label="Chọn cookie Facebook">
              {cookies.map((item, index) => {
                const cookieId = item.id || `fb_${index}`;
                const isActive = cookieId === resolvedActiveId;
                const title = item.facebook_name || item.label || `Cookie ${index + 1}`;
                const subtitle = item.facebook_user_id || item.cookie_masked || '';
                return (
                  <button
                    key={cookieId}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`md-fb-cookie-chip${isActive ? ' active' : ''}`}
                    disabled={busy || loading || isActive}
                    title={subtitle || title}
                    onClick={() => onSwitch?.(cookieId)}
                  >
                    <span className="md-fb-cookie-chip-name">{title}</span>
                    {item.facebook_user_id ? <small>{item.facebook_user_id}</small> : null}
                    {isActive ? <span className="md-fb-cookie-chip-badge">Đang dùng</span> : null}
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>
      <div className="md-fb-account-actions">
        <button type="button" className="md-ghost-btn" disabled={busy || loading} onClick={() => onRefresh?.()}>
          {loading ? 'Đang tải...' : 'Làm mới tên'}
        </button>
      </div>
    </div>
  );
}

type PostFetchItem = {
  ok?: boolean;
  target_type?: string;
  group_id?: string;
  group_name?: string;
  count?: number;
  error?: string;
};

export type ManageDashboardProps = {
  staffName?: string;
  staffRole?: string;
  staffGroupsScoped?: boolean;
  currentStaff?: StaffAccount | null;
  facebookCookieContext?: FacebookCookieContext | null;
  facebookCookieBusy?: boolean;
  facebookCookieLoading?: boolean;
  onSwitchFacebookCookie?: (cookieId: string) => void;
  onRefreshFacebookCookie?: () => void;
  onConnectFacebookChrome?: () => void;
  headerSub?: string;
  onLogout: () => void;
  onOpenView: (view: ViewKey) => void;
  onOpenChannels: () => void;
  groups: string[];
  groupNames: Record<string, string>;
  scanSelectedGroups: Record<string, boolean>;
  onScanSelectedGroupsChange: React.Dispatch<React.SetStateAction<Record<string, boolean>>>;
  facebookPageChannels: ManagedChannel[];
  facebookGroupChannels: ManagedChannel[];
  tiktokManagedChannels: ManagedChannel[];
  onRemoveGroup: (id: string) => void;
  joinPrompt: JoinPrompt | null;
  onDismissJoin: () => void;
  onForceAddGroup: (id: string, name: string) => void;
  onRefreshMembership: (ids: string[]) => void;
  groupMembership: Record<string, boolean | null>;
  membershipCheckingIds: string[];
  membershipStatus: string;
  onSyncFacebookPages: () => void;
  channelBusy: boolean;
  keywords: string[];
  groupKeywords?: Record<string, string[]>;
  feedKeywordMode: FeedKeywordMode;
  onFeedKeywordModeChange: (mode: FeedKeywordMode) => void;
  onClearGroupKw?: (gid: string) => void;
  kwInp: string;
  setKwInp: (v: string) => void;
  onAddKw: (scopeGroupId?: string, customValue?: string) => void;
  onRemoveKw: (kw: string, scopeGroupId?: string) => void;
  tgIds: string[];
  tgInp: string;
  setTgInp: (v: string) => void;
  onAddTg: () => void;
  onRemoveTg: (id: string) => void;
  onTestTg: (id: string) => void;
  tgStatus: string;
  limit: number;
  setLimit: (n: number) => void;
  feedDateRange: { from: string; to: string };
  onFeedDateRangeChange: (range: { from: string; to: string }) => void;
  onFeedDateToday: () => void;
  loading: boolean;
  onLoadPosts: () => void;
  groupScanBusy: boolean;
  onScanGroupPosts: () => void;
  extensionVersion?: string;
  onReadPublicPage: (id: string, link?: string, postLimit?: number) => Promise<FbPost[]>;
  onReadPublicPost: (post: FbPost, options?: { deep?: boolean; anyTarget?: boolean }) => Promise<FbPost>;
  onOpenPostModal: () => void;
  classifyBusy: boolean;
  onClassifyAll: () => void;
  leadsBusy: boolean;
  onExtractLeads: () => void;
  onOpenTiktokStats: () => void;
  catFilter: string;
  setCatFilter: (v: string) => void;
  catOptions: string[];
  autoOn: boolean;
  onToggleAuto: () => void;
  intervalMin: number;
  setIntervalMin: (n: number) => void;
  onSaveSettings: (auto: boolean, min: number) => void;
  todayCommentCount: number | null;
  toolStatus: string;
  feedError: string;
  postFetchReport: PostFetchItem[];
  filteredPosts: FbPost[];
  allPostsCount: number;
  classifications: Record<string, string>;
  leads: Record<string, Lead[]>;
  commentSummaries: Record<string, CommentSummary>;
  onSummarizeComments: (post: FbPost) => Promise<string>;
  onExploreComments: (post: FbPost) => void;
  readCommentPosts?: Record<string, { count: number; readAt?: string }>;
  bulkCommentReadBusy?: boolean;
  bulkCommentReadProgress?: string;
  onBulkReadComments?: (posts: FbPost[]) => Promise<string[]>;
  onStopBulkReadComments?: () => void;
  onCommentSent: (postId: string) => void | Promise<void>;
  onMarkProcessed?: (post: FbPost) => void | Promise<void>;
  onOpenLightbox: (url: string) => void;
  saleSetupProps: React.ComponentProps<typeof SaleSetupPanel>;
};

export function ManageDashboardPanel(props: ManageDashboardProps) {
  const {
    staffName,
    staffRole,
    staffGroupsScoped = false,
    currentStaff,
    facebookCookieContext,
    facebookCookieBusy = false,
    facebookCookieLoading = false,
    onSwitchFacebookCookie,
    onRefreshFacebookCookie,
    onConnectFacebookChrome,
    headerSub,
    onLogout,
    onOpenView,
    onOpenChannels,
    groups,
    groupNames,
    scanSelectedGroups,
    onScanSelectedGroupsChange,
    facebookPageChannels,
    facebookGroupChannels,
    tiktokManagedChannels,
    onRemoveGroup,
    joinPrompt,
    onDismissJoin,
    onForceAddGroup,
    onRefreshMembership,
    groupMembership,
    membershipCheckingIds,
    membershipStatus,
    onSyncFacebookPages,
    channelBusy,
    keywords,
    groupKeywords,
    feedKeywordMode,
    onFeedKeywordModeChange,
    onClearGroupKw,
    kwInp,
    setKwInp,
    onAddKw,
    onRemoveKw,
    tgIds,
    tgInp,
    setTgInp,
    onAddTg,
    onRemoveTg,
    onTestTg,
    tgStatus,
    limit,
    setLimit,
    feedDateRange,
    onFeedDateRangeChange,
    onFeedDateToday,
    loading,
    onLoadPosts,
    groupScanBusy,
    onScanGroupPosts,
    onOpenPostModal,
    classifyBusy,
    onClassifyAll,
    leadsBusy,
    onExtractLeads,
    onOpenTiktokStats,
    catFilter,
    setCatFilter,
    catOptions,
    autoOn,
    onToggleAuto,
    intervalMin,
    setIntervalMin,
    onSaveSettings,
    todayCommentCount,
    toolStatus,
    feedError,
    postFetchReport,
    filteredPosts,
    allPostsCount,
    classifications,
    leads,
    commentSummaries,
    onSummarizeComments,
    onExploreComments,
    readCommentPosts,
    bulkCommentReadBusy = false,
    bulkCommentReadProgress = '',
    onBulkReadComments,
    onStopBulkReadComments,
    onCommentSent,
    onMarkProcessed,
    onOpenLightbox,
    saleSetupProps,
  } = props;

  const [cookieOpen, setCookieOpen] = useState(false);
  const [selectedPostIds, setSelectedPostIds] = useState<Record<string, boolean>>({});
  const selectedFeedPosts = useMemo(
    () => filteredPosts.filter((p) => Boolean(selectedPostIds[p.id])),
    [filteredPosts, selectedPostIds],
  );
  const unreadFeedPosts = useMemo(
    () => filteredPosts.filter((p) => !readCommentPosts?.[p.id]),
    [filteredPosts, readCommentPosts],
  );
  const allVisibleSelected = filteredPosts.length > 0 && selectedFeedPosts.length === filteredPosts.length;
  const [feedTab, setFeedTab] = useState<'feed' | 'pages'>('feed');
  const [cookieDetail, setCookieDetail] = useState(false);
  const [errorDismissed, setErrorDismissed] = useState(false);
  const [tgOpen, setTgOpen] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [selectedKwScope, setSelectedKwScope] = useState<string>('__all__');
  const [groupKwModalId, setGroupKwModalId] = useState<string | null>(null);
  const [modalKwInput, setModalKwInput] = useState('');
  const groupJoinInFlight = useRef(false);
  const [joiningGroupId, setJoiningGroupId] = useState<string | null>(null);
  const [groupJoinResult, setGroupJoinResult] = useState<{ groupId: string; accountId: string; message: string } | null>(null);
  const joinAccountId = facebookCookieContext?.active_cookie_id || currentStaff?.active_cookie_id || '';
  const membershipAccountId = facebookCookieContext?.active_facebook_user_id || currentStaff?.facebook_user_id || joinAccountId;
  const manualMembershipKey = currentStaff?.id && membershipAccountId
    ? `himoto:manual-membership:${encodeURIComponent(currentStaff.id)}:${encodeURIComponent(membershipAccountId)}`
    : '';
  const [manualMembership, setManualMembership] = useState<{ key: string; ids: string[] }>({ key: '', ids: [] });
  const manualMemberIds = manualMembership.key === manualMembershipKey ? manualMembership.ids : [];

  useEffect(() => {
    let ids: string[] = [];
    if (manualMembershipKey) {
      try {
        const saved: unknown = JSON.parse(localStorage.getItem(manualMembershipKey) || '[]');
        if (Array.isArray(saved)) ids = saved.filter((id): id is string => typeof id === 'string');
      } catch {
        // The browser may have disabled local storage.
      }
    }
    setManualMembership({ key: manualMembershipKey, ids });
  }, [manualMembershipKey]);

  function setManualMember(gid: string, confirmed: boolean) {
    if (!manualMembershipKey) return;
    const ids = confirmed ? [...new Set([...manualMemberIds, gid])] : manualMemberIds.filter((id) => id !== gid);
    setManualMembership({ key: manualMembershipKey, ids });
    try {
      localStorage.setItem(manualMembershipKey, JSON.stringify(ids));
    } catch {
      // Keep the confirmation for the current session.
    }
  }

  function isGroupMember(gid: string) {
    return groupMembership[gid] === true || manualMemberIds.includes(gid);
  }

  async function joinFacebookGroup(groupId: string) {
    if (groupJoinInFlight.current) return;
    groupJoinInFlight.current = true;
    setJoiningGroupId(groupId);
    setGroupJoinResult(null);
    let message = 'Không nhận được kết quả. Hãy kiểm tra nhóm trên Facebook trước khi thử lại.';
    try {
      const response = await api(`/api/groups/${encodeURIComponent(groupId)}/join`, {
        method: 'POST',
        timeoutMs: 90000,
      });
      const result = await response.json();
      message = response.ok && result.ok
        ? `${result.msg || 'Đã gửi yêu cầu tham gia.'} Bấm Kiểm tra lại để cập nhật trạng thái.`
        : result.error || 'Không gửi được yêu cầu tham gia nhóm.';
    } catch {
      // The request may already have reached Facebook.
    } finally {
      setGroupJoinResult({ groupId, accountId: joinAccountId, message });
      setJoiningGroupId(null);
      groupJoinInFlight.current = false;
    }
  }

  const activeKeywords = selectedKwScope === '__all__'
    ? keywords
    : (groupKeywords?.[selectedKwScope] || []);

  const groupKwModalGroup = useMemo(() => {
    if (!groupKwModalId) return null;
    const channel = facebookGroupChannels.find((item) => facebookGroupIdFromChannel(item) === groupKwModalId);
    const name = channel?.channel_name || groupNames[groupKwModalId] || groupKwModalId;
    return { id: groupKwModalId, name, channel };
  }, [groupKwModalId, facebookGroupChannels, groupNames]);

  const modalGroupKeywords = (groupKwModalId && groupKeywords?.[groupKwModalId]) || [];

  function addKeywordToModalGroup() {
    if (!groupKwModalId || !modalKwInput.trim()) return;
    onAddKw(groupKwModalId, modalKwInput.trim());
    setModalKwInput('');
  }

  function removeKeywordFromModalGroup(kw: string) {
    if (!groupKwModalId) return;
    onRemoveKw(kw, groupKwModalId);
  }

  function clearAllKeywordsForModalGroup() {
    if (!groupKwModalId) return;
    onClearGroupKw?.(groupKwModalId);
  }

  const selectedGroupIds = groups.filter((gid) => scanSelectedGroups[gid]);
  const checkingSet = new Set(membershipCheckingIds);

  function toggleGroupSelected(gid: string, checked: boolean) {
    onScanSelectedGroupsChange((prev) => ({ ...prev, [gid]: checked }));
  }

  function toggleSelectAllGroups(checked: boolean) {
    if (!checked) {
      onScanSelectedGroupsChange({});
      return;
    }
    const next: Record<string, boolean> = {};
    groups.forEach((gid) => {
      next[gid] = true;
    });
    onScanSelectedGroupsChange(next);
  }

  function checkSelectedMembership() {
    const ids = selectedGroupIds.length ? selectedGroupIds : groups;
    if (!ids.length) return;
    onRefreshMembership(ids);
  }

  function membershipLabel(gid: string): string {
    if (checkingSet.has(gid)) return 'Đang kiểm tra...';
    const member = groupMembership[gid];
    if (member === true) return 'Đã tham gia';
    if (manualMemberIds.includes(gid)) return 'Đã tham gia · tự xác nhận';
    if (member === false) return 'Chưa tham gia';
    return 'Chưa kiểm tra';
  }

  function membershipClass(gid: string): string {
    if (checkingSet.has(gid)) return ' pending';
    const member = groupMembership[gid];
    if (isGroupMember(gid)) return ' ok';
    if (member === false) return ' warn';
    return ' idle';
  }

  const joinedFacebookGroups: { item: ManagedChannel; gid: string }[] = [];
  const unconfirmedFacebookGroups: typeof joinedFacebookGroups = [];
  for (const item of facebookGroupChannels) {
    const gid = facebookGroupIdFromChannel(item);
    if (!gid) continue;
    const column = isGroupMember(gid) ? joinedFacebookGroups : unconfirmedFacebookGroups;
    column.push({ item, gid });
  }

  const membershipColumns = [
    { label: 'Đã tham gia', key: 'joined', rows: joinedFacebookGroups, empty: 'Chưa có nhóm nào được xác nhận đã tham gia.' },
  ];
  const allJoinedSelected = joinedFacebookGroups.length > 0 && joinedFacebookGroups.every(({ gid }) => scanSelectedGroups[gid]);

  function toggleSelectJoinedGroups() {
    onScanSelectedGroupsChange((prev) => {
      const checked = !joinedFacebookGroups.every(({ gid }) => prev[gid]);
      const next = { ...prev };
      for (const { gid } of joinedFacebookGroups) next[gid] = checked;
      return next;
    });
  }

  function renderFacebookGroup({ item, gid }: (typeof joinedFacebookGroups)[number]) {
    const joined = isGroupMember(gid);
    const gname = item.channel_name || groupNames[gid] || gid;
    const groupKwCount = groupKeywords?.[gid]?.length || 0;
    return (
      <div key={item.id || gid} className={`md-source-item group${joined ? '' : ' not-member'}`}>
        <label className="md-group-check">
          <input
            type="checkbox"
            aria-label={`Chọn nhóm ${gname}`}
            checked={!!scanSelectedGroups[gid]}
            onChange={(e) => toggleGroupSelected(gid, e.target.checked)}
          />
        </label>
        <div className="md-group-info">
          <p>{gname}</p>
          {gname !== gid ? <small>{gid}</small> : null}
          <div className="md-group-meta">
            {membershipLabel(gid) !== 'Chưa kiểm tra' ? (
              <span className={`md-member-badge${membershipClass(gid)}`}>{membershipLabel(gid)}</span>
            ) : null}
            <button
              type="button"
              className={`md-group-keywords${groupKwCount ? ' configured' : ''}`}
              onClick={() => {
                setGroupKwModalId(gid);
                setModalKwInput('');
              }}
              title="Cài đặt từ khoá riêng cho nhóm này"
            >
              <Plus size={12} strokeWidth={2.5} />
              {groupKwCount ? `${groupKwCount} từ riêng` : 'Từ khoá'}
            </button>
            {!joined ? (
              <button
                type="button"
                className="md-ghost-btn md-group-check-btn"
                disabled={checkingSet.size > 0}
                onClick={() => onRefreshMembership([gid])}
              >
                Kiểm tra nhóm này
              </button>
            ) : null}
          </div>
        </div>
        {groupJoinResult?.groupId === gid && groupJoinResult.accountId === joinAccountId ? (
          <p className="md-join-hint" role="status">{groupJoinResult.message}</p>
        ) : null}
      </div>
    );
  }

  const roleLabel = staffRole === 'admin' ? 'Administrator' : 'Nhân sự';
  const fbCookies = facebookCookieContext?.cookies?.length
    ? facebookCookieContext.cookies
    : buildFacebookCookiesFromStaff(currentStaff);
  const activeFbName = pickFacebookDisplayName(
    facebookCookieContext?.active_facebook_name,
    fbCookies.find((item) => item.active)?.facebook_name,
    currentStaff?.active_facebook_name,
  );
  const activeFbId =
    facebookCookieContext?.active_facebook_user_id ||
    fbCookies.find((item) => item.active)?.facebook_user_id ||
    currentStaff?.facebook_user_id ||
    '';
  const activeCookieId =
    facebookCookieContext?.active_cookie_id ||
    currentStaff?.active_cookie_id ||
    fbCookies.find((item) => item.active)?.id ||
    '';
  const fbCookieError = facebookCookieContext?.ok === false ? facebookCookieContext.error : '';
  const feedErrorKind = classifyFacebookFeedError(feedError);
  const invalidFeedDate = !feedDateRange.from || !feedDateRange.to || feedDateRange.from > feedDateRange.to;
  const feedBackendError = /^(?:Backend\b|Không kết nối được backend\b)/i.test(feedError);
  const feedErrorTitle =
    feedErrorKind === 'bridge' ? 'Kết nối tiện ích Chrome'
    : feedErrorKind === 'missing_token'
      ? 'Facebook Graph API thiếu access token'
      : feedErrorKind === 'network'
      ? 'Không kết nối được Facebook Graph API'
      : feedErrorKind === 'auth'
        ? 'Xác thực Facebook không hợp lệ'
        : 'Không tải được bài từ Facebook';

  return (
    <div className="manage-dashboard">
      <div className="md-main">
        <header className="md-header">
          <h2>{APP_BRAND.name} — {headerSub || 'Quản lý'}</h2>
          <div className="md-header-right">
            <button type="button" className="md-modules-btn" onClick={() => onOpenView('home')}>
              <i className="fa-solid fa-table-cells-large" />
              Module khác
            </button>
            <div className="md-date-pill">
              <i className="fa-regular fa-calendar" />
              <span>{new Date().toLocaleDateString('vi-VN')}</span>
            </div>
            <div className="md-header-divider" />
            <div className="md-user-block">
              <p className="md-user-name">{staffName || 'Nhân sự'}</p>
              <p className="md-user-role">{roleLabel}</p>
            </div>
            <div className="md-avatar">
              <i className="fa-solid fa-user" />
              <span className="md-online" />
            </div>
            <button type="button" className="md-exit-btn" onClick={onLogout}>
              Thoát
            </button>
          </div>
        </header>

        {renderFacebookAccountBar({
          cookies: fbCookies,
          activeId: activeCookieId,
          activeName: activeFbName,
          activeUserId: activeFbId,
          busy: facebookCookieBusy,
          loading: facebookCookieLoading,
          error: fbCookieError,
          warning: facebookCookieContext?.warning,
          onSwitch: onSwitchFacebookCookie,
          onRefresh: onRefreshFacebookCookie,
          onConnectChrome: onConnectFacebookChrome,
        })}

        <div className="md-split">
          <div className="md-secondary no-scrollbar">
              <div className="md-secondary-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <i className="fa-solid fa-gear" />
                  <span>Quản lý nguồn &amp; Từ khoá</span>
                </div>
              </div>

              <div className="md-secondary-body">
                {/* 1. TỪ KHOÁ LỌC THEO TỪNG NHÓM / CHUNG (Được đưa lên trên cùng) */}
                <section
                  className="md-source-block md-source-block--keywords"
                  style={{
                    background: '#fff',
                    border: '1px solid #cbd5e1',
                    borderRadius: 12,
                    padding: 12,
                    marginBottom: 16,
                    boxShadow: '0 1px 3px rgba(15,23,42,0.04)',
                  }}
                >
                  <div
                    className="md-source-block-head"
                    style={{ marginBottom: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}
                  >
                    <div
                      className="md-source-block-title"
                      style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5, fontWeight: 750, color: '#0f172a' }}
                    >
                      <Search size={16} style={{ color: '#d97706' }} />
                      <span>Từ khoá lọc bài viết</span>
                      <span
                        style={{
                          fontSize: 10.5,
                          fontWeight: 650,
                          color: '#059669',
                          background: '#ecfdf5',
                          border: '1px solid #a7f3d0',
                          padding: '1px 6px',
                          borderRadius: 999,
                        }}
                        title="Tự động đồng bộ và lưu trữ vĩnh viễn trên Supabase"
                      >
                        ☁️ Supabase
                      </span>
                    </div>
                    {selectedKwScope !== '__all__' && (groupKeywords?.[selectedKwScope]?.length || 0) > 0 && (
                      <button
                        type="button"
                        style={{
                          fontSize: 11,
                          color: '#dc2626',
                          background: 'none',
                          border: 'none',
                          cursor: 'pointer',
                          padding: 0,
                          fontWeight: 650,
                          textDecoration: 'underline',
                        }}
                        onClick={() => onClearGroupKw?.(selectedKwScope)}
                        title="Xoá từ khoá riêng, quay về dùng từ khoá chung"
                      >
                        Dùng từ khoá chung
                      </button>
                    )}
                  </div>

                  {/* Chọn phạm vi: Tất cả nhóm hoặc từng nhóm cụ thể */}
                  <div style={{ marginBottom: 10 }}>
                    <label
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        color: '#64748b',
                        textTransform: 'uppercase',
                        display: 'block',
                        marginBottom: 4,
                      }}
                    >
                      Cài đặt cho:
                    </label>
                    <select
                      className="md-select md-select-sm"
                      value={selectedKwScope}
                      onChange={(e) => setSelectedKwScope(e.target.value)}
                      style={{
                        width: '100%',
                        height: 38,
                        fontSize: 13,
                        fontWeight: 600,
                        borderRadius: 8,
                        borderColor: '#cbd5e1',
                        background: '#f8fafc',
                      }}
                    >
                      <option value="__all__">🌐 Tất cả nhóm ({keywords.length} từ khoá chung)</option>
                      {facebookGroupChannels.map((item) => {
                        const gid = facebookGroupIdFromChannel(item);
                        if (!gid) return null;
                        const gname = item.channel_name || groupNames[gid] || gid;
                        const count = groupKeywords?.[gid]?.length || 0;
                        return (
                          <option key={gid} value={gid}>
                            👥 {gname} {count > 0 ? `(${count} từ khoá riêng)` : '(dùng chung)'}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  {/* Danh sách chip từ khoá */}
                  <div className="md-chip-list" style={{ minHeight: 28, marginBottom: 8 }}>
                    {activeKeywords.length > 0 ? (
                      activeKeywords.map((kw) => (
                        <span key={kw} className="md-chip kw" style={{ fontSize: 12, borderRadius: 6, fontWeight: 600 }}>
                          {kw}
                          <button
                            type="button"
                            onClick={() => onRemoveKw(kw, selectedKwScope)}
                            aria-label="Xoá"
                            title="Xoá từ khoá"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))
                    ) : (
                      <span style={{ fontSize: 12, color: '#94a3b8', fontStyle: 'italic', display: 'block', padding: '4px 0' }}>
                        {selectedKwScope === '__all__'
                          ? 'Chưa có từ khoá chung (đang hiển thị toàn bộ bài).'
                          : 'Nhóm này chưa có từ khoá riêng (đang dùng từ khoá chung).'}
                      </span>
                    )}
                  </div>

                  {/* Ô nhập từ khoá mới */}
                  <div className="md-input-row">
                    <input
                      className="amber"
                      type="text"
                      placeholder={selectedKwScope === '__all__' ? 'Thêm từ khoá chung...' : 'Thêm từ khoá riêng cho nhóm này...'}
                      value={kwInp}
                      onChange={(e) => setKwInp(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && onAddKw(selectedKwScope)}
                      style={{ height: 38, fontSize: 13, borderRadius: 8 }}
                    />
                    <button
                      type="button"
                      className="md-btn-icon amber"
                      onClick={() => onAddKw(selectedKwScope)}
                      style={{ width: 38, height: 38, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}
                      title="Thêm từ khoá"
                    >
                      <Plus size={16} strokeWidth={2.5} />
                    </button>
                  </div>

                  <label className="md-feed-keyword-mode">
                    Điều kiện lọc nội dung
                    <select className="md-select md-select-sm" value={feedKeywordMode} onChange={(event) => onFeedKeywordModeChange(event.target.value === 'any' ? 'any' : 'all')}>
                      <option value="all">Chứa tất cả từ khóa</option>
                      <option value="any">Chứa bất kỳ từ khóa nào</option>
                    </select>
                  </label>
                </section>

                <section className="md-source-block md-source-block--group">
                  <div className="md-source-block-head">
                    <div className="md-source-block-title">
                      <i className="fa-solid fa-users" />
                      <span>Nhóm Facebook</span>
                    </div>
                    <span className="md-source-block-count">{joinedFacebookGroups.length + unconfirmedFacebookGroups.length}</span>
                  </div>

                  <p className="md-join-hint">
                    Chỉ hiển thị <b>nhóm/kênh được phân công</b> cho tài khoản đang đăng nhập
                    {staffGroupsScoped ? '' : ' (admin gán tại /kenh → Sửa kênh → Nhân sự phụ trách)'}.
                    Chỉ <b>quét bài</b> từ các nhóm đã tick. Nút <b>Quét bài Group</b> dùng Facebook đang đăng nhập trong Chrome, không cần cookie Facebook lưu ở ứng dụng. Nhóm kín cần có quyền xem trong chính tài khoản Chrome đó.
                  </p>

                  {facebookGroupChannels.length ? (
                    <div className="md-membership-toolbar">
                      <label className="md-check-all">
                        <input
                          type="checkbox"
                          checked={groups.length > 0 && selectedGroupIds.length === groups.length}
                          onChange={(e) => toggleSelectAllGroups(e.target.checked)}
                        />
                        Chọn tất cả
                      </label>
                      <button
                        type="button"
                        className="md-ghost-btn"
                        disabled={!groups.length || checkingSet.size > 0}
                        onClick={checkSelectedMembership}
                      >
                        {checkingSet.size > 0
                          ? 'Đang kiểm tra...'
                          : `Kiểm tra lại${selectedGroupIds.length ? ` (${selectedGroupIds.length})` : ''}`}
                      </button>
                    </div>
                  ) : null}

                  {membershipStatus ? <p className="md-join-hint" role="status">{membershipStatus}</p> : null}

                  {joinPrompt ? (
                    <div className="md-pending-group">
                      <div>
                        <p>{joinPrompt.name}</p>
                        <small>Chưa tham gia nhóm — cần tham gia để theo dõi bài viết</small>
                      </div>
                      <div className="md-source-actions">
                        <a
                          className="md-join-btn"
                          href={`https://www.facebook.com/groups/${encodeURIComponent(joinPrompt.id)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Tham gia trên Facebook
                        </a>
                        <button type="button" className="md-ghost-btn" onClick={() => onForceAddGroup(joinPrompt.id, joinPrompt.name)}>
                          Theo dõi
                        </button>
                        <button type="button" className="md-remove-btn" onClick={onDismissJoin} title="Đóng">
                          <i className="fa-solid fa-xmark" />
                        </button>
                      </div>
                    </div>
                  ) : null}

                  <div className="md-membership-columns">
                    {membershipColumns.map(({ label, key, rows, empty }) => (
                      <section key={key} className={`md-membership-column ${key}`} aria-labelledby={`md-membership-${key}`}>
                        <div className="md-membership-column-title">
                          <h3 id={`md-membership-${key}`}>
                            {label} <span className="md-source-block-count">{key === 'joined' && !rows.length && checkingSet.size ? '…' : rows.length}</span>
                          </h3>
                          {key === 'joined' && rows.length > 0 ? (
                            <button
                              type="button"
                              className="md-ghost-btn md-membership-select-all"
                              onClick={toggleSelectJoinedGroups}
                              aria-label={allJoinedSelected ? 'Bỏ chọn tất cả nhóm đã tham gia' : 'Chọn tất cả nhóm đã tham gia'}
                            >
                              {allJoinedSelected ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
                            </button>
                          ) : null}
                        </div>
                        <div className="md-source-list">
                          {rows.length ? rows.map(renderFacebookGroup) : (
                            <>
                              <p className="md-empty">{key === 'joined' && checkingSet.size ? 'Đang xác minh nhóm đã tham gia…' : empty}</p>
                              {key === 'joined' && !checkingSet.size && groups.length > 0 ? (
                                <button type="button" className="md-ghost-btn" onClick={() => onRefreshMembership(groups)}>Kiểm tra tất cả nhóm</button>
                              ) : null}
                            </>
                          )}
                        </div>
                      </section>
                    ))}
                  </div>
                  <div className="md-source-block-actions">
                    <button type="button" className="md-btn-dark" onClick={onOpenChannels}>
                      Thêm nhóm
                    </button>
                  </div>
                </section>

                {false ? (<>
                <section className="md-source-block md-source-block--page">
                  <div className="md-source-block-head">
                    <div className="md-source-block-title">
                      <i className="fa-brands fa-facebook" />
                      <span>Fanpage</span>
                    </div>
                    <span className="md-source-block-count">{facebookPageChannels.length}</span>
                  </div>
                  <div className="md-source-list">
                    {facebookPageChannels.length ? facebookPageChannels.map((item) => (
                      <div key={item.id || item.target_id} className="md-source-item page-item">
                        <a
                          href={item.link || (item.target_id ? `https://www.facebook.com/${item.target_id}` : '#')}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <i className="fa-brands fa-facebook" />
                          <span>{item.channel_name || item.target_id || 'Fanpage'}</span>
                        </a>
                      </div>
                    )) : (
                      <span className="md-empty">Chưa có Fanpage</span>
                    )}
                  </div>
                  <div className="md-source-block-actions">
                    <button type="button" className="md-btn-dark" disabled={channelBusy} onClick={onSyncFacebookPages}>
                      {channelBusy ? 'Đang đồng bộ...' : 'Đồng bộ Page'}
                    </button>
                    <button type="button" className="md-ghost-btn" onClick={onOpenChannels}>
                      Thêm Page
                    </button>
                  </div>
                </section>

                <section className="md-source-block md-source-block--tiktok">
                  <div className="md-source-block-head">
                    <div className="md-source-block-title">
                      <i className="fa-brands fa-tiktok" />
                      <span>TikTok</span>
                    </div>
                    <span className="md-source-block-count">{tiktokManagedChannels.length}</span>
                  </div>
                  <div className="md-source-list">
                    {tiktokManagedChannels.length ? tiktokManagedChannels.map((item) => (
                      <div key={item.id || item.target_id} className="md-source-item tiktok-item">
                        <a href={item.link || '#'} target="_blank" rel="noreferrer">
                          <i className="fa-brands fa-tiktok" />
                          <span>{item.channel_name || item.target_id || 'Kênh TikTok'}</span>
                        </a>
                      </div>
                    )) : (
                      <span className="md-empty">Chưa có kênh TikTok</span>
                    )}
                  </div>
                  <div className="md-source-block-actions">
                    <button type="button" className="md-btn-dark" onClick={onOpenChannels}>
                      Quản lý TikTok
                    </button>
                  </div>
                </section>
                </>) : null}

                <>
                  <hr className="md-divider" />
                  <div>
                      <button type="button" className="md-accordion-toggle" onClick={() => setTgOpen((v) => !v)}>
                        <div className="md-section-label" style={{ margin: 0 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <i className="fa-regular fa-paper-plane" />
                            <span>Telegram</span>
                          </div>
                        </div>
                        <i className={`fa-solid fa-chevron-${tgOpen ? 'up' : 'down'} text-slate-400 text-sm`} />
                      </button>
                      {tgOpen ? (
                        <div style={{ marginTop: 12 }}>
                          <div className="md-chip-list">
                            {tgIds.map((cid) => (
                              <span key={cid} className="md-chip tg">
                                {cid}
                                <span className="md-chip-test" onClick={() => onTestTg(cid)} role="presentation">Test</span>
                                <button type="button" onClick={() => onRemoveTg(cid)} aria-label="Xoá">
                                  <i className="fa-solid fa-xmark" />
                                </button>
                              </span>
                            ))}
                          </div>
                          <div className="md-input-row">
                            <input
                              type="text"
                              placeholder="Chat ID"
                              value={tgInp}
                              onChange={(e) => setTgInp(e.target.value)}
                              onKeyDown={(e) => e.key === 'Enter' && onAddTg()}
                            />
                            <button type="button" className="md-btn-icon tg" onClick={onAddTg}>
                              <i className="fa-solid fa-plus" />
                            </button>
                          </div>
                          <p className="md-hint">Nhắn <b>/start</b> cho bot Telegram để nhận Chat ID</p>
                          {tgStatus ? <p className="md-hint">{tgStatus}</p> : null}
                        </div>
                      ) : null}
                    </div>
                  </>

                <hr className="md-divider" />
                <div>
                  <button type="button" className="md-accordion-toggle" onClick={() => setAiOpen((v) => !v)}>
                    <div className="md-section-label" style={{ margin: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <i className="fa-solid fa-gear" />
                        <span>Cấu hình AI</span>
                      </div>
                    </div>
                    <i className={`fa-solid fa-chevron-${aiOpen ? 'up' : 'down'} text-slate-400 text-sm`} />
                  </button>
                  {aiOpen ? (
                    <div className="md-settings-wrap" style={{ marginTop: 12 }}>
                      <SaleSetupPanel {...saleSetupProps} showStaffManager={false} />
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

          <main className="md-panel no-scrollbar">
            <div className="md-panel-inner">
              <div className="segment-row" aria-label="Nguồn bài viết">
                <button type="button" aria-pressed={feedTab === 'feed'} className={feedTab === 'feed' ? 'active' : ''} onClick={() => setFeedTab('feed')}>Bảng tin</button>
                <button type="button" aria-pressed={feedTab === 'pages'} className={feedTab === 'pages' ? 'active' : ''} onClick={() => setFeedTab('pages')}>Bài viết Page</button>
              </div>
              {feedTab === 'pages' ? <PagePostBrowser channels={facebookPageChannels} extensionVersion={props.extensionVersion} onComments={onExploreComments} readPublicPage={props.onReadPublicPage} readPublicPost={props.onReadPublicPost} /> : <>
                  {feedError && !errorDismissed ? (
                    <div className="md-error-banner" style={{ flexWrap: 'wrap', gap: 8 }}>
                      <p style={{ flex: '1 1 280px' }}>
                        <i className="fa-solid fa-circle-exclamation" />
                         {!feedBackendError ? `${feedErrorTitle}. ` : ''}{feedError}
                      </p>
                      {feedErrorKind === 'auth' ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                          {onConnectFacebookChrome ? (
                            <button
                              type="button"
                              className="md-tool-btn md-tool-btn-sm"
                              disabled={facebookCookieBusy}
                              onClick={() => { onConnectFacebookChrome(); }}
                            >
                              {facebookCookieBusy ? 'Đang đồng bộ cookie…' : 'Đồng bộ cookie từ Chrome'}
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="md-tool-btn md-tool-btn-sm primary"
                            disabled={groupScanBusy || invalidFeedDate}
                            onClick={onScanGroupPosts}
                          >
                            {groupScanBusy ? 'Đang quét…' : 'Quét bằng Chrome'}
                          </button>
                        </div>
                      ) : null}
                      <button type="button" className="md-remove-btn" style={{ opacity: 1 }} onClick={() => setErrorDismissed(true)}>
                        <i className="fa-solid fa-xmark" />
                      </button>
                    </div>
                  ) : null}

                   <div className="md-toolbar-card">
                    <div className="md-feed-dates" role="group" aria-label="Khoảng ngày quét bài Facebook">
                      <label>
                        Từ ngày
                        <input type="date" className="md-select md-select-sm" value={feedDateRange.from} max={feedDateRange.to || undefined} onChange={(e) => onFeedDateRangeChange({ ...feedDateRange, from: e.target.value })} />
                      </label>
                      <label>
                        Đến ngày
                        <input type="date" className="md-select md-select-sm" value={feedDateRange.to} min={feedDateRange.from || undefined} onChange={(e) => onFeedDateRangeChange({ ...feedDateRange, to: e.target.value })} />
                      </label>
                      <button type="button" className="md-tool-btn md-tool-btn-sm" onClick={onFeedDateToday}>Hôm nay</button>
                    </div>
                    {invalidFeedDate ? <p className="md-feed-date-error" role="status">Chọn đủ hai ngày; Từ ngày không được sau Đến ngày.</p> : null}
                     <div className="md-toolbar-row">
                      <select className="md-select md-select-sm" value={limit} onChange={(e) => setLimit(+e.target.value)}>
                        <option value={5}>5 bài</option>
                        <option value={10}>10 bài</option>
                        <option value={20}>20 bài</option>
                        <option value={50}>50 bài</option>
                      </select>
                      <button type="button" className="md-tool-btn md-tool-btn-sm" onClick={onLoadPosts} disabled={loading || invalidFeedDate} title="Dùng cookie/token Facebook lưu trong Nhân sự">
                        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                        Tải qua máy chủ
                      </button>
                      <button type="button" className="md-tool-btn md-tool-btn-sm primary" onClick={onOpenPostModal}>
                        <Plus size={16} strokeWidth={2.5} />
                        Đăng bài
                      </button>
                      <select className="md-select md-select-sm" value={catFilter} onChange={(e) => setCatFilter(e.target.value)}>
                        <option value="">Tất cả</option>
                        {catOptions.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <div className="md-toolbar-meta">
                        <span>CMT: <b>{todayCommentCount === null ? '--' : todayCommentCount}</b></span>
                         {toolStatus ? <span className="md-toolbar-status" role="status">{toolStatus}</span> : null}
                      </div>
                    </div>
                  </div>

                  {cookieOpen || feedError ? (
                  <div className="md-cookie-card md-cookie-card-compact">
                      <button type="button" className="md-cookie-head" onClick={() => setCookieOpen((v) => !v)}>
                        <div className="md-cookie-icon">
                          <i className="fa-solid fa-cookie" />
                        </div>
                        <div>
                          <h3>{feedError ? 'Cookie Facebook cần cập nhật' : 'Hướng dẫn Cookie'}</h3>
                          <p>{feedError || 'Export cookie từ Chrome và dán vào mục Nhân sự.'}</p>
                        </div>
                        <span className="md-cookie-chevron">
                          <i className={`fa-solid fa-chevron-${cookieOpen ? 'up' : 'down'}`} />
                        </span>
                      </button>
                      {cookieOpen ? (
                        <div className="md-cookie-body">
                          <p style={{ fontSize: 14, color: '#475569', lineHeight: 1.6, margin: '0 0 12px' }}>
                            Mở Google Chrome và đăng nhập đúng tài khoản Facebook nhân sự. Truy cập Facebook,
                            xử lý xác minh danh tính hoặc CAPTCHA nếu có, rồi export cookie và dán vào mục Nhân sự.
                          </p>
                          {!cookieDetail ? (
                            <button type="button" className="md-cookie-detail-btn" onClick={() => setCookieDetail(true)}>
                              Xem chi tiết
                            </button>
                          ) : (
                            <CookieRefreshGuide />
                          )}
                        </div>
                      ) : null}
                    </div>
                  ) : null}

                  {postFetchReport.length ? (
                    <div className="md-fetch-report">
                      {postFetchReport.map((item, index) => (
                        <span
                          key={`feed-${item.group_id || index}`}
                          className={`md-fetch-pill ${item.ok ? 'ok' : 'fail'}`}
                        >
                          {item.ok ? '✓' : '!'} {item.target_type === 'page' ? 'Page' : 'Nhóm'}{' '}
                          {item.group_name || item.group_id}: {item.count || 0} bài
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <div className="md-feed">
                    {loading && !allPostsCount ? (
                      <div className="md-empty-feed">
                        <div className="icon">⏳</div>
                        <h3>Đang tải bài viết...</h3>
                      </div>
                    ) : !filteredPosts.length ? (
                      <div className="md-empty-feed">
                        <div className="icon">{feedError ? '🍪' : keywords.length || catFilter ? '🔍' : '📭'}</div>
                        <h3>
                          {feedErrorKind === 'network' ? 'Lỗi mạng/DNS Facebook' : feedErrorKind === 'auth' ? 'Lỗi xác thực Facebook' : 'Không tải được bài'}
                        </h3>
                        {feedError ? <p>{feedError}</p> : null}
                      </div>
) : (
                      <>
                        {onBulkReadComments ? (
                          <div className="md-bulk-cmt-bar">
                            <div className="md-bulk-cmt-left">
                              <label className="md-bulk-cmt-check">
                                <input
                                  type="checkbox"
                                  checked={allVisibleSelected}
                                  disabled={bulkCommentReadBusy}
                                  onChange={(e) => {
                                    const checked = e.target.checked;
                                    setSelectedPostIds(
                                      checked ? Object.fromEntries(filteredPosts.map((p) => [p.id, true])) : {},
                                    );
                                  }}
                                />
                                <span>Chọn tất cả ({filteredPosts.length} bài)</span>
                              </label>
                              {unreadFeedPosts.length > 0 && unreadFeedPosts.length < filteredPosts.length ? (
                                <button
                                  type="button"
                                  className="md-ghost-btn"
                                  disabled={bulkCommentReadBusy}
                                  onClick={() => setSelectedPostIds(Object.fromEntries(unreadFeedPosts.map((p) => [p.id, true])))}
                                >
                                  Chọn chưa đọc ({unreadFeedPosts.length})
                                </button>
                              ) : null}
                              {selectedFeedPosts.length > 0 ? (
                                <button
                                  type="button"
                                  className="md-ghost-btn"
                                  disabled={bulkCommentReadBusy}
                                  onClick={() => setSelectedPostIds({})}
                                >
                                  Bỏ chọn
                                </button>
                              ) : null}
                            </div>
                            <div className="md-bulk-cmt-actions">
                              {bulkCommentReadProgress ? (
                                <span className="md-bulk-cmt-progress" role="status">{bulkCommentReadProgress}</span>
                              ) : null}
                              {bulkCommentReadBusy && onStopBulkReadComments ? (
                                <button type="button" className="md-tool-btn md-tool-btn-sm" onClick={onStopBulkReadComments}>
                                  Dừng
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="md-tool-btn md-tool-btn-sm primary"
                                disabled={bulkCommentReadBusy || !selectedFeedPosts.length}
                                onClick={async () => {
                                  const succeeded = await onBulkReadComments(selectedFeedPosts);
                                  if (succeeded.length) {
                                    setSelectedPostIds((prev) => {
                                      const next = { ...prev };
                                      succeeded.forEach((id) => { delete next[id]; });
                                      return next;
                                    });
                                  }
                                }}
                              >
                                {bulkCommentReadBusy
                                  ? 'Đang đọc CMT…'
                                  : `🔎 Đọc CMT hàng loạt (${selectedFeedPosts.length})`}
                              </button>
                            </div>
                          </div>
                        ) : null}
                        {filteredPosts.map((p) => {
                          const gid = postGroupId(p);
                          const effectiveKeywords = (gid && groupKeywords?.[gid]?.length) ? groupKeywords[gid] : keywords;
                          return (
                            <PostCard
                              activeFacebookCookieId={activeCookieId}
                              key={p.id}
                              post={p}
                              groupNames={groupNames}
                              category={classifications[p.id]}
                              keywords={effectiveKeywords}
                              leads={leads[p.id]}
                              commentSummary={commentSummaries[p.id]}
                              selected={Boolean(selectedPostIds[p.id])}
                              onToggleSelect={onBulkReadComments ? (postId, checked) => {
                                setSelectedPostIds((prev) => {
                                  const next = { ...prev };
                                  if (checked) next[postId] = true;
                                  else delete next[postId];
                                  return next;
                                });
                              } : undefined}
                              commentsRead={readCommentPosts?.[p.id] || null}
                              onSummarizeComments={onSummarizeComments}
                              onExploreComments={onExploreComments}
                              onCommentSent={async (postId) => { await onCommentSent(postId); }}
                              onMarkProcessed={onMarkProcessed}
                              onOpenLightbox={onOpenLightbox}
                            />
                          );
                        })}
                      </>
                    )}
                  </div>
              </>}
            </div>
          </main>

          <CommentTemplatesSidebar />
        </div>
      </div>

      {groupKwModalGroup && (
        <div className="modal-overlay open" onClick={() => setGroupKwModalId(null)} role="presentation">
          <div
            className="modal"
            style={{ maxWidth: 520, borderRadius: 16 }}
            onClick={(e) => e.stopPropagation()}
            role="presentation"
          >
            <div className="modal-hd">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Search size={18} style={{ color: '#d97706' }} />
                <span>Cài đặt từ khoá theo nhóm</span>
              </div>
              <button
                type="button"
                className="modal-close-button"
                onClick={() => setGroupKwModalId(null)}
                title="Đóng"
              >
                <X size={18} />
              </button>
            </div>

            <div style={{ padding: '16px 20px' }}>
              <div style={{ marginBottom: 14 }}>
                <b style={{ fontSize: 15, color: '#0f172a', display: 'block' }}>{groupKwModalGroup.name}</b>
                <small style={{ color: '#64748b', fontSize: 12 }}>ID nhóm: {groupKwModalGroup.id}</small>
              </div>

              <p style={{ fontSize: 13, color: '#475569', margin: '0 0 12px', lineHeight: 1.5 }}>
                Các bài viết trong nhóm này sẽ chỉ được quét và lọc nếu chứa ít nhất một trong các từ khoá dưới đây:
              </p>

              {/* Danh sách từ khoá hiện tại */}
              <div
                style={{
                  minHeight: 48,
                  padding: 10,
                  background: '#f8fafc',
                  borderRadius: 10,
                  border: '1px solid #e2e8f0',
                  marginBottom: 12,
                }}
              >
                {modalGroupKeywords.length > 0 ? (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {modalGroupKeywords.map((kw) => (
                      <span
                        key={kw}
                        className="md-chip kw"
                        style={{
                          fontSize: 12.5,
                          padding: '4px 10px',
                          borderRadius: 6,
                          fontWeight: 650,
                          background: '#fff7ed',
                          color: '#c2410c',
                          border: '1px solid #fed7aa',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        {kw}
                        <button
                          type="button"
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            padding: 0,
                            color: '#c2410c',
                            display: 'inline-flex',
                          }}
                          onClick={() => removeKeywordFromModalGroup(kw)}
                          title="Xoá từ này"
                        >
                          <X size={13} />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : (
                  <span style={{ fontSize: 13, color: '#94a3b8', fontStyle: 'italic', display: 'block', padding: '4px 0' }}>
                    Chưa có từ khoá riêng nào (hiện đang áp dụng từ khoá chung của hệ thống).
                  </span>
                )}
              </div>

              {/* Ô thêm từ khoá */}
              <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
                <input
                  type="text"
                  className="modal-input"
                  style={{
                    flex: 1,
                    height: 40,
                    padding: '0 12px',
                    borderRadius: 8,
                    border: '1px solid #cbd5e1',
                    fontSize: 13.5,
                  }}
                  placeholder="Gõ từ khoá rồi bấm Thêm (có thể gõ nhiều từ cách nhau bằng dấu phẩy)..."
                  value={modalKwInput}
                  onChange={(e) => setModalKwInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addKeywordToModalGroup();
                    }
                  }}
                  autoFocus
                />
                <button
                  type="button"
                  className="btn-submit"
                  style={{
                    height: 40,
                    padding: '0 16px',
                    borderRadius: 8,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 6,
                  }}
                  onClick={addKeywordToModalGroup}
                >
                  <Plus size={16} strokeWidth={2.5} />
                  Thêm
                </button>
              </div>

              <small style={{ fontSize: 12, color: '#64748b', display: 'block' }}>
                💡 Mẹo: Có thể nhập nhiều từ cùng lúc, ví dụ: <code>thiết kế web, giá, báo giá, landing page</code>
              </small>
            </div>

            <div
              className="modal-actions"
              style={{ justifyContent: 'space-between', padding: '12px 20px', borderTop: '1px solid #f1f5f9' }}
            >
              {modalGroupKeywords.length > 0 ? (
                <button
                  type="button"
                  className="btn-cancel"
                  style={{ color: '#dc2626', borderColor: '#fecaca', background: '#fef2f2' }}
                  onClick={clearAllKeywordsForModalGroup}
                >
                  Xoá hết từ riêng (Dùng từ khoá chung)
                </button>
              ) : (
                <div />
              )}
              <button
                type="button"
                className="btn-submit"
                onClick={() => setGroupKwModalId(null)}
              >
                Xong
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
