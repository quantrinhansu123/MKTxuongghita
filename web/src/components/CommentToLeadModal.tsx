'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Lead, StoredPostComment } from '@/lib/types';
import {
  enrichLead,
  formatLeadDateTime,
  getLeadCrmStatuses,
  getLeadHunterConfig,
  leadLevelFromScore,
  scoreLead,
} from '@/lib/lead-hunter';

export type CommentLeadFormPayload = {
  post_id: string;
  group_id: string;
  post_url: string;
  comment_id: string;
  comment_url: string;
  comment_text: string;
  name: string;
  phone: string;
  phones: string[];
  facebook_uid: string;
  facebook_url: string;
  need: string;
  location: string;
  budget: string;
  crm_status: string;
  assigned_sale: string;
};

type Props = {
  comment: StoredPostComment | null;
  fallbackPostId?: string;
  fallbackGroupId?: string;
  fallbackPostUrl?: string;
  groupNames?: Record<string, string>;
  processorName?: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: (payload: CommentLeadFormPayload) => Promise<Lead>;
  onOpenLeads: () => void;
};

function defaultProfileUrl(row: StoredPostComment): string {
  const url = String(row.author_url || '').trim();
  if (url) return url;
  const uid = String(row.author_id || '').trim();
  if (/^\d+$/.test(uid)) return `https://www.facebook.com/profile.php?id=${uid}`;
  if (uid && /^[a-z\d_]+(?:\.[a-z\d_]+)*$/i.test(uid)) return `https://www.facebook.com/${encodeURIComponent(uid)}`;
  return '';
}

