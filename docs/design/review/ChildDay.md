# Parent: Maya’s day: board checklist (OK-150b)

- **Board:** [`ChildDay.dc.html`](../screens/ChildDay.dc.html)
- **Screen:** `/family/children/:id` · **Stories:** OK-130, OK-131, OK-128
- **State shown:** Ana opens Maya’s day from Today.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back to Today, the date, the large title “Maya’s day”, as drawn.
- [x] “Screen time” section first: time “of” the budget, the meter, the devices line.
- [x] “Apps today” next: one row per app with its rule note (when a rule applies) and time.
- [x] The links section last: “Maya’s activity”, “Maya’s rules”, “Maya’s settings”.

## Copy

- [x] “Screen time”, “2 h 17 of 2 h” (the board’s “2 h 35 of 3 h” with the seed’s numbers), “Apps today”, “Maya’s rules” match (checked live).
- [x] The devices line “Maya’s MacBook online” follows the board’s “MacBook online · iPhone last seen 4 min ago” form (the seed has one device).
- [x] PRD wins (OK-131 AC1): the board’s “Sites and videos” link is “Maya’s activity”.
- [x] Rule notes (“Always allowed”, “Limit 1 h 30 a day”) show only when a rule applies; the seed gives Maya none, so this screenshot has none (OK-130 AC2 covers the words).

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Stretch controls (Pause now, +15 min today, the hourly timeline) absent, not disabled (OK-131 AC4): annotated O-7.8.
- [x] Teen: categories, no apps (OK-131 AC2; `child-day.spec` DOM tier test).
- [x] No usage yet (“Nothing used yet today.”) and the 404 state (“This child is no longer in your family.”) (`child-day.spec`).

## Annotations on the board (O-7)

- [x] `O-7.8` is on the board (`data-annotation="O-7.8"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/ChildDay/desktop-chromium.png](screenshots/ChildDay/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/ChildDay/iPhone-14.png](screenshots/ChildDay/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/ChildDay/Pixel-7.png](screenshots/ChildDay/Pixel-7.png)
