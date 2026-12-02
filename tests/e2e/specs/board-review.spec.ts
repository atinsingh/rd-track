import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ROOT } from '../env';
import { SEED, signIn } from '../helpers';
import { seriousViolations } from '../quality';
import { childId } from '../requests';

/**
 * OK-150b — the board review (NFR-22; shared DoD 6). For each E1 board in
 * `docs/design/review/boards.json`, this opens the screen the board draws with the seed (the
 * board's own states where the seed has them: Maya's request, Leo's removal request), checks the
 * board's copy that the checklist marks as matching, runs axe, and takes the review's screenshot
 * at device scale factor 2. With `BOARD_SCREENSHOTS=1` it writes them to
 * `docs/design/review/screenshots/<Board>/<project>.png` (the committed review); otherwise it
 * attaches them to the report. Every write is mocked: nothing shared changes.
 */
test.use({ deviceScaleFactor: 2, serviceWorkers: 'block' });
test.describe.configure({ timeout: 60_000 });

const REVIEW = path.join(ROOT, 'docs/design/review');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(REVIEW, 'boards.json'), 'utf8')) as { boards: { board: string }[] };
const NOW = new Date('2026-11-03T15:00:00-05:00');
const REQUEST = '33333333-3333-4333-8333-333333333333';

async function mayaRequest(page: Page) {
  const maya = await childId('Maya');
  const item = {
    id: REQUEST,
    child_id: maya,
    kind: 'more_time',
    minutes: 15,
    note: 'Finishing my Minecraft build with Zoe',
    status: 'open',
    created_at: new Date(Date.now() - 2 * 60_000).toISOString(),
    expires_at: new Date(Date.now() + 28 * 60_000).toISOString(),
  };
  await page.route('**/v1/family/requests', (route) => route.fulfill({ json: { items: [item] } }));
  await page.route('**/v1/family/today', async (route) => {
    try {
      const res = await route.fetch();
      const body = (await res.json()) as { children: { display_name: string; open_requests: unknown[] }[] };
      for (const c of body.children)
        c.open_requests = c.display_name === 'Maya' ? [{ id: REQUEST, kind: 'more_time', created_at: item.created_at, minutes: 15, note: item.note }] : [];
      await route.fulfill({ response: res, json: body });
    } catch {
      // the page moved on
    }
  });
}

/**
 * The Protection board's two states, whatever removal-protection.spec has done to the seed:
 * Maya's MacBook protected (its heartbeat says so, so Allow removal is offered) and the other
 * computers not protected yet, with Turn on.
 */
async function boardDevices(page: Page) {
  await page.route('**/v1/family/devices', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { items: { name: string }[] };
    for (const d of body.items) {
      const on = d.name === 'Maya’s MacBook';
      Object.assign(d, {
        removal_protection: on ? 'on' : 'off',
        protection: on ? 'protected' : 'not_protected',
        effective: on ? 'on' : 'off',
        turned_off_at: null,
        removal_allowed_until: null,
      });
    }
    await route.fulfill({ response: res, json: body });
  });
}

const openDay = async (page: Page, name: string) => {
  await page.getByRole('main').getByRole('region', { name, exact: true }).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: `${name}’s day` })).toBeVisible();
};

/** The copy is looked for where the screen draws it: an open sheet, else the page's main column. */
const content = async (page: Page) => ((await page.locator('dialog[open]').count()) > 0 ? page.locator('dialog[open]') : page.getByRole('main'));

interface Screen {
  /** Opens the screen in the board's state. */
  open: (page: Page) => Promise<void>;
  /** The board's copy the checklist marks as matching, as the page shows it. */
  copy: (string | RegExp)[];
  /** Checks after the screenshot (a phone's sheet, for instance). */
  then?: (page: Page) => Promise<void>;
}

