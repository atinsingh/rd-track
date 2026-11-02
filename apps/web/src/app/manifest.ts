import type { MetadataRoute } from 'next';

/**
 * The web app manifest (OK-149 AC3; NFR-21, ADR-0002): installable, opening on Today as a
 * standalone app. Served at /manifest.webmanifest and linked from every page by Next. The
 * icons are drawn from the lamp mark (`public/brand/openkin-mark.svg`); the maskable one keeps
 * the house and lamp inside the safe zone.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/family',
    name: 'Openkin Family',
    short_name: 'Openkin',
    description: 'Screen time and rules for your children, which they can see too.',
    start_url: '/family',
    scope: '/',
    display: 'standalone',
    // The HIG tokens: bg.grouped behind the splash, bg.bar for the title bar.
    background_color: '#F2F2F7',
    theme_color: '#F9F9F9',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
