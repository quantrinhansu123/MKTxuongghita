'use client';

import { ChevronLeft, ChevronRight, LogOut } from 'lucide-react';
import type { ViewKey } from '@/lib/app-routes';
import { CONSOLE_MODULE_ICONS } from '@/lib/console-nav-icons';
import { SAAS_NAV_GROUPS, SAAS_NAV_LABELS } from '@/lib/saas-nav';
import { APP_BRAND } from '@/lib/app-brand';

type SaaSSidebarProps = {
  activeView: ViewKey;
  onNavigate: (view: ViewKey) => void;
  staffName?: string;
  role?: string;
  onLogout: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
};

export function SaaSSidebar({
  activeView,
  onNavigate,
  staffName,
  role = 'Quản trị viên',
  onLogout,
  collapsed = false,
  onToggleCollapse,
  mobileOpen = false,
  onCloseMobile,
}: SaaSSidebarProps) {
  const initial = (staffName?.trim()?.charAt(0) || 'A').toUpperCase();

  return (
    <>
      <aside
        className={`saas-sidebar ${collapsed ? 'collapsed' : ''} ${mobileOpen ? 'open' : ''}`}
        aria-label="Điều hướng chính"
      >
        <div className="saas-sidebar-brand">
          <button
            type="button"
            className="saas-brand-home"
            onClick={() => { onNavigate('home'); onCloseMobile?.(); }}
            aria-label={`${APP_BRAND.name} — Tổng quan`}
          >
            <span className="saas-logo">
              <img src={APP_BRAND.logo} alt={APP_BRAND.name} />
            </span>
            <span className="saas-brand-text">
              <b>{APP_BRAND.name}</b>
              <span>{APP_BRAND.railSecondary}</span>
            </span>
          </button>
          {onToggleCollapse && (
            <button
              type="button"
              className="saas-sidebar-toggle-btn"
              onClick={onToggleCollapse}
              title={collapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'}
              aria-label={collapsed ? 'Mở rộng thanh menu' : 'Thu gọn thanh menu'}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
            </button>
          )}
        </div>

        <nav className="saas-nav-scroll">
          {SAAS_NAV_GROUPS.map((group) => (
            <div className="saas-nav-group" key={group.label}>
              <div className="saas-nav-label">{group.label}</div>
              {group.keys.map((key) => {
                const Icon = CONSOLE_MODULE_ICONS[key];
                const active = activeView === key;
                const label = SAAS_NAV_LABELS[key];

                return (
                  <button
                    key={key}
                    type="button"
                    className={`saas-nav-item ${active ? 'active' : ''}`}
                    onClick={() => {
                      onNavigate(key);
                      onCloseMobile?.();
                    }}
                    aria-current={active ? 'page' : undefined}
                    title={collapsed ? label : undefined}
                  >
                    <span className="saas-nav-icon-wrap">
                      <Icon size={18} strokeWidth={2} aria-hidden="true" />
                    </span>
                    <span className="saas-nav-title">{label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="saas-sidebar-user">
          <div className="saas-user-card">
            <div className="saas-avatar" aria-hidden="true">
              {initial}
            </div>
            <div className="saas-user-info">
              <div className="saas-user-name" title={staffName || 'Admin'}>
                {staffName || 'Admin'}
              </div>
              <div className="saas-user-role">{role}</div>
            </div>
            <button
              type="button"
              className="saas-logout-btn"
              onClick={onLogout}
              aria-label="Đăng xuất"
              title="Đăng xuất khỏi hệ thống"
            >
              <LogOut size={16} strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
        </div>
      </aside>

      {mobileOpen && (
        <div className="saas-overlay" onClick={onCloseMobile} aria-hidden="true" />
      )}
    </>
  );
}
