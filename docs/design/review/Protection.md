# Removal protection: board checklist (OK-150b)

- **Board:** [`Protection.dc.html`](../screens/Protection.dc.html)
- **Screen:** `/family/protection` · **Stories:** OK-164
- **State shown:** Maya’s MacBook protected, Sam’s laptop not protected yet (device list mocked to the board’s two states).
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] The large title “Removal protection” and the intro, as drawn.
- [x] One section per child with each device, its state line and its action; then “Your parent code”; then the honest footer, as drawn.

## Copy

- [x] “Protected. Only a parent can remove Openkin from Maya’s account. A Mac admin can still remove it.” carries the board’s line; annotated O-7.10.
- [x] “Not protected yet. Sam can remove Openkin from this device.” with Turn on, as the board’s Leo row.
- [x] “Use it on a device to allow a removal when you’re not online. Each code works once.” matches (checked live).
- [x] Deviation, raised to the designer: the footer ends “we tell you.”; the board’s “…and Maya or Leo” is not what the parent app does (the child side is E2).
- [x] Deviation, accepted (OK-164): the intro reads “Only a parent can remove Openkin from a protected device. Your children can always see that Openkin is on.”

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Waiting for the device to confirm (CC-2), turned off, consent lock (`removal-protection.spec`).
- [x] Controls: On ✓ / Turn on, plus Allow removal and Turn off as plain buttons, each through a confirmation and step-up (OK-164 decision).
- [x] The macOS “managed” notice explanation is still to draw: annotated O-7.11.

## Annotations on the board (O-7)

- [x] `O-7.10` is on the board (`data-annotation="O-7.10"`).
- [x] `O-7.11` is on the board (`data-annotation="O-7.11"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/Protection/desktop-chromium.png](screenshots/Protection/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/Protection/iPhone-14.png](screenshots/Protection/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/Protection/Pixel-7.png](screenshots/Protection/Pixel-7.png)
