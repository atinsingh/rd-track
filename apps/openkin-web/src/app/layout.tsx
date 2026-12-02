import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { DocumentLang } from '@/components/DocumentLang';
import { ServiceWorker } from '@/components/ServiceWorker';
import '@fontsource-variable/nunito';
import '@fontsource-variable/bricolage-grotesque';
import '@/styles/globals.css';

// RoundDigital's type (ADR-0018): Nunito and Bricolage Grotesque are bundled from npm and served
// by Openkin itself, so production never fetches a font from a third party (NFR-5).

export const metadata: Metadata = {
  title: { default: 'Clearkin', template: '%s · Clearkin' },
  description: 'Transparent parental controls: each child sees exactly what their parent sees.',
  // The lamp mark (OK-149 AC3); iPhone parents get a full-bleed PNG for the home screen.
  icons: { icon: '/brand/openkin-mark.svg', apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'Clearkin' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  // The bar colours of the HIG tokens (bg.bar), light and dark.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#F7F8F9' },
    { media: '(prefers-color-scheme: dark)', color: '#131A21' },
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