export function CommentToLeadModal({
  comment,
  fallbackPostId = '',
  fallbackGroupId = '',
  fallbackPostUrl = '',
  groupNames = {},
  processorName = '',
  busy = false,
  onClose,
  onConfirm,
  onOpenLeads,
}: Props) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [facebookUid, setFacebookUid] = useState('');
  const [facebookUrl, setFacebookUrl] = useState('');
  const [need, setNeed] = useState('');
  const [location, setLocation] = useState('');
  const [budget, setBudget] = useState('');
  const [postUrl, setPostUrl] = useState('');
  const [crmStatus, setCrmStatus] = useState('Lead mới');
  const [assignedSale, setAssignedSale] = useState('');
  const [crmStatuses, setCrmStatuses] = useState<string[]>(() => getLeadCrmStatuses());
  const [savedLead, setSavedLead] = useState<Lead | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!comment) {
      setSavedLead(null);
      setError('');
      return;
    }
    const statuses = getLeadCrmStatuses(getLeadHunterConfig());
    setCrmStatuses(statuses);
    setCrmStatus(statuses[0] || 'Lead mới');
    const rawName = String(comment.author_name || '').trim();
    setName(rawName && rawName !== 'Ẩn danh' ? rawName : '');
    setPhone((comment.phones_auto || [])[0] || '');
    setFacebookUid(String(comment.author_id || '').trim());
    setFacebookUrl(defaultProfileUrl(comment));
    setNeed(String(comment.message || '').trim());
    setLocation('');
    setBudget('');
    setPostUrl(String(comment.post_url || comment.comment_url || fallbackPostUrl || '').trim());
    setAssignedSale(processorName || '');
    setSavedLead(null);
    setError('');
  }, [comment, fallbackPostUrl, processorName]);

  const resolvedPostId = String(comment?.post_id || fallbackPostId || '').trim() || `comment_${comment?.comment_id || Date.now()}`;
  const resolvedGroupId = String(comment?.group_id || fallbackGroupId || '').trim();
  const groupLabel = (resolvedGroupId && groupNames[resolvedGroupId]) || resolvedGroupId || '';

  const preview = useMemo(() => {
    if (!comment) return null;
    const cfg = getLeadHunterConfig();
    const phones = [phone.trim(), ...(comment.phones_auto || [])].filter(
      (item, idx, arr) => Boolean(item) && arr.indexOf(item) === idx,
    );
    return enrichLead({
      name: name.trim() || 'Ẩn danh',
      need: need.trim(),
      evidence: need.trim().slice(0, 300),
      post_id: resolvedPostId,
      group_id: resolvedGroupId,
      post_url: postUrl.trim(),
      comment_id: comment.comment_id,
      platform: 'facebook',
      source: 'processed_post',
      phone: phones[0] || '',
      phones,
      location: location.trim(),
      budget: budget.trim(),
    }, cfg);
  }, [budget, comment, location, name, need, phone, postUrl, resolvedGroupId, resolvedPostId]);

  if (!comment || !preview) return null;

  const cfg = getLeadHunterConfig();
  const level = leadLevelFromScore(preview.score || 0, cfg);
  const { breakdown } = scoreLead(preview, cfg);

  async function handleSave() {
    if (!comment) return;
    if (!need.trim() && !phone.trim() && !name.trim()) {
      setError('Hãy điền ít nhất Tên khách, SĐT hoặc Nội dung nhu cầu.');
      return;
    }
    setError('');
    try {
      const phones = [phone.trim(), ...(comment.phones_auto || [])].filter(
        (item, idx, arr) => Boolean(item) && arr.indexOf(item) === idx,
      );
      const lead = await onConfirm({
        post_id: resolvedPostId,
        group_id: resolvedGroupId,
        post_url: postUrl.trim(),
        comment_id: String(comment.comment_id || ''),
        comment_url: String(comment.comment_url || ''),
        comment_text: String(comment.message || ''),
        name: name.trim() || 'Ẩn danh',
        phone: phones[0] || '',
        phones,
        facebook_uid: facebookUid.trim(),
        facebook_url: facebookUrl.trim(),
        need: need.trim(),
        location: location.trim(),
        budget: budget.trim(),
        crm_status: crmStatus,
        assigned_sale: assignedSale.trim(),
      });
      setSavedLead(lead);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được lead vào bể Lead');
    }
  }

  return (
    <div
      className="modal-overlay open"
      style={{ zIndex: 1100 }}
      onClick={(e) => e.target === e.currentTarget && !busy && onClose()}
      role="presentation"
    >
      <div className="modal modal-wide lead-process-modal">
        <div className="modal-hd">
          <span>{savedLead ? '✅ Đã đổ vào bể Lead' : '🧲 Thêm vào bể Lead từ bình luận'}</span>
          <span className="modal-close" onClick={() => !busy && onClose()} role="presentation">
            ✕
          </span>
        </div>

        <div className="lead-process-score-row">
          <span
            className="lead-level-badge lead-process-score-badge"
            style={{ color: level.color, background: level.bg }}
          >
            {preview.score} điểm · {level.label}
          </span>
          {groupLabel ? <span className="lead-process-meta">Nhóm: <b>{groupLabel}</b></span> : null}
          {processorName ? <span className="lead-process-meta">Người xử lý: <b>{processorName}</b></span> : null}
        </div>

        {breakdown.length ? (
          <ul className="lead-process-breakdown">
            {breakdown.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : null}

        {savedLead ? (
          <div className="lead-process-saved">
            <p>
              <b>{savedLead.name || name || 'Ẩn danh'}</b>
              {savedLead.phone ? ` · ${savedLead.phone}` : ''}
              {' · '}
              <span className="lead-crm-status">{savedLead.crm_status || crmStatus}</span>
            </p>
            <p className="lead-process-meta">
              {savedLead.processed_by || processorName} · {formatLeadDateTime(savedLead.processed_at)}
            </p>
          </div>
        ) : (
          <div className="comment-lead-form-grid">
            <label className="lead-process-field">
              <span>Tên khách / TK Facebook</span>
              <input
                type="text"
                value={name}
                disabled={busy}
                placeholder="Điền tên khách nếu đang Ẩn danh..."
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Số điện thoại (SĐT)</span>
              <input
                type="text"
                value={phone}
                disabled={busy}
                placeholder="Điền tay SĐT nếu comment chưa có..."
                onChange={(e) => setPhone(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Facebook UID / Username</span>
              <input
                type="text"
                value={facebookUid}
                disabled={busy}
                placeholder="Chưa thấy UID — có thể điền tay"
                onChange={(e) => setFacebookUid(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Link Facebook / Bài viết</span>
              <input
                type="text"
                value={postUrl}
                disabled={busy}
                placeholder="https://www.facebook.com/..."
                onChange={(e) => setPostUrl(e.target.value)}
              />
            </label>
            <label className="lead-process-field comment-lead-field-full">
              <span>Nội dung nhu cầu</span>
              <textarea
                rows={3}
                value={need}
                disabled={busy}
                placeholder="Nội dung bình luận / nhu cầu khách hàng..."
                onChange={(e) => setNeed(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Khu vực (tuỳ chọn)</span>
              <input
                type="text"
                value={location}
                disabled={busy}
                placeholder="VD: Hà Đông, Cầu Giấy..."
                onChange={(e) => setLocation(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Ngân sách / Học phí (tuỳ chọn)</span>
              <input
                type="text"
                value={budget}
                disabled={busy}
                placeholder="VD: 200k/buổi..."
                onChange={(e) => setBudget(e.target.value)}
              />
            </label>
            <label className="lead-process-field">
              <span>Trạng thái Lead</span>
              <select value={crmStatus} disabled={busy} onChange={(e) => setCrmStatus(e.target.value)}>
                {crmStatuses.map((status) => (
                  <option key={status} value={status}>{status}</option>
                ))}
              </select>
            </label>
            <label className="lead-process-field">
              <span>Sale phụ trách</span>
              <input
                type="text"
                value={assignedSale}
                disabled={busy}
                placeholder="Tên sale phụ trách..."
                onChange={(e) => setAssignedSale(e.target.value)}
              />
            </label>
          </div>
        )}

        {error ? <div className="modal-result error">{error}</div> : null}

        <div className="modal-actions">
          {savedLead ? (
            <>
              <button type="button" className="btn-cancel" onClick={onClose}>Tiếp tục xem CMT</button>
              <button type="button" className="btn-submit" onClick={onOpenLeads}>Mở bể Lead (/lead)</button>
            </>
          ) : (
            <>
              <button type="button" className="btn-cancel" disabled={busy} onClick={onClose}>Huỷ</button>
              <button type="button" className="btn-submit" disabled={busy} onClick={() => void handleSave()}>
                {busy ? 'Đang lưu...' : 'Lưu vào bể Lead'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
