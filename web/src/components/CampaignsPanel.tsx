'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Eye, Megaphone, MoreVertical, Pencil, Plus, Search, Trash2, Users, X } from 'lucide-react';
import { api } from '@/lib/api';
import type { StaffAccount } from '@/lib/types';
import './campaigns-panel.css';

export type CampaignResultStatus =
  | 'Chưa bắt đầu'
  | 'Đang triển khai'
  | 'Đạt mục tiêu'
  | 'Chưa đạt'
  | 'Tạm dừng';

export type CampaignResultRow = {
  id: string;
  metric: string;
  target: string;
  actual: string;
  note: string;
};

export type CampaignItem = {
  id: string;
  goal: string;
  startDate: string;
  deadline: string;
  participants: string[];
  resultStatus: CampaignResultStatus;
  resultNote: string;
  resultRows?: CampaignResultRow[];
  description: string;
  createdAt: string;
  updatedAt: string;
};

const STORAGE_KEY = 'kddt_campaigns_v1';

const RESULT_STATUS_OPTIONS: CampaignResultStatus[] = [
  'Chưa bắt đầu',
  'Đang triển khai',
  'Đạt mục tiêu',
  'Chưa đạt',
  'Tạm dừng',
];

function formatDateVN(isoDate?: string): string {
  const raw = String(isoDate || '').trim();
  if (!raw) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (match) return `${match[3]}/${match[2]}/${match[1]}`;
  return raw;
}

function isOverdue(item: CampaignItem): boolean {
  if (!item.deadline) return false;
  if (item.resultStatus === 'Đạt mục tiêu' || item.resultStatus === 'Chưa đạt') return false;
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return item.deadline < todayStr;
}

function statusPillClass(status: CampaignResultStatus): string {
  if (status === 'Đạt mục tiêu') return 'cmp-status ok';
  if (status === 'Đang triển khai') return 'cmp-status active';
  if (status === 'Chưa đạt') return 'cmp-status fail';
  if (status === 'Tạm dừng') return 'cmp-status paused';
  return 'cmp-status idle';
}

type CampaignFormState = {
  goal: string;
  startDate: string;
  deadline: string;
  participants: string[];
  extraParticipant: string;
  resultStatus: CampaignResultStatus;
  resultNote: string;
  resultRows: CampaignResultRow[];
  description: string;
};

