# Rules: board checklist (OK-150b)

- **Board:** [`Rules.dc.html`](../screens/Rules.dc.html)
- **Screen:** `/family/rules` · **Stories:** OK-114, OK-127, OK-128, OK-129, OK-164
- **State shown:** Ana on Rules, the Everyone tab.
- **Reviewed:** 2026-11-03, Batch 2b wave D, against the PRD (PRD wins on copy) and `docs/design/design-system.md` (tokens). Each item is checked: “matches” or a recorded, annotated or accepted deviation.

## Section order

- [x] Large title “Rules”, then the whose-rules control “Everyone | Maya | Leo | Sam” (a tab list), as drawn (the board shows two children).
- [x] “Daily screen time” with Edit and the seven day bars, as drawn.
- [x] Then Bedtime, School (routines), Apps, Websites, Asking for more time, as drawn; a Pause section, not on the board, sits between Websites and Asking for more time (built on Rules; recorded for the designer).
- [x] Removal protection in its own “Protection” section, then the footer “Your children see these rules on their devices, word for word.”

## Copy

- [x] “Every day, 8:30 pm – 7:00 am” and “Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed” match the board word for word.
- [x] “Adult sites blocked · SafeSearch on” matches; the seed adds “· 1 site always allowed”.
- [x] “Your children see these rules on their devices, word for word.” matches (checked live); annotated O-7.7.
- [x] Deviation, accepted (OK-114): a description under the title and the save bar (“All changes saved.”, Discard, Save rules): the page is an editable form, not a settings list (OK-164 notes).

## Tokens

- [x] Background `bg.grouped` #F2F2F7, cells `bg.cell` #FFFFFF in inset grouped sections with radius 10 and 16 px margins (design-system §1; `hig.spec` asserts the background and tint).
- [x] Tint #B4460C on links, plain buttons, the selected tab and filled buttons; destructive #D70015 only on destructive actions.
- [x] System font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Text", …, Inter, system-ui`); no Google Fonts request (`hig.spec`, NFR-5).
- [x] Large title (34/41, 700) at the top of the content; section headers are uppercase Footnote in `label.secondary` #6C6C70.
- [x] Phones: the tab bar Today · Rules · Places · Family; ≥ 1024 px: the 260 px sidebar in place of the tab bar (`hig.spec`, NFR-21). No drawn status bar or home indicator (canvas only).
- [x] Touch targets ≥ 44 × 44 on phones (shared DoD 5; the screen’s own spec).

## States

- [x] A child’s tab shows “Maya differs” on rows that differ (OK-114; `rules.spec`).
- [x] Saving: 409 stale save and network failure messages (shared DoD 8; `rules.spec`).
- [x] Removal protection “On” / “On for 1 of 2 devices” (OK-164).

## Annotations on the board (O-7)

- [x] `O-7.7` is on the board (`data-annotation="O-7.7"`).

## Screenshots

Taken by `tests/e2e/specs/board-review.spec.ts` with `BOARD_SCREENSHOTS=1`, device scale factor 2 (phones: the viewport the board frames; desktop: the whole page).

- desktop Chromium (1280 px, sidebar): [screenshots/Rules/desktop-chromium.png](screenshots/Rules/desktop-chromium.png)
- iPhone 14 (390 px, tab bar): [screenshots/Rules/iPhone-14.png](screenshots/Rules/iPhone-14.png)
- Pixel 7 (412 px, tab bar): [screenshots/Rules/Pixel-7.png](screenshots/Rules/Pixel-7.png)
