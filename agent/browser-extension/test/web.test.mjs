import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createWebBlocker, isBlocked, rulesFor, DOMAINS_PER_RULE } from '../src/web.js';

/** A fake browser with dynamic rules, storage and the navigation error event. */
function fakeBrowser({ rules = [], webRev, refuse = false } = {}) {
  let dynamic = rules;
  const store = webRev === undefined ? {} : { webRev };
  let onError;
  const api = {
    declarativeNetRequest: {
      getDynamicRules: async () => dynamic,
      updateDynamicRules: async ({ removeRuleIds, addRules }) => {
        if (refuse) throw new Error('Rule with id 1000 specifies an incorrect value for the "requestDomains" key.');
        dynamic = dynamic.filter((r) => !removeRuleIds.includes(r.id)).concat(addRules);
      },
    },
    storage: { local: { get: async () => store, set: async (o) => Object.assign(store, o) } },
    webNavigation: { onErrorOccurred: { addListener: (f) => (onError = f) } },
    runtime: { getURL: (p) => `chrome-extension://x/${p}` },
    tabs: { update: async (id, o) => (api.tabs.last = { id, ...o }) },
  };
  return { api, rules: () => dynamic, store, navError: (d) => onError(d) };
}

const sets = (o = {}) => ({ help: [], deny: [], allow: [], block: [], ...o });
const asSets = (o) => Object.fromEntries(Object.entries(sets(o)).map(([k, v]) => [k, new Set(v)]));

/** Plays the app: answers part requests from `set`, `perPart` list domains a part. */
function app(blocker, set, { perPart = 2, lose = [] } = {}) {
  const parts = Math.max(1, Math.ceil(set.block.length / perPart));
  const asked = [];
  const ask = (n) => {
    asked.push(n);
    if (lose.includes(asked.length)) return; // this reply never arrives
    const first = n === 0;
    queueMicrotask(() =>
      blocker.onPart(
        { web: set.rev, part: n, parts, block: set.block.slice(n * perPart, (n + 1) * perPart), help: first ? set.help : [], deny: first ? set.deny : [], allow: first ? set.allow : [] },
        ask,
      ),
    );
  };
  return { ask, asked };
}
const settle = () => new Promise((r) => setTimeout(r, 5));
const domains = (rules, priority) => rules.filter((r) => r.priority === priority).flatMap((r) => r.condition.requestDomains);

test('turns the four sets into rules by priority, with no empty rule', () => {
  const block = Array.from({ length: DOMAINS_PER_RULE + 1 }, (_, i) => `s${i}.example`);
  const rules = rulesFor(sets({ help: ['kidshelpphone.ca'], deny: ['mail.google.com'], allow: ['google.com'], block }));
  assert.deepEqual(rules.map((r) => [r.id, r.action.type, r.priority, r.condition.requestDomains.length]), [
    [1, 'allow', 4, 1],
    [1000, 'block', 3, 1],
    [2000, 'allow', 2, 1],
    [100, 'block', 1, DOMAINS_PER_RULE],
    [101, 'block', 1, 1],
  ]);
  for (const r of rules) assert.deepEqual(r.condition.resourceTypes, ['main_frame', 'sub_frame']);
  assert.deepEqual(rulesFor(sets()), []);
});

test('help lines first, then the parent blocked, then the parent allowed, then the lists', () => {
  const s = asSets({ help: ['chat.988.ca'], deny: ['mail.google.com', '988.ca'], allow: ['google.com', 'instagram.com'], block: ['instagram.com', 'tiktok.com', 'google.com'] });
  assert.ok(isBlocked('mail.google.com', s), 'a narrower block beats a broader allow');
  assert.ok(!isBlocked('docs.google.com', s), 'the allow still covers the rest');
  assert.ok(!isBlocked('instagram.com', s), "the parent's allow beats a list");
  assert.ok(isBlocked('www.tiktok.com', s), 'subdomains of a listed domain');
  assert.ok(!isBlocked('nottiktok.com', s));
  assert.ok(!isBlocked('chat.988.ca', s), 'a help line beats even the parent');
});

test('fetches every part of a new set and applies it once', async () => {
  const b = fakeBrowser();
  const blocker = createWebBlocker(b.api);
  const set = { rev: 'r1', ...sets({ help: ['kidshelpphone.ca'], deny: ['x.com'], block: ['a.com', 'b.com', 'c.com'] }) };
  const a = app(blocker, set);
  await blocker.onRev('r1', a.ask);
  await settle();
  assert.deepEqual(a.asked, [0, 1]);
  assert.deepEqual(domains(b.rules(), 1), set.block);
  assert.deepEqual(domains(b.rules(), 3), ['x.com']);
  assert.deepEqual(domains(b.rules(), 4), ['kidshelpphone.ca']);
  assert.equal(b.store.webRev, 'r1');
  await blocker.onRev('r1', a.ask);
  await settle();
  assert.deepEqual(a.asked, [0, 1], 'the same revision again: nothing fetched');
});

