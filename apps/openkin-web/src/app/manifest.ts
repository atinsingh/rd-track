import type { MetadataRoute } from 'next';

/**
 * The web app manifest (OK-149 AC3; NFR-21, ADR-0002): installable, opening on Today as a
 * standalone app. Served at /manifest.webmanifest and linked from every page by Next. The
 * icons are drawn from the Open C mark (ADR-0020) (`public/brand/openkin-mark.svg`); the maskable one keeps
 * the C and its dots inside the safe zone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/family',
    name: 'Clearkin Family',
    short_name: 'Clearkin',
    description: 'Screen time and rules for your children, which they can see too.',
    start_url: '/family',
    scope: '/',
    display: 'standalone',
    // The tokens: bg.grouped behind the splash and in the title bar.
    background_color: '#F7F8F9',
    theme_color: '#F7F8F9',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
