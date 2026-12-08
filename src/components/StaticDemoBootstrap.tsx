'use client';

import { installStaticDemoFetch } from '@/lib/static-demo-fetch';

if (typeof window !== 'undefined' && process.env.NEXT_PUBLIC_STATIC_DEMO === '1') {
  installStaticDemoFetch();
}

export function StaticDemoBootstrap() {
  return null;
}
