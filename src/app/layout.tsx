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
  const fallback =
    process.env.STATIC_DEMO === '1' || process.env.NEXT_PUBLIC_STATIC_DEMO === '1'
      ? 'https://minifox2018.github.io/EmbodiedFree-Open'
      : 'https://embodiedfree.org';
  const raw = (process.env.NEXT_PUBLIC_SITE_URL || fallback).trim();
  try {
    return new URL(raw);
  } catch {
    return new URL(fallback);
  }
})();

export const metadata: Metadata = {
  metadataBase: SITE_BASE_URL,
  referrer: 'no-referrer',
  title: '具身自由 EmbodiedFree — 具身智能与机器人全渠道高信噪比情报门户',
  description:
    '垂直聚焦具身智能、人形机器人、四足运控与 VLA 大模型：集成 33 路顶刊/顶会/开源前沿情报、139 位机器人学者推特流与 281 讲体系化学习手册。',
  openGraph: {
    title: '具身自由 EmbodiedFree — 具身智能与机器人开源情报与学习台',
    description:
      '01 前沿情报（33 路顶刊/顶会/arXiv/GitHub 雷达）· 02 推特信息流（139 位具身学者与实验室）· 03 学习手册（281 讲 DAG 路线图 + 浏览器 Pyodide 实验）。',
    type: 'website',
  },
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
        <meta name="referrer" content="no-referrer" />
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
