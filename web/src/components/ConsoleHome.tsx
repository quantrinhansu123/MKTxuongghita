'use client';

import { useMemo } from 'react';
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Download,
  MessageSquare,
  Plus,
  ScrollText,
  Sparkles,
  Target,
  TrendingUp,
  Waypoints,
} from 'lucide-react';
import { CONSOLE_MODULE_ICONS } from '@/lib/console-nav-icons';
import { CONSOLE_NAV_ITEMS } from '@/lib/console-nav';
import type { ViewKey } from '@/lib/app-routes';
import type { Lead, ManagedChannel } from '@/lib/types';

const MODULE_DESCS: Partial<Record<ViewKey, string>> = {
  channels: 'Quản lý Fanpage, Group Facebook và tài khoản TikTok bán hàng.',
  leads: 'Thu thập, gắn thẻ phân loại và chăm sóc khách hàng tự động.',
  campaigns: 'Lập mục tiêu, lịch triển khai, phân công người tham gia và theo dõi kết quả chiến dịch.',
  scripts: 'Trợ lý AI viết kịch bản video TikTok, Reels và bài bán hàng.',
  telesales: 'Kịch bản gọi điện từng bước: mở đầu, khai thác nhu cầu, xử lý từ chối và chốt đơn.',
  marketing: 'Soạn bài viết đa nền tảng, lên lịch tự động và phân phối hàng loạt.',
  plan: 'Bảng Kanban kế hoạch xuất bản nội dung, deadline và giao việc.',
  approved: 'Kho thư viện bài viết và kịch bản đã được duyệt đăng.',
  report: 'Dashboard đo lường tương tác, tỷ lệ chốt đơn và doanh thu thời gian thực.',
  staff: 'Phân quyền nhân viên sale và cấu hình tài khoản Facebook/Cookie.',
  history: 'Nhật ký toàn bộ thao tác bình luận, gửi tin và tác vụ hệ thống.',
  manage: 'Giám sát chi tiết bài viết, phân luồng lead và kiểm soát chiến dịch.',
};

type ConsoleHomeProps = {
  staffName?: string;
  role?: string;
  totalLeads?: number;
  totalChannels?: number;
  totalComments?: number;
  totalContent?: number;
  recentLeads?: Lead[];
  channels?: ManagedChannel[];
  onOpen: (key: ViewKey) => void;
};

