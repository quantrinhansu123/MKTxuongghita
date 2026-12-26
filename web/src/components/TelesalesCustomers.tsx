'use client';

import { useEffect, useMemo, useState } from 'react';
import { History, Phone, Plus, Trash2, UserRound } from 'lucide-react';
import type { Lead } from '@/lib/types';

type CallLog = {
  id: string;
  leadId: string;
  at: string;
  stepId: string;
  stepTitle: string;
  result: string;
  note: string;
};

type StepRef = { id: string; title: string };

const MANUAL_KEY = 'telesales-manual-leads';
const PROGRESS_KEY = 'telesales-lead-progress';
const CALL_KEY = 'telesales-call-logs';
const RESULTS = [
  'Không nghe máy',
  'Khách bận – hẹn gọi lại',
  'Quan tâm – đã gửi báo giá',
  'Đang so sánh giá',
  'Chưa có nhu cầu',
  'Đã chốt đơn',
  'Từ chối',
];

function load<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

function fmt(iso: string) {
  return new Date(iso).toLocaleString('vi-VN', { hour12: false });
}


export function leadIdOf(lead: Lead): string {
  return lead.lead_key || `${lead.name || ''}|${lead.phone || ''}`;
}

function resolveLeadPhone(lead: Lead): string {
  const direct = String(lead.phone || '').trim();
  if (direct) return direct;
  const arrPhone = (lead.phones || []).find((p) => String(p || '').trim());
  if (arrPhone) return String(arrPhone).trim();
  const hay = `${lead.need || ''} ${lead.comment_text || ''} ${lead.evidence || ''}`;
  const m = hay.match(/(?:0|\+84)[\d.\s-]{8,14}\d/);
  return m ? m[0].replace(/[^\d+]/g, '') : '';
}

function digitsOnly(value: string): string {
  return String(value || '').replace(/\D+/g, '');
}

function formatLeadOptionLabel(lead: Lead): string {
  const name = String(lead.name || '').trim() || 'Ẩn danh';
  const phone = resolveLeadPhone(lead);
  const parts = [name, phone || 'Chưa có SĐT'];
  const loc = String(lead.location || '').trim();
  const product = String(lead.product_or_service || lead.business_module || '').trim();
  if (loc) parts.push(loc);
  if (product) parts.push(product);
  return parts.join(' · ');
}

type Progress = Record<string, { stepId: string; stepTitle: string; at: string }>;

type Props = {
  lead: Lead | null;
  leadOptions?: Lead[];
  steps: StepRef[];
  activeIndex: number;
  onGoto: (index: number) => void;
  onSelectLead: (lead: Lead | null) => void;
};

