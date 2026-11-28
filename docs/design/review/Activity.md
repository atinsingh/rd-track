# Maya’s activity (under 13): board checklist (OK-150b)

- **Board:** [`Activity.dc.html`](../screens/Activity.dc.html)
- **Screen:** `/family/children/:id/activity` · **Stories:** OK-136, OK-137
- **State shown:** Ana opens Maya’s activity, Today.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back to Maya’s day, the large title “Maya’s activity”, as drawn.
- [x] The period control (Today | 7 days), then the tabs, then the list, then the footer, as drawn.

## Copy

- [x] “Today”, “Blocked”, “Maya can see this same list.” and “Messages and posts are never shown.” match (checked live).
- [x] PRD wins (FR-43): tabs “Websites | Apps and social”; annotated O-7.4.
- [x] Site rows: domain, category meta (“School · always allowed”, “Other · 1 try”), time or “Blocked”, as drawn.
- [x] The footer names the devices the list comes from (“From Maya’s MacBook.”), as the board does.

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Seven days (`activity.spec`).
- [x] No activity yet and a teen (TeenActivity board).

## Annotations on the board (O-7)

- [x] `O-7.4` is on the board (`data-annotation="O-7.4"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/Activity/desktop-chromium.png](screenshots/Activity/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/Activity/iPhone-14.png](screenshots/Activity/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/Activity/Pixel-7.png](screenshots/Activity/Pixel-7.png)
