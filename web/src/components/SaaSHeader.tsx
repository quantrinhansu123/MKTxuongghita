'use client';

import { useEffect, useState } from 'react';
import { Bell, Download, LogOut, Menu as MenuIcon, Search } from 'lucide-react';
import type { ViewKey } from '@/lib/app-routes';
import { SAAS_NAV_LABELS } from '@/lib/saas-nav';
import { APP_BRAND } from '@/lib/app-brand';

type SaaSHeaderProps = {
  activeView: ViewKey;
  staffName?: string;
  staffImage?: string;
  role?: string;
  onLogout: () => void;
  onToggleSidebar: () => void;
};

export function SaaSHeader({
  activeView,
  staffName,
  staffImage,
  role = 'Quản trị viên',
  onLogout,
  onToggleSidebar,
}: SaaSHeaderProps) {
  const currentLabel = SAAS_NAV_LABELS[activeView] || 'Tổng quan';
  const initial = staffName?.trim()?.charAt(0)?.toUpperCase() || 'A';
  const [currentDate, setCurrentDate] = useState('');

  useEffect(() => {
    setCurrentDate(
      new Intl.DateTimeFormat('vi-VN', {
        weekday: 'short',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      }).format(new Date()),
    );
  }, []);

  return (
    <header className="saas-header">
      <div className="saas-header-left">
        <button
          type="button"
          className="saas-menu-btn"
          onClick={onToggleSidebar}
          aria-label="Mở hoặc thu gọn thanh điều hướng"
          title="Thu gọn / Mở rộng menu"
        >
          <MenuIcon size={19} strokeWidth={2} aria-hidden="true" />
        </button>

        <div className="saas-breadcrumb">
          <span className="crumb-root">{APP_BRAND.name}</span>
          <span className="crumb-sep" aria-hidden="true">/</span>
          <b className="crumb-current">{currentLabel}</b>
        </div>
      </div>

      <div className="saas-header-right">
        <div className="saas-search" role="search">
          <Search size={16} strokeWidth={2} aria-hidden="true" />
          <input
            type="search"
            placeholder="Tìm kiếm lead, bài viết, kênh..."
            aria-label="Tìm kiếm nhanh"
          />
          <kbd aria-hidden="true">⌘K</kbd>
        </div>

        <div className="saas-status-pill" title="Hạ tầng Cloud & Facebook Worker hoạt động tốt">
          <span className="saas-pulse-dot" aria-hidden="true" />
          <span>Sẵn sàng</span>
        </div>

        <a
          href="/api/extension/download"
          download="seeding-fsolution-bridge.zip"
          className="saas-header-btn-extension"
          title="Tải tiện ích kết nối Chrome cho KDDT Việt Nhật"
        >
          <Download size={14} strokeWidth={2.2} aria-hidden="true" />
          <span>Tải Extension</span>
        </a>

        {currentDate && (
          <div className="saas-date-chip" aria-hidden="true">
            {currentDate}
          </div>
        )}

        <button type="button" className="saas-icon-btn" aria-label="Thông báo hệ thống" title="Thông báo mới">
          <Bell size={18} strokeWidth={1.9} aria-hidden="true" />
          <span className="saas-notification-badge" aria-hidden="true" />
        </button>

        <span className="saas-header-divider" aria-hidden="true" />

        <div className="saas-user-chip" title={`${staffName || 'Admin'} (${role})`}>
          <div className="saas-chip-avatar" aria-hidden="true">
            {staffImage ? <img src={staffImage} alt="" /> : initial}
          </div>
          <div className="saas-chip-meta">
            <b>{staffName || 'Admin'}</b>
            <span>{role}</span>
          </div>
        </div>

        <button
          type="button"
          className="saas-icon-btn danger"
          onClick={onLogout}
          aria-label="Đăng xuất"
          title="Đăng xuất khỏi tài khoản"
        >
          <LogOut size={18} strokeWidth={1.9} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
