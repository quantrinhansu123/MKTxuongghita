'use client';

import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { Lead } from '@/lib/types';
import { api } from '@/lib/api';
import { LeadHunterSettingsModal } from '@/components/LeadHunterSettingsModal';
import type { CustomScoreRule, LeadHunterConfig } from '@/lib/lead-hunter-config';
import { loadLeadHunterConfig, saveLeadHunterConfig, SCORE_RULE_LABELS } from '@/lib/lead-hunter-config';
import {
  enrichLead,
  formatLeadDateTime,
  isProcessedLead,
  leadLevelFromScore,
  type LeadLevelId,
} from '@/lib/lead-hunter';

type LeadRow = Lead & { post_id?: string };
type LeadSelection = { postId: string; leadKey: string };
type GroupOption = { id: string; name: string };

function selectionKey(postId: string, leadKey: string) {
  return `${postId}|${leadKey}`;
}

function mergeLeadHunterConfig(base: LeadHunterConfig, incoming: Partial<LeadHunterConfig>): LeadHunterConfig {
  const incomingLevels = Array.isArray(incoming.levels) ? incoming.levels : [];
  return {
    ...base,
    ...incoming,
    customScoreRules: Array.isArray(incoming.customScoreRules)
      ? incoming.customScoreRules
      : (base.customScoreRules || []),
    levels: base.levels.map((level) => ({
      ...level,
      ...(incomingLevels.find((item) => item.id === level.id) || {}),
    })),
  };
}

function LeadLevelBadge({
  score,
  levelId,
  config,
  showScore = false,
}: {
  score: number;
  levelId?: string;
  config: LeadHunterConfig;
  showScore?: boolean;
}) {
  const level = config.levels.find((item) => item.id === levelId) || leadLevelFromScore(score, config);
  const text = showScore ? `${score} · ${level.label}` : level.label;
  return (
    <span
      className="lead-level-badge"
      style={{ color: level.color, background: level.bg }}
      title={level.label}
    >
      {text}
    </span>
  );
}

function resolveLeadSource(row: LeadRow, groupNames: Record<string, string>): { filterKey: string; displayLabel: string } {
  const platform = String(row.platform || '').trim().toLowerCase();
  const urlBlob = `${row.post_url || ''} ${row.comment_url || ''}`.toLowerCase();
  const rawGroupId = String(row.group_id || '').trim();
  const mappedName = rawGroupId && groupNames[rawGroupId] ? String(groupNames[rawGroupId]).trim() : '';
  const readableName = mappedName && !/^\d+$/.test(mappedName) ? mappedName : '';

  if (platform === 'facebook' || /facebook\.com|fb\.com/.test(urlBlob)) {
    return {
      filterKey: 'Facebook',
      displayLabel: readableName ? `Facebook · ${readableName}` : 'Facebook',
    };
  }
  if (platform === 'tiktok' || /tiktok\.com/.test(urlBlob)) {
    return {
      filterKey: 'TikTok',
      displayLabel: readableName ? `TikTok · ${readableName}` : 'TikTok',
    };
  }
  const fallback = readableName || (!/^\d+$/.test(rawGroupId) ? rawGroupId : '');
  return {
    filterKey: fallback,
    displayLabel: fallback || '-',
  };
}

