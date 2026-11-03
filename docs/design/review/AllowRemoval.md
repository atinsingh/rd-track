# Allow removal?: board checklist (OK-150b)

- **Board:** [`AllowRemoval.dc.html`](../screens/AllowRemoval.dc.html)
- **Screen:** `/family/protection (Allow removal sheet)` · **Stories:** OK-164
- **State shown:** The sheet for Maya’s MacBook, opened from Removal protection.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Sheet: Cancel on the left, the title “Allow removal?” centred, as drawn.
- [x] The device row, then “How” with the two choices, then the sentence, then the filled confirm button and “Don’t allow” at the bottom, as drawn.

## Copy

- [x] “Allow removal?”, “How”, “Show a one-time parent code”, “Allow for 10 minutes”, “Don’t allow” match (checked live).
- [x] “Allow for 10 minutes on this device” for the board’s “…on this tablet”: the sheet names any device kind.
- [x] No child’s note here: opened from the device page; from a removal request it shows the note (OK-163b, server lane).

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Step-up “Confirm it’s you” before either way when the sign-in is older than 5 minutes: annotated O-7.12.
- [x] Allowed until a time; the code shown once and cleared on close (`removal-protection.spec`).
- [x] No parent code for iOS devices (FR-87).

## Annotations on the board (O-7)

- [x] `O-7.12` is on the board (`data-annotation="O-7.12"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/AllowRemoval/desktop-chromium.png](screenshots/AllowRemoval/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/AllowRemoval/iPhone-14.png](screenshots/AllowRemoval/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/AllowRemoval/Pixel-7.png](screenshots/AllowRemoval/Pixel-7.png)
