export type AppEdition = 'seeding' | 'sale';

const edition: AppEdition =
  process.env.NEXT_PUBLIC_APP_EDITION?.trim().toLowerCase() === 'sale'
    ? 'sale'
    : 'seeding';

const brands = {
  seeding: {
    edition: 'seeding' as const,
    name: 'KDDT Việt Nhật',
    logo: '/vietnhat-logo.png',
    railPrimary: 'KDDT Việt Nhật',
    railSecondary: 'VIỆT NHẬT IPT',
    authTitle: 'Phần mềm KDDT Việt Nhật — Quản lý bình luận và chăm sóc khách hàng đa kênh',
    authDescription:
      'Theo dõi bài viết, lọc comment Facebook/TikTok, tổng hợp khách hàng và hỗ trợ AI trong một màn hình vận hành.',
    homeDescription: 'Chọn module để vận hành phần mềm KDDT Việt Nhật.',
    metaDescription: 'Phần mềm KDDT Việt Nhật — Theo dõi bài viết, lọc bình luận và quản lý kinh doanh đa kênh',
  },
  sale: {
    edition: 'sale' as const,
    name: 'KDDT Việt Nhật',
    logo: '/vietnhat-logo.png',
    railPrimary: 'KDDT Việt Nhật',
    railSecondary: 'VIỆT NHẬT IPT',
    authTitle: 'Phần mềm KDDT Việt Nhật — Quản lý khách hàng và vận hành Sale đa kênh',
    authDescription:
      'Theo dõi khách hàng, xử lý bình luận Facebook/TikTok, lưu lịch sử tư vấn và quản lý hiệu suất Sale trong một màn hình.',
    homeDescription: 'Chọn module để vận hành phần mềm KDDT Việt Nhật.',
    metaDescription: 'Phần mềm KDDT Việt Nhật — Quản lý khách hàng và vận hành kinh doanh điện tử đa kênh',
  },
};

export const APP_BRAND = brands[edition];
