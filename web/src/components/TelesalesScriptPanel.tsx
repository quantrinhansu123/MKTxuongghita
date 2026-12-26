'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, Clipboard, PhoneCall, Plus, RefreshCw, Search, Trash2, UserCheck, X } from 'lucide-react';
import { api } from '@/lib/api';
import { isProcessedLead } from '@/lib/lead-hunter';
import type { Lead } from '@/lib/types';
import { TelesalesCustomers } from '@/components/TelesalesCustomers';
import './telesales-script-panel.css';

type Block = { title?: string; lines?: string[]; script?: string[]; note?: string; table?: string[][] };
type Step = { id: string; title: string; goal: string; blocks: Block[] };

const STEPS: Step[] = [
  {
    id: 's1',
    title: 'Chuẩn bị trước khi gọi',
    goal: 'Có đủ thông tin trước khi bấm số',
    blocks: [
      {
        table: [
          ['Nội dung', 'Yêu cầu'],
          ['Thông tin khách', 'Tên, số điện thoại, công ty'],
          ['Ngành nghề', 'Sản xuất, thương mại, vận chuyển, đóng gói...'],
          ['Người liên hệ', 'Chủ doanh nghiệp, mua hàng, kế toán, kho'],
          ['Nhu cầu dự kiến', 'Sản phẩm có thể sử dụng'],
          ['Mục tiêu cuộc gọi', 'Lấy nhu cầu, gửi báo giá hoặc chốt đơn'],
        ],
      },
    ],
  },
  {
    id: 's2',
    title: 'Mở đầu cuộc gọi',
    goal: 'Khách đồng ý tiếp tục nghe',
    blocks: [
      {
        title: 'Kịch bản mở đầu',
        script: [
          'Em chào anh/chị [Tên khách hàng] ạ!',
          'Em là [Tên nhân viên], gọi điện từ Công ty CP VLCN Việt Nhật, bên em chuyên sản xuất và cung cấp các sản phẩm [Tên sản phẩm].',
          'Em được biết bên mình đang hoạt động trong lĩnh vực [Ngành nghề khách hàng], nên em xin phép kết nối để giới thiệu giải pháp cung cấp sản phẩm phục vụ nhu cầu sản xuất/đóng gói của công ty mình.',
          'Em xin phép trao đổi với anh/chị khoảng 1–2 phút được không ạ?',
        ],
      },
      {
        title: 'Nếu khách đang bận',
        script: [
          'Dạ vâng ạ, em hiểu công việc của anh/chị.',
          'Vậy em xin phép liên hệ lại vào thời gian thuận tiện hơn. Anh/chị thường tiện nghe điện thoại vào buổi sáng hay buổi chiều ạ?',
          'Vậy em xin phép liên hệ lại anh/chị vào [buổi sáng mai / chiều / ngày mai…].',
        ],
      },
      {
        title: 'Nếu khách hỏi ngay: "Bên em bán gì?"',
        script: [
          'Dạ, bên em chuyên sản xuất và cung cấp [Tên sản phẩm], phục vụ cho các doanh nghiệp có nhu cầu [Công dụng chính].',
          'Điểm mạnh của bên em là chủ động sản xuất, kiểm soát chất lượng và có chính sách giá theo sản lượng. Em muốn tìm hiểu nhu cầu thực tế của bên mình để tư vấn đúng sản phẩm và mức giá phù hợp nhất ạ.',
        ],
      },
    ],
  },
  {
    id: 's3',
    title: 'Khai thác nhu cầu',
    goal: 'Khách chia sẻ nhu cầu thực tế (bước quan trọng nhất)',
    blocks: [
      {
        title: 'Nhóm 1 – Tình hình sử dụng',
        lines: [
          'Hiện tại bên mình có đang sử dụng sản phẩm [Tên sản phẩm] không ạ?',
          'Bên mình đang sử dụng sản phẩm của nhà cung cấp nào?',
          'Một tháng bên mình thường sử dụng khoảng bao nhiêu?',
          'Bên mình thường nhập hàng theo ngày, tuần, theo tháng hay theo từng đơn hàng?',
        ],
      },
      {
        title: 'Nhóm 2 – Tiêu chí mua hàng',
        lines: [
          'Khi lựa chọn nhà cung cấp, bên mình ưu tiên giá thành, chất lượng hay tiến độ giao hàng ạ?',
          'Sản phẩm hiện tại có đáp ứng tốt nhu cầu sử dụng không?',
          'Có vấn đề nào bên mình đang gặp phải như giá cao, hàng không ổn định, giao hàng chậm hoặc chất lượng chưa đồng đều không ạ?',
        ],
      },
      {
        title: 'Nhóm 3 – Khả năng mua hàng',
        lines: [
          'Khi nào bên mình dự kiến nhập hàng tiếp theo?',
          'Ai là người phụ trách lựa chọn và phê duyệt nhà cung cấp?',
          'Nếu có nhà cung cấp đáp ứng được chất lượng và giá tốt hơn, bên mình có sẵn sàng thử nghiệm không ạ?',
        ],
      },
      {
        note: 'Không hỏi dồn dập 10 câu như phỏng vấn. Chọn 3–5 câu phù hợp và hỏi tiếp dựa trên câu trả lời của khách.',
      },
    ],
  },
  {
    id: 's4',
    title: 'Giới thiệu sản phẩm & giải pháp',
    goal: 'Khách thấy được lợi ích khi mua hàng',
    blocks: [
      { title: 'Công thức', lines: ['Nhu cầu khách hàng → Vấn đề → Giải pháp → Lợi ích → Đề xuất'] },
      {
        title: 'Ví dụ: khách đang mua xốp hơi để đóng gói',
        script: [
          'Dạ, theo thông tin anh/chị vừa chia sẻ, hiện tại bên mình sử dụng khoảng [Số lượng] mỗi tháng và đang quan tâm nhiều đến vấn đề [Giá thành/chất lượng/tiến độ giao hàng].',
          'Với nhu cầu này, bên em có thể cung cấp dòng sản phẩm [Tên sản phẩm], quy cách [Quy cách], phù hợp với mục đích sử dụng của bên mình.',
          'Bên em có nhà máy sản xuất trực tiếp nên có thể chủ động về nguồn hàng, kiểm soát chất lượng và xây dựng chính sách giá theo sản lượng thực tế.',
          'Em nghĩ bên mình có thể cân nhắc thêm một nhà cung cấp để so sánh về chất lượng, giá và dịch vụ. Em xin phép gửi anh/chị thông tin sản phẩm và báo giá để mình tham khảo ạ.',
        ],
      },
      { note: 'Chỉ tập trung 2–3 lợi ích giải quyết đúng vấn đề khách đang gặp, không liệt kê quá nhiều ưu điểm.' },
    ],
  },
  {
    id: 's5',
    title: 'Thuyết phục khách hàng',
    goal: 'Tạo niềm tin bằng lợi thế cạnh tranh',
    blocks: [
      {
        table: [
          ['Lợi thế', 'Cách truyền đạt'],
          ['Nhà máy sản xuất', 'Chủ động nguồn hàng và chất lượng'],
          ['Giá bán', 'Chính sách giá theo sản lượng'],
          ['Chất lượng', 'Quy cách, tiêu chuẩn rõ ràng'],
          ['Giao hàng', 'Chủ động kế hoạch và tiến độ'],
          ['Hậu mãi', 'Có nhân viên phụ trách hỗ trợ'],
          ['Hợp tác lâu dài', 'Chính sách ổn định theo thỏa thuận'],
        ],
      },
      { note: 'Không cam kết những điều công ty chưa có chính sách hoặc chưa đủ khả năng thực hiện.' },
    ],
  },
  {
    id: 's6',
    title: 'Xử lý 8 tình huống từ chối',
    goal: 'Không giảm giá ngay, giữ cơ hội liên hệ tiếp',
    blocks: [
      {
        title: '1. "Giá bên em cao quá!"',
        script: [
          'Dạ, em hiểu giá thành là yếu tố rất quan trọng khi bên mình lựa chọn nhà cung cấp.',
          'Cho em hỏi mức giá anh/chị đang mua hiện tại là bao nhiêu và với quy cách nào ạ?',
          'Nếu cùng quy cách và chất lượng, em sẽ kiểm tra lại chính sách giá theo sản lượng để có mức giá tốt nhất cho bên mình.',
          'Bên em mong muốn hợp tác lâu dài nên sẽ cố gắng đưa ra phương án có lợi nhất cho anh/chị ạ.',
        ],
      },
      {
        title: '2. "Bên chị đang có nhà cung cấp rồi!"',
        script: [
          'Dạ, như vậy là tốt rồi ạ. Em cũng không có ý định yêu cầu anh/chị thay đổi ngay nhà cung cấp hiện tại.',
          'Em chỉ mong muốn bên mình có thêm một đơn vị dự phòng để so sánh giá và chất lượng khi cần thiết.',
          'Nếu thuận tiện, em xin phép gửi thông tin sản phẩm và báo giá để anh/chị lưu lại. Khi có nhu cầu phát sinh, bên mình có thêm lựa chọn ạ.',
        ],
      },
      {
        title: '3. "Hiện tại chưa có nhu cầu!"',
        script: [
          'Dạ, em hiểu ạ.',
          'Anh/chị cho em hỏi thông thường bên mình sẽ có kế hoạch nhập hàng vào thời điểm nào trong tháng để em chủ động liên hệ đúng thời điểm?',
          'Em xin phép gửi thông tin sản phẩm trước để khi phát sinh nhu cầu, anh/chị có thể tham khảo ngay ạ.',
        ],
      },
      {
        title: '4. "Gửi báo giá qua Zalo đi!"',
        script: [
          'Dạ vâng ạ. Để em gửi đúng sản phẩm và mức giá phù hợp, anh/chị cho em xin thêm thông tin về quy cách và số lượng dự kiến sử dụng được không ạ?',
          'Em sẽ gửi báo giá chi tiết kèm thông tin sản phẩm.',
          'Sau khi anh/chị xem, em xin phép gọi lại để trao đổi thêm và hỗ trợ mình lựa chọn phương án phù hợp nhất ạ.',
        ],
      },
      {
        title: '5. "Để chị suy nghĩ thêm!"',
        script: [
          'Dạ vâng ạ.',
          'Để em hỗ trợ anh/chị tốt hơn, không biết hiện tại anh/chị còn đang cân nhắc về giá, chất lượng hay chính sách giao hàng ạ?',
          'Nếu có điểm nào chưa phù hợp, em sẽ kiểm tra và đề xuất phương án cụ thể để anh/chị dễ quyết định hơn ạ.',
        ],
      },
      {
        title: '6. "Bên chị mua số lượng ít!"',
        script: [
          'Dạ, bên em vẫn có chính sách hỗ trợ khách hàng theo nhu cầu thực tế.',
          'Anh/chị cho em xin số lượng dự kiến mỗi lần nhập, em sẽ kiểm tra quy cách đóng gói, mức giá và phương án giao hàng phù hợp nhất ạ.',
        ],
      },
      {
        title: '7. "Chất lượng bên em có tốt không?"',
        script: [
          'Dạ, em hiểu vì khi đưa sản phẩm vào sản xuất hoặc đóng gói thì chất lượng rất quan trọng.',
          'Bên em có thể cung cấp thông số kỹ thuật, mẫu sản phẩm và hỗ trợ anh/chị kiểm tra thực tế trước khi quyết định đặt hàng.',
          'Em nghĩ mình nên đánh giá trực tiếp trên sản phẩm để có cơ sở lựa chọn chính xác nhất ạ.',
        ],
      },
      {
        title: '8. "Chị không quan tâm, đừng gọi nữa!"',
        script: [
          'Dạ, em xin lỗi vì đã làm phiền anh/chị.',
          'Em sẽ ghi nhận và không tiếp tục liên hệ giới thiệu sản phẩm. Em cảm ơn anh/chị đã dành thời gian nghe máy ạ.',
        ],
      },
    ],
  },
  {
    id: 's7',
    title: 'Chốt đơn hàng',
    goal: 'Chuyển từ tư vấn sang giao dịch',
    blocks: [
      {
        title: '1. Chốt đơn trực tiếp',
        script: [
          'Dạ, với nhu cầu và quy cách anh/chị vừa trao đổi, em thấy sản phẩm bên em phù hợp với bên mình.',
          'Em xin phép lên đơn đầu tiên cho bên mình với số lượng [Số lượng], đơn giá [Đơn giá].',
          'Anh/chị xác nhận giúp em để em chuẩn bị và sắp xếp lịch giao hàng ạ.',
        ],
      },
      {
        title: '2. Chốt bằng đơn hàng thử nghiệm (khách mới)',
        script: [
          'Dạ, vì đây là lần đầu tiên hai bên hợp tác, em đề xuất bên mình đặt thử một đơn hàng với số lượng vừa phải để kiểm tra chất lượng và khả năng đáp ứng thực tế.',
          'Nếu sản phẩm đáp ứng yêu cầu, hai bên sẽ trao đổi chính sách giá và sản lượng cho những đơn hàng tiếp theo.',
          'Anh/chị thấy phương án này có phù hợp không ạ?',
        ],
      },
      {
        title: '3. Chốt bằng lựa chọn (thay vì hỏi "có mua không?")',
        script: [
          'Dạ, với nhu cầu của bên mình, em đang có thể đề xuất hai phương án:',
          'Phương án 1: Đặt số lượng [A], phù hợp để sử dụng trước mắt.',
          'Phương án 2: Đặt số lượng [B], có mức giá tốt hơn theo chính sách sản lượng.',
          'Anh/chị thấy phương án nào phù hợp hơn để em lên đơn ạ?',
        ],
      },
      {
        title: '4. Xác nhận thông tin đơn hàng',
        lines: [
          'Tên sản phẩm và mã hàng',
          'Quy cách, kích thước, trọng lượng hoặc thông số kỹ thuật',
          'Số lượng',
          'Đơn giá và tổng giá trị',
          'VAT và các chi phí liên quan',
          'Địa chỉ giao hàng',
          'Người nhận hàng và số điện thoại',
          'Thời gian giao hàng',
          'Phương thức thanh toán',
        ],
        script: [
          'Dạ, em xin phép xác nhận lại đơn hàng của anh/chị:',
          'Sản phẩm: [Tên sản phẩm] – Quy cách: [Thông số] – Số lượng: [Số lượng] – Đơn giá: [Đơn giá] – Tổng tiền: [Giá trị] – Địa chỉ giao hàng: [Địa chỉ] – Thời gian giao dự kiến: [Thời gian]',
          'Anh/chị kiểm tra và xác nhận giúp em các thông tin trên đã chính xác chưa ạ?',
        ],
      },
    ],
  },
  {
    id: 's8',
    title: 'Chăm sóc sau cuộc gọi',
    goal: 'Không phải khách nào cũng mua ngay ở cuộc gọi đầu',
    blocks: [
      {
        title: 'Phân loại khách hàng',
        table: [
          ['Nhóm', 'Đặc điểm', 'Hành động'],
          ['A', 'Có nhu cầu, muốn mua ngay', 'Chốt đơn trong ngày'],
          ['B', 'Có nhu cầu, đang so sánh giá', 'Gọi lại sau 1–2 ngày'],
          ['C', 'Có nhu cầu nhưng chưa đến kỳ nhập', 'Chăm sóc theo lịch nhập'],
          ['D', 'Chưa có nhu cầu', 'Chăm sóc định kỳ phù hợp'],
          ['E', 'Không quan tâm', 'Ngừng tiếp thị nếu khách từ chối'],
        ],
      },
      {
        title: 'Gọi lại sau khi gửi báo giá',
        script: [
          'Em chào anh/chị [Tên khách hàng], em là [Tên nhân viên] bên Công ty [Tên công ty].',
          'Hôm trước em có gửi anh/chị báo giá sản phẩm [Tên sản phẩm].',
          'Em gọi lại để hỏi xem anh/chị đã có thời gian tham khảo chưa ạ?',
          'Không biết mức giá và quy cách bên em đề xuất đã phù hợp với nhu cầu của mình chưa, hay anh/chị cần em điều chỉnh phương án nào thêm không ạ?',
          'Nếu mọi thông tin đã phù hợp, em xin phép hỗ trợ anh/chị triển khai đơn hàng đầu tiên ạ.',
        ],
      },
    ],
  },
];

