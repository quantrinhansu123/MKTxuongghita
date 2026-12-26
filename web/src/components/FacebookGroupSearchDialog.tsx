'use client';

import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ExternalLink, Loader2, Search, Users, X } from 'lucide-react';
import { api, formatFetchError } from '@/lib/api';
import type { ManagedChannel } from '@/lib/types';
import { matchesFacebookGroupFilters, searchFacebookGroupsInBrowser, type FacebookGroupResult, type FacebookGroupSearchFilters } from '@/lib/facebook-group-search-bridge';

type Props = {
  channels: ManagedChannel[];
  onClose: () => void;
  onSave: (payload: {
    platform: string;
    channel_name: string;
    channel_type: string;
    target_id: string;
    link: string;
    note: string;
  }) => Promise<boolean | string>;
};

function facebookGroupId(channel: ManagedChannel): string {
  if (channel.platform?.trim().toLowerCase() !== 'facebook') return '';
  if (!['nhóm', 'nhom', 'group'].includes(channel.channel_type?.trim().toLowerCase() || '')) return '';
  return (channel.link?.match(/\/groups\/(\d{10,20})(?:[/?#]|$)/)?.[1]
    || channel.target_id?.trim() || '');
}

export function FacebookGroupSearchDialog({ channels, onClose, onSave }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const keywordInput = useRef<HTMLInputElement>(null);
  const pendingSearch = useRef<AbortController | null>(null);
  const [keyword, setKeyword] = useState('');
  const [lastKeyword, setLastKeyword] = useState('');
  const [limit, setLimit] = useState(20);
  const [searchMode, setSearchMode] = useState<'cookie' | 'browser'>('browser');
  const [hideExisting, setHideExisting] = useState(true);
  const [minMembers, setMinMembers] = useState('');
  const [maxMembers, setMaxMembers] = useState('');
  const [minPostsPerDay, setMinPostsPerDay] = useState('');
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const [searchStats, setSearchStats] = useState<{ scanned: number; existing: number; filtered: number; scrollAttempts?: number; scrollMoves?: number } | null>(null);
  const [groups, setGroups] = useState<FacebookGroupResult[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [saveStatus, setSaveStatus] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    keywordInput.current?.focus();
    return () => {
      pendingSearch.current?.abort();
      element?.close();
    };
  }, []);

  const existingIds = useMemo(
    () => new Set([...channels.map(facebookGroupId).filter(Boolean), ...savedIds]),
    [channels, savedIds],
  );
  const filters: FacebookGroupSearchFilters = {
    exclude_ids: hideExisting ? [...existingIds].filter((id) => /^\d{10,20}$/.test(id)) : [],
    min_members: minMembers === '' ? null : Number(minMembers),
    max_members: maxMembers === '' ? null : Number(maxMembers),
    min_posts_per_day: minPostsPerDay === '' ? null : Number(minPostsPerDay),
    include_unknown: includeUnknown,
  };
  const visibleGroups = groups.filter((group) => matchesFacebookGroupFilters(group, filters)).slice(0, limit);
  const availableGroups = visibleGroups.filter((group) => !existingIds.has(group.id));
  const selectedGroups = availableGroups.filter((group) => selectedIds.includes(group.id));
  const allSelected = availableGroups.length > 0 && selectedGroups.length === availableGroups.length;
  const facebookSearchUrl = `https://www.facebook.com/search/groups/?${new URLSearchParams({ q: lastKeyword || keyword.trim() })}`;

  function closeSearch() {
    if (saving) return;
    pendingSearch.current?.abort();
    dialog.current?.close();
    onClose();
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingSearch.current || saving) return;
    const value = keyword.trim().replace(/\s+/g, ' ');
    if (value.length < 2 || value.length > 120) {
      setError('Nhập từ khóa từ 2 đến 120 ký tự.');
      keywordInput.current?.focus();
      return;
    }
    if (filters.min_members != null && filters.max_members != null && filters.min_members > filters.max_members) {
      setError('Số thành viên tối đa phải lớn hơn hoặc bằng tối thiểu.');
      return;
    }
    const controller = new AbortController();
    pendingSearch.current = controller;
    setSearching(true);
    setLastKeyword(value);
    setGroups([]);
    setSelectedIds([]);
    setRowErrors({});
    setError('');
    setWarning('');
    setSaveStatus('');
    setSearched(false);
    setSearchStats(null);
    try {
      if (searchMode === 'browser') {
        const data = await searchFacebookGroupsInBrowser(value, limit, controller.signal, filters);
        if (controller.signal.aborted) return;
        setGroups(data.groups || []);
        setWarning(data.warning || '');
        if (data.scanned_count != null) setSearchStats({ scanned: data.scanned_count,
          existing: data.excluded_existing_count || 0, filtered: data.excluded_filter_count || 0,
          scrollAttempts: data.diagnostics?.scroll_attempts, scrollMoves: data.diagnostics?.scroll_moves });
        setSearched(true);
        return;
      }
      const response = await api('/api/channels/search-facebook-groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keyword: value, limit: 30 }),
        signal: controller.signal,
        timeoutMs: 40000,
      });
      const data = await response.json().catch(() => ({}));
      if (controller.signal.aborted) return;
      if (!response.ok || !data.ok) {
        setError(data.error || `Không tìm được group (HTTP ${response.status}).`);
        return;
      }
      setGroups(Array.isArray(data.groups) ? data.groups : []);
      setWarning(data.warning || '');
      setSearched(true);
    } catch (err) {
      if (!controller.signal.aborted) setError(formatFetchError(err, 'Không tìm được group Facebook.'));
    } finally {
      if (pendingSearch.current === controller) {
        pendingSearch.current = null;
        setSearching(false);
      }
    }
  }

  function toggleGroup(id: string, checked: boolean) {
    setSelectedIds((current) => checked ? [...new Set([...current, id])] : current.filter((value) => value !== id));
  }

  async function addSelected() {
    if (saving || searching || !selectedGroups.length) return;
    setSaving(true);
    setSaveStatus('');
    setRowErrors({});
    let added = 0;
    const failed: Record<string, string> = {};
    try {
      for (const group of selectedGroups) {
        setSaveStatus(`Đang thêm ${added + Object.keys(failed).length + 1}/${selectedGroups.length} group…`);
        try {
          const result = await onSave({
            platform: 'Facebook',
            channel_name: group.name,
            channel_type: 'Nhóm',
            target_id: group.id,
            link: group.url,
            note: [`Tìm theo từ khóa: ${lastKeyword}`,
              group.members_text || (group.member_count != null ? `${group.member_count} thành viên` : ''),
              group.posts_per_day_text || (group.posts_per_day != null ? `${group.posts_per_day} bài/ngày` : ''),
            ].filter(Boolean).join(' | ').slice(0, 500),
          });
          if (result === true) {
            added += 1;
            setSavedIds((current) => [...current, group.id]);
            setSelectedIds((current) => current.filter((id) => id !== group.id));
          } else {
            failed[group.id] = typeof result === 'string' ? result : 'Không lưu được group.';
          }
        } catch (err) {
          failed[group.id] = formatFetchError(err, 'Không lưu được group.');
        }
      }
    } finally {
      setRowErrors(failed);
      setSaveStatus(`Đã thêm ${added} group${Object.keys(failed).length ? `; ${Object.keys(failed).length} group chưa lưu được, xem lỗi bên dưới.` : ' vào Quản lý kênh.'}`);
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="facebook-group-search-dialog"
      aria-labelledby="facebook-group-search-title"
      aria-describedby="facebook-group-search-description"
      onCancel={(event) => { event.preventDefault(); closeSearch(); }}
    >
      <div className="group-search-heading">
        <div>
          <span className="group-search-eyebrow">KHÁM PHÁ NGUỒN KHÁCH</span>
          <h2 id="facebook-group-search-title"><Search size={21} aria-hidden="true" /> Tìm group Facebook</h2>
          <p id="facebook-group-search-description">Tìm nhóm bằng Chrome đang đăng nhập Facebook hoặc cookie riêng của nhân sự, rồi chọn nhóm muốn theo dõi.</p>
        </div>
        <button type="button" className="saas-icon-btn" aria-label="Đóng tìm kiếm group" disabled={saving} onClick={closeSearch}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>

      <form id="facebook-group-search-form" className="group-search-form" onSubmit={(event) => void search(event)}>
        <div className="group-search-keyword">
          <label htmlFor="facebook-group-keyword">Từ khóa tìm nhóm</label>
          <input ref={keywordInput} id="facebook-group-keyword" value={keyword} onChange={(event) => setKeyword(event.target.value)}
            placeholder="Ví dụ: thuê xe máy Hà Nội, Hanoi expats…" maxLength={120} minLength={2} required
            disabled={searching || saving} aria-describedby="group-search-hint" />
        </div>
        <div>
          <label htmlFor="facebook-group-mode">Cách tìm</label>
          <select id="facebook-group-mode" value={searchMode} onChange={(event) => setSearchMode(event.target.value as 'cookie' | 'browser')} disabled={searching || saving}>
            <option value="browser">Chrome / Extension</option>
            <option value="cookie">Cookie của nhân sự</option>
          </select>
        </div>
        <div>
          <label htmlFor="facebook-group-limit">Số kết quả tối đa</label>
          <select id="facebook-group-limit" value={limit} onChange={(event) => setLimit(Number(event.target.value))} disabled={searching || saving}>
            <option value={10}>10 nhóm</option><option value={20}>20 nhóm</option><option value={30}>30 nhóm</option>
          </select>
        </div>
        <button type="submit" className="btn-submit" disabled={searching || saving || keyword.trim().length < 2}>
          {searching ? <Loader2 size={16} className="ref-spin" aria-hidden="true" /> : <Search size={16} aria-hidden="true" />}
          {searching ? 'Đang tìm…' : 'Tìm group'}
        </button>
      </form>
      <p id="group-search-hint" className="group-search-hint">
        {searchMode === 'browser' ? 'Extension 0.1.75 mở tab Facebook ở phía trước để tải và cuộn kết quả tối đa 22 giây. Giữ tab đó mở trong lúc tìm; xong sẽ trở lại ứng dụng. Bỏ nhóm đã lưu, có thể trả ít hơn số tối đa bạn chọn. ' : 'Dùng cookie của nhân sự, chỉ lọc trên tối đa 30 kết quả ở trang đầu. '}
        Không tự tham gia nhóm, đăng bài hay lấy danh sách thành viên.
      </p>

      <div className="group-search-body" aria-busy={searching || saving}>
        <details className="group-search-filters" open>
          <summary>Điều kiện lọc</summary>
          <div className="group-search-filter-fields">
            <label htmlFor="group-min-members">Thành viên tối thiểu
              <input id="group-min-members" form="facebook-group-search-form" type="number" min={0} max={1000000000000} step={1} placeholder="Không giới hạn" value={minMembers} disabled={searching || saving} onChange={(event) => setMinMembers(event.target.value)} />
            </label>
            <label htmlFor="group-max-members">Thành viên tối đa
              <input id="group-max-members" form="facebook-group-search-form" type="number" min={0} max={1000000000000} step={1} placeholder="Không giới hạn" value={maxMembers} disabled={searching || saving} onChange={(event) => setMaxMembers(event.target.value)} />
            </label>
            <label htmlFor="group-min-posts">Bài mới/ngày tối thiểu
              <input id="group-min-posts" form="facebook-group-search-form" type="number" min={0} max={1000000000000} step={1} placeholder="Không giới hạn" value={minPostsPerDay} disabled={searching || saving} onChange={(event) => setMinPostsPerDay(event.target.value)} />
            </label>
          </div>
          <div className="group-search-filter-switches">
            <label><input type="checkbox" checked={hideExisting} disabled={searching || saving} onChange={(event) => setHideExisting(event.target.checked)} /> Bỏ qua nhóm đã có</label>
            <label><input type="checkbox" checked={includeUnknown} disabled={searching || saving} onChange={(event) => setIncludeUnknown(event.target.checked)} /> Giữ nhóm chưa rõ số liệu</label>
          </div>
          <p>Chỉ dùng số liệu Facebook hiển thị; số rút gọn (K, M, nghìn…) là xấp xỉ. Không suy đoán bài/ngày từ số thành viên hoặc bài/tuần. Khi bật bộ lọc, nhóm thiếu số liệu bị loại trừ trừ khi bạn chọn giữ lại. Thay điều kiện rồi bấm Tìm group để quét bổ sung.</p>
        </details>
        {error ? <div className="group-search-error" role="alert">{error}{searchMode === 'browser' ? <> <a href="/api/extension/download" download>Tải Extension mới</a> rồi giải nén, chọn Load unpacked hoặc Reload trong chrome://extensions.</> : ' Nếu Facebook chặn truy cập trực tiếp, đổi Cách tìm sang Chrome / Extension.'}</div> : null}
        {warning ? <div className="group-search-notice" role="status">{warning}</div> : null}
        {searchStats ? <p className="group-search-scan-summary">Đã đọc {searchStats.scanned} nhóm · bỏ {searchStats.existing} nhóm đã lưu · loại {searchStats.filtered} nhóm không đạt/thiếu số liệu{searchStats.scrollAttempts != null ? ` · cuộn thành công ${searchStats.scrollMoves || 0}/${searchStats.scrollAttempts} lượt` : ''}</p> : null}
        {searching ? <div className="group-search-empty" role="status"><Loader2 size={24} className="ref-spin" aria-hidden="true" /> Đang tìm group trên Facebook…</div> : null}
        {!searching && !searched && !error ? <div className="group-search-empty"><Users size={32} aria-hidden="true" /><b>Tìm thêm cộng đồng phù hợp</b><span>Nhập chủ đề, địa điểm hoặc tên nhóm. Kết quả chỉ được lưu khi bạn chọn thêm.</span></div> : null}
        {searched && !visibleGroups.length ? <div className="group-search-empty">Không có nhóm mới phù hợp điều kiện hiện tại. Thử nới bộ lọc, giữ nhóm chưa rõ số liệu hoặc đổi từ khóa và tìm lại.</div> : null}
        {visibleGroups.length ? (
          <>
            <div className="group-search-results-heading">
              <span><b>{visibleGroups.length}</b> nhóm phù hợp{hideExisting ? ' · đã ẩn nhóm có sẵn' : ` · ${visibleGroups.length - availableGroups.length} đã có`}</span>
              <label><input type="checkbox" checked={allSelected} disabled={saving || !availableGroups.length}
                onChange={(event) => setSelectedIds(event.target.checked ? availableGroups.map((group) => group.id) : [])} /> Chọn tất cả nhóm mới</label>
            </div>
            <ul className="group-search-results" aria-label="Kết quả tìm group">
              {visibleGroups.map((group) => {
                const exists = existingIds.has(group.id);
                const privacy = group.privacy === 'PUBLIC' ? 'Công khai' : ['PRIVATE', 'CLOSED', 'SECRET'].includes(group.privacy || '') ? 'Riêng tư' : '';
                const members = group.members_text || (group.member_count != null ? `${group.member_count.toLocaleString('vi-VN')} thành viên` : 'Chưa rõ số thành viên');
                const posts = group.posts_per_day_text || (group.posts_per_day != null ? `${group.posts_per_day.toLocaleString('vi-VN')} bài/ngày` : 'Chưa rõ bài/ngày');
                return (
                  <li key={group.id} className={exists ? 'already-added' : ''}>
                    <input type="checkbox" aria-label={`Chọn nhóm ${group.name}`} disabled={exists || saving}
                      checked={!exists && selectedIds.includes(group.id)} onChange={(event) => toggleGroup(group.id, event.target.checked)} />
                    <span className="group-search-result-icon"><Users size={20} aria-hidden="true" /></span>
                    <div className="group-search-result-copy">
                      <a href={group.url} target="_blank" rel="noopener noreferrer">{group.name} <ExternalLink size={12} aria-hidden="true" /></a>
                      <span>{[privacy, members, posts, `ID: ${group.id}`].filter(Boolean).join(' · ')}</span>
                      {rowErrors[group.id] ? <p className="group-search-row-error" role="alert">{rowErrors[group.id]}</p> : null}
                    </div>
                    {exists ? <span className="group-search-existing-badge">Đã có</span> : null}
                  </li>
                );
              })}
            </ul>
          </>
        ) : null}
        {saveStatus ? <p className="group-search-save-status" role="status">{saveStatus}</p> : null}
      </div>

      <div className="group-search-footer">
        <a href={facebookSearchUrl} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} aria-hidden="true" /> Mở tìm kiếm trên Facebook</a>
        <div>
          <button type="button" className="btn-cancel" disabled={saving} onClick={closeSearch}>Đóng</button>
          <button type="button" className="btn-submit" disabled={saving || searching || !selectedGroups.length} onClick={() => void addSelected()}>
            {saving ? <Loader2 size={15} className="ref-spin" aria-hidden="true" /> : null}
            {saving ? 'Đang thêm…' : `Thêm ${selectedGroups.length || ''} nhóm đã chọn`}
          </button>
        </div>
      </div>
    </dialog>
  );
}
