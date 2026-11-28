# Connect Maya’s devices: board checklist (OK-150b)

- **Board:** [`ConnectDevices.dc.html`](../screens/ConnectDevices.dc.html)
- **Screen:** `/family/connect?child=:id&setup=1` · **Stories:** OK-145, OK-146, OK-110a
- **State shown:** Step 2 of 3 after adding Maya (`?setup=1`).
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back to Add a child, “Step 2 of 3”, the large title “Connect Maya’s devices”, the install sentence, as drawn.
- [x] The four ways in one inset list, then the notice sentence, then Continue and “I’ll do this later” at the bottom, as drawn.
- [x] Added: “One device belongs to one child.” (OK-110a), the school-managed line, and the Protection row (OK-164).

## Copy

- [x] The install sentence, “Chromebook”, “Coming later”, “I’ll do this later” match (checked live).
- [x] Order is computer first (R1 ships computers; FR-17), then Android and iPhone “Coming soon” (`platform_availability`), where the board starts with iPhone.
- [x] Decision (Openkin stores no gender): “…and they can always open it to see what you see.” for the board’s “she”.

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Connected (the computer row “Connected”), as drawn.
- [x] Consent states above the options (OK-146; `connect-consent.spec`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/ConnectDevices/desktop-chromium.png](screenshots/ConnectDevices/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/ConnectDevices/iPhone-14.png](screenshots/ConnectDevices/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/ConnectDevices/Pixel-7.png](screenshots/ConnectDevices/Pixel-7.png)