export function LeadManagerPanel({
  leads,
  groupNames = {},
  busy,
  isAdmin = false,
  currentStaffId = '',
  onReload,
  onDelete,
  onDeleteMany,
}: {
  leads: Record<string, Lead[]>;
  groupNames?: Record<string, string>;
  busy?: boolean;
  isAdmin?: boolean;
  currentStaffId?: string;
  onReload: () => Promise<void>;
  onDelete: (postId: string, leadKey: string, name?: string) => Promise<void>;
  onDeleteMany: (items: LeadSelection[]) => Promise<void>;
}) {
  const [config, setConfig] = useState<LeadHunterConfig>(() => loadLeadHunterConfig());
  const [groups, setGroups] = useState<GroupOption[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [workflowBusy, setWorkflowBusy] = useState(false);
  const [workflowStatus, setWorkflowStatus] = useState('');

  useEffect(() => {
    let cancelled = false;
    void Promise.all([api('/api/lead-hunter/config'), api('/api/groups')]).then(async ([configResponse, groupsResponse]) => {
      const configData = await configResponse.json().catch(() => null);
      const groupsData = await groupsResponse.json().catch(() => []);
      if (cancelled) return;
      if (configResponse.ok && configData?.config) {
        const mergedConfig = mergeLeadHunterConfig(loadLeadHunterConfig(), configData.config as Partial<LeadHunterConfig>);
        setConfig(mergedConfig);
        saveLeadHunterConfig(mergedConfig);
      }
      if (groupsResponse.ok && Array.isArray(groupsData)) {
        setGroups(groupsData.map((group) => ({ id: String(group.id || ''), name: String(group.name || group.channel_name || group.id || '') })).filter((group) => group.id));
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, []);
  const [levelFilter, setLevelFilter] = useState<LeadLevelId | ''>('');
  const [statusFilter, setStatusFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [searchText, setSearchText] = useState('');
  const [minScore, setMinScore] = useState('');
  const [showScoreTable, setShowScoreTable] = useState(true);
  const [addingRule, setAddingRule] = useState(false);
  const [ruleLabel, setRuleLabel] = useState('');
  const [ruleKeywords, setRuleKeywords] = useState('');
  const [rulePoints, setRulePoints] = useState('20');

  async function persistCustomRules(nextRules: CustomScoreRule[]) {
    const nextConfig: LeadHunterConfig = { ...config, customScoreRules: nextRules };
    setConfig(nextConfig);
    saveLeadHunterConfig(nextConfig);
    try {
      await api('/api/lead-hunter/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(nextConfig),
      });
    } catch {
      /* localStorage already updated */
    }
  }

  async function handleAddCustomRule() {
    const label = ruleLabel.trim();
    const points = Math.max(1, parseInt(rulePoints, 10) || 0);
    if (!label || !points) return;
    const keywords = ruleKeywords
      .split(/[,;\n]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const nextRule: CustomScoreRule = {
      id: `rule_${Date.now()}`,
      label,
      keywords,
      points,
    };
    await persistCustomRules([...(config.customScoreRules || []), nextRule]);
    setRuleLabel('');
    setRuleKeywords('');
    setRulePoints('20');
    setAddingRule(false);
    setShowScoreTable(true);
    setWorkflowStatus(`Đã thêm điều kiện chấm điểm "${label}" (+${points} điểm).`);
  }

  async function handleDeleteCustomRule(id: string) {
    const nextRules = (config.customScoreRules || []).filter((r) => r.id !== id);
    await persistCustomRules(nextRules);
  }

  const rows = useMemo<LeadRow[]>(
    () =>
      Object.entries(leads)
        .flatMap(([postId, items]) => (items || []).map((item) => enrichLead({ ...item, post_id: postId }, config)))
        .filter((item) => isProcessedLead(item) || item.source === 'group_scan')
        .sort((a, b) => {
          const at = new Date(a.created_at || a.processed_at || 0).getTime();
          const bt = new Date(b.created_at || b.processed_at || 0).getTime();
          if (bt !== at) return bt - at;
          return (b.score || 0) - (a.score || 0);
        }),
    [leads, config],
  );

  const { sourceOptions, emptySourceCount, locationOptions, emptyLocationCount } = useMemo(() => {
    const srcCounts = new Map<string, number>([
      ['Facebook', 0],
      ['TikTok', 0],
    ]);
    const locCounts = new Map<string, number>();
    let emptySrc = 0;
    let emptyLoc = 0;
    for (const row of rows) {
      const src = resolveLeadSource(row, groupNames).filterKey;
      if (src) srcCounts.set(src, (srcCounts.get(src) || 0) + 1);
      else emptySrc += 1;
      const loc = (row.location || '').trim();
      if (loc) locCounts.set(loc, (locCounts.get(loc) || 0) + 1);
      else emptyLoc += 1;
    }
    const sortEntries = (m: Map<string, number>) =>
      Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'vi'));
    return {
      sourceOptions: sortEntries(srcCounts),
      emptySourceCount: emptySrc,
      locationOptions: sortEntries(locCounts),
      emptyLocationCount: emptyLoc,
    };
  }, [rows, groupNames]);

  const filteredRows = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return rows.filter((row) => {
      const levelId = config.levels.some((level) => level.id === row.lead_level)
        ? row.lead_level!
        : leadLevelFromScore(row.score || 0, config).id;
      if (levelFilter && levelId !== levelFilter) return false;
      if (statusFilter && (row.crm_status || '') !== statusFilter) return false;
      const resolvedSource = resolveLeadSource(row, groupNames);
      const src = resolvedSource.filterKey;
      if (sourceFilter) {
        if (sourceFilter === '__empty__') {
          if (src) return false;
        } else if (src !== sourceFilter) {
          return false;
        }
      }
      const loc = (row.location || '').trim();
      if (locationFilter) {
        if (locationFilter === '__empty__') {
          if (loc) return false;
        } else if (loc !== locationFilter) {
          return false;
        }
      }
      const min = Number(minScore);
      if (minScore.trim() && Number.isFinite(min) && (row.score || 0) < min) return false;
      if (!q) return true;
      const hay = [
        row.name,
        row.need,
        row.phone,
        row.processed_by,
        loc,
        resolvedSource.displayLabel,
        row.crm_status,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [rows, levelFilter, statusFilter, sourceFilter, locationFilter, searchText, minScore, config, groupNames]);

  const levelStats = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const level of config.levels) counts[level.id] = 0;
    for (const row of rows) {
      const id = config.levels.some((level) => level.id === row.lead_level)
        ? row.lead_level!
        : leadLevelFromScore(row.score || 0, config).id;
      counts[id] = (counts[id] || 0) + 1;
    }
    return counts;
  }, [rows, config]);

  const selectableKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const item of filteredRows) {
      if (item.lead_key && item.post_id) {
        keys.add(selectionKey(item.post_id, item.lead_key));
      }
    }
    return keys;
  }, [filteredRows]);
  const [selected, setSelected] = useState<Record<string, boolean>>({});

  const selectedItems = useMemo(() => {
    const items: LeadSelection[] = [];
    for (const item of filteredRows) {
      if (!item.lead_key || !item.post_id) continue;
      const key = selectionKey(item.post_id, item.lead_key);
      if (!selectableKeys.has(key) || !selected[key]) continue;
      items.push({ postId: item.post_id, leadKey: item.lead_key });
    }
    return items;
  }, [filteredRows, selectableKeys, selected]);
  const allSelected = selectableKeys.size > 0 && selectedItems.length === selectableKeys.size;
  const hasSelectableRows = selectableKeys.size > 0;
  const hasActiveFilter = Boolean(levelFilter || statusFilter || sourceFilter || locationFilter || searchText.trim() || minScore.trim());
  const actionBusy = Boolean(busy || workflowBusy);

  async function saveConfig(next: LeadHunterConfig) {
    const response = await api('/api/lead-hunter/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok || !data.ok) throw new Error(data.error || 'Không lưu được cấu hình quét');
    const mergedConfig = mergeLeadHunterConfig(next, (data.config || {}) as Partial<LeadHunterConfig>);
    setConfig(mergedConfig);
    saveLeadHunterConfig(mergedConfig);
    setWorkflowStatus('Đã lưu nhóm quét và từ khóa cho cả đội sale.');
  }

  async function scanGroups() {
    setWorkflowBusy(true);
    setWorkflowStatus('Đang quét nhóm Facebook...');
    try {
      const response = await api('/api/leads/scan-groups', { method: 'POST', timeoutMs: 120000 });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || `Quét nhóm lỗi (${response.status})`);
      setWorkflowStatus(`Đã quét ${data.scanned_posts || 0} bài, tìm thấy ${data.matched_count || 0} lead.${data.warning ? ` ${data.warning}` : ''}`);
      await onReload();
    } catch (error) {
      setWorkflowStatus(error instanceof Error ? error.message : 'Không quét được nhóm');
    } finally {
      setWorkflowBusy(false);
    }
  }

  async function importKhoData() {
    const answer = window.prompt(
      'Nhập khách từ "Kho data VN" (HCM, Đà Nẵng, Hòa Bình – 4.051 dòng).\nNhập số dòng muốn nhập (vd 5 để chạy thử). Để trống = nhập tất cả.',
      '5',
    );
    if (answer === null) return;
    const limit = Number.parseInt(answer, 10);
    setWorkflowBusy(true);
    setWorkflowStatus('Đang nhập Kho data VN...');
    try {
      const response = await api('/api/leads/import-kho-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Number.isFinite(limit) && limit > 0 ? { limit } : {}),
        timeoutMs: 300000,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || `Nhập lỗi (${response.status})`);
      setWorkflowStatus(`Đã xử lý ${data.processed} khách từ Kho data VN (${data.added_local} mới).${data.warning ? ` ${data.warning}` : ''}`);
      await onReload();
    } catch (error) {
      setWorkflowStatus(error instanceof Error ? error.message : 'Không nhập được Kho data VN');
    } finally {
      setWorkflowBusy(false);
    }
  }

  async function claimLead(item: LeadRow) {
    if (!item.lead_key || !item.post_id) return;
    setWorkflowBusy(true);
    setWorkflowStatus('Đang nhận lead...');
    try {
      const response = await api('/api/leads/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lead_key: item.lead_key, post_id: item.post_id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.ok) throw new Error(data.error || 'Không nhận được lead');
      setWorkflowStatus('Đã nhận lead cho bạn.');
      await onReload();
    } catch (error) {
      setWorkflowStatus(error instanceof Error ? error.message : 'Không nhận được lead');
      await onReload();
    } finally {
      setWorkflowBusy(false);
    }
  }

  function toggleRow(postId: string, leadKey: string, checked: boolean) {
    const key = selectionKey(postId, leadKey);
    setSelected((prev) => {
      const next = { ...prev };
      if (checked) next[key] = true;
      else delete next[key];
      return next;
    });
  }

  function toggleSelectAll(checked: boolean) {
    if (!checked) {
      setSelected({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of filteredRows) {
      if (!item.lead_key || !item.post_id) continue;
      next[selectionKey(item.post_id, item.lead_key)] = true;
    }
    setSelected(next);
  }

  function toggleLevelFilter(levelId: LeadLevelId) {
    setLevelFilter((prev) => (prev === levelId ? '' : levelId));
    setSelected({});
  }

  function clearFilters() {
    setLevelFilter('');
    setStatusFilter('');
    setSourceFilter('');
    setLocationFilter('');
    setSearchText('');
    setMinScore('');
    setSelected({});
  }

  return (
    <section className="module-panel">
      <div className="module-head">
        <div>
          <div className="module-kicker">Lead Hunter · KDDT Việt Nhật</div>
          <h2>Bể Lead CRM</h2>
          <p className="module-sub">
            Lead được quét theo từ khóa. Sale tự nhận lead; ảnh xác nhận nhắn riêng được lưu cạnh phần bình luận trong Inbox.
          </p>
        </div>
        <div className="module-actions">
          <button type="button" className="btn-submit" disabled={actionBusy} onClick={() => void scanGroups()}>
            {workflowBusy ? 'Đang xử lý...' : 'Quét nhóm đã cấu hình'}
          </button>
          {isAdmin ? (
            <button type="button" className="btn-cancel" disabled={actionBusy} onClick={() => void importKhoData()}>
              📥 Nhập Kho data VN
            </button>
          ) : null}
          {isAdmin ? (
            <button type="button" className="btn-cancel" onClick={() => setSettingsOpen(true)}>
              ⚙️ Nhóm và từ khóa
            </button>
          ) : null}
          {selectedItems.length ? (
            <button
              type="button"
              className="btn-cancel danger"
              disabled={actionBusy}
              onClick={() => void onDeleteMany(selectedItems)}
            >
              {allSelected ? `Xoá hết (${selectedItems.length})` : `Xoá đã chọn (${selectedItems.length})`}
            </button>
          ) : null}
        </div>
      </div>

      {workflowStatus ? <div className="lead-workflow-status" role="status">{workflowStatus}</div> : null}

      <div className="lead-crm-filters">
        <input
          type="search"
          className="lead-crm-search"
          placeholder="Tìm tên, SĐT, nhu cầu, người xử lý..."
          value={searchText}
          onChange={(e) => setSearchText(e.target.value)}
        />
        <select
          className="lead-crm-status-filter"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
        >
          <option value="">Tất cả trạng thái</option>
          {config.crmStatuses.map((status) => (
            <option key={status} value={status}>{status}</option>
          ))}
        </select>
        <select
          className="lead-crm-status-filter"
          aria-label="Lọc theo nguồn tới"
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value);
            setSelected({});
          }}
        >
          <option value="">Tất cả nguồn tới</option>
          {sourceOptions.map(([label, count]) => (
            <option key={label} value={label}>{label} ({count})</option>
          ))}
          {emptySourceCount > 0 ? <option value="__empty__">Chưa có nguồn ({emptySourceCount})</option> : null}
        </select>
        <select
          className="lead-crm-status-filter"
          aria-label="Lọc theo khu vực"
          value={locationFilter}
          onChange={(e) => {
            setLocationFilter(e.target.value);
            setSelected({});
          }}
        >
          <option value="">Tất cả khu vực</option>
          {locationOptions.map(([label, count]) => (
            <option key={label} value={label}>{label} ({count})</option>
          ))}
          {emptyLocationCount > 0 ? <option value="__empty__">Chưa rõ khu vực ({emptyLocationCount})</option> : null}
        </select>
        <label className="lead-crm-min-score">
          <span>Điểm từ</span>
          <input
            type="number"
            min={0}
            placeholder="0"
            value={minScore}
            onChange={(e) => setMinScore(e.target.value)}
          />
        </label>
        {hasActiveFilter ? (
          <button type="button" className="btn-cancel lead-crm-clear-filter" onClick={clearFilters}>
            Bỏ lọc
          </button>
        ) : null}
      </div>

      <div className="lead-score-table-panel">
        <div className="lead-score-panel-head">
          <button
            type="button"
            className="lead-score-table-toggle"
            onClick={() => setShowScoreTable((v) => !v)}
          >
            <span className="lead-score-caret">{showScoreTable ? '▾' : '▸'}</span>
            <span>🏆 Bảng chấm điểm KDDT Việt Nhật</span>
            <span className="lead-score-count-pill">
              {SCORE_RULE_LABELS.length + (config.customScoreRules?.length || 0)} tiêu chí
            </span>
          </button>
          <button
            type="button"
            className="lead-score-add-btn"
            onClick={() => {
              setShowScoreTable(true);
              setAddingRule((v) => !v);
            }}
          >
            + Thêm mới
          </button>
        </div>

        {addingRule ? (
          <div className="lead-score-add-form">
            <input
              type="text"
              placeholder="Tên điều kiện (vd: Cần số lượng lớn)"
              value={ruleLabel}
              onChange={(e) => setRuleLabel(e.target.value)}
            />
            <input
              type="text"
              placeholder="Từ khóa kích hoạt, cách nhau dấu phẩy (vd: sỉ, số lượng lớn, container)"
              value={ruleKeywords}
              onChange={(e) => setRuleKeywords(e.target.value)}
            />
            <label className="lead-score-points-input">
              <span>+</span>
              <input
                type="number"
                min={1}
                max={200}
                value={rulePoints}
                onChange={(e) => setRulePoints(e.target.value)}
              />
              <span>điểm</span>
            </label>
            <button
              type="button"
              className="btn-submit lead-score-save-btn"
              disabled={!ruleLabel.trim()}
              onClick={() => void handleAddCustomRule()}
            >
              Lưu
            </button>
            <button
              type="button"
              className="btn-cancel"
              onClick={() => {
                setAddingRule(false);
                setRuleLabel('');
                setRuleKeywords('');
                setRulePoints('20');
              }}
            >
              Huỷ
            </button>
          </div>
        ) : null}

        {showScoreTable ? (
          <div className="lead-score-grid">
            {SCORE_RULE_LABELS.map(({ key, label }) => (
              <div key={key} className="lead-score-card">
                <span className="lead-score-card-label">{label}</span>
                <span className="lead-score-card-pts">+{config.scoreRules[key]} điểm</span>
              </div>
            ))}
            {(config.customScoreRules || []).map((rule) => (
              <div key={rule.id} className="lead-score-card custom">
                <div className="lead-score-card-body">
                  <span className="lead-score-card-label">{rule.label}</span>
                  {rule.keywords.length ? (
                    <small className="lead-score-card-kw">Từ khóa: {rule.keywords.join(', ')}</small>
                  ) : null}
                </div>
                <div className="lead-score-card-right">
                  <span className="lead-score-card-pts">+{rule.points} điểm</span>
                  <button
                    type="button"
                    className="lead-score-card-del"
                    title="Xoá điều kiện này"
                    onClick={() => void handleDeleteCustomRule(rule.id)}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      <div className="lead-level-summary">
        {config.levels.map((level) => {
          const active = levelFilter === level.id;
          const count = levelStats[level.id] || 0;
          return (
            <button
              key={level.id}
              type="button"
              className={`lead-level-card${active ? ' active' : ''}${count ? '' : ' empty'}`}
              style={
                {
                  '--lead-accent': level.color,
                  '--lead-bg': level.bg,
                } as CSSProperties
              }
              title={active ? 'Bỏ lọc mức này' : `Lọc ${level.label}`}
              onClick={() => toggleLevelFilter(level.id)}
            >
              <span className="lead-level-card-count">{count}</span>
              <span className="lead-level-card-label">{level.label}</span>
            </button>
          );
        })}
      </div>

      {hasActiveFilter ? (
        <p className="lead-crm-filter-meta">
          Hiển thị <b>{filteredRows.length}</b> / {rows.length} lead
        </p>
      ) : null}

      <div className="data-table-wrap">
        <table className="data-table lead-crm-table">
          <thead>
            <tr>
              <th className="select-col">
                {hasSelectableRows ? (
                  <input
                    type="checkbox"
                    title="Chọn tất cả"
                    disabled={busy}
                    checked={allSelected}
                    onChange={(e) => toggleSelectAll(e.target.checked)}
                  />
                ) : null}
              </th>
              <th>Điểm</th>
              <th>Mức Lead</th>
              <th>Chi tiết điểm</th>
              <th>Người xử lý</th>
              <th>Thời gian xử lý</th>
              <th>Tên khách</th>
              <th>Tên Facebook</th>
              <th>Nội dung nhu cầu</th>
              <th>Khu vực</th>
              <th>Nguồn tới</th>
              <th>Trạng thái</th>
              <th>Sale phụ trách</th>
              <th>Minh chứng nhắn</th>
              <th>SĐT</th>
              <th>Link bài viết</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filteredRows.length ? (
              filteredRows.map((item, idx) => {
                const canSelect = Boolean(item.lead_key && item.post_id);
                const key = canSelect ? selectionKey(item.post_id!, item.lead_key!) : '';
                const groupLabel = resolveLeadSource(item, groupNames).displayLabel;
                const postLink = item.post_url || item.comment_url || '';
                const messageProofs = (item.follow_ups || []).filter((followUp) => followUp.action_type === 'message');
                return (
                  <tr key={`${item.lead_key || item.post_id}-${idx}`}>
                    <td className="select-col">
                      {canSelect ? (
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={Boolean(selected[key])}
                          onChange={(e) => toggleRow(item.post_id!, item.lead_key!, e.target.checked)}
                        />
                      ) : null}
                    </td>
                    <td className="lead-score-cell">
                      <b>{item.score ?? 0}</b>
                    </td>
                    <td>
                      <LeadLevelBadge
                        score={item.score || 0}
                        levelId={item.lead_level}
                        config={config}
                      />
                    </td>
                    <td className="lead-breakdown-cell">
                      {item.score_breakdown?.length ? (
                        <ul className="lead-breakdown-list">
                          {item.score_breakdown.map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      ) : (
                        <span className="lead-breakdown-empty">—</span>
                      )}
                    </td>
                    <td>
                      <b>{item.processed_by || '-'}</b>
                    </td>
                    <td className="mono-cell">{formatLeadDateTime(item.processed_at || item.created_at)}</td>
                    <td>
                      <b>{item.name || 'Ẩn danh'}</b>
                    </td>
                    <td>{item.platform === 'import' ? '-' : item.comment_author || item.name || 'Ẩn danh'}</td>
                    <td className="lead-need-cell">{item.need || '-'}</td>
                    <td>{item.location || '-'}</td>
                    <td>{groupLabel}</td>
                    <td>
                      <span className="lead-crm-status">{item.crm_status || '-'}</span>
                    </td>
                    <td>{item.assigned_sale || '-'}</td>
                    <td>
                      {messageProofs.length ? (
                        <div className="lead-proof-list">
                          <span>{messageProofs.length} ảnh</span>
                          {messageProofs.slice(-2).map((followUp, proofIndex) => (
                            followUp.image_url ? (
                              <a key={followUp.id || `${followUp.created_at}-${proofIndex}`} href={followUp.image_url} target="_blank" rel="noreferrer">
                                {followUp.staff_name || 'Minh chứng'} · {formatLeadDateTime(followUp.created_at)}
                              </a>
                            ) : null
                          ))}
                        </div>
                      ) : 'Chưa có'}
                    </td>
                    <td>{item.phone || '-'}</td>
                    <td>
                      {postLink ? (
                        <a href={postLink} target="_blank" rel="noreferrer">
                          Mở
                        </a>
                      ) : (
                        '-'
                      )}
                    </td>
                    <td>
                      {canSelect && (!item.assigned_sale_staff_id && !item.assigned_sale) ? (
                        <button type="button" className="btn-submit lead-row-action" disabled={actionBusy} onClick={() => void claimLead(item)}>
                          Nhận lead
                        </button>
                      ) : canSelect && (isAdmin || item.assigned_sale_staff_id === currentStaffId) ? (
                        <span className="lead-row-action">Đã nhận</span>
                      ) : canSelect ? (
                        <button
                          type="button"
                          className="table-icon-button danger"
                          title="Xoá"
                          disabled={actionBusy}
                          onClick={() => void onDelete(item.post_id!, item.lead_key!, item.name)}
                        >
                          ✕
                        </button>
                      ) : (
                        '-'
                      )}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={17} className="table-empty">
                  {rows.length
                    ? 'Không có lead phù hợp bộ lọc. Thử bỏ lọc hoặc đổi điều kiện.'
                    : 'Chưa có lead trong pool. Cấu hình nhóm và từ khóa rồi bấm “Quét nhóm đã cấu hình”.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <LeadHunterSettingsModal
        open={settingsOpen}
        groups={groups}
        onClose={() => setSettingsOpen(false)}
        onSaved={async (next) => { await saveConfig(next); setSelected({}); }}
      />

    </section>
  );
}
