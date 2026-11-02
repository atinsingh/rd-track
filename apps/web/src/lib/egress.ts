/**
 * NFR-5 (OK-150a AC4): the parent web app sends nothing to third parties. Packages that exist to
 * do so (analytics, ads, crash reporting, session replay, tag managers, chat widgets) are refused
 * by name; every other package must be on the reviewed allow-list (apps/web/dependency-allowlist.json).
 * The Playwright harness checks the other half: every request goes to Openkin's own origins.
 */
export const DENIED_PACKAGE: readonly RegExp[] = [
  // Analytics and product telemetry
  /analytics/i,
  /segment/i,
  /mixpanel/i,
  /amplitude/i,
  /posthog/i,
  /plausible/i,
  /matomo|piwik/i,
  /\bheap(-|$)/i,
  /\bclarity\b/i,
  /speed-insights/i,
  /(^|[-/])ga4?($|[-/])|react-ga|gtag|google-tag/i,
  // Ads
  /(^|[-/@])ads?($|[-/])|adsense|doubleclick|admob|adroll/i,
  // Crash reporting and monitoring that ship data out
  /sentry/i,
  /bugsnag/i,
  /datadog/i,
  /new-?relic/i,
  /rollbar/i,
  /honeybadger/i,
  /raygun|trackjs|appsignal|elastic-apm|dynatrace/i,
  // Session replay and heatmaps
  /logrocket/i,
  /fullstory/i,
  /hotjar/i,
  /smartlook|mouseflow|inspectlet|luckyorange/i,
  /rrweb|openreplay|session-?replay/i,
  // Chat and marketing widgets
  /intercom|drift|crisp-sdk|zendesk|hubspot/i,
];

/** The names in `packages` that a deny pattern matches. */
export function deniedPackages(packages: readonly string[]): string[] {
  return packages.filter((p) => DENIED_PACKAGE.some((re) => re.test(p)));
}
