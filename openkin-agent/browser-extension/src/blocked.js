// The block page (OK-208): names the site, says it's the family's rules and how to ask.
const api = globalThis.browser ?? globalThis.chrome;
const t = (/** @type {string} */ k, /** @type {string[]} */ ...subs) => api.i18n.getMessage(k, subs);

for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(/** @type {HTMLElement} */ (el).dataset.i18n ?? '');
document.title = t('blockedTitle');
const site = new URLSearchParams(location.search).get('site') ?? '';
/** @type {HTMLElement} */ (document.getElementById('site')).textContent = t('blockedSite', site);