function CopyButton({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="tls-copy"
      onClick={() => {
        void navigator.clipboard?.writeText(text);
        setDone(true);
        setTimeout(() => setDone(false), 1500);
      }}
    >
      {done ? <Check size={13} /> : <Clipboard size={13} />}
      {done ? 'Đã chép' : 'Chép'}
    </button>
  );
}

function BlockView({ block }: { block: Block }) {
  return (
    <section className="tls-block">
      {block.title ? <h4>{block.title}</h4> : null}
      {block.table ? (
        <table>
          <thead>
            <tr>{block.table[0].map((c) => <th key={c}>{c}</th>)}</tr>
          </thead>
          <tbody>
            {block.table.slice(1).map((row) => (
              <tr key={row[0]}>{row.map((c, i) => <td key={i}>{c}</td>)}</tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {block.lines ? (
        <ul>{block.lines.map((l) => <li key={l}>{l}</li>)}</ul>
      ) : null}
      {block.script ? (
        <div className="tls-script">
          <CopyButton text={block.script.join('\n')} />
          {block.script.map((l) => <p key={l}>{l}</p>)}
        </div>
      ) : null}
      {block.note ? <div className="tls-note">Lưu ý: {block.note}</div> : null}
    </section>
  );
}

type Variant = { id: string; name: string; product: string; industry: string };
type ExtraSubtab = { id: string; title: string; script: string[] };

const BASE: Variant = { id: 'base', name: 'Kịch bản chuẩn', product: '', industry: '' };
const STORE_KEY = 'telesales-script-variants';
const EXTRA_KEY = 'telesales-script-extra-steps';
const SUBTAB_KEY = 'telesales-script-extra-subtabs';

type FillContext = {
  variant: Variant;
  lead?: Lead | null;
  staffName?: string;
};

function fill(text: string, ctx: FillContext) {
  let t = text;
  const product = ctx.variant.product || ctx.lead?.product_or_service || '';
  const industry = ctx.variant.industry || '';
  const customerName = ctx.lead?.name && ctx.lead.name !== 'Ẩn danh' ? ctx.lead.name : '';
  const address = ctx.lead?.location || '';
  const staff = ctx.staffName?.trim() || '';
  if (product) t = t.replace(/\[Tên sản phẩm\]/g, product);
  if (industry) t = t.replace(/\[Ngành nghề khách hàng\]/g, industry);
  if (customerName) t = t.replace(/\[Tên khách hàng\]/g, customerName);
  if (staff) t = t.replace(/\[Tên nhân viên\]/g, staff);
  if (address) t = t.replace(/\[Địa chỉ\]/g, address);
  return t;
}

function applyVariant(steps: Step[], ctx: FillContext): Step[] {
  if (!ctx.variant.product && !ctx.variant.industry && !ctx.lead && !ctx.staffName) return steps;
  return steps.map((s) => ({
    ...s,
    blocks: s.blocks.map((b) => ({
      ...b,
      title: b.title ? fill(b.title, ctx) : b.title,
      lines: b.lines?.map((l) => fill(l, ctx)),
      script: b.script?.map((l) => fill(l, ctx)),
    })),
  }));
}

function isTabbed(stepId: string, index: number, block?: Block) {
  return stepId === 's6' || (stepId === 's2' && index > 0) || ((stepId === 's3' || stepId === 's7') && Boolean(block?.title));
}

type TelesalesScriptPanelProps = {
  leads?: Record<string, Lead[]>;
  staffName?: string;
  onReloadLeads?: () => Promise<void>;
};

export function TelesalesScriptPanel({ leads, staffName = '', onReloadLeads }: TelesalesScriptPanelProps = {}) {
  const [variants, setVariants] = useState<Variant[]>([BASE]);
  const [tab, setTab] = useState('base');
  const [active, setActive] = useState(0);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const [sub, setSub] = useState<Record<string, number>>({});
  const [adding, setAdding] = useState(false);
  const [extras, setExtras] = useState<Record<string, Step[]>>({});
  const [addingStep, setAddingStep] = useState(false);
  const [stepForm, setStepForm] = useState({ title: '', goal: '', content: '' });
  const [form, setForm] = useState({ name: '', product: '', industry: '' });
  const [extraSubtabs, setExtraSubtabs] = useState<Record<string, ExtraSubtab[]>>({});
  const [addingSubtab, setAddingSubtab] = useState(false);
  const [subtabForm, setSubtabForm] = useState({ title: '', content: '' });
  const [localLeads, setLocalLeads] = useState<Record<string, Lead[]>>({});
  const [leadPickerOpen, setLeadPickerOpen] = useState(false);
  const [leadPickerBusy, setLeadPickerBusy] = useState(false);
  const [leadSearch, setLeadSearch] = useState('');
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);

  const leadPool = useMemo<Lead[]>(() => {
    const sourceMap = leads && Object.keys(leads).length ? leads : localLeads;
    const all = Object.entries(sourceMap).flatMap(([postId, items]) =>
      (items || []).map((item) => ({ ...item, post_id: item.post_id || postId })),
    );
    const processed = all.filter((item) => isProcessedLead(item) || item.source === 'group_scan');
    const list = processed.length ? processed : all;
    return list.sort((a, b) => {
      const at = new Date(a.processed_at || a.created_at || 0).getTime();
      const bt = new Date(b.processed_at || b.created_at || 0).getTime();
      return bt - at;
    });
  }, [leads, localLeads]);

  const allLeadOptions = useMemo<Lead[]>(() => {
    const sourceMap = leads && Object.keys(leads).length ? leads : localLeads;
    const seen = new Set<string>();
    const out: Lead[] = [];
    for (const [postId, items] of Object.entries(sourceMap)) {
      for (const item of items || []) {
        const l = { ...item, post_id: item.post_id || postId };
        const id = l.lead_key || `${l.name || ""}|${l.phone || ""}|${l.comment_id || ""}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(l);
      }
    }
    return out;
  }, [leads, localLeads]);

  const filteredLeadPool = useMemo(() => {
    const q = leadSearch.trim().toLowerCase();
    if (!q) return leadPool;
    return leadPool.filter((item) =>
      [item.name, item.phone, ...(item.phones || []), item.need, item.location, item.crm_status]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q),
    );
  }, [leadPool, leadSearch]);

  async function refreshLeadPool() {
    setLeadPickerBusy(true);
    try {
      if (onReloadLeads) {
        await onReloadLeads();
      } else {
        const res = await api('/api/ai/leads');
        if (res.ok) setLocalLeads(await res.json());
      }
    } catch {
      /* ignore */
    } finally {
      setLeadPickerBusy(false);
    }
  }

  function openLeadPicker() {
    setLeadPickerOpen(true);
    if (!leadPool.length) void refreshLeadPool();
  }

  useEffect(() => {
    if (!leads || !Object.keys(leads).length) void refreshLeadPool();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || '[]') as Variant[];
      if (Array.isArray(saved) && saved.length) setVariants([BASE, ...saved]);
    } catch {}
    try {
      const ex = JSON.parse(localStorage.getItem(EXTRA_KEY) || '{}');
      if (ex && typeof ex === 'object') setExtras(ex);
    } catch {}
    try {
      const st = JSON.parse(localStorage.getItem(SUBTAB_KEY) || '{}');
      if (st && typeof st === 'object') setExtraSubtabs(st);
    } catch {}
  }, []);

  function persistSubtabs(next: Record<string, ExtraSubtab[]>) {
    setExtraSubtabs(next);
    localStorage.setItem(SUBTAB_KEY, JSON.stringify(next));
  }

  function addSubtab() {
    const title = subtabForm.title.trim();
    if (!title) return;
    const lines = subtabForm.content.split('\n').map((l) => l.trim()).filter(Boolean);
    const stepKey = key(step.id);
    const currentList = extraSubtabs[stepKey] || [];
    const nextItem: ExtraSubtab = {
      id: `st_${Date.now()}`,
      title,
      script: lines.length ? lines : ['(Chưa nhập nội dung lời thoại)'],
    };
    const nextMap = { ...extraSubtabs, [stepKey]: [...currentList, nextItem] };
    persistSubtabs(nextMap);
    setSub((m) => ({ ...m, [stepKey]: baseTabbed.length + currentList.length }));
    setAddingSubtab(false);
    setSubtabForm({ title: '', content: '' });
  }

  function removeSubtab(subtabId: string) {
    const stepKey = key(step.id);
    const nextList = (extraSubtabs[stepKey] || []).filter((item) => item.id !== subtabId);
    persistSubtabs({ ...extraSubtabs, [stepKey]: nextList });
    setSub((m) => ({ ...m, [stepKey]: 0 }));
  }

  function persistExtras(next: Record<string, Step[]>) {
    setExtras(next);
    localStorage.setItem(EXTRA_KEY, JSON.stringify(next));
  }

  function addStep() {
    const title = stepForm.title.trim();
    if (!title) return;
    const lines = stepForm.content.split('\n').map((l) => l.trim()).filter(Boolean);
    const st: Step = {
      id: `x${Date.now()}`,
      title,
      goal: stepForm.goal.trim() || 'Bước bổ sung',
      blocks: lines.length ? [{ script: lines }] : [],
    };
    persistExtras({ ...extras, [variant.id]: [...(extras[variant.id] || []), st] });
    setActive(steps.length);
    setAddingStep(false);
    setStepForm({ title: '', goal: '', content: '' });
  }

  function removeStep(id: string) {
    persistExtras({ ...extras, [variant.id]: (extras[variant.id] || []).filter((x) => x.id !== id) });
    setActive(0);
  }

  function persist(next: Variant[]) {
    setVariants(next);
    localStorage.setItem(STORE_KEY, JSON.stringify(next.filter((v) => v.id !== 'base')));
  }

  function addVariant() {
    const product = form.product.trim();
    const name = form.name.trim() || (product ? `Kịch bản ${product}` : '');
    if (!name) return;
    const v: Variant = { id: `v${Date.now()}`, name, product, industry: form.industry.trim() };
    persist([...variants, v]);
    setTab(v.id);
    setActive(0);
    setAdding(false);
    setForm({ name: '', product: '', industry: '' });
  }

  function removeVariant(id: string) {
    persist(variants.filter((v) => v.id !== id));
    if (tab === id) { setTab('base'); setActive(0); }
  }

  const variant = variants.find((v) => v.id === tab) || BASE;
  const fillCtx = useMemo<FillContext>(
    () => ({ variant, lead: selectedLead, staffName }),
    [variant, selectedLead, staffName],
  );
  const steps = useMemo(
    () => [...applyVariant(STEPS, fillCtx), ...(extras[variant.id] || [])],
    [fillCtx, variant.id, extras],
  );
  const step = steps[active];
  const key = (sid: string) => `${variant.id}:${sid}`;
  const baseTabbed = step.blocks.filter((b, i) => isTabbed(step.id, i, b));
  const nonTabbedBlocks = step.blocks.filter((b, i) => !isTabbed(step.id, i, b));
  const leadingBlocks = nonTabbedBlocks.filter((b) => !(b.note && !b.title && !b.lines && !b.script && !b.table));
  const trailingNotes = nonTabbedBlocks.filter((b) => Boolean(b.note && !b.title && !b.lines && !b.script && !b.table));
  const customTabbed = (extraSubtabs[key(step.id)] || []).map((item) => ({
    customId: item.id,
    title: fill(item.title, fillCtx),
    script: item.script.map((line) => fill(line, fillCtx)),
  }));
  const tabbed: (Block & { customId?: string })[] = [...baseTabbed, ...customTabbed];
  const subActive = Math.min(sub[key(step.id)] ?? 0, Math.max(tabbed.length - 1, 0));

  return (
    <div className="tls">
      <header className="tls-head">
        <h2><PhoneCall size={20} /> Kịch bản telesales</h2>
        <p>Công ty CP VLCN Việt Nhật · {steps.length} bước từ chuẩn bị đến chăm sóc sau cuộc gọi</p>
      </header>
      <div className="tls-tabs">
        {variants.map((v) => (
          <div key={v.id} className={`tls-tab${v.id === tab ? ' active' : ''}`}>
            <button type="button" onClick={() => { setTab(v.id); setActive(0); }}>{v.name}</button>
            {v.id !== 'base' ? (
              <button type="button" className="tls-tab-x" title="Xóa kịch bản" onClick={() => removeVariant(v.id)}>
                <X size={12} />
              </button>
            ) : null}
          </div>
        ))}
        <button type="button" className="tls-tab add" onClick={() => setAdding((a) => !a)}>
          <Plus size={14} /> Kịch bản mới
        </button>
      </div>
      {adding ? (
        <div className="tls-form">
          <input placeholder="Tên tab (vd: Xốp hơi)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <input placeholder="Sản phẩm (thay [Tên sản phẩm])" value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value })} />
          <input placeholder="Ngành khách hàng (thay [Ngành nghề khách hàng])" value={form.industry} onChange={(e) => setForm({ ...form, industry: e.target.value })} />
          <button type="button" className="primary" onClick={addVariant}>Tạo kịch bản</button>
        </div>
      ) : null}
      <TelesalesCustomers
        lead={selectedLead}
        leadOptions={allLeadOptions}
        steps={steps}
        activeIndex={active}
        onGoto={setActive}
        onSelectLead={setSelectedLead}
      />
      <div className="tls-body">
        <nav className="tls-steps">
          {steps.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={`tls-step${i === active ? ' active' : ''}${done[key(s.id)] ? ' done' : ''}`}
              onClick={() => setActive(i)}
            >
              <span className="tls-num">{done[key(s.id)] ? <Check size={14} /> : i + 1}</span>
              <span>{s.title}</span>
            </button>
          ))}
          <button type="button" className="tls-step add" onClick={() => setAddingStep((a) => !a)}>
            <span className="tls-num"><Plus size={14} /></span>
            <span>Thêm bước</span>
          </button>
          <button
            type="button"
            className={`tls-step lead-apply${selectedLead ? ' selected' : ''}`}
            onClick={openLeadPicker}
          >
            <span className="tls-num"><UserCheck size={14} /></span>
            <span className="tls-lead-btn-text">
              {selectedLead
                ? `Khách: ${selectedLead.name || 'Ẩn danh'}`
                : 'Khách hàng áp dụng'}
            </span>
          </button>
          {selectedLead ? (
            <div className="tls-applied-lead-card">
              <div className="tls-applied-lead-head">
                <b>{selectedLead.name || 'Ẩn danh'}</b>
                <button
                  type="button"
                  className="tls-applied-lead-clear"
                  title="Bỏ áp dụng khách hàng"
                  onClick={() => setSelectedLead(null)}
                >
                  <X size={13} />
                </button>
              </div>
              {selectedLead.phone ? <div className="tls-applied-lead-phone">📞 {selectedLead.phone}</div> : null}
              {selectedLead.location ? <div className="tls-applied-lead-meta">📍 {selectedLead.location}</div> : null}
              {selectedLead.need ? <div className="tls-applied-lead-need">{selectedLead.need}</div> : null}
            </div>
          ) : null}
          {addingStep ? (
            <div className="tls-form col">
              <input placeholder="Tên bước" value={stepForm.title} onChange={(e) => setStepForm({ ...stepForm, title: e.target.value })} />
              <input placeholder="Mục tiêu" value={stepForm.goal} onChange={(e) => setStepForm({ ...stepForm, goal: e.target.value })} />
              <textarea rows={5} placeholder="Lời thoại / nội dung (mỗi dòng một câu)" value={stepForm.content} onChange={(e) => setStepForm({ ...stepForm, content: e.target.value })} />
              <button type="button" className="primary" onClick={addStep}>Lưu bước</button>
            </div>
          ) : null}
        </nav>
        <main className="tls-main">
          <div className="tls-title">
            <div>
              <span className="tls-kicker">Bước {active + 1}/{steps.length}</span>
              <h3>{step.title}</h3>
              <p><b>Mục tiêu:</b> {step.goal}</p>
            </div>
            <div className="tls-title-actions">
              {step.id.startsWith('x') ? (
                <button type="button" className="tls-del" onClick={() => removeStep(step.id)}>
                  <Trash2 size={13} /> Xóa bước
                </button>
              ) : null}
            <label className="tls-check">
              <input
                type="checkbox"
                checked={!!done[key(step.id)]}
                onChange={(e) => setDone((d) => ({ ...d, [key(step.id)]: e.target.checked }))}
              />
              Đã hoàn thành
            </label>
            </div>
          </div>
          {leadingBlocks.map((b, i) => (
            <BlockView key={`lead-${i}`} block={b} />
          ))}
          {tabbed.length || addingSubtab ? (
            <div className="tls-sub">
              <div className="tls-subtabs" role="tablist">
                {tabbed.map((b, i) => (
                  <div key={b.customId || b.title || i} className={`tls-subtab-item${i === subActive ? ' active' : ''}`}>
                    <button
                      type="button"
                      role="tab"
                      className={i === subActive ? 'active' : ''}
                      onClick={() => setSub((m) => ({ ...m, [key(step.id)]: i }))}
                    >
                      {b.title}
                    </button>
                    {b.customId ? (
                      <button
                        type="button"
                        className="tls-subtab-x"
                        title="Xóa tab này"
                        aria-label={`Xóa tab ${b.title}`}
                        onClick={() => removeSubtab(b.customId!)}
                      >
                        <X size={12} />
                      </button>
                    ) : null}
                  </div>
                ))}
                <button
                  type="button"
                  className="tls-subtab-add"
                  title="Thêm tab mới"
                  aria-label="Thêm tab mới"
                  onClick={() => setAddingSubtab((v) => !v)}
                >
                  <Plus size={15} />
                </button>
              </div>
              {addingSubtab ? (
                <div className="tls-form col tls-subtab-form">
                  <input
                    placeholder="Tên tab (vd: Nếu khách chê giá cao)"
                    value={subtabForm.title}
                    onChange={(e) => setSubtabForm({ ...subtabForm, title: e.target.value })}
                  />
                  <textarea
                    rows={4}
                    placeholder="Nội dung lời thoại (mỗi dòng một câu)"
                    value={subtabForm.content}
                    onChange={(e) => setSubtabForm({ ...subtabForm, content: e.target.value })}
                  />
                  <div className="tls-subtab-form-actions">
                    <button type="button" className="primary" disabled={!subtabForm.title.trim()} onClick={addSubtab}>
                      Lưu tab
                    </button>
                    <button
                      type="button"
                      className="tls-subtab-cancel"
                      onClick={() => {
                        setAddingSubtab(false);
                        setSubtabForm({ title: '', content: '' });
                      }}
                    >
                      Huỷ
                    </button>
                  </div>
                </div>
              ) : null}
              {tabbed[subActive] ? <BlockView block={{ ...tabbed[subActive], title: undefined }} /> : null}
            </div>
          ) : (
            <div className="tls-sub-empty-add">
              <button
                type="button"
                className="tls-subtab-add-wide"
                onClick={() => setAddingSubtab(true)}
              >
                <Plus size={14} /> Thêm tab tình huống
              </button>
            </div>
          )}
          {trailingNotes.map((b, i) => (
            <BlockView key={`note-${i}`} block={b} />
          ))}
          <div className="tls-nav">
            <button type="button" disabled={active === 0} onClick={() => setActive(active - 1)}>← Bước trước</button>
            <button
              type="button"
              className="primary"
              disabled={active === steps.length - 1}
              onClick={() => setActive(active + 1)}
            >
              Bước tiếp →
            </button>
          </div>
        </main>
      </div>
      {leadPickerOpen ? (
        <div
          className="modal-overlay open"
          onClick={(e) => e.target === e.currentTarget && setLeadPickerOpen(false)}
          role="presentation"
        >
          <div className="modal modal-wide tls-lead-modal">
            <div className="modal-hd">
              <span>👤 Chọn khách hàng áp dụng từ kho Lead</span>
              <span className="modal-close" onClick={() => setLeadPickerOpen(false)} role="presentation">✕</span>
            </div>
            <div className="tls-lead-search-row">
              <div className="tls-lead-search-wrap">
                <Search size={15} />
                <input
                  type="text"
                  placeholder="Tìm theo tên khách, SĐT, nhu cầu, khu vực..."
                  value={leadSearch}
                  onChange={(e) => setLeadSearch(e.target.value)}
                />
              </div>
              <button
                type="button"
                className="tls-lead-refresh-btn"
                disabled={leadPickerBusy}
                onClick={() => void refreshLeadPool()}
              >
                <RefreshCw size={14} className={leadPickerBusy ? 'animate-spin' : ''} />
                <span>{leadPickerBusy ? 'Đang tải...' : 'Tải lại'}</span>
              </button>
            </div>
            <div className="tls-lead-list">
              {filteredLeadPool.length ? filteredLeadPool.map((item, idx) => {
                const isSelected = Boolean(
                  selectedLead &&
                  ((item.lead_key && item.lead_key === selectedLead.lead_key) ||
                    (item.name === selectedLead.name && item.phone === selectedLead.phone && item.need === selectedLead.need)),
                );
                return (
                  <button
                    key={item.lead_key || `${item.post_id || 'lead'}-${idx}`}
                    type="button"
                    className={`tls-lead-option${isSelected ? ' active' : ''}`}
                    onClick={() => {
                      setSelectedLead(item);
                      setLeadPickerOpen(false);
                    }}
                  >
                    <div className="tls-lead-option-top">
                      <b>{item.name || 'Ẩn danh'}</b>
                      <div className="tls-lead-option-badges">
                        {item.phone ? <span className="tls-lead-phone-pill">{item.phone}</span> : null}
                        {item.crm_status ? <span className="tls-lead-status-pill">{item.crm_status}</span> : null}
                      </div>
                    </div>
                    {item.location ? <div className="tls-lead-option-loc">📍 {item.location}</div> : null}
                    <div className="tls-lead-option-need">{item.need || item.comment_text || '—'}</div>
                  </button>
                );
              }) : (
                <div className="tls-lead-empty">
                  {leadPickerBusy ? 'Đang tải danh sách từ kho Lead…' : 'Chưa tìm thấy khách hàng phù hợp trong kho Lead.'}
                </div>
              )}
            </div>
            <div className="modal-actions">
              {selectedLead ? (
                <button
                  type="button"
                  className="btn-cancel"
                  onClick={() => {
                    setSelectedLead(null);
                    setLeadPickerOpen(false);
                  }}
                >
                  Bỏ áp dụng
                </button>
              ) : null}
              <button type="button" className="btn-cancel" onClick={() => setLeadPickerOpen(false)}>Đóng</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
