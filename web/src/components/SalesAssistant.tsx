'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, BookOpenText, Radio, RefreshCw, Search, Trash2 } from 'lucide-react';
import { apiJson, AI_TIMEOUT_MS } from '@/lib/api';
import './sales-tools.css';

type Doc = {document_id: string; title: string; chunks: number; embedded: number};
type Match = {title: string; content: string};
type Usage = {total_calls: number; failed_calls: number; total_input_tokens: number; total_output_tokens: number;
  estimated_cost_vnd: number; avg_latency_ms: number; by_model: Record<string, {calls: number; input_tokens: number; output_tokens: number}>};
type LiveLead = {id: string; author: string; channel: string; comment: string; urgency: string};
type Services = {live?: boolean; messenger?: boolean; zalo?: boolean; storage?: string; ai?: boolean};
type ResponseData = {rooms?: Record<string, string>; results?: Match[]; indexed?: number; embedded?: number; imported?: number; leads?: LiveLead[]; status?: string};
type Panel = 'library' | 'usage' | 'live';

export function SalesAssistant({ admin, onReload }: {admin: boolean; onReload: () => Promise<void>}) {
  const [panel, setPanel] = useState<Panel>('library');
  const [docs, setDocs] = useState<Doc[]>([]);
  const [services, setServices] = useState<Services>({});
  const [usage, setUsage] = useState<Usage>();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [embed, setEmbed] = useState(false);
  const [query, setQuery] = useState('');
  const [matches, setMatches] = useState<Match[]>();
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [channel, setChannel] = useState('');
  const [rooms, setRooms] = useState<Record<string, string>>({});
  const [leads, setLeads] = useState<LiveLead[]>([]);
  const [checked, setChecked] = useState<string[]>([]);
  const refresh = useCallback(async () => {
    const [cfg, lib] = await Promise.all([apiJson<Services>('/api/sales/status'), apiJson<{documents: Doc[]}>('/api/knowledge')]);
    if (cfg.ok) setServices(cfg.data);
    if (lib.ok) setDocs(lib.data.documents);
    if (!cfg.ok || !lib.ok) setStatus(cfg.error || lib.error || 'Chưa kết nối máy chủ.');
    if (admin) {
      const summary = await apiJson<Usage>('/api/ai/usage?limit=1');
      if (summary.ok) setUsage(summary.data);
      else setStatus(summary.error || 'Không tải được thống kê.');
    }
  }, [admin]);
  useEffect(() => { void refresh(); }, [refresh]);

  async function run(path: string, payload?: object, method = 'POST') {
    if (busy) return;
    setBusy(true);
    setStatus('');
    const r = await apiJson<ResponseData>('/api/' + path, {method, timeoutMs: AI_TIMEOUT_MS,
      headers: {'Content-Type':'application/json'}, body: payload ? JSON.stringify(payload) : undefined});
    try {
      if (!r.ok) { setStatus(r.error || 'Chưa thực hiện được yêu cầu.'); return; }
      if (path === 'knowledge/search') setMatches(r.data.results || []);
      else if (path.startsWith('knowledge/')) {
        if (path === 'knowledge/sync') {
          setStatus('Đã lưu ' + r.data.indexed + ' đoạn.' + (embed && r.data.embedded !== r.data.indexed ? ' Một số đoạn chỉ tìm được bằng từ khóa.' : ''));
          if (content && payload && 'content' in payload) { setContent(''); setTitle(''); }
        } else setStatus('Đã xóa tài liệu.');
        setMatches(undefined);
        await refresh();
      } else if (path.endsWith('/leads')) {
        setRooms(r.data.rooms || {}); setLeads(r.data.leads || []); setChecked([]);
        setStatus('Đã tải ' + (r.data.leads?.length || 0) + ' bình luận tiềm năng.');
      } else if (path.endsWith('/import')) {
        setChecked([]); setStatus('Đã thêm ' + r.data.imported + ' khách hàng mới vào Lead.');
        await onReload();
      } else setStatus(path.endsWith('/stop') ? 'Đã yêu cầu dừng.' : 'Đã yêu cầu kết nối kênh. Tải bình luận để xem kết quả.');
    } finally { setBusy(false); }
  }

  return <section className="sx-page">
    <header><div><h1>Trợ lý bán hàng</h1><p>Tra cứu thông tin sản phẩm và chính sách khi tư vấn khách hàng.</p></div>
      <button onClick={() => {setStatus(''); void refresh();}} disabled={busy}><RefreshCw size={15}/>Làm mới</button>
    </header>
    <nav aria-label="Công cụ bán hàng">
      <button disabled={busy} aria-pressed={panel==='library'} onClick={() => {setPanel('library');setStatus('');}}><BookOpenText size={17}/>Kho tri thức</button>
      {admin && <><button disabled={busy} aria-pressed={panel==='usage'} onClick={() => {setPanel('usage'); setStatus('');}}><Activity size={17}/>Sử dụng AI</button>
      <button disabled={busy} aria-pressed={panel==='live'} onClick={() => {setPanel('live');setStatus('');}}><Radio size={17}/>TikTok Live</button></>}
    </nav>
    {(busy || status) && <p role="status" className="sx-status">{busy ? 'Đang xử lý…' : status}</p>}
    {panel === 'library' && <div className="sx-columns">
      <article>
        <h2>Tra cứu tài liệu</h2>
        <form className="sx-row" onSubmit={e => {e.preventDefault();void run('knowledge/search', {query,embed});}}>
          <input maxLength={500} aria-label="Câu hỏi" value={query} placeholder="Ví dụ, đàn acoustic được bảo hành bao lâu?" onChange={e => {setQuery(e.target.value); setMatches(undefined);}}/>
          <button className="sx-primary" disabled={!query.trim() || busy}><Search size={16}/>Tìm</button>
        </form>
        <label className="sx-choice"><input type="checkbox" checked={embed} onChange={e=>setEmbed(e.target.checked)}/>Dùng Gemini để tìm theo ngữ nghĩa và lập chỉ mục (có thể phát sinh phí)</label>
        {matches && <div className="sx-results">{!matches.length && <p>Chưa tìm thấy nội dung phù hợp.</p>}
          {matches.map((r,i)=><blockquote key={i}><strong>{r.title}</strong><p>{r.content}</p></blockquote>)}</div>}
        <h2>Tài liệu chung · {docs.length}</h2>
        {!docs.length && <p>Chưa có tài liệu. Quản trị viên có thể thêm bảng giá, chính sách hoặc đồng bộ hồ sơ doanh nghiệp.</p>}
        {docs.map(r => <div className="sx-doc" key={r.document_id}><BookOpenText size={17}/><div><strong>{r.title}</strong>
          <small>{r.chunks} đoạn · {r.embedded} đoạn có chỉ mục ngữ nghĩa</small></div>
          {admin && <button aria-label={'Xóa ' + r.title} disabled={busy} onClick={() => {
            if (window.confirm('Xóa tài liệu ' + r.title + '?')) void run('knowledge/'+r.document_id, undefined, 'DELETE');
          }}><Trash2 size={15}/></button>}</div>)}
      </article>
      {admin && <article>
        <h2>Thêm tài liệu</h2>
        <p>Chỉ nhập nội dung được phép chia sẻ với toàn bộ nhân viên. Gợi ý trả lời Zalo sẽ tham khảo các đoạn phù hợp.</p>
        <label>Tiêu đề<input maxLength={120} value={title} onChange={e=>setTitle(e.target.value)} placeholder="Chính sách đổi trả"/></label>
        <label>Nội dung<textarea rows={6} maxLength={4000} value={content} onChange={e=>setContent(e.target.value)}/></label>
        <small>{content.length.toLocaleString('vi-VN')} / 4.000 ký tự</small>
        <div className="sx-row">
          <button className="sx-primary" disabled={!title.trim() || !content.trim() || busy} onClick={()=>{
            if (!docs.some(d=>d.title.toLowerCase()===title.trim().toLowerCase()) || window.confirm('Thay nội dung tài liệu cùng tên?')) void run('knowledge/sync',{title,content,embed});
          }}>Lưu tài liệu</button>
          <button disabled={busy} onClick={()=>run('knowledge/sync',{include_business_profile:true,embed})}>Đồng bộ hồ sơ doanh nghiệp</button>
        </div>
        {services.storage === 'memory' && <small>Bản thử nghiệm chỉ lưu tạm trong phiên máy chủ.</small>}
      </article>}
    </div>}
    {admin && panel === 'usage' && <article>
      <h2>Hoạt động AI</h2>
      <p>Tối đa 500 lượt gọi gần nhất trên tiến trình hiện tại. Chi phí ước tính chỉ tính các mô hình Gemini đã khai báo đơn giá.</p>
      {usage && <>
        <div className="sx-stats">{[
          ['Lượt gọi',usage.total_calls],['Lỗi',usage.failed_calls],['Token',usage.total_input_tokens + usage.total_output_tokens],
          ['Trung bình (ms)',usage.avg_latency_ms],['Ước tính (đ)',usage.estimated_cost_vnd],
        ].map(([label,n])=><div key={label}><small>{label}</small><strong>{n.toLocaleString('vi-VN')}</strong></div>)}</div>
        {Object.entries(usage.by_model).map(([model, r])=><div className="sx-doc" key={model}><strong>{model}</strong>
          <span>{r.calls} lượt · {r.input_tokens} token vào · {r.output_tokens} token ra</span></div>)}
      </>}
      <h2>Cấu hình tích hợp</h2>
      {(['ai','zalo','messenger','live'] as const).map((key,i)=><div className="sx-doc" key={key}>
        <strong>{['Trợ lý AI','Gửi tin Zalo','Gửi tin Messenger','TikTok Live'][i]}</strong>
        <span>{services[key] === undefined ? 'Đang kiểm tra…' : services[key] ? 'Đã cấu hình' : 'Chưa cấu hình'}</span></div>)}
    </article>}
    {admin && panel === 'live' && <article>
      <h2>Khách hàng từ livestream</h2>
      <p>Theo dõi kênh được phép quản lý. Chọn các bình luận có nhu cầu mua hàng để lưu vào Lead.</p>
      {!services.live ? <p className="sx-status">Chưa kết nối dịch vụ TikTok Live. Cần cấu hình địa chỉ dịch vụ và khóa trên máy chủ.</p> :
      <><div className="sx-row">
        <input aria-label="Tên kênh TikTok" placeholder="@tenkenh" value={channel} onChange={e=>setChannel(e.target.value)}/>
        <button disabled={busy || !channel.trim()} onClick={()=>run('tiktok/live/start',{channel})}>Bắt đầu</button>
        <button disabled={busy || !channel.trim()} onClick={()=>run('tiktok/live/stop',{channel})}>Dừng</button>
        <button disabled={busy} onClick={()=>run('tiktok/live/leads',undefined,'GET')}>Tải bình luận</button>
        <button className="sx-primary" disabled={busy || !checked.length} onClick={()=>run('tiktok/live/import',{ids:checked})}>Lưu vào Lead ({checked.length})</button>
      </div>
      {Object.entries(rooms).map(([room, state])=><p key={room}>@{room} · {({starting:'Đang kết nối',connected:'Đang theo dõi',disconnected:'Mất kết nối',error:'Lỗi kết nối'} as Record<string,string>)[state] || state}</p>)}
      {leads.map(r=><label className="sx-choice sx-doc" key={r.id}>
        <input type="checkbox" checked={checked.includes(r.id)} onChange={e=>setChecked(e.target.checked ? [...checked,r.id] : checked.filter(x=>x!==r.id))}/>
        <span><b>{r.author} · @{r.channel}</b> {r.comment}</span>
      </label>)}</>}
    </article>}
  </section>;
}
