# ADR-0017: Openkin's apps follow Apple's Human Interface Guidelines

- **Status:** accepted (2026-11-02). Supersedes the visual tokens of brief "Design" and PRD NFR-22 v1.3.1 (cream `#FFF7EC`, Figtree).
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
  - dark mode.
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
- **Tint:** the brand appears as the tint `#B4460C`, the lamp accent `#F5A524` (non-text only) and the app icon.
- **Screens:** they use the grouped background `#F2F2F7`, inset grouped lists, large titles, the HIG tab bar, sheets and alerts.
- **Font:** the system font stack (SF Pro; Inter on non-Apple systems).
- **Retired:** Figtree and cream.
- **Child lock surfaces:** they keep the ink `#0B0C0F` surface, with `#FF8A4C` tint text on it.
- **Android:** the system back gesture, edge-to-edge insets, and Android's own permission and settings screens (Openkin never imitates them).
- **Windows:** the tray menu is the Windows one, and the window keeps the HIG controls.
- **The parent PWA (`apps/web`):** it re-bases its tokens in E1 Batch 2 (OK-162), before the Batch 2 screens are built, so no built screen has to be redone.

The design canvas is the UI reference ("Openkin app designs"), restyled on 2026-11-02, with three new screens: Protection, Allow removal and Can't remove (ADR-0016).

## Consequences
- **Positive:**
  - native iOS and macOS apps use system components directly;
  - accessibility and dark mode come from the platform;
  - parents recognise the patterns.
- **Negative:**
  - the look is less distinctive, so the brand relies on the tint, the icon and the voice;
  - the PWA needs care not to look like a fake native app (no fake status bar in the web build; the canvas shows one only to frame the phone);
  - SF Symbols can't be shipped on the web, so the web uses look-alike line glyphs.
- **Follow-ups:**
  - OK-162 (web tokens);
  - native component mapping notes for E2 (Tauri), E5 (Android) and E8 (SwiftUI);
  - the NFR-22 per-board checklist uses the new boards.

## Links
PRD NFR-21, NFR-22; brief "Design"; `docs/design/design-system.md`; `docs/design/screens/`; ADR-0002 (parent PWA first), ADR-0003 (native child apps).
