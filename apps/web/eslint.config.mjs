import { defineConfig, globalIgnores } from 'eslint/config';
import nextVitals from 'eslint-config-next/core-web-vitals';
import nextTs from 'eslint-config-next/typescript';

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // A Pages Router rule: with the App Router catch-all `(app)/[...rest]` (BUG-1) it reads every
    // internal URL as a page. Plain <a> stays deliberate where a full load resets the page
    // (e.g. "try again" on /signup, a new link on /reset).
    rules: { '@next/next/no-html-link-for-pages': 'off' },
  },
  globalIgnores(['.next/**', 'out/**', 'build/**', 'next-env.d.ts', 'coverage/**']),
]);