export function TelesalesCustomers({ lead, leadOptions = [], steps, activeIndex, onGoto, onSelectLead }: Props) {
  const [manual, setManual] = useState<Lead[]>([]);
  const [logs, setLogs] = useState<CallLog[]>([]);
  const [progress, setProgress] = useState<Progress>({});
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: '', phone: '', location: '', product: '', need: '' });
  const [logForm, setLogForm] = useState({ result: RESULTS[0], note: '' });
  const [showLog, setShowLog] = useState(false);
  const [locationFilter, setLocationFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [phoneFilter, setPhoneFilter] = useState('');
  const [onlyWithPhone, setOnlyWithPhone] = useState(false);

  const locationSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const item of [...manual, ...leadOptions]) {
      const loc = String(item.location || '').trim();
      if (loc) set.add(loc);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [manual, leadOptions]);

  const productSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const item of [...manual, ...leadOptions]) {
      const prod = String(item.product_or_service || item.business_module || '').trim();
      if (prod) set.add(prod);
    }
    return [...set].sort((a, b) => a.localeCompare(b, 'vi'));
  }, [manual, leadOptions]);

  const matchesCustomerFilters = (item: Lead): boolean => {
    const phone = resolveLeadPhone(item);
    if (onlyWithPhone && !phone) return false;
    const phoneQ = digitsOnly(phoneFilter);
    if (phoneQ) {
      const allPhones = [phone, ...(item.phones || [])].map(digitsOnly).join(' ');
      if (!allPhones.includes(phoneQ)) return false;
    }
    const locQ = locationFilter.trim().toLowerCase();
    if (locQ) {
      const locHay = [item.location, item.need, item.comment_text].filter(Boolean).join(' ').toLowerCase();
      if (!locHay.includes(locQ)) return false;
    }
    const prodQ = productFilter.trim().toLowerCase();
    if (prodQ) {
      const prodHay = [
        item.product_or_service,
        item.business_module,
        item.need,
        item.comment_text,
        item.evidence,
      ].filter(Boolean).join(' ').toLowerCase();
      if (!prodHay.includes(prodQ)) return false;
    }
    return true;
  };

  const filteredLeadOptions = useMemo(
    () => leadOptions.filter(matchesCustomerFilters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [leadOptions, locationFilter, productFilter, phoneFilter, onlyWithPhone],
  );
  const filteredManual = useMemo(
    () => manual.filter(matchesCustomerFilters),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manual, locationFilter, productFilter, phoneFilter, onlyWithPhone],
  );
  const hasFilter = Boolean(locationFilter.trim() || productFilter.trim() || phoneFilter.trim() || onlyWithPhone);

  useEffect(() => {
    setManual(load<Lead>(MANUAL_KEY));
    setLogs(load<CallLog>(CALL_KEY));
    try {
      const p = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
      if (p && typeof p === 'object') setProgress(p);
    } catch {}
  }, []);

  function saveManual(next: Lead[]) {
    setManual(next);
    localStorage.setItem(MANUAL_KEY, JSON.stringify(next));
  }
  function saveLogs(next: CallLog[]) {
    setLogs(next);
    localStorage.setItem(CALL_KEY, JSON.stringify(next));
  }
  function saveProgress(next: Progress) {
    setProgress(next);
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
  }

  function addCustomer() {
    const phone = form.phone.trim();
    const name = form.name.trim();
    if (!phone && !name) return;
    const l: Lead = {
      lead_key: `manual-${Date.now()}`,
      source: 'manual',
      name: name || phone,
      phone,
      phones: phone ? [phone] : [],
      location: form.location.trim(),
      product_or_service: form.product.trim(),
      need: form.need.trim(),
      created_at: new Date().toISOString(),
    };
    saveManual([l, ...manual]);
    onSelectLead(l);
    setAdding(false);
    setForm({ name: '', phone: '', location: '', product: '', need: '' });
  }

  function removeManual(l: Lead) {
    const id = leadIdOf(l);
    saveManual(manual.filter((m) => leadIdOf(m) !== id));
    saveLogs(logs.filter((x) => x.leadId !== id));
    const { [id]: _drop, ...rest } = progress;
    saveProgress(rest);
    onSelectLead(null);
  }

  const id = lead ? leadIdOf(lead) : '';
  const stopped = id ? progress[id] : undefined;
  const stoppedIndex = stopped ? steps.findIndex((s) => s.id === stopped.stepId) : -1;
  const history = id ? logs.filter((l) => l.leadId === id) : [];
  const isManual = Boolean(lead && manual.some((m) => leadIdOf(m) === id));

  function markStep() {
    if (!id) return;
    const st = steps[activeIndex];
    saveProgress({ ...progress, [id]: { stepId: st.id, stepTitle: st.title, at: new Date().toISOString() } });
  }

  function addLog() {
    if (!id) return;
    const st = steps[activeIndex];
    const log: CallLog = {
      id: `l${Date.now()}`,
      leadId: id,
      at: new Date().toISOString(),
      stepId: st.id,
      stepTitle: st.title,
      result: logForm.result,
      note: logForm.note.trim(),
    };
    saveLogs([log, ...logs]);
    saveProgress({ ...progress, [id]: { stepId: st.id, stepTitle: st.title, at: log.at } });
    setLogForm({ result: RESULTS[0], note: '' });
    setShowLog(false);
  }

  const selectedPhone = lead ? resolveLeadPhone(lead) : '';

  return (
    <section className="tlc">
      <div className="tlc-filters">
        <input
          type="text"
          list="tlc-location-list"
          placeholder="Lọc theo khu vực..."
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
        />
        <datalist id="tlc-location-list">
          {locationSuggestions.map((loc) => <option key={loc} value={loc} />)}
        </datalist>

        <input
          type="text"
          list="tlc-product-list"
          placeholder="Lọc theo mặt hàng..."
          value={productFilter}
          onChange={(e) => setProductFilter(e.target.value)}
        />
        <datalist id="tlc-product-list">
          {productSuggestions.map((prod) => <option key={prod} value={prod} />)}
        </datalist>

        <input
          type="text"
          placeholder="Lọc theo SĐT..."
          value={phoneFilter}
          onChange={(e) => setPhoneFilter(e.target.value)}
        />

        <label className="tlc-only-phone">
          <input
            type="checkbox"
            checked={onlyWithPhone}
            onChange={(e) => setOnlyWithPhone(e.target.checked)}
          />
          <span>Chỉ có SĐT</span>
        </label>

        {hasFilter ? (
          <button
            type="button"
            className="tlc-btn"
            onClick={() => {
              setLocationFilter('');
              setProductFilter('');
              setPhoneFilter('');
              setOnlyWithPhone(false);
            }}
          >
            Bỏ lọc
          </button>
        ) : null}
      </div>

      <div className="tlc-bar">
        <UserRound size={16} />
        <select
          value={lead ? id : ''}
          onChange={(e) => {
            const picked = [...manual, ...leadOptions].find((m) => leadIdOf(m) === e.target.value);
            onSelectLead(picked || null);
          }}
        >
          <option value="">
            {hasFilter
              ? `— Chọn khách từ mục Lead (${filteredLeadOptions.length}/${leadOptions.length}) —`
              : `— Chọn khách từ mục Lead (${leadOptions.length}) —`}
          </option>
          {filteredLeadOptions.length ? (
            <optgroup label="Khách từ mục Lead">
              {filteredLeadOptions.map((m) => (
                <option key={leadIdOf(m)} value={leadIdOf(m)}>
                  {formatLeadOptionLabel(m)}
                </option>
              ))}
            </optgroup>
          ) : null}
          {filteredManual.length ? (
            <optgroup label="Khách nhập tay">
              {filteredManual.map((m) => (
                <option key={leadIdOf(m)} value={leadIdOf(m)}>
                  {formatLeadOptionLabel(m)}
                </option>
              ))}
            </optgroup>
          ) : null}
        </select>
        <button type="button" className="tlc-btn primary" onClick={() => setAdding((a) => !a)}>
          <Plus size={14} /> Thêm số khách
        </button>
      </div>

      {adding ? (
        <div className="tlc-form">
          <input placeholder="Tên khách hàng" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input placeholder="Số điện thoại" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          <input placeholder="Công ty / khu vực" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          <input placeholder="Mặt hàng (vd: xốp hơi, băng dính...)" value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} />
          <input className="wide" placeholder="Nhu cầu / ghi chú" value={form.need} onChange={(e) => setForm({ ...form, need: e.target.value })} />
          <button type="button" className="tlc-btn primary" onClick={addCustomer}>Lưu khách</button>
        </div>
      ) : null}

      {lead ? (
        <div className="tlc-card">
          <div className="tlc-info">
            <h4>
              {lead.name || 'Ẩn danh'}
              {selectedPhone ? <span className="tlc-name-phone"> · {selectedPhone}</span> : null}
            </h4>
            <div className="tlc-meta">
              {selectedPhone ? <a href={`tel:${selectedPhone}`}><Phone size={13} /> {selectedPhone}</a> : <span>Chưa có SĐT</span>}
              {lead.location ? <span>📍 {lead.location}</span> : null}
              {lead.product_or_service ? <span>📦 {lead.product_or_service}</span> : null}
              {lead.crm_status ? <span>Trạng thái: {lead.crm_status}</span> : null}
            </div>
            {lead.need ? <p className="tlc-note">{lead.need}</p> : null}
          </div>
          <div className="tlc-stage">
            <span className="tlc-label">Đang dừng ở</span>
            <button
              type="button"
              className="tlc-stage-pill"
              disabled={stoppedIndex < 0}
              onClick={() => stoppedIndex >= 0 && onGoto(stoppedIndex)}
              title="Mở bước này"
            >
              {stoppedIndex >= 0
                ? `Bước ${stoppedIndex + 1}: ${steps[stoppedIndex].title}`
                : stopped?.stepTitle || 'Chưa bắt đầu'}
            </button>
            <div className="tlc-actions">
              <button type="button" className="tlc-btn" onClick={markStep}>Dừng ở bước {activeIndex + 1}</button>
              <button type="button" className="tlc-btn primary" onClick={() => setShowLog((v) => !v)}>Ghi cuộc gọi</button>
              {isManual ? (
                <button type="button" className="tlc-btn danger" onClick={() => removeManual(lead)} title="Xóa khách nhập tay">
                  <Trash2 size={13} />
                </button>
              ) : null}
            </div>
          </div>

          {showLog ? (
            <div className="tlc-form full">
              <span className="tlc-label">Kết quả cuộc gọi (tại bước {activeIndex + 1}: {steps[activeIndex].title})</span>
              <select value={logForm.result} onChange={(e) => setLogForm({ ...logForm, result: e.target.value })}>
                {RESULTS.map((r) => <option key={r}>{r}</option>)}
              </select>
              <input className="wide" placeholder="Ghi chú cuộc gọi" value={logForm.note} onChange={(e) => setLogForm({ ...logForm, note: e.target.value })} />
              <button type="button" className="tlc-btn primary" onClick={addLog}>Lưu</button>
            </div>
          ) : null}

          <div className="tlc-history">
            <h5><History size={14} /> Lịch sử gọi ({history.length})</h5>
            {history.length === 0 ? (
              <p className="tlc-empty">Chưa có cuộc gọi nào.</p>
            ) : (
              <ul>
                {history.map((l) => (
                  <li key={l.id}>
                    <span className="tlc-time">{fmt(l.at)}</span>
                    <b>{l.result}</b>
                    <span className="tlc-chip">{l.stepTitle}</span>
                    {l.note ? <em>{l.note}</em> : null}
                    <button type="button" className="tlc-x" title="Xóa" onClick={() => saveLogs(logs.filter((x) => x.id !== l.id))}>×</button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}
