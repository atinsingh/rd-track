import type { Metadata, Viewport } from 'next';
import { Inter, Inter_Tight, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import '@/styles/globals.css';

const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter', display: 'swap' });
const interTight = Inter_Tight({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-inter-tight', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-jetbrains-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Clerwork', template: '%s · Clerwork' },
  description: 'Transparent work sessions and computer activity. You see everything your manager sees.',
  icons: {
    icon: [
      { url: '/brand/clerwork-icon.svg', type: 'image/svg+xml' },
      { url: '/brand/clerwork-icon-32.png', sizes: '32x32', type: 'image/png' },
    ],
    apple: '/brand/clerwork-apple-touch.png',
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // Browser chrome matches the page canvas (--canvas in tokens.css); metadata cannot read CSS variables. ds-allow-hardcode
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3f4f6' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1012' },
  ],
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  );
}
