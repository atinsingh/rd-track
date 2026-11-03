# Sam’s activity (teen): board checklist (OK-150b)

- **Board:** [`TeenActivity.dc.html`](../screens/TeenActivity.dc.html)
- **Screen:** `/family/children/:id/activity` · **Stories:** OK-136, OK-138
- **State shown:** Ana opens Sam’s activity, Today.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back link and the large title “Sam’s activity”; the “TEEN · 15” badge and the explanation first, as drawn.
- [x] “Today” with time “of” the budget, then “Time by category” with a bar per category, then the blocked line, then the footer.

## Copy

- [x] “TEEN · 15” and “Since Sam turned 13 you see time by category only: not the apps, sites or videos.” match (checked live); PRD wins: no “Blocked attempts still show.” (FR-44), annotated O-7.2.
- [x] PRD wins (FR-44): “Blocked today: 1 try · Sam saw the block page”, a total count only; annotated O-7.1.
- [x] Category names and times, bars with a text value (img name “Games, 1 h 40, 48%”).
- [x] No app, site or title string of Sam’s anywhere in the page (OK-150a sweep; `teen-activity.spec`).

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] The “Talk about it” link absent until OK-182; annotated O-7.3.
- [x] Seven days (`teen-activity.spec`).

## Annotations on the board (O-7)

- [x] `O-7.1` is on the board (`data-annotation="O-7.1"`).
- [x] `O-7.2` is on the board (`data-annotation="O-7.2"`).
- [x] `O-7.3` is on the board (`data-annotation="O-7.3"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/TeenActivity/desktop-chromium.png](screenshots/TeenActivity/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/TeenActivity/iPhone-14.png](screenshots/TeenActivity/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/TeenActivity/Pixel-7.png](screenshots/TeenActivity/Pixel-7.png)
