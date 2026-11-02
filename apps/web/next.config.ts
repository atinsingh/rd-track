import type { NextConfig } from 'next';

const apiUrl = (process.env.API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

const nextConfig: NextConfig = {
  // @openkin/contracts ships TypeScript source.
  // Self-contained server bundle for the production Docker image (apps/web/Dockerfile).
  output: 'standalone',
  transpilePackages: ['@openkin/contracts'],
  poweredByHeader: false,
  // Proxy the API through this origin so the HttpOnly session cookie stays first-party
  // (SameSite=Strict) and the browser never talks to the API host directly.
  async rewrites() {
    return [
      { source: '/v1/:path*', destination: `${apiUrl}/v1/:path*` },
      // The operator realm (separate cookie and login), for the /platform console.
      { source: '/platform/v1/:path*', destination: `${apiUrl}/platform/v1/:path*` },
      // Directory sync (SCIM) for identity providers; production routes /scim/* at the load balancer.
      { source: '/scim/:path*', destination: `${apiUrl}/scim/:path*` },
    ];
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
        ],
      },
      // The offline worker (OK-149): always revalidated, so a fix reaches parents on their next visit.
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'text/javascript; charset=utf-8' },
        ],
      },
    ];
  },
};

export default nextConfig;