const SCREENS: Record<string, Screen> = {
  ParentToday: {
    open: async (page) => {
      await mayaRequest(page);
      await signIn(page, SEED.ana);
      await expect(page.getByRole('region', { name: 'Waiting for you' })).toBeVisible();
    },
    copy: ['The Morenos', 'Maya asks for 15 more minutes', '“Finishing my Minecraft build with Zoe”', 'Answer', /left of \d/],
  },
  ChildDay: {
    open: async (page) => {
      await signIn(page, SEED.ana);
      await openDay(page, 'Maya');
    },
    copy: ['Screen time', /\d+ (h|min).* of \d+ h/, 'Apps today', 'Maya’s activity', 'Maya’s rules', /MacBook (online|last seen)/],
  },
  Rules: {
    open: async (page) => {
      await signIn(page, SEED.ana);
      await page.goto('/family/rules');
      await expect(page.getByRole('heading', { level: 1, name: 'Rules' })).toBeVisible();
    },
    copy: ['Everyone', 'Daily screen time', 'Bedtime', 'School', 'Apps', 'Websites', 'Asking for more time', 'Removal protection', 'Your children see these rules on their devices, word for word.'],
  },
  Requests: {
    open: async (page) => {
      await mayaRequest(page);
      await signIn(page, SEED.ana);
      await page.goto('/family/requests');
      await expect(page.getByRole('heading', { level: 1, name: 'Requests and alerts' })).toBeVisible();
    },
    copy: ['Maya asks for more time', '“Finishing my Minecraft build with Zoe”', 'Earlier today'],
    // The answers: in the card on a desktop, in a sheet on phones (NFR-21).
    then: async (page) => {
      if ((page.viewportSize()?.width ?? 0) < 1024) await page.getByRole('button', { name: 'Answer: Maya asks for more time' }).click();
      const where = await content(page);
      for (const c of ['+15 min', '+30 min', '+60 min', 'Not now', 'Add a note for Maya (optional)']) await expect(where.getByText(c, { exact: true }).first(), c).toBeVisible();
    },
  },
  Activity: {
    open: async (page) => {
      await signIn(page, SEED.ana);
      await page.goto(`/family/children/${await childId('Maya')}/activity`);
      await expect(page.getByRole('heading', { level: 1, name: 'Maya’s activity' })).toBeVisible();
    },
    copy: ['Today', 'Websites', 'Apps and social', 'Blocked', 'Maya can see this same list.', 'Messages and posts are never shown.'],
  },
  TeenActivity: {
    open: async (page) => {
      await signIn(page, SEED.ana);
      await page.goto(`/family/children/${await childId('Sam')}/activity`);
      await expect(page.getByRole('heading', { level: 1, name: 'Sam’s activity' })).toBeVisible();
    },
    copy: ['TEEN · 15', 'Since Sam turned 13 you see time by category only: not the apps, sites or videos.', / of \d+ h/, 'Time by category', /^Blocked today: \d+ tr(y|ies) · Sam saw the block page$/],
  },
  AddChild: {
    open: async (page) => {
      await page.clock.setFixedTime(NOW);
      await signIn(page, SEED.ana);
      await page.goto('/family/children/new');
      await page.getByLabel('First name or nickname').fill('Maya');
      await page.getByLabel('Birth month').selectOption({ label: 'May' });
      await page.getByLabel('Year').selectOption('2014');
      await page.getByLabel('Where Maya lives').selectOption({ label: 'Québec' });
      await expect(page.getByText('In Québec, teen settings start at 14.')).toBeVisible();
    },
    copy: ['Step 1 of 3', 'Add a child', 'We ask for the birth month only, to know when their rules can grow up with them.', 'First name or nickname', 'Birth month', 'Where Maya lives', 'In Québec, teen settings start at 14.', 'Colour', 'Continue'],
  },
  ConnectDevices: {
    open: async (page) => {
      await signIn(page, SEED.ana);
      await page.goto(`/family/connect?child=${await childId('Maya')}&setup=1`);
      await expect(page.getByRole('heading', { level: 1, name: 'Connect Maya’s devices' })).toBeVisible();
    },
    copy: ['Step 2 of 3', 'Install Clearkin on each device Maya uses, then sign in as yourself and pick Maya. It takes about two minutes per device.', 'iPhone or iPad', 'Android phone or tablet', 'Mac or Windows computer', 'Chromebook', 'Coming later', 'I’ll do this later'],
  },
  Protection: {
    open: async (page) => {
      await boardDevices(page);
      await signIn(page, SEED.ana);
      await page.goto('/family/protection');
      await expect(page.getByRole('heading', { level: 1, name: 'Removal protection' })).toBeVisible();
    },
    copy: ['Your parent code', 'Use it on a device to allow a removal when you’re not online. Each code works once.', 'No protection is perfect: someone could reset a device. If a device stops checking in, we tell you', 'Allow removal', 'Turn on', 'A Mac admin can still remove it.'],
  },
  AllowRemoval: {
    open: async (page) => {
      await boardDevices(page);
      await signIn(page, SEED.ana);
      await page.goto('/family/protection');
      await page.getByRole('button', { name: 'Allow removal of Clearkin from Maya’s MacBook' }).click();
      await expect(page.getByRole('dialog', { name: 'Allow removal?' })).toBeVisible();
    },
    copy: ['Allow removal?', 'How', 'Allow for 10 minutes on this device', 'Show a one-time parent code', 'Allow for 10 minutes', 'Don’t allow'],
  },
};

test('every board in the manifest has a screen here', () => {
  expect(Object.keys(SCREENS).sort()).toEqual(MANIFEST.boards.map((b) => b.board).sort());
});

for (const { board } of MANIFEST.boards) {
  test(`${board}: the board's copy, axe, and the review screenshot (OK-150b)`, async ({ page }, info) => {
    const screen = SCREENS[board]!;
    await screen.open(page);
    // Let the page settle: no request in flight, fonts drawn.
    await page.waitForLoadState('networkidle');
    const where = await content(page);
    for (const c of screen.copy) await expect(where.getByText(c).first(), String(c)).toBeVisible();
    expect(await seriousViolations(page)).toEqual([]);
    // On phones, the screen as the 390 × 844 board frames it (a full-page shot would paint the
    // fixed tab bar and bottom action mid-page); on a desktop, the whole page; a sheet as it sits.
    const sheet = (await page.locator('dialog[open]').count()) > 0;
    const desktop = (page.viewportSize()?.width ?? 0) >= 1024;
    await page.evaluate(() => window.scrollTo(0, 0));
    const shot = await page.screenshot({ fullPage: desktop && !sheet, animations: 'disabled', caret: 'hide' });
    await info.attach(`${board}-${info.project.name}`, { body: shot, contentType: 'image/png' });
    if (process.env.BOARD_SCREENSHOTS === '1') {
      const out = path.join(REVIEW, 'screenshots', board, `${info.project.name.replace(/\s+/g, '-')}.png`);
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.writeFileSync(out, shot);
    }
    await screen.then?.(page);
  });
}