test('a lost reply is asked for again at the next report, and a repeated reply is ignored', async () => {
  const b = fakeBrowser();
  const blocker = createWebBlocker(b.api);
  const set = { rev: 'r1', ...sets({ block: ['a.com', 'b.com', 'c.com'] }) };
  const a = app(blocker, set, { lose: [2] }); // part 1's first reply is lost
  await blocker.onRev('r1', a.ask);
  await settle();
  assert.equal(b.rules().length, 0, 'not applied yet');
  await blocker.onRev('r1', a.ask); // the next heartbeat
  await settle();
  assert.deepEqual(a.asked, [0, 1, 1]);
  assert.deepEqual(domains(b.rules(), 1), set.block);
  // An answer to a repeated ask that arrives after the part was already in: no reset.
  const c = createWebBlocker(fakeBrowser().api);
  const twice = app(c, set);
  await c.onRev('r1', twice.ask);
  await c.onRev('r1', twice.ask);
  await settle();
  assert.equal(c.state().rev, 'r1');
});

test('the port closing drops a fetch in progress; the next report starts it again', async () => {
  const b = fakeBrowser();
  const blocker = createWebBlocker(b.api);
  const set = { rev: 'r1', ...sets({ block: ['a.com', 'b.com', 'c.com'] }) };
  const a = app(blocker, set, { lose: [2] });
  await blocker.onRev('r1', a.ask);
  await settle();
  blocker.reset();
  await blocker.onRev('r1', a.ask);
  await settle();
  assert.deepEqual(a.asked, [0, 1, 0, 1]);
  assert.equal(blocker.state().rev, 'r1');
});

test('keeps its rules when the app is old, away or unsure, and clears them only when told', async () => {
  const b = fakeBrowser({ rules: rulesFor(sets({ block: ['a.com'] })), webRev: 'r1' });
  const blocker = createWebBlocker(b.api);
  await blocker.onRev(undefined, () => assert.fail('nothing to fetch'));
  assert.equal(b.rules().length, 1);
  await blocker.onRev(null, () => assert.fail('nothing to fetch'));
  assert.equal(b.rules().length, 0, 'ended or released: rules cleared');
  assert.equal(b.store.webRev, null);
});

test('a set the browser refuses keeps the old rules and is not fetched again', async () => {
  const b = fakeBrowser({ rules: rulesFor(sets({ block: ['a.com'] })), webRev: 'r1', refuse: true });
  const blocker = createWebBlocker(b.api);
  const set = { rev: 'r2', ...sets({ block: ['b.com'] }) };
  const a = app(blocker, set);
  const warn = console.warn;
  console.warn = () => {};
  try {
    await blocker.onRev('r2', a.ask);
    await settle();
  } finally {
    console.warn = warn;
  }
  assert.deepEqual(domains(b.rules(), 1), ['a.com'], 'the old rules stay');
  await blocker.onRev('r2', a.ask);
  await settle();
  assert.deepEqual(a.asked, [0], 'not fetched again');
});

test('drops a set that changed while it was being fetched', async () => {
  const b = fakeBrowser();
  const blocker = createWebBlocker(b.api);
  await blocker.onRev('r1', () => {});
  await blocker.onPart({ web: 'r2', part: 0, parts: 1, block: ['x.com'] }, () => {});
  assert.equal(b.rules().length, 0);
});

test('reads its rules back after a restart and shows the block page, never for a frame or a help line', async () => {
  const b = fakeBrowser({ rules: rulesFor(sets({ help: ['kidshelpphone.ca'], deny: ['tiktok.com'], block: ['instagram.com'] })), webRev: 'r1' });
  const blocker = createWebBlocker(b.api);
  blocker.start();
  // The first error can come before the rules are read back (the browser woke us for it).
  await b.navError({ frameId: 0, tabId: 7, url: 'https://www.instagram.com/reels/x?q=1' });
  assert.deepEqual(b.api.tabs.last, { id: 7, url: 'chrome-extension://x/blocked.html?site=instagram.com' });
  b.api.tabs.last = undefined;
  await b.navError({ frameId: 1, tabId: 7, url: 'https://instagram.com/' });
  await b.navError({ frameId: 0, tabId: 7, url: 'https://kidshelpphone.ca/' });
  assert.equal(b.api.tabs.last, undefined);
  await b.navError({ frameId: 0, tabId: 7, url: 'https://tiktok.com/' });
  assert.deepEqual(b.api.tabs.last, { id: 7, url: 'chrome-extension://x/blocked.html?site=tiktok.com' });
  assert.ok(blocker.blocks('tiktok.com') && !blocker.blocks('kidshelpphone.ca'));
});
