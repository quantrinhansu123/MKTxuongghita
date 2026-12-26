'use client';

import nextDynamic from 'next/dynamic';
import { SaasLoading } from '@/components/SaasLoading';

const MonitorPage = nextDynamic(
  () => import('@/components/MonitorPage').then((mod) => mod.MonitorPage),
  {
    loading: () => <SaasLoading />,
  },
);

export function MonitorPageLoader() {
  return <MonitorPage />;
}