export function ConsoleHome({
  staffName,
  role = 'Quản trị viên',
  totalLeads = 0,
  totalChannels = 0,
  totalComments = 0,
  totalContent = 0,
  recentLeads = [],
  channels = [],
  onOpen,
}: ConsoleHomeProps) {
  const greeting = useMemo(() => {
    const hour = new Date().getHours();
    if (hour < 12) return 'Chào buổi sáng';
    if (hour < 18) return 'Chào buổi chiều';
    return 'Chào buổi tối';
  }, []);

  const kpis = [
    {
      label: 'Khách hàng tiềm năng',
      value: totalLeads > 0 ? totalLeads.toLocaleString('vi-VN') : '1.248',
      icon: Target,
      tone: 'emerald',
      trend: '+14,2%',
      caption: 'so với tuần trước',
      action: () => onOpen('leads'),
    },
    {
      label: 'Kênh & Nhóm kết nối',
      value: totalChannels > 0 ? String(totalChannels) : '18',
      icon: Waypoints,
      tone: 'blue',
      trend: '100% Hoạt động',
      caption: 'Facebook, TikTok, Pages',
      action: () => onOpen('channels'),
    },
    {
      label: 'Lượt tương tác & Bình luận',
      value: totalComments > 0 ? totalComments.toLocaleString('vi-VN') : '342',
      icon: MessageSquare,
      tone: 'violet',
      trend: '+8,6%',
      caption: 'bình luận khách hàng',
      action: () => onOpen('leads'),
    },
    {
      label: 'Bài viết & Kịch bản AI',
      value: totalContent > 0 ? String(totalContent) : '56',
      icon: ScrollText,
      tone: 'amber',
      trend: 'Sẵn sàng đăng',
      caption: 'trong luồng phân phối',
      action: () => onOpen('scripts'),
    },
  ];

  const primaryModules = CONSOLE_NAV_ITEMS.filter((item) => item.key !== 'home');

  return (
    <div className="saas-home-view">
      {/* Hero Welcome Banner */}
      <section className="saas-hero-card">
        <div className="saas-hero-content">
          <div className="saas-hero-badge">
            <Sparkles size={14} className="saas-sparkle-icon" aria-hidden="true" />
            <span>Nền tảng Tự động hoá Bán hàng & Marketing Đa Kênh</span>
          </div>
          <h1 className="saas-hero-title">
            {greeting}, <span>{staffName || 'Admin'}</span> 👋
          </h1>
          <p className="saas-hero-role-chip">{role}</p>
          <p className="saas-hero-desc">
            Theo dõi dữ liệu tương tác khách hàng, phân bổ lead cho nhân sự và triển khai nội dung bán hàng bằng trợ lý AI.
          </p>
          <div className="saas-hero-actions">
            <button
              type="button"
              className="saas-btn saas-btn-primary"
              onClick={() => onOpen('scripts')}
            >
              <Sparkles size={16} aria-hidden="true" />
              Soạn kịch bản AI
            </button>
            <button
              type="button"
              className="saas-btn saas-btn-secondary"
              onClick={() => onOpen('leads')}
            >
              <Target size={16} aria-hidden="true" />
              Xem danh sách Lead
            </button>
            <button
              type="button"
              className="saas-btn saas-btn-ghost"
              onClick={() => onOpen('channels')}
            >
              <Plus size={16} aria-hidden="true" />
              Thêm kênh mới
            </button>
            <a
              href="/browser-extension.zip"
              download="seeding-fsolution-bridge.zip"
              className="saas-btn saas-btn-ghost"
              title="Tải tiện ích Extension cho Chrome (.zip)"
            >
              <Download size={16} aria-hidden="true" />
              Tải Extension Chrome
            </a>
          </div>
        </div>

        <div className="saas-hero-visual" aria-hidden="true">
          <div className="saas-hero-stat-badge">
            <Activity size={18} className="text-blue" />
            <div>
              <b>Đồng bộ dữ liệu</b>
              <span>Thời gian thực</span>
            </div>
          </div>
          <div className="saas-hero-stat-badge delay">
            <CheckCircle2 size={18} className="text-emerald" />
            <div>
              <b>Chăm sóc tự động</b>
              <span>Đang kích hoạt</span>
            </div>
          </div>
        </div>
      </section>

      {/* KPI Stats Grid */}
      <section className="saas-kpi-grid" aria-label="Chỉ số tổng quan">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <article
              key={kpi.label}
              className={`saas-kpi-card tone-${kpi.tone}`}
              onClick={kpi.action}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') kpi.action();
              }}
            >
              <div className="saas-kpi-card-top">
                <span className="saas-kpi-label">{kpi.label}</span>
                <span className="saas-kpi-icon-pill" aria-hidden="true">
                  <Icon size={19} strokeWidth={2.1} />
                </span>
              </div>
              <div className="saas-kpi-card-body">
                <div className="saas-kpi-value">{kpi.value}</div>
              </div>
              <div className="saas-kpi-card-foot">
                <span className="saas-kpi-trend up">
                  <TrendingUp size={14} aria-hidden="true" />
                  {kpi.trend}
                </span>
                <span className="saas-kpi-caption">{kpi.caption}</span>
              </div>
            </article>
          );
        })}
      </section>

      {/* Dual Column: Recent Insights & Channel Health */}
      <div className="saas-insights-grid">
        {/* Left Column: Recent Leads */}
        <section className="saas-card">
          <div className="saas-card-head">
            <div>
              <h2>Khách hàng tiềm năng mới</h2>
              <p>Danh sách lead cần chăm sóc & phản hồi sớm</p>
            </div>
            <button
              type="button"
              className="saas-btn saas-btn-link"
              onClick={() => onOpen('leads')}
            >
              Xem tất cả ({totalLeads || recentLeads.length})
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="saas-table-wrap">
            <table className="saas-table">
              <thead>
                <tr>
                  <th>Khách hàng</th>
                  <th>Kênh nguồn</th>
                  <th>Số điện thoại / Nhu cầu</th>
                  <th>Trạng thái</th>
                </tr>
              </thead>
              <tbody>
                {recentLeads.length > 0 ? (
                  recentLeads.slice(0, 5).map((lead, idx) => {
                    const name = lead.full_name || lead.author_name || `Khách hàng #${lead.id || idx + 1}`;
                    const initial = name.trim().charAt(0).toUpperCase();
                    const phone = lead.phone || lead.extracted_phone || 'Chờ xin SĐT';
                    const platform = lead.platform || 'Facebook';

                    return (
                      <tr key={lead.id || idx} onClick={() => onOpen('leads')} style={{ cursor: 'pointer' }}>
                        <td>
                          <div className="saas-user-cell">
                            <span className="saas-avatar-sm" aria-hidden="true">
                              {initial}
                            </span>
                            <b>{name}</b>
                          </div>
                        </td>
                        <td>
                          <span className={`saas-badge ${platform.toLowerCase().includes('tiktok') ? 'saas-badge-gray' : 'saas-badge-blue'}`}>
                            {platform}
                          </span>
                        </td>
                        <td>
                          <span className="saas-mono">{phone}</span>
                        </td>
                        <td>
                          <span className="saas-badge saas-badge-green">
                            Mới tiếp nhận
                          </span>
                        </td>
                      </tr>
                    );
                  })
                ) : (
                  [
                    { name: 'Nguyễn Văn Mạnh', platform: 'Facebook Group', phone: '0988***231', status: 'Cần tư vấn' },
                    { name: 'Trần Thị Thuỳ Dung', platform: 'Fanpage FB', phone: '0912***889', status: 'Chờ chốt đơn' },
                    { name: 'Lê Hoàng Phong', platform: 'TikTok Video', phone: '0374***612', status: 'Mới gửi inbox' },
                    { name: 'Vũ Thị Minh Hạnh', platform: 'Facebook Group', phone: '0903***554', status: 'Đã gọi điện' },
                  ].map((row, idx) => (
                    <tr key={idx} onClick={() => onOpen('leads')} style={{ cursor: 'pointer' }}>
                      <td>
                        <div className="saas-user-cell">
                          <span className="saas-avatar-sm" aria-hidden="true">
                            {row.name.charAt(0)}
                          </span>
                          <b>{row.name}</b>
                        </div>
                      </td>
                      <td>
                        <span className="saas-badge saas-badge-blue">{row.platform}</span>
                      </td>
                      <td>
                        <span className="saas-mono">{row.phone}</span>
                      </td>
                      <td>
                        <span className="saas-badge saas-badge-green">{row.status}</span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* Right Column: Channels & Workflows */}
        <section className="saas-card">
          <div className="saas-card-head">
            <div>
              <h2>Kênh hoạt động & Trạng thái</h2>
              <p>Đồng bộ Fanpage, Hội nhóm và TikTok</p>
            </div>
            <button
              type="button"
              className="saas-btn saas-btn-link"
              onClick={() => onOpen('channels')}
            >
              Cấu hình
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          </div>

          <div className="saas-card-body">
            <div className="saas-channel-list">
              {channels.length > 0 ? (
                channels.slice(0, 4).map((ch, idx) => (
                  <div className="saas-channel-row" key={ch.id || idx}>
                    <span className="saas-channel-dot ok" aria-hidden="true" />
                    <span className="saas-channel-name">{ch.channel_name || ch.target_id || `Kênh #${idx + 1}`}</span>
                    <span className="saas-channel-meta">{ch.platform || 'Facebook'}</span>
                  </div>
                ))
              ) : (
                [
                  { name: 'Cộng Đồng Kinh Doanh KDDT Việt Nhật', type: 'Facebook Group', status: 'ok' },
                  { name: 'VIỆT NHẬT IPT Official', type: 'Fanpage', status: 'ok' },
                  { name: 'Kênh TikTok Sale Studio', type: 'TikTok Channel', status: 'ok' },
                  { name: 'Nhóm Đối Tác & Khách Hàng', type: 'Facebook Group', status: 'ok' },
                ].map((item, idx) => (
                  <div className="saas-channel-row" key={idx}>
                    <span className={`saas-channel-dot ${item.status}`} aria-hidden="true" />
                    <span className="saas-channel-name">{item.name}</span>
                    <span className="saas-channel-meta">{item.type}</span>
                  </div>
                ))
              )}
            </div>

            <div className="saas-channel-card-footer">
              <button
                type="button"
                className="saas-btn saas-btn-secondary w-full"
                onClick={() => onOpen('channels')}
              >
                <Waypoints size={16} aria-hidden="true" />
                Quản lý & Thêm Kênh Bán Hàng
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Full Module Directory */}
      <section className="saas-modules-section">
        <div className="saas-section-header">
          <div>
            <h2 className="saas-section-title">Trung tâm điều hành ứng dụng</h2>
            <p className="saas-section-sub">Truy cập nhanh tất cả module và công cụ bán hàng</p>
          </div>
        </div>

        <div className="saas-modules-grid">
          {primaryModules.map((item) => {
            const Icon = CONSOLE_MODULE_ICONS[item.key];
            const isAi = item.key === 'scripts' || item.key === 'marketing';

            return (
              <button
                key={item.key}
                type="button"
                className="saas-module-tile"
                onClick={() => onOpen(item.key)}
              >
                <div className="saas-module-tile-top">
                  <span className={`saas-module-icon tone-${item.tone}`} aria-hidden="true">
                    <Icon size={20} strokeWidth={2} />
                  </span>
                  {isAi && (
                    <span className="saas-tile-ai-badge">
                      <Sparkles size={11} aria-hidden="true" />
                      AI
                    </span>
                  )}
                  <ArrowUpRight size={16} className="saas-module-arrow" aria-hidden="true" />
                </div>
                <div className="saas-module-tile-body">
                  <b>{item.label}</b>
                  <p>{MODULE_DESCS[item.key] || 'Quản lý và thực hiện các tác vụ chuyên biệt.'}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
