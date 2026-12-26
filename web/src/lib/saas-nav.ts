import type { ViewKey } from '@/lib/app-routes';

/** Nhãn hiển thị chuyên nghiệp cho sidebar và breadcrumb của giao diện SaaS. */
export const SAAS_NAV_LABELS: Record<ViewKey, string> = {
  home: 'Tổng quan',
  report: 'Báo cáo hiệu suất',
  channels: 'Quản lý kênh',
  inbox: 'Hộp thư đa kênh',
  assistant: 'Trợ lý bán hàng',
  leads: 'Quản lý Lead',
  campaigns: 'Chiến dịch',
  manage: 'Giám sát & Quản lý',
  marketing: 'Soạn bài viết',
  scripts: 'Kịch bản AI',
  telesales: 'Kịch bản telesales',
  plan: 'Kế hoạch nội dung',
  approved: 'Kho bài đã duyệt',
  staff: 'Tài khoản nhân sự',
  history: 'Nhật ký thao tác',
};

export const SAAS_NAV_GROUPS: Array<{ label: string; keys: ViewKey[] }> = [
  { label: 'Tổng quan', keys: ['home', 'report'] },
  { label: 'Bán hàng & CSKH', keys: ['inbox', 'channels', 'leads', 'campaigns', 'telesales', 'manage'] },
  { label: 'Nội dung & AI', keys: ['assistant', 'marketing', 'scripts', 'plan', 'approved'] },
  { label: 'Hệ thống', keys: ['staff', 'history'] },
];
