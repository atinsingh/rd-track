import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * OK-150b AC1 (NFR-22; shared DoD 6): every E1 board has, in the review folder
 * (`docs/design/review/`), its checked list and a Playwright screenshot per profile, and every
 * annotation of stories §9 O-7 is present on its board. The screenshots are written by
 * `tests/e2e/specs/board-review.spec.ts` (BOARD_SCREENSHOTS=1), which also checks each board's
 * matching copy on the live page.
 */
const ROOT = path.resolve(__dirname, '../../../..');
const SCREENS = path.join(ROOT, 'docs/design/screens');
const REVIEW = path.join(ROOT, 'docs/design/review');

interface Manifest {
  projects: string[];
  boards: { board: string; route: string; stories: string[] }[];
  annotations: { id: string; board: string; about: string }[];
}
const manifest = JSON.parse(fs.readFileSync(path.join(REVIEW, 'boards.json'), 'utf8')) as Manifest;

/** The E1 (parent app) boards; the child phone and computer boards are E2 and E3. */
const E1 = ['ParentToday', 'ChildDay', 'Rules', 'Requests', 'Activity', 'TeenActivity', 'AddChild', 'ConnectDevices', 'Protection', 'AllowRemoval'];
/** Stories §9 O-7, one id per annotation it lists (the manifest says which board holds each). */
const O7 = ['O-7.1', 'O-7.2', 'O-7.3', 'O-7.4', 'O-7.5', 'O-7.6', 'O-7.7', 'O-7.8', 'O-7.9', 'O-7.10', 'O-7.11', 'O-7.12', 'O-7.13', 'O-7.14'];
/** Each Playwright project's CSS viewport width (tests/e2e/playwright.config.ts), shot at scale 2. */
const WIDTH: Record<string, number> = { 'desktop-chromium': 1280, 'iPhone-14': 390, 'Pixel-7': 412 };

const read = (p: string) => fs.readFileSync(p, 'utf8');
const pngWidth = (file: string) => {
  const b = fs.readFileSync(file);
  expect(b.subarray(0, 8).toString('hex'), `${file} is a PNG`).toBe('89504e470d0a1a0a');
  return b.readUInt32BE(16);
};

describe('the review manifest', () => {
  it('lists every E1 board, each with its board file', () => {
    expect(manifest.boards.map((b) => b.board).sort()).toEqual([...E1].sort());
    for (const { board } of manifest.boards) expect(fs.existsSync(path.join(SCREENS, `${board}.dc.html`)), board).toBe(true);
    expect(manifest.projects).toEqual(Object.keys(WIDTH));
  });
  it('places every O-7 annotation on a board', () => {
    expect(manifest.annotations.map((a) => a.id)).toEqual(O7);
    for (const a of manifest.annotations) expect(fs.existsSync(path.join(SCREENS, `${a.board}.dc.html`)), a.id).toBe(true);
  });
});

describe.each(manifest.boards.map((b) => b.board))('%s', (board) => {
  it('has its checklist, every item checked, on section order, copy, tokens and states', () => {
    const file = path.join(REVIEW, `${board}.md`);
    expect(fs.existsSync(file), `${board}.md`).toBe(true);
    const md = read(file);
    expect(md).toContain(`../screens/${board}.dc.html`);
    for (const heading of ['Section order', 'Copy', 'Tokens', 'States', 'Screenshots']) expect(md, heading).toMatch(new RegExp(`^## ${heading}`, 'm'));
    expect(md.match(/^- \[x\] /gm)?.length ?? 0, 'checked items').toBeGreaterThanOrEqual(8);
    expect(md, 'an unchecked item').not.toMatch(/^- \[ \] /m);
  });

  it('has a screenshot per profile at scale 2, linked from the checklist', () => {
    const md = read(path.join(REVIEW, `${board}.md`));
    for (const project of manifest.projects) {
      const file = path.join(REVIEW, 'screenshots', board, `${project}.png`);
      expect(fs.existsSync(file), `${board}/${project}.png`).toBe(true);
      expect(pngWidth(file), `${board}/${project}.png width`).toBe(WIDTH[project]! * 2);
      expect(md).toContain(`screenshots/${board}/${project}.png`);
    }
  });
});

describe('the O-7 annotations on the boards', () => {
  it.each(manifest.annotations.map((a) => [a.id, a.board] as const))('%s is on %s, outside the drawn board', (id, board) => {
    const html = read(path.join(SCREENS, `${board}.dc.html`));
    const drawn = html.slice(html.indexOf('<x-dc>'), html.indexOf('</x-dc>'));
    const m = html.match(new RegExp(`<p data-annotation="${id.replace(/\./g, '\\.')}">([^<]{20,})</p>`));
    expect(m, `${id} on ${board}`).not.toBeNull();
    expect(drawn).not.toContain(`data-annotation="${id}"`);
  });
});
