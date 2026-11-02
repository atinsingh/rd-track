import { expect, type Page } from '@playwright/test';

/** The OK-119 seed (apps/api/src/seed/families.ts). */
export const SEED = {
  password: process.env.DEMO_PASSWORD ?? 'openkin-demo-2026',
  ana: 'ana@morenos.example',
  marc: 'marc@morenos.example',
  jin: 'jin@lees.example',
  family: 'The Morenos',
  /** App and site names the seed posts for Sam (a teen). None may ever reach a parent screen. */
  samDetail: ['Fortnite', 'Discord', 'reddit.com', 'com.epicgames.fortnite', 'com.discord', 'adult.example', 'com.tiktok'],
  /** Maya's seeded top apps (under 13: the detail tier). */
  mayaApps: ['Minecraft', 'Khan Academy', 'Chrome', 'Roblox'],
};

const LABELS = {
  en: { email: 'Email', password: 'Password', signIn: /^Sign in/, menu: 'Menu', signOut: 'Sign out' },
  fr: { email: 'Courriel', password: 'Mot de passe', signIn: /^Se connecter/, menu: 'Menu', signOut: 'Se déconnecter' },
} as const;
export type Lang = keyof typeof LABELS;

/** Signs in through the form, as a parent would, and waits for the family's Today. */
export async function signIn(page: Page, email = SEED.ana, lang: Lang = 'en', next?: string) {
  const l = LABELS[lang];
  await page.goto(next ? `/login?next=${encodeURIComponent(next)}` : '/login');
  await page.getByLabel(l.email).fill(email);
  await page.getByLabel(l.password).fill(SEED.password);
  await page.getByRole('button', { name: l.signIn }).click();
  await page.waitForURL(next ?? '**/family');
}

/** On a phone the navigation sits behind "Menu"; on a desktop it is always open. */
export async function openNav(page: Page, lang: Lang = 'en') {
  const menu = page.getByRole('navigation').getByRole('button', { name: LABELS[lang].menu, exact: true });
  // The shell renders after /v1/me; wait for it before deciding whether the menu is folded.
  await expect(page.getByRole('navigation')).toBeVisible();
  if (await menu.isVisible()) await menu.click(); // it then reads "Close"
}

export async function signOut(page: Page, lang: Lang = 'en') {
  await openNav(page, lang);
  await page.getByRole('button', { name: LABELS[lang].signOut }).click();
}
