'use client';

import { useEffect, useState } from 'react';
import { NotebookPen, QrCode, Send, Sparkles, Trash2 } from 'lucide-react';
import { apiJson, AI_TIMEOUT_MS } from '@/lib/api';
import './sales-tools.css';

type Note = { id: string; fact: string };
type Channel = 'messenger' | 'zalo';
type Result = { manual_only?: boolean; linked?: boolean; memories?: Note[]; facts?: string[] };
type Services = { zalo?: boolean; messenger?: boolean };

export function ZaloConnection() {
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);
  useEffect(() => {
    let active = true;
    void apiJson<{configured: boolean; status: string}>('/api/zalo/bridge/status').then(r => {
      if (active) setStatus(!r.ok ? r.error || 'Chưa kết nối' : !r.data.configured
        ? 'Chưa cấu hình dịch vụ gửi Zalo' : r.data.status === 'connected' ? 'Zalo đã kết nối' : 'Chờ kết nối Zalo');
    });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!qr) return;
    const timer = setTimeout(() => { setQr(''); setStatus('Kiểm tra lại kết nối để lấy mã mới.'); }, 55000);
    return () => clearTimeout(timer);
  }, [qr]);
  async function connect() {
    setPending(true);
    const r = await apiJson<{qr_base64?: string; logged_in?: boolean}>('/api/zalo/qr', {method:'POST'});
    setPending(false);
    setQr(r.ok && !r.data.logged_in ? r.data.qr_base64 || '' : '');
    setStatus(!r.ok ? r.error || 'Lỗi kết nối' : r.data.logged_in ? 'Zalo đã kết nối'
      : r.data.qr_base64 ? 'Quét bằng Zalo của tài khoản bán hàng rồi kiểm tra lại.' : 'Đang chờ mã mới.');
  }
  return <div className="sx-connect">
    <span role="status">{status}</span>
    {status && !status.startsWith('Chưa cấu hình') && <button type="button" disabled={pending} onClick={connect}>
      <QrCode size={15}/>{pending ? 'Đang kiểm tra…' : 'Kết nối / kiểm tra QR'}</button>}
    {qr && <><img width="180" alt="Mã kết nối Zalo" src={'data:image/png;base64,' + qr}/>
      <button type="button" onClick={() => setQr('')}>Ẩn mã</button></>}
  </div>;
}

export function ConversationTools({channel, thread, name}: {channel: Channel; thread: string; name: string}) {
  const [enabled, setEnabled] = useState(false);
  const [access, setAccess] = useState<'none' | 'manual' | 'full'>('none');
  const [linked, setLinked] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [preview, setPreview] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState('');
  const [pending, setPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState('');
  const path = '/api/customer-memory/' + encodeURIComponent(thread) + '?channel=' + channel;
  useEffect(() => {
    let active = true;
    void apiJson<Services>('/api/sales/status').then(r => {
      if (active) setEnabled(r.ok && !!r.data[channel]);
    });
    void apiJson<Result>(path).then(r => {
      if (!active) return;
      setLoading(false);
      if (r.ok) {
        setAccess(r.data.manual_only ? 'manual' : 'full');
        setNotes(r.data.memories || []);
        setLinked(!!r.data.linked);
      }
      else setStatus(r.error || 'Chưa tải được ghi chú.');
    });
    return () => { active = false; };
  }, [path, channel]);

  async function action(kind: 'save'|'remove'|'extract'|'send', value = '') {
    const send = kind === 'send';
    if (pending || (send && !window.confirm('Gửi qua ' + channel + ' đến ' + name + '?\n\n' + draft))) return;
    setPending(true);
    setStatus('');
    const url = send ? '/api/' + channel + '/send' : kind === 'remove' ? path + '&id=' + encodeURIComponent(value)
      : '/api/customer-memory' + (kind === 'extract' ? '/extract' : '');
    const r = await apiJson<Result>(url, kind === 'remove' ? { method: 'DELETE' } : {
      method: 'POST', headers: {'Content-Type':'application/json'}, timeoutMs: AI_TIMEOUT_MS,
      body: JSON.stringify(send ? { conversation_key: thread, message: draft.trim(), confirmed: true }
        : {channel, customer_key: thread, fact: value}),
    });
    setPending(false);
    if (!r.ok) { setStatus(r.error || 'Không hoàn tất được thao tác.'); return; }
    if (send) {
      setDraft('');
      setStatus('Dịch vụ đã xác nhận gửi. Đồng bộ lại để cập nhật lịch sử.');
    } else if (kind === 'extract') {
      setPreview(r.data.facts || []);
      setStatus(r.data.facts?.length ? 'Chọn gợi ý để sửa rồi lưu.' : 'Chưa tìm thấy thông tin cần ghi nhớ.');
    } else {
      setNotes(r.data.memories || []);
      if (kind === 'save') { setNote(''); setPreview([]); }
      setStatus(kind === 'save' ? 'Đã lưu ghi chú.' : 'Đã xóa ghi chú.');
    }
  }

  return <div className="sx-thread">
    <details>
      <summary><NotebookPen size={16}/> Ghi chú khách hàng ({notes.length})</summary>
      <div className="sx-note-list">
        {notes.map(item => <div className="sx-row" key={item.id}><span>{item.fact}</span>
          <button disabled={pending} aria-label="Xóa ghi chú" type="button" onClick={() => {
            if (window.confirm('Xóa ghi chú này?')) void action('remove', item.id);
          }}><Trash2 size={14}/></button></div>)}
        <div className="sx-row"><input value={note} maxLength={240} onChange={e=>setNote(e.target.value)}
          aria-label="Ghi chú mới" placeholder="Nhu cầu, ngân sách, lịch hẹn…" />
          <button type="button" disabled={pending || loading || access === 'none' || !note.trim()} onClick={() => action('save', note)}>Lưu</button>
          <button type="button" disabled={pending || loading || access !== 'full'} onClick={() => action('extract')}><Sparkles size={14}/>Gợi ý từ tin nhắn</button>
        </div>
        {preview.map((s,i) => <button key={i} type="button" onClick={() => setNote(s)}>{s}</button>)}
      </div>
    </details>
    {access === 'manual' ? <small>Đang dùng bản lưu dự phòng. Quản trị viên chỉ có thể ghi chú thủ công.</small>
      : access !== 'full' ? null : enabled && !linked ? <small>Chưa xác minh người nhận. Mở cuộc trò chuyện gốc để trả lời.</small> : enabled ? <div className="sx-row">
      <textarea rows={2} value={draft} disabled={pending} onChange={e => setDraft(e.target.value)}
        maxLength={2000} placeholder={'Trả lời ' + name} aria-label="Nội dung trả lời"/>
      <button className="sx-primary" type="button" onClick={() => action('send')} disabled={pending || !draft.trim()}>
        <Send size={15}/>Gửi</button>
    </div> : <small>Chưa kết nối dịch vụ gửi. Có thể mở cuộc trò chuyện gốc để trả lời.</small>}
    <span role="status">{pending ? 'Đang xử lý…' : status}</span>
  </div>;
}
