'use client';

import { useMemo, useState } from 'react';
import { ArrowLeft, Eye, ExternalLink, Repeat, Search, Trash2 } from 'lucide-react';

export type PostTemplateMedia = {
  url: string;
  type?: 'image' | 'video';
  name?: string;
};

export type PostTemplateRunTarget = {
  type: 'group' | 'page';
  id: string;
  name: string;
};

export type PostTemplateRunResult = {
  targetName: string;
  targetType?: string;
  delivery?: string;
  postUrl?: string;
  reactions?: number | null;
  comments?: number | null;
  shares?: number | null;
  error?: string;
};

export type PostTemplateRun = {
  id: string;
  at: string;
  mode?: 'chrome' | 'schedule' | 'api';
  targets: PostTemplateRunTarget[];
  status: string;
  publisherName?: string;
  results?: PostTemplateRunResult[];
};

export type PostTemplateItem = {
  id: string;
  name: string;
  goals: string[];
  content: string;
  mediaUrl: string;
  media: PostTemplateMedia[];
  hashtags: string;
  runs: PostTemplateRun[];
  createdAt: string;
  updatedAt: string;
};

export type HistoryLookupRow = {
  id: string;
  title: string;
  createdAt: string;
  status: string;
  publisherName?: string;
  targets: PostTemplateRunTarget[];
  results?: Array<{
    ok: boolean;
    target: PostTemplateRunTarget;
    delivery?: string;
    post_url?: string;
    error?: string;
  }>;
  facebookRecord?: {
    permalink_url?: string | null;
    post_url?: string | null;
    reaction_count?: number | null;
    comment_count?: number | null;
    share_count?: number | null;
  };
};

function fmtDateTime(value?: string): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('vi-VN', { hour12: false });
}

function deliveryText(delivery?: string): string {
  const key = String(delivery || '').toLowerCase();
  if (key === 'published' || key === 'success') return 'Đã đăng';
  if (key === 'pending_review') return 'Chờ kiểm duyệt';
  if (key === 'scheduled') return 'Đã đặt lịch';
  if (key === 'failed' || key === 'error') return 'Thất bại';
  if (key === 'cancelled') return 'Đã hủy';
  if (key === 'submitting' || key === 'opening') return 'Đang đăng';
  return delivery || 'Đã gửi';
}

type Props = {
  open: boolean;
  templates: PostTemplateItem[];
  goalOptions: string[];
  historyRows?: HistoryLookupRow[];
  initialDetailId?: string | null;
  onClose: () => void;
  onSelectForRepost: (template: PostTemplateItem) => void;
  onDeleteTemplate: (id: string) => void;
};

