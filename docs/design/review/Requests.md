# Requests and alerts: board checklist (OK-150b)

- **Board:** [`Requests.dc.html`](../screens/Requests.dc.html)
- **Screen:** `/family/requests` · **Stories:** OK-123, OK-124, OK-133, OK-135
- **State shown:** Ana with Maya’s open request (mocked list); the seed’s alerts below.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back to Today and the large title “Requests and alerts”, as drawn.
- [x] The waiting request card first: initial, “Maya asks for more time”, “2 min ago · … left today”, the note, the answers, the optional note to Maya.
- [x] “Earlier today” and older days after it, newest first, each alert with its child’s initial, title, body and time.

## Copy

- [x] “Maya asks for more time”, the quoted note, “Earlier today” match (checked live).
- [x] “+15 min”, “+30 min”, “Not now”, “Add a note for Maya (optional)” match; PRD wins: “+60 min” added (FR-36), annotated O-7.5.
- [x] Alert lines use the board’s forms (“You allowed it. It is on the always-allowed list now.”, “It may be off or out of battery.”) where the seed has those kinds (OK-135).
- [x] The Places alert is R2: annotated O-7.6.

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] Phones: the answers in a sheet with bottom buttons (NFR-21); desktop: in the card (checked live on both).
- [x] Answered, expired, and the stale and failed answers (shared DoD 8; `requests.spec`).
- [x] Removal request (“Leo tried to turn off Openkin…” with Review) opens Allow removal (OK-163b, server lane).

## Annotations on the board (O-7)

- [x] `O-7.5` is on the board (`data-annotation="O-7.5"`).
- [x] `O-7.6` is on the board (`data-annotation="O-7.6"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/Requests/desktop-chromium.png](screenshots/Requests/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/Requests/iPhone-14.png](screenshots/Requests/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/Requests/Pixel-7.png](screenshots/Requests/Pixel-7.png)
