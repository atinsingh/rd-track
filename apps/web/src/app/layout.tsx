import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DocumentLang } from '@/components/DocumentLang';
import { ServiceWorker } from '@/components/ServiceWorker';
import '@/styles/globals.css';

// No web fonts (OK-162, NFR-5): the system stack in tokens.css names Inter only as an installed
// font, so production never fetches a font from a third party.

export const metadata: Metadata = {
  title: { default: 'Openkin', template: '%s · Openkin' },
  description: 'Transparent work sessions and computer activity. You see everything your manager sees.',
  // The lamp mark (OK-149 AC3); iPhone parents get a full-bleed PNG for the home screen.
  icons: { icon: '/brand/openkin-mark.svg', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Openkin', statusBarStyle: 'default' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // The bar colours of the HIG tokens (bg.bar), light and dark.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F9F9F9' },
    { media: '(prefers-color-scheme: dark)', color: '#1E1E1E' },
  ],
  colorScheme: 'light dark',
  width: 'device-width',
  initialScale: 1,
  // Lets the tab bar reach the bottom edge and pad itself with the safe-area inset.
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // `lang` is the server's default; DocumentLang sets the page's locale after hydration, so the
    // attribute is expected to differ from the server's markup (suppressHydrationWarning).
    <html lang="en" suppressHydrationWarning>
      <body>
        <DocumentLang />
        <ServiceWorker />
        {children}
      </body>
    </html>
  );
}
