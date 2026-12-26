import type { Metadata } from 'next';
import { Plus_Jakarta_Sans } from 'next/font/google';
import '@fortawesome/fontawesome-free/css/all.min.css';
import 'material-symbols/outlined.css';
import { APP_BRAND } from '@/lib/app-brand';
import './globals.css';
import '@/components/manage-dashboard.css';
import '@/components/standard-post-panel.css';
import '@/components/omni-inbox.css';
import '@/components/content-plan-panel.css';
import '@/components/script-writer-panel.css';
import '@/components/script-writer-panel-v3.css';
import '@/components/approved-scripts-panel.css';
import './himoto-theme.css';
import '@/components/facebook-group-search.css';
import '@/components/telesales-script-panel.css';
import '@/components/campaigns-panel.css';

export const metadata: Metadata = {
  title: APP_BRAND.name,
  description: APP_BRAND.metaDescription,
  icons: {
    icon: APP_BRAND.logo,
    shortcut: APP_BRAND.logo,
  },
};

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600', '700', '800'],
  display: 'swap',
  variable: '--font-sans',
});

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="vi">
      <body className={`${plusJakartaSans.className} ${plusJakartaSans.variable}`}>
        {children}
      </body>
    </html>
  );
}
