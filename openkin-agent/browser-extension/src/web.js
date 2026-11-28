/**
 * Blocks the sites the family's rules block (OK-208, OK-1001): the desktop app sends the
 * block set, already checked against its signed rules and lists, and this turns it into the
 * browser's own blocking rules (declarativeNetRequest, "block" and "allow" only: no access to
 * any page is needed).
 *
 * Four sets, the first that matches deciding (the browser's rule priorities do the same):
 * help lines are always let through (4), then the parent's blocked sites block (3), then the
 * parent's allowed sites are let through (2), then the lists block (1).
 *
 * A blocked page is replaced by the extension's block page. Nothing about it is recorded.
 *
 * Fail closed: the rules stay in force when the app can't be reached, is older, or can't
 * verify what it holds (no `web` in its answer); they are cleared only when the app says the
 * device ended or was released (`web: null`).
 */

/** The four sets, by browser priority, and the first rule ID of each. */
const SETS = /** @type {const} */ ([
  ['help', 4, 'allow', 1],
  ['deny', 3, 'block', 1000],
  ['allow', 2, 'allow', 2000],
  ['block', 1, 'block', 100],
]);
/** Domains per rule. */
export const DOMAINS_PER_RULE = 5000;
/** Navigations only: pages and frames, not every image on a page. */
const TYPES = ['main_frame', 'sub_frame'];

/** @typedef {{ help: string[], deny: string[], allow: string[], block: string[] }} WebSets */

/** @returns {WebSets} */
const empty = () => ({ help: [], deny: [], allow: [], block: [] });

/**
 * The browser rules for the sets (an empty set gives no rule: the browser refuses an empty one).
 * @param {WebSets} sets
 */
export function rulesFor(sets) {
  const rules = [];
  for (const [name, priority, type, first] of SETS) {
    const list = sets[name];
    for (let i = 0; i * DOMAINS_PER_RULE < list.length; i++) {
      const requestDomains = list.slice(i * DOMAINS_PER_RULE, (i + 1) * DOMAINS_PER_RULE);
      rules.push({ id: first + i, priority, action: { type }, condition: { requestDomains, resourceTypes: TYPES } });
    }
  }
  return rules;
}

/**
 * Whether the rules block `host`: the same order as the browser's priorities.
 * @param {string} host
 * @param {{ help: Set<string>, deny: Set<string>, allow: Set<string>, block: Set<string> }} sets
 */
export function isBlocked(host, sets) {
  const under = (/** @type {Set<string>} */ set) => {
    for (let d = host; d; d = d.includes('.') ? d.slice(d.indexOf('.') + 1) : '') if (set.has(d)) return true;
    return false;
  };
  if (under(sets.help)) return false;
  if (under(sets.deny)) return true;
  if (under(sets.allow)) return false;
  return under(sets.block);
}

/**
 * @param {object} api `chrome` or `browser`
 */
export function createWebBlocker(api) {
  /** @type {string | null | undefined} the revision in force (undefined: not known yet) */
  let rev;
  /** @type {string | null} a revision the browser refused: not fetched again */
  let refused = null;
  /** @type {(WebSets & { rev: string, parts: number, got: number }) | null} */
  let pending = null;
  let sets = { help: new Set(), deny: new Set(), allow: new Set(), block: new Set() };

  /** @param {WebSets} s */
  const toSets = (s) => ({ help: new Set(s.help), deny: new Set(s.deny), allow: new Set(s.allow), block: new Set(s.block) });

  /** Reads back what is in force (the browser keeps dynamic rules across restarts). */
  async function load() {
    const rules = await api.declarativeNetRequest.getDynamicRules();
    const s = empty();
    for (const r of rules) {
      const set = SETS.find(([, priority]) => priority === r.priority);
      if (set) s[set[0]].push(...(r.condition.requestDomains ?? []));
    }
    sets = toSets(s);
    const stored = await api.storage.local.get('webRev');
    rev = typeof stored.webRev === 'string' ? stored.webRev : rules.length ? undefined : null;
  }
  const loaded = load().catch(() => {});

  /**
   * @param {WebSets} s
   * @param {string | null} r
   */
  async function apply(s, r) {
    const old = await api.declarativeNetRequest.getDynamicRules();
    await api.declarativeNetRequest.updateDynamicRules({ removeRuleIds: old.map((/** @type {any} */ x) => x.id), addRules: rulesFor(s) });
    sets = toSets(s);
    rev = r;
    await api.storage.local.set({ webRev: r });
  }

  /**
   * The app answered a report: `named` is the set in force (`undefined`: keep; `null`: clear).
   * `ask(part)` requests one part of it.
   * @param {unknown} named
   * @param {(part: number) => void} ask
   */
  async function onRev(named, ask) {
    await loaded;
    if (named === undefined) return;
    if (named === null) {
      pending = null;
      if (rev !== null) await apply(empty(), null);
      return;
    }
    if (named === rev || named === refused) return;
    // Asked before and no answer came (a lost reply): ask again for the part still missing.
    if (pending?.rev === named) return ask(pending.got);
    pending = { rev: String(named), parts: 0, got: 0, ...empty() };
    ask(0);
  }

  /**
   * One part arrived: `{ web, part, parts, block, help?, deny?, allow? }`.
   * @param {any} m
   * @param {(part: number) => void} ask
   */
  async function onPart(m, ask) {
    if (!pending || m.web !== pending.rev) {
      pending = null; // the set changed under us: the next report names the new one
      return;
    }
    if (m.part < pending.got) return; // a reply to a repeated ask: already have it
    if (m.part > pending.got) {
      pending = null;
      return;
    }
    if (m.part === 0) {
      pending.parts = m.parts;
      pending.help = m.help ?? [];
      pending.deny = m.deny ?? [];
      pending.allow = m.allow ?? [];
    }
    pending.block.push(...(m.block ?? []));
    pending.got++;
    if (pending.got < pending.parts) return ask(pending.got);
    const done = pending;
    pending = null;
    try {
      await apply(done, done.rev);
    } catch (e) {
      // The browser refused the rules (it keeps the old ones): don't fetch this set again
      // every heartbeat. A new set from the app is tried as usual.
      refused = done.rev;
      console.warn('Openkin: the browser refused the blocking rules', e);
    }
  }

  /** A fetch in progress can't finish once the app is gone. */
  function reset() {
    pending = null;
  }

  /** Puts the block page in front of a page the rules blocked. */
  function start() {
    api.webNavigation.onErrorOccurred.addListener(async (/** @type {any} */ d) => {
      if (d.frameId !== 0) return;
      // The browser may wake the extension for this very event: read the rules back first.
      await loaded;
      let host;
      try {
        host = new URL(d.url).hostname.toLowerCase().replace(/\.$/, '');
      } catch {
        return;
      }
      if (!isBlocked(host, sets)) return;
      const page = api.runtime.getURL('blocked.html') + '?site=' + encodeURIComponent(host.replace(/^www\./, ''));
      void api.tabs.update(d.tabId, { url: page });
    });
  }

  return {
    start,
    onRev,
    onPart,
    reset,
    loaded,
    /** @param {string} host */
    blocks: (host) => isBlocked(host, sets),
    state: () => ({ rev, blocked: sets.deny.size + sets.block.size }),
  };
}
