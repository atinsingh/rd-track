import type { Metadata, Viewport } from 'next';
import { Inter, Inter_Tight, JetBrains_Mono } from 'next/font/google';
import type { ReactNode } from 'react';
import { DocumentLang } from '@/components/DocumentLang';
import '@/styles/globals.css';

const inter = Inter({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-inter', display: 'swap' });
const interTight = Inter_Tight({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-inter-tight', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-jetbrains-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Openkin', template: '%s · Openkin' },
  description: 'Transparent work sessions and computer activity. You see everything your manager sees.',
  icons: { icon: '/brand/openkin-mark.svg' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#0B0C0F',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // `lang` is the server's default; DocumentLang sets the page's locale after hydration, so the
    // attribute is expected to differ from the server's markup (suppressHydrationWarning).
    <html lang="en" suppressHydrationWarning className={`${inter.variable} ${interTight.variable} ${mono.variable}`}>
      <body>
        <DocumentLang />
        {children}
      </body>
    </html>
  );
}
