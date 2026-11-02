# ADR-0017: Openkin's apps follow Apple's Human Interface Guidelines

- **Status:** accepted (2026-11-02); **rev 1 (2026-11-02, after 01-prd-v1.4-review)**. Supersedes the visual tokens of brief "Design" and PRD NFR-22 v1.3.1 (the retired cream and Figtree look). Rev 1 applies the decisions in `01-prd-v1.4-resolutions.md` for V14-14 – V14-16 and V14-18 – V14-21: platform controls on Android and Windows, contrast fixes, bottom primary actions and the 1024 px sidebar, self-hosted Inter, canvas-only status bar and home indicator, and the email templates in OK-162.
- **Date:** 2026-11-02
- **Deciders:** product owner (decision), design, engineering lead

## Context
The first canvas (2026-10-31) used a custom look: cream backgrounds, Figtree, rounded custom cards and a custom tab bar. On 2026-11-02 the owner decided that the apps should follow an Apple-style design system. Most target parents use iPhones (persona Ana; the PWA is installed to the home screen), and R3 adds native iOS apps. An app that behaves like Settings or Screen Time is easier to trust and to learn, and it costs less to build natively.

## Decision drivers
- Familiarity for iPhone parents and children, and one look across the PWA and the native apps.
- Accessibility:
  - Dynamic Type;
  - 44-pt targets;
  - contrast of 4.5:1 or more, so secondary text uses solid `#6C6C70`, not iOS's 60% alpha grey;
  - dark mode, with the same contrast rules (rev 1: filled tint buttons use ink text in dark mode);
  - the brand lamp colour is decorative only, never the only signal (rev 1).
- PRD NFR-21: primary actions sit in the bottom 40% of a phone viewport, and a side bar is used at 1024 px and wider (rev 1).
- The brand must stay recognisable without custom chrome.
- Android and Windows users must not feel they're in an iPhone emulator.

## Options considered
1. **Keep the custom brand look.** It's distinctive, but every platform needs custom components and it's unfamiliar.
2. **Apple HIG everywhere, branded through the tint.** Familiar and well documented, and native iOS and macOS components come free. On Android, the layout and tokens stay, while navigation and OS screens follow the platform.
3. **A native design system per platform** (HIG on Apple, Material 3 on Android, Fluent on Windows). Each is the most native on its platform, but there are three designs to keep in step, and the PWA has to pick one anyway.

## Decision
Option 2. `docs/design/design-system.md` is the spec, covering:
- tokens (light and dark), the type scale and the layout;
- component snippets for the canvas;
- platform surfaces (the macOS menu bar extra, computer lock screens).

**What changes:**
- **Tint:** the brand appears as the tint `#B4460C` (5.49:1 on white, 4.92:1 on `bg.grouped`), the lamp accent `#F5A524` (non-text and decorative only) and the app icon.
- **Contrast (rev 1):** in dark mode, filled buttons use **ink text** on `#FF8A4C`; the low-time progress fill stays in the tint and adds the text label "Almost out" (never the lamp); badge dots use the tint; the lamp always sits next to a text label and is never the only signal.
- **Screens:** they use the grouped background `#F2F2F7`, inset grouped lists, large titles, the HIG tab bar, sheets and alerts.
- **Font:** the system font stack (SF Pro; Inter on non-Apple systems).
- **Retired:** Figtree and cream.
- **Child lock surfaces:** they keep the ink `#0B0C0F` surface, with `#FF8A4C` tint text on it.
- **Android (rev 1):** the HIG layout and tokens, with **Material-standard** switches, back navigation (the system back gesture, and a top app bar with no duplicate back label) and dialogs, edge-to-edge insets, and Android's own permission and settings screens (Openkin never imitates them).
- **Windows (rev 1):** the HIG layout and tokens, with **Fluent** controls: window chrome, dialogs, focus rings and the Windows tray menu.
- **Phones (rev 1, NFR-21):** primary actions are filled bottom buttons, which the HIG allows; a confirm in a sheet's navigation bar is optional and never the only way to confirm.
- **Wide screens (rev 1):** at 1024 px and wider, the PWA uses a HIG sidebar (the iPadOS/macOS source list, 260 px) instead of the tab bar.
- **Fonts (rev 1):** production bundles a self-hosted, subset Inter; no Google Fonts request (NFR-5).
- **The parent PWA (`apps/web`):** it re-bases its tokens in E1 Batch 2 (OK-162), before the Batch 2 screens are built. **Rev 1:** the shipped `apps/web` token file and the family **email templates** (`apps/api/src/email/templates.ts`, which still carry the old look) also move to the HIG tokens in OK-162, which has an AC for the email templates. That is the only rework.
- **Status bar and home indicator (rev 1):** canvas-only, to frame the phone; never drawn in the PWA or the native builds.

The design canvas is the UI reference ("Openkin app designs"), restyled on 2026-11-02 (commit 3a417c8, the copies in `docs/design/screens/`), with three new screens: Protection, Allow removal and Can't remove (ADR-0016).

## Consequences
- **Positive:**
  - native iOS and macOS apps use system components directly;
  - accessibility and dark mode come from the platform;
  - parents recognise the patterns.
- **Negative:**
  - the look is less distinctive, so the brand relies on the tint, the icon and the voice;
  - the PWA needs care not to look like a fake native app (no fake status bar or home indicator in the web or native builds; the canvas shows them only to frame the phone);
  - Android and Windows mix platform controls into the HIG layout, so each control's platform variant is specified in `design-system.md` §0;
  - SF Symbols can't be shipped on the web, so the web uses look-alike line glyphs.
- **Follow-ups:**
  - OK-162 (web tokens, email templates, the 1024 px sidebar);
  - native component mapping notes for E2 (Tauri), E5 (Android) and E8 (SwiftUI);
  - the NFR-22 per-board checklist uses the new boards.

## Links
PRD NFR-5, NFR-21, NFR-22; brief "Design"; `01-prd-v1.4-review.md`, `01-prd-v1.4-resolutions.md`; `docs/design/design-system.md`; `docs/design/screens/`; ADR-0002 (parent PWA first), ADR-0003 (native child apps).
