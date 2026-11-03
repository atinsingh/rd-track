# Parent: Today: board checklist (OK-150b)

- **Board:** [`ParentToday.dc.html`](../screens/ParentToday.dc.html)
- **Screen:** `/family` · **Stories:** OK-120, OK-121, OK-149, OK-158
- **State shown:** Ana signed in; Maya’s request for 15 more minutes (mocked list) as on the board.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Date above the large title, then the family name “The Morenos”, as drawn.
- [x] The waiting request banner (“Maya asks for 15 more minutes”, her note) comes before the children’s cards, as drawn.
- [x] One card per child in the family’s order: initial on the child’s colour, name, “12 · Maya’s MacBook online”, time left “of” the budget, the meter, up to three apps.
- [x] The privacy footer (“We never read messages…”) after the cards: not on the board, from PRD FR-5 (OK-121).

## Copy

- [x] “Maya asks for 15 more minutes”, ““Finishing my Minecraft build with Zoe””, “Answer”, “left of 2 h” match the board (checked live by `board-review.spec`).
- [x] A teen’s card (Sam) adds “Teen” and his top categories, never apps (FR-5; the board shows two under-13 children).
- [x] Numbers as the content rules write them (“58 min”, “1 h 30”).
- [x] Deviation, accepted: “Out of time for today” and Leo’s “No devices yet. Add Leo’s computer to see today here.” come from the seed’s state (no time left, no devices), not from the board’s values.

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] A request waiting: the banner with Answer, which opens Requests and alerts on that request (OK-121 AC3).
- [x] No devices: the connect line instead of time and meter (Leo).
- [x] Offline and stale data: the notice naming the day (CCb-10; `today.spec`).

## Annotations on the board (O-7)

- [x] `O-7.9` is on the board (`data-annotation="O-7.9"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/ParentToday/desktop-chromium.png](screenshots/ParentToday/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/ParentToday/iPhone-14.png](screenshots/ParentToday/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/ParentToday/Pixel-7.png](screenshots/ParentToday/Pixel-7.png)
