# Add a child: board checklist (OK-150b)

- **Board:** [`AddChild.dc.html`](../screens/AddChild.dc.html)
- **Screen:** `/family/children/new` · **Stories:** OK-140, OK-141
- **State shown:** Maya, May 2014, Québec typed in (clock fixed on 3 Nov 2026).
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Back, “Step 1 of 3”, the large title “Add a child”, the birth-month sentence, as drawn.
- [x] Name, then Birth month, Year and “Where Maya lives”, then the Québec hint, then Colour, then the age sentence and Continue at the bottom, as drawn.
- [x] Language is added after the place (OK-141 AC7, the child’s language).

## Copy

- [x] “Step 1 of 3”, “We ask for the birth month only, to know when their rules can grow up with them.”, “Where Maya lives”, “In Québec, teen settings start at 14.”, “Colour”, “Continue” match (checked live).
- [x] Decision (OK-141; Openkin stores no gender): “Maya is 12. At 14 (the age in Québec) Maya gets teen settings: you see less detail, and they can suggest rule changes.” for the board’s “she”.
- [x] Colour names Amber, Teal, Rose, Sky, Lime, Violet (the board’s “Plum” is the app’s Violet, OK-140’s palette).

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] 18 or older, a sixth child, an empty name (`add-child.spec`).
- [x] French hints (`add-child.spec`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/AddChild/desktop-chromium.png](screenshots/AddChild/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/AddChild/iPhone-14.png](screenshots/AddChild/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/AddChild/Pixel-7.png](screenshots/AddChild/Pixel-7.png)