export function PostTemplatesModal({
  open,
  templates,
  goalOptions,
  historyRows = [],
  initialDetailId = null,
  onClose,
  onSelectForRepost,
  onDeleteTemplate,
}: Props) {
  const [searchText, setSearchText] = useState('');
  const [goalFilter, setGoalFilter] = useState('');
  const [detailId, setDetailId] = useState<string | null>(initialDetailId);

  const detailTemplate = useMemo(
    () => (detailId ? templates.find((t) => t.id === detailId) || null : null),
    [detailId, templates],
  );

  function getMergedRuns(template: PostTemplateItem): PostTemplateRun[] {
    const byId = new Map<string, PostTemplateRun>();
    for (const run of template.runs || []) {
      byId.set(run.id, run);
    }
    const normalizedName = template.name.trim().toLowerCase();
    for (const row of historyRows) {
      if (!normalizedName || row.title.trim().toLowerCase() !== normalizedName) continue;
      if (byId.has(row.id)) continue;
      const results: PostTemplateRunResult[] = (row.results || []).map((res) => ({
        targetName: res.target.name,
        targetType: res.target.type,
        delivery: res.delivery,
        postUrl: res.post_url || row.facebookRecord?.permalink_url || row.facebookRecord?.post_url || '',
        reactions: row.facebookRecord?.reaction_count ?? null,
        comments: row.facebookRecord?.comment_count ?? null,
        shares: row.facebookRecord?.share_count ?? null,
        error: res.error,
      }));
      if (!results.length && row.facebookRecord) {
        results.push({
          targetName: row.targets.map((t) => t.name).join(', ') || 'Facebook',
          delivery: row.status,
          postUrl: row.facebookRecord.permalink_url || row.facebookRecord.post_url || '',
          reactions: row.facebookRecord.reaction_count ?? null,
          comments: row.facebookRecord.comment_count ?? null,
          shares: row.facebookRecord.share_count ?? null,
        });
      }
      byId.set(row.id, {
        id: row.id,
        at: row.createdAt,
        targets: row.targets || [],
        status: row.status,
        publisherName: row.publisherName,
        results,
      });
    }
    return [...byId.values()].sort(
      (a, b) => new Date(b.at || 0).getTime() - new Date(a.at || 0).getTime(),
    );
  }

  const filteredTemplates = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    return templates.filter((item) => {
      if (goalFilter && !(item.goals || []).includes(goalFilter)) return false;
      if (!q) return true;
      const hay = [item.name, item.content, item.hashtags, ...(item.goals || [])]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [templates, searchText, goalFilter]);

  if (!open) return null;

  const detailRuns = detailTemplate ? getMergedRuns(detailTemplate) : [];

  return (
    <div
      className="modal-overlay open"
      style={{ zIndex: 1050 }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          setDetailId(null);
          onClose();
        }
      }}
      role="presentation"
    >
      <div className="modal modal-fullscreen pt-modal">
        <div className="modal-hd">
          <div className="pt-modal-title-row">
            {detailTemplate ? (
              <button type="button" className="pt-back-btn" onClick={() => setDetailId(null)}>
                <ArrowLeft size={15} /> Quay lại danh sách
              </button>
            ) : null}
            <span>
              {detailTemplate
                ? `Chi tiết mẫu bài: ${detailTemplate.name}`
                : `📚 Danh sách bài đăng & mẫu đã lưu (${templates.length})`}
            </span>
          </div>
          <span
            className="modal-close"
            onClick={() => {
              setDetailId(null);
              onClose();
            }}
            role="presentation"
          >
            ✕
          </span>
        </div>

        {detailTemplate ? (
          <div className="pt-detail-body">
            <div className="pt-detail-summary">
              <div className="pt-detail-info">
                <div className="pt-detail-head">
                  <h3>{detailTemplate.name}</h3>
                  <button
                    type="button"
                    className="pt-repost-btn"
                    onClick={() => {
                      onSelectForRepost(detailTemplate);
                      setDetailId(null);
                      onClose();
                    }}
                  >
                    <Repeat size={14} /> Chọn để đăng lại
                  </button>
                </div>
                {detailTemplate.goals?.length ? (
                  <div className="pt-goal-chips">
                    {detailTemplate.goals.map((g) => (
                      <span key={g} className="pt-goal-chip">{g}</span>
                    ))}
                  </div>
                ) : null}
                <p className="pt-detail-content">{detailTemplate.content || '[Không có nội dung]'}</p>
                <div className="pt-detail-meta">
                  {detailTemplate.hashtags ? <span>Hashtags: <b>{detailTemplate.hashtags}</b></span> : null}
                  {detailTemplate.media?.length ? <span>Media: <b>{detailTemplate.media.length} file</b></span> : null}
                  {detailTemplate.mediaUrl ? (
                    <a href={detailTemplate.mediaUrl} target="_blank" rel="noreferrer">Link preview</a>
                  ) : null}
                  <span>Tổng số lần đăng: <b>{detailRuns.length}</b></span>
                </div>
              </div>
              {detailTemplate.media?.length ? (
                <div className="pt-detail-thumbs">
                  {detailTemplate.media.slice(0, 4).map((m, idx) => (
                    m.type === 'video'
                      ? <video key={`${m.url}-${idx}`} src={m.url} muted />
                      : <img key={`${m.url}-${idx}`} src={m.url} alt="" />
                  ))}
                </div>
              ) : null}
            </div>

            <h4 className="pt-runs-heading">Lịch sử từng lần đăng ({detailRuns.length} lần)</h4>
            <div className="pt-table-wrap">
              <table className="pt-table">
                <thead>
                  <tr>
                    <th style={{ width: '9%' }}>Lần</th>
                    <th style={{ width: '16%' }}>Thời gian</th>
                    <th style={{ width: '24%' }}>Nơi đăng</th>
                    <th style={{ width: '14%' }}>Người đăng</th>
                    <th style={{ width: '18%' }}>Trạng thái</th>
                    <th style={{ width: '19%' }}>Link / Tương tác</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRuns.length ? detailRuns.map((run, index) => {
                    const runNumber = detailRuns.length - index;
                    const firstUrl = run.results?.find((r) => r.postUrl)?.postUrl || '';
                    const totalMetrics = (run.results || []).reduce(
                      (acc, r) => ({
                        reactions: acc.reactions + (Number(r.reactions) || 0),
                        comments: acc.comments + (Number(r.comments) || 0),
                        shares: acc.shares + (Number(r.shares) || 0),
                        hasAny: acc.hasAny || r.reactions != null || r.comments != null || r.shares != null,
                      }),
                      { reactions: 0, comments: 0, shares: 0, hasAny: false },
                    );
                    return (
                      <tr key={run.id}>
                        <td><b>Lần {runNumber}</b></td>
                        <td className="pt-nowrap">{fmtDateTime(run.at)}</td>
                        <td>
                          {run.targets?.length
                            ? run.targets.map((t) => t.name).join(', ')
                            : (run.results?.map((r) => r.targetName).join(', ') || '—')}
                        </td>
                        <td>{run.publisherName || '—'}</td>
                        <td>
                          <span className="pt-run-status">{deliveryText(run.status)}</span>
                          {run.results?.length ? (
                            <div className="pt-run-subresults">
                              {run.results.map((r, rIdx) => (
                                <small key={`${run.id}-r-${rIdx}`}>
                                  {r.targetName}: {r.error ? `Lỗi (${r.error})` : deliveryText(r.delivery)}
                                </small>
                              ))}
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <div className="pt-run-links">
                            {firstUrl ? (
                              <a href={firstUrl} target="_blank" rel="noreferrer" className="pt-link-btn">
                                <ExternalLink size={12} /> Mở bài Facebook
                              </a>
                            ) : (
                              <span className="pt-muted">Chưa có link</span>
                            )}
                            {totalMetrics.hasAny ? (
                              <small>❤️ {totalMetrics.reactions} · 💬 {totalMetrics.comments} · ↗ {totalMetrics.shares}</small>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr>
                      <td colSpan={6} className="empty-table-cell">Mẫu này chưa có lượt đăng nào. Bấm &quot;Chọn để đăng lại&quot; để bắt đầu đăng.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="pt-list-body">
            <div className="pt-toolbar">
              <div className="pt-search-box">
                <Search size={15} />
                <input
                  type="search"
                  placeholder="Tìm theo tên bài, nội dung, mục tiêu..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
              <select
                className="pt-filter-select"
                value={goalFilter}
                onChange={(e) => setGoalFilter(e.target.value)}
              >
                <option value="">Tất cả mục tiêu</option>
                {goalOptions.map((g) => <option key={g} value={g}>{g}</option>)}
              </select>
            </div>

            <div className="pt-table-wrap">
              <table className="pt-table">
                <thead>
                  <tr>
                    <th style={{ width: '21%' }}>Tên bài</th>
                    <th style={{ width: '20%' }}>Mục tiêu</th>
                    <th style={{ width: '27%' }}>Nội dung / Media</th>
                    <th style={{ width: '13%' }}>Số lần đăng</th>
                    <th style={{ width: '19%' }}>Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredTemplates.length ? filteredTemplates.map((item) => {
                    const runs = getMergedRuns(item);
                    return (
                      <tr key={item.id}>
                        <td>
                          <div className="pt-item-name">{item.name || 'Chưa đặt tên'}</div>
                          <small className="pt-muted">Cập nhật: {fmtDateTime(item.updatedAt || item.createdAt)}</small>
                        </td>
                        <td>
                          {item.goals?.length ? (
                            <div className="pt-goal-chips">
                              {item.goals.map((g) => (
                                <span key={g} className="pt-goal-chip">{g}</span>
                              ))}
                            </div>
                          ) : (
                            <span className="pt-muted">—</span>
                          )}
                        </td>
                        <td>
                          <div className="pt-item-content">{item.content || '—'}</div>
                          <div className="pt-item-media-meta">
                            {item.media?.length ? <span>🖼️ {item.media.length} media</span> : null}
                            {item.hashtags ? <span>{item.hashtags}</span> : null}
                          </div>
                        </td>
                        <td>
                          <span className="pt-run-count">{runs.length} lần</span>
                          {runs[0]?.at ? <small className="pt-muted">Gần nhất: {fmtDateTime(runs[0].at)}</small> : null}
                        </td>
                        <td>
                          <div className="pt-row-actions">
                            <button
                              type="button"
                              className="pt-repost-btn"
                              onClick={() => {
                                onSelectForRepost(item);
                                onClose();
                              }}
                            >
                              <Repeat size={13} /> Đăng lại
                            </button>
                            <button
                              type="button"
                              className="pt-detail-btn"
                              onClick={() => setDetailId(item.id)}
                            >
                              <Eye size={13} /> Chi tiết
                            </button>
                            <button
                              type="button"
                              className="pt-del-btn"
                              title="Xóa mẫu bài"
                              onClick={() => {
                                if (window.confirm(`Xóa mẫu bài "${item.name}"?`)) {
                                  onDeleteTemplate(item.id);
                                }
                              }}
                            >
                              <Trash2 size={13} />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  }) : (
                    <tr>
                      <td colSpan={5} className="empty-table-cell">
                        {templates.length
                          ? 'Không có mẫu bài khớp bộ lọc.'
                          : 'Chưa có mẫu bài nào. Nhập Tên bài, chọn Mục tiêu rồi bấm "Lưu mẫu" hoặc "Đăng qua Chrome".'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
