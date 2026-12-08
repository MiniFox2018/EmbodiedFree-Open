import type { Metadata } from 'next';
import localFont from 'next/font/local';
import { StaticDemoBootstrap } from '@/components/StaticDemoBootstrap';
import './globals.css';

const inter = localFont({
  src: './fonts/inter.woff2',
  weight: '100 900',
  variable: '--font-inter',
  display: 'swap',
  preload: false,
});

const spaceGrotesk = localFont({
  src: './fonts/space-grotesk.woff2',
  weight: '500 700',
  variable: '--font-space-grotesk',
  display: 'swap',
});

const righteous = localFont({
  src: './fonts/righteous.ttf',
  weight: '400',
  variable: '--font-righteous',
  display: 'swap',
});

const jetbrainsMono = localFont({
  src: './fonts/jetbrains-mono.woff2',
  weight: '100 800',
  variable: '--font-jetbrains-mono',
  display: 'swap',
  adjustFontFallback: false,
});

const SITE_BASE_URL = (() => {
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || 'https://embodiedfree.org').trim();
  try {
    return new URL(raw);
  } catch {
    return new URL('https://embodiedfree.org');
  }
})();

export const metadata: Metadata = {
  metadataBase: SITE_BASE_URL,
  title: '具身自由 EmbodiedFree — 具身智能与机器人全渠道高信噪比情报门户',
  description:
    '一屏看尽全球具身智能、人形机器人、四足运控与 VLA 大模型源头活水，集成全渠道信源矩阵与具身学习手册。',
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('embodiedfree_theme_googie_v1');document.documentElement.setAttribute('data-theme',t==='dark'?'dark':'light');}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="zh-CN"
      data-theme="light"
      className={`${inter.variable} ${spaceGrotesk.variable} ${righteous.variable} ${jetbrainsMono.variable}`}
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className="min-h-screen bg-slate-950 font-sans text-slate-200 selection:bg-[#FFB800] selection:text-[#1C1F26]"
        suppressHydrationWarning
      >
        <StaticDemoBootstrap />
        {children}
      </body>
    </html>
  );
}