function makeResultRow(metric = '', target = '', actual = '', note = ''): CampaignResultRow {
  return {
    id: `row_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
    metric,
    target,
    actual,
    note,
  };
}

function defaultResultRows(): CampaignResultRow[] {
  return [
    makeResultRow('Số lead'),
    makeResultRow('Số đơn chốt'),
    makeResultRow('Doanh thu'),
  ];
}

function normalizeResultRowsForSave(rows: CampaignResultRow[]): CampaignResultRow[] {
  return rows
    .map((row) => ({
      ...row,
      metric: row.metric.trim(),
      target: row.target.trim(),
      actual: row.actual.trim(),
      note: row.note.trim(),
    }))
    .filter((row) => row.target || row.actual || row.note || (row.metric && !['Số lead', 'Số đơn chốt', 'Doanh thu'].includes(row.metric)));
}

function summarizeResultRows(rows: CampaignResultRow[]): string {
  return rows
    .map((row) => {
      const label = row.metric || 'Chỉ số';
      const val = [row.actual, row.target ? `/ ${row.target}` : ''].filter(Boolean).join(' ');
      const extra = row.note ? ` (${row.note})` : '';
      return val ? `${label}: ${val}${extra}` : `${label}${extra}`;
    })
    .filter(Boolean)
    .join(' · ');
}

function emptyForm(defaultParticipant = ''): CampaignFormState {
  const today = new Date();
  const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
  return {
    goal: '',
    startDate: todayStr,
    deadline: '',
    participants: defaultParticipant ? [defaultParticipant] : [],
    extraParticipant: '',
    resultStatus: 'Đang triển khai',
    resultNote: '',
    resultRows: defaultResultRows(),
    description: '',
  };
}

export function CampaignsPanel({
  staffList = [],
  currentStaffName = '',
}: {
  staffList?: StaffAccount[];
  currentStaffName?: string;
}) {
  const [campaigns, setCampaigns] = useState<CampaignItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [searchText, setSearchText] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  const [viewingItem, setViewingItem] = useState<CampaignItem | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<CampaignFormState>(() => emptyForm(currentStaffName));
  const menuContainerRef = useRef<HTMLDivElement>(null);

  const staffNameOptions = useMemo(() => {
    const names = new Set<string>();
    for (const s of staffList) {
      const label = String(s.name || s.username || '').trim();
      if (label) names.add(label);
    }
    if (currentStaffName.trim()) names.add(currentStaffName.trim());
    return [...names].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [staffList, currentStaffName]);

  useEffect(() => {
    let cancelled = false;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setCampaigns(parsed);
      }
    } catch { /* ignore */ }

    void (async () => {
      try {
        const res = await api('/api/campaigns', { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (!cancelled && res.ok && data?.ok && Array.isArray(data.campaigns)) {
          setCampaigns(data.campaigns);
          try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data.campaigns)); } catch {}
        }
      } catch {
        /* keep local cache */
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (!openMenuId) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.cmp-menu-wrap')) return;
      setOpenMenuId(null);
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpenMenuId(null);
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuId]);

  async function persistCampaigns(next: CampaignItem[], feedback = '') {
    setCampaigns(next);
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch {}
    setSaving(true);
    try {
      const res = await api('/api/campaigns', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ campaigns: next }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        setStatusMessage(data?.warning || data?.error || 'Đã lưu tạm trên trình duyệt.');
      } else {
        setStatusMessage(data.warning || feedback || 'Đã lưu chiến dịch.');
      }
    } catch {
      setStatusMessage(feedback ? `${feedback} (lưu cục bộ)` : 'Đã lưu cục bộ.');
    } finally {
      setSaving(false);
    }
  }

  function openCreateModal() {
    setEditingId(null);
    setForm(emptyForm(currentStaffName));
    setFormOpen(true);
  }

  function openEditModal(item: CampaignItem) {
    setOpenMenuId(null);
    setViewingItem(null);
    setEditingId(item.id);
    const existingRows = Array.isArray(item.resultRows) && item.resultRows.length
      ? item.resultRows.map((row) => ({
          id: row.id || makeResultRow().id,
          metric: String(row.metric || ''),
          target: String(row.target || ''),
          actual: String(row.actual || ''),
          note: String(row.note || ''),
        }))
      : item.resultNote
        ? [makeResultRow('Kết quả', '', '', item.resultNote)]
        : defaultResultRows();
    setForm({
      goal: item.goal,
      startDate: item.startDate,
      deadline: item.deadline,
      participants: [...(item.participants || [])],
      extraParticipant: '',
      resultStatus: item.resultStatus || 'Đang triển khai',
      resultNote: item.resultNote || '',
      resultRows: existingRows,
      description: item.description || '',
    });
    setFormOpen(true);
  }

  function openViewModal(item: CampaignItem) {
    setOpenMenuId(null);
    setViewingItem(item);
  }

  async function handleDelete(item: CampaignItem) {
    setOpenMenuId(null);
    if (!window.confirm(`Xóa chiến dịch "${item.goal}"?`)) return;
    const next = campaigns.filter((c) => c.id !== item.id);
    if (viewingItem?.id === item.id) setViewingItem(null);
    await persistCampaigns(next, 'Đã xóa chiến dịch.');
  }

  function toggleParticipant(name: string) {
    setForm((prev) => ({
      ...prev,
      participants: prev.participants.includes(name)
        ? prev.participants.filter((p) => p !== name)
        : [...prev.participants, name],
    }));
  }

  function addExtraParticipant() {
    const names = form.extraParticipant
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (!names.length) return;
    setForm((prev) => ({
      ...prev,
      participants: [...new Set([...prev.participants, ...names])],
      extraParticipant: '',
    }));
  }

  function updateResultRow(id: string, field: keyof Omit<CampaignResultRow, 'id'>, value: string) {
    setForm((prev) => ({
      ...prev,
      resultRows: prev.resultRows.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
    }));
  }

  function addResultRow() {
    setForm((prev) => ({
      ...prev,
      resultRows: [...prev.resultRows, makeResultRow('')],
    }));
  }

  function removeResultRow(id: string) {
    setForm((prev) => ({
      ...prev,
      resultRows: prev.resultRows.filter((row) => row.id !== id),
    }));
  }

  async function handleSaveForm() {
    const goal = form.goal.trim();
    if (!goal) return;
    const extraNames = form.extraParticipant
      .split(/[,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const participants = [...new Set([...form.participants, ...extraNames])];
    const savedResultRows = normalizeResultRowsForSave(form.resultRows);
    const summaryText = summarizeResultRows(savedResultRows);
    const now = new Date().toISOString();

    let next: CampaignItem[];
    if (editingId) {
      next = campaigns.map((item) =>
        item.id === editingId
          ? {
              ...item,
              goal,
              startDate: form.startDate,
              deadline: form.deadline,
              participants,
              resultStatus: form.resultStatus,
              resultNote: summaryText,
              resultRows: savedResultRows,
              description: form.description.trim(),
              updatedAt: now,
            }
          : item,
      );
    } else {
      const created: CampaignItem = {
        id: `cmp_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
        goal,
        startDate: form.startDate,
        deadline: form.deadline,
        participants,
        resultStatus: form.resultStatus,
        resultNote: summaryText,
        resultRows: savedResultRows,
        description: form.description.trim(),
        createdAt: now,
        updatedAt: now,
      };
      next = [created, ...campaigns];
    }
    setFormOpen(false);
    await persistCampaigns(next, editingId ? 'Đã cập nhật chiến dịch.' : 'Đã thêm chiến dịch mới.');
  }

  const filteredCampaigns = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return campaigns.filter((item) => {
      if (statusFilter === '__overdue__') {
        if (!isOverdue(item)) return false;
      } else if (statusFilter && item.resultStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      const hay = [
        item.goal,
        item.description,
        item.resultStatus,
        item.resultNote,
        ...(item.participants || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [campaigns, searchText, statusFilter]);

  const stats = useMemo(() => {
    let active = 0;
    let achieved = 0;
    let overdue = 0;
    for (const c of campaigns) {
      if (c.resultStatus === 'Đang triển khai') active += 1;
      if (c.resultStatus === 'Đạt mục tiêu') achieved += 1;
      if (isOverdue(c)) overdue += 1;
    }
    return { total: campaigns.length, active, achieved, overdue };
  }, [campaigns]);

  return (
    <div className="cmp-page" ref={menuContainerRef}>
      <div className="cmp-head">
        <div>
          <h2><Megaphone size={20} /> Chiến dịch</h2>
          <p>Quản lý mục tiêu, tiến độ, người tham gia và kết quả từng chiến dịch bán hàng &amp; marketing.</p>
        </div>
        <button type="button" className="cmp-btn-primary" onClick={openCreateModal}>
          <Plus size={16} /> Thêm chiến dịch
        </button>
      </div>

      <div className="cmp-stats">
        <button type="button" className={`cmp-stat-card${statusFilter === '' ? ' active' : ''}`} onClick={() => setStatusFilter('')}>
          <b>{stats.total}</b>
          <span>Tổng chiến dịch</span>
        </button>
        <button type="button" className={`cmp-stat-card blue${statusFilter === 'Đang triển khai' ? ' active' : ''}`} onClick={() => setStatusFilter(statusFilter === 'Đang triển khai' ? '' : 'Đang triển khai')}>
          <b>{stats.active}</b>
          <span>Đang triển khai</span>
        </button>
        <button type="button" className={`cmp-stat-card green${statusFilter === 'Đạt mục tiêu' ? ' active' : ''}`} onClick={() => setStatusFilter(statusFilter === 'Đạt mục tiêu' ? '' : 'Đạt mục tiêu')}>
          <b>{stats.achieved}</b>
          <span>Đạt mục tiêu</span>
        </button>
        <button type="button" className={`cmp-stat-card red${statusFilter === '__overdue__' ? ' active' : ''}`} onClick={() => setStatusFilter(statusFilter === '__overdue__' ? '' : '__overdue__')}>
          <b>{stats.overdue}</b>
          <span>Quá hạn</span>
        </button>
      </div>

      <div className="cmp-toolbar">
        <div className="cmp-search-box">
          <Search size={15} />
          <input
            type="search"
            placeholder="Tìm theo mục tiêu, người tham gia, kết quả..."
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
        <select
          className="cmp-filter-select"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">Tất cả trạng thái</option>
          {RESULT_STATUS_OPTIONS.map((st) => (
            <option key={st} value={st}>{st}</option>
          ))}
          <option value="__overdue__">Quá hạn</option>
        </select>
        {statusMessage ? <span className="cmp-status-msg" role="status">{statusMessage}</span> : null}
      </div>

      <div className="cmp-table-card">
        <div className="cmp-table-wrap">
          <table className="cmp-table">
            <thead>
              <tr>
                <th style={{ width: '26%' }}>Mục tiêu</th>
                <th style={{ width: '12%' }}>Ngày bắt đầu</th>
                <th style={{ width: '13%' }}>Deadline</th>
                <th style={{ width: '21%' }}>Người tham gia</th>
                <th style={{ width: '22%' }}>Kết quả</th>
                <th style={{ width: '6%', textAlign: 'center' }}>Thao tác</th>
              </tr>
            </thead>
            <tbody>
              {loading && !campaigns.length ? (
                <tr>
                  <td colSpan={6} className="cmp-empty-cell">Đang tải danh sách chiến dịch...</td>
                </tr>
              ) : filteredCampaigns.length ? (
                filteredCampaigns.map((item) => {
                  const overdue = isOverdue(item);
                  return (
                    <tr key={item.id}>
                      <td>
                        <div className="cmp-goal-title">{item.goal}</div>
                        {item.description ? <div className="cmp-goal-desc">{item.description}</div> : null}
                      </td>
                      <td className="cmp-date-cell">{formatDateVN(item.startDate)}</td>
                      <td className="cmp-date-cell">
                        <div className={overdue ? 'cmp-deadline-overdue' : ''}>
                          {formatDateVN(item.deadline)}
                        </div>
                        {overdue ? <span className="cmp-overdue-badge">Quá hạn</span> : null}
                      </td>
                      <td>
                        {item.participants?.length ? (
                          <div className="cmp-participants">
                            {item.participants.map((person) => (
                              <span key={person} className="cmp-person-chip">{person}</span>
                            ))}
                          </div>
                        ) : (
                          <span className="cmp-muted">—</span>
                        )}
                      </td>
                      <td>
                        <span className={statusPillClass(item.resultStatus)}>{item.resultStatus}</span>
                        {item.resultRows?.length ? (
                          <table className="cmp-mini-result-table">
                            <thead>
                              <tr>
                                <th>Chỉ số</th>
                                <th>Mục tiêu</th>
                                <th>Thực đạt</th>
                              </tr>
                            </thead>
                            <tbody>
                              {item.resultRows.map((row) => (
                                <tr key={row.id}>
                                  <td>{row.metric || '—'}</td>
                                  <td>{row.target || '—'}</td>
                                  <td><b>{row.actual || '—'}</b></td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        ) : item.resultNote ? (
                          <div className="cmp-result-note">{item.resultNote}</div>
                        ) : null}
                      </td>
                      <td className="cmp-action-cell">
                        <div className="cmp-menu-wrap">
                          <button
                            type="button"
                            className={`cmp-dots-btn${openMenuId === item.id ? ' open' : ''}`}
                            aria-label={`Thao tác cho ${item.goal}`}
                            aria-expanded={openMenuId === item.id}
                            onClick={() => setOpenMenuId((cur) => (cur === item.id ? null : item.id))}
                          >
                            <MoreVertical size={17} />
                          </button>
                          {openMenuId === item.id ? (
                            <div className="cmp-dropdown" role="menu">
                              <button type="button" role="menuitem" onClick={() => openViewModal(item)}>
                                <Eye size={14} /> Xem
                              </button>
                              <button type="button" role="menuitem" onClick={() => openEditModal(item)}>
                                <Pencil size={14} /> Sửa
                              </button>
                              <button type="button" role="menuitem" className="danger" onClick={() => void handleDelete(item)}>
                                <Trash2 size={14} /> Xóa
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan={6} className="cmp-empty-cell">
                    {campaigns.length
                      ? 'Không có chiến dịch khớp bộ lọc.'
                      : 'Chưa có chiến dịch nào. Bấm "+ Thêm chiến dịch" để tạo mới.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {viewingItem ? (
        <div
          className="modal-overlay open"
          onClick={(e) => e.target === e.currentTarget && setViewingItem(null)}
          role="presentation"
        >
          <div className="modal modal-wide cmp-modal">
            <div className="modal-hd">
              <span>📢 Chi tiết chiến dịch</span>
              <span className="modal-close" onClick={() => setViewingItem(null)} role="presentation">✕</span>
            </div>
            <div className="cmp-detail-grid">
              <div className="cmp-detail-full">
                <label>Mục tiêu</label>
                <div className="cmp-detail-value strong">{viewingItem.goal}</div>
              </div>
              <div>
                <label><Calendar size={13} /> Ngày bắt đầu</label>
                <div className="cmp-detail-value">{formatDateVN(viewingItem.startDate)}</div>
              </div>
              <div>
                <label><Calendar size={13} /> Deadline</label>
                <div className="cmp-detail-value">
                  {formatDateVN(viewingItem.deadline)}
                  {isOverdue(viewingItem) ? <span className="cmp-overdue-badge" style={{ marginLeft: 8 }}>Quá hạn</span> : null}
                </div>
              </div>
              <div className="cmp-detail-full">
                <label><Users size={13} /> Người tham gia</label>
                <div className="cmp-participants" style={{ marginTop: 4 }}>
                  {viewingItem.participants?.length
                    ? viewingItem.participants.map((p) => <span key={p} className="cmp-person-chip">{p}</span>)
                    : <span className="cmp-muted">Chưa phân công</span>}
                </div>
              </div>
              <div className="cmp-detail-full">
                <label>Kết quả</label>
                <div style={{ marginTop: 6 }}>
                  <span className={statusPillClass(viewingItem.resultStatus)}>{viewingItem.resultStatus}</span>
                  {viewingItem.resultRows?.length ? (
                    <div className="cmp-result-table-wrap" style={{ marginTop: 10 }}>
                      <table className="cmp-result-table view-only">
                        <thead>
                          <tr>
                            <th>Chỉ số / Hạng mục</th>
                            <th>Mục tiêu</th>
                            <th>Thực đạt</th>
                            <th>Ghi chú</th>
                          </tr>
                        </thead>
                        <tbody>
                          {viewingItem.resultRows.map((row) => (
                            <tr key={row.id}>
                              <td><b>{row.metric || '—'}</b></td>
                              <td>{row.target || '—'}</td>
                              <td><b>{row.actual || '—'}</b></td>
                              <td>{row.note || '—'}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : viewingItem.resultNote ? (
                    <p className="cmp-detail-text">{viewingItem.resultNote}</p>
                  ) : null}
                </div>
              </div>
              {viewingItem.description ? (
                <div className="cmp-detail-full">
                  <label>Mô tả / Ghi chú triển khai</label>
                  <p className="cmp-detail-text">{viewingItem.description}</p>
                </div>
              ) : null}
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-cancel" onClick={() => setViewingItem(null)}>Đóng</button>
              <button type="button" className="btn-submit" onClick={() => openEditModal(viewingItem)}>Sửa chiến dịch</button>
            </div>
          </div>
        </div>
      ) : null}

      {formOpen ? (
        <div
          className="modal-overlay open"
          onClick={(e) => e.target === e.currentTarget && !saving && setFormOpen(false)}
          role="presentation"
        >
          <div className="modal modal-wide cmp-modal">
            <div className="modal-hd">
              <span>{editingId ? '✏️ Sửa chiến dịch' : '📢 Thêm chiến dịch mới'}</span>
              <span className="modal-close" onClick={() => !saving && setFormOpen(false)} role="presentation">✕</span>
            </div>
            <div className="cmp-form-grid">
              <label className="cmp-field cmp-field-full">
                <span>Mục tiêu *</span>
                <input
                  type="text"
                  placeholder="VD: Chốt 30 đơn xốp hơi khu vực Hà Nội tháng 12"
                  value={form.goal}
                  onChange={(e) => setForm({ ...form, goal: e.target.value })}
                />
              </label>
              <label className="cmp-field">
                <span>Ngày bắt đầu</span>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                />
              </label>
              <label className="cmp-field">
                <span>Deadline</span>
                <input
                  type="date"
                  value={form.deadline}
                  min={form.startDate || undefined}
                  onChange={(e) => setForm({ ...form, deadline: e.target.value })}
                />
              </label>
              <div className="cmp-field cmp-field-full">
                <span>Người tham gia</span>
                {staffNameOptions.length ? (
                  <div className="cmp-staff-picker">
                    {staffNameOptions.map((person) => {
                      const picked = form.participants.includes(person);
                      return (
                        <button
                          key={person}
                          type="button"
                          className={`cmp-staff-pill${picked ? ' selected' : ''}`}
                          onClick={() => toggleParticipant(person)}
                        >
                          {picked ? '✓ ' : '+ '}{person}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {form.participants.filter((p) => !staffNameOptions.includes(p)).length ? (
                  <div className="cmp-participants" style={{ marginTop: 6 }}>
                    {form.participants
                      .filter((p) => !staffNameOptions.includes(p))
                      .map((person) => (
                        <span key={person} className="cmp-person-chip removable">
                          {person}
                          <button type="button" onClick={() => toggleParticipant(person)} aria-label={`Bỏ ${person}`}>
                            <X size={11} />
                          </button>
                        </span>
                      ))}
                  </div>
                ) : null}
                <div className="cmp-extra-person-row">
                  <input
                    type="text"
                    placeholder="Thêm người tham gia khác (cách nhau dấu phẩy)..."
                    value={form.extraParticipant}
                    onChange={(e) => setForm({ ...form, extraParticipant: e.target.value })}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addExtraParticipant();
                      }
                    }}
                  />
                  <button type="button" className="btn-cancel" onClick={addExtraParticipant}>Thêm</button>
                </div>
              </div>
              <label className="cmp-field cmp-field-full">
                <span>Trạng thái kết quả</span>
                <select
                  value={form.resultStatus}
                  onChange={(e) => setForm({ ...form, resultStatus: e.target.value as CampaignResultStatus })}
                >
                  {RESULT_STATUS_OPTIONS.map((st) => (
                    <option key={st} value={st}>{st}</option>
                  ))}
                </select>
              </label>
              <div className="cmp-field cmp-field-full">
                <div className="cmp-result-table-head">
                  <span>Tóm tắt kết quả</span>
                  <button type="button" className="cmp-result-add-row-btn" onClick={addResultRow}>
                    <Plus size={13} /> Thêm dòng
                  </button>
                </div>
                <div className="cmp-result-table-wrap">
                  <table className="cmp-result-table">
                    <thead>
                      <tr>
                        <th style={{ width: '28%' }}>Chỉ số / Hạng mục</th>
                        <th style={{ width: '20%' }}>Mục tiêu</th>
                        <th style={{ width: '20%' }}>Thực đạt</th>
                        <th style={{ width: '26%' }}>Ghi chú</th>
                        <th style={{ width: '6%' }} />
                      </tr>
                    </thead>
                    <tbody>
                      {form.resultRows.length ? (
                        form.resultRows.map((row) => (
                          <tr key={row.id}>
                            <td>
                              <input
                                type="text"
                                placeholder="VD: Số lead"
                                value={row.metric}
                                onChange={(e) => updateResultRow(row.id, 'metric', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                placeholder="VD: 50 lead"
                                value={row.target}
                                onChange={(e) => updateResultRow(row.id, 'target', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                placeholder="VD: 52 lead"
                                value={row.actual}
                                onChange={(e) => updateResultRow(row.id, 'actual', e.target.value)}
                              />
                            </td>
                            <td>
                              <input
                                type="text"
                                placeholder="VD: Đạt 104%"
                                value={row.note}
                                onChange={(e) => updateResultRow(row.id, 'note', e.target.value)}
                              />
                            </td>
                            <td className="cmp-result-del-col">
                              <button
                                type="button"
                                className="cmp-result-del-btn"
                                title="Xóa dòng"
                                aria-label="Xóa dòng"
                                onClick={() => removeResultRow(row.id)}
                              >
                                <Trash2 size={13} />
                              </button>
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={5} className="cmp-result-empty">
                            Chưa có dòng nào. Bấm &quot;+ Thêm dòng&quot; để nhập kết quả.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <label className="cmp-field cmp-field-full">
                <span>Ghi chú / Kế hoạch triển khai (tuỳ chọn)</span>
                <textarea
                  rows={3}
                  placeholder="Kênh chạy, ngân sách, đầu việc chính..."
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                />
              </label>
            </div>
            <div className="modal-actions">
              <button type="button" className="btn-cancel" disabled={saving} onClick={() => setFormOpen(false)}>Huỷ</button>
              <button
                type="button"
                className="btn-submit"
                disabled={saving || !form.goal.trim()}
                onClick={() => void handleSaveForm()}
              >
                {saving ? 'Đang lưu...' : editingId ? 'Lưu thay đổi' : 'Tạo chiến dịch'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
