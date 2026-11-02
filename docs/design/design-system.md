# Openkin design system: Apple Human Interface Guidelines

**Status:** adopted 2026-11-02 (owner decision; ADR-0017). **Rev 1 (2026-11-02, after `01-prd-v1.4-review.md`):** platform controls on Android and Windows (§0), contrast fixes (tint ratio, dark-mode filled buttons, progress, badges, lamp), bottom primary actions and the 1024 px sidebar (NFR-21), self-hosted Inter, and the status bar and home indicator as canvas-only; decisions in `sdlc-openkin/01-prd-v1.4-resolutions.md` (V14-15, V14-16, V14-18 – V14-21). **Rev 2 (2026-11-02, after `sdlc-openkin/01-prd-v1.4-recheck.md`, RC14-6, RC14-8, RC14-10):** the missing dark values (`success`, `tint.pressed`, `on-tint`, `lamp`, `label.tertiary`), matching the shipped `apps/web/src/styles/tokens.css`; the standard-account computer line on Can't remove; the macOS "managed" notice. **Rev 3 (2026-11-02, PRD v1.4.3, owner decision, Q-19 closed):** the Android Can't remove surface is Openkin's guard sheet (§5).
**Applies to:**
- the parent app (the PWA in R1, and the native app later);
- the child phone app;
- the child computer app on macOS and Windows;
- onboarding.

Openkin's apps follow Apple's Human Interface Guidelines (HIG) for structure, type, controls and motion. The Openkin brand appears through the **tint colour**, the app icon and the lamp accent; it does not appear through custom chrome. When a pattern is not covered here, do what a first-party iOS app (Settings, Screen Time, Health) does.

## 0. Platforms (rev 1)

The layout, tokens, type scale, copy and information architecture are the same everywhere. The **controls** follow the platform, so Android and Windows users never feel they are in an iPhone emulator.

| Platform | Controls | Navigation and chrome |
|---|---|---|
| iOS, iPadOS, macOS, the PWA | HIG controls as in §2 | HIG navigation bar, tab bar (phones) or sidebar (≥ 1024 px), sheets and alerts |
| **Android** (child app) | **Material-standard** switches, dialogs and progress indicators, themed with these tokens (tint, radii, type) | The system back gesture; a Material top app bar with the screen title and **no duplicate back label** (no "‹ Today"); edge-to-edge insets; Android's own permission and settings screens, which Openkin never imitates |
| **Windows** (computer app) | **Fluent** controls (toggle switches, buttons, dialogs, focus rings), themed with these tokens | Windows window chrome and title bar; the Windows tray menu; Fluent dialogs |

Inside each platform's controls, the content stays as in §2: inset grouped sections, large titles where the platform has them, and the same copy.

## 1. Tokens

### Colour (light)

| Token | Value | Use |
|---|---|---|
| `bg.grouped` | `#F2F2F7` | Screen background (systemGroupedBackground) |
| `bg.cell` | `#FFFFFF` | Cells and cards in inset grouped lists |
| `bg.bar` | `rgba(249,249,249,0.94)` with `backdrop-filter: blur(20px)` | Tab bar, a scrolled navigation bar, toolbars |
| `label` | `#000000` | Primary text |
| `label.secondary` | `#6C6C70` | Secondary text. It is solid, not iOS's 60% alpha, so it keeps ≥ 4.5:1 on `bg.grouped`. |
| `label.tertiary` | `#8E8E93` | **Non-text only:** chevrons, placeholder glyphs |
| `separator` | `#C6C6C8` | Hairlines, 0.5px. In cells they are inset to the text's leading edge. |
| `fill` | `#E5E5EA` | Progress tracks, the segmented-control track, unselected chips |
| `tint` | `#B4460C` | Openkin orange: links, plain buttons, selected tab, filled buttons, switch on-state, progress fill, badge dots. **5.49:1** on white and **4.92:1** on `bg.grouped`. |
| `tint.pressed` | `#8A3409` | Pressed state of tint controls |
| `tint.soft` | `#FBEADF` | Tinted button background (the "gray" button style, tinted) |
| `lamp` | `#F5A524` | Brand accent, **decorative only**: always next to a text label, never the only signal, never text on light, and never a badge dot or progress fill (rev 1; it is 2.04:1 on white) |
| `destructive` | `#D70015` | Destructive text and buttons (iOS accessible red) |
| `success` | `#1F7A35` | Success text and check glyphs. It is 5.4:1 on white and 4.8:1 on `bg.grouped`; iOS's accessible green `#248A3D` is 4.4:1 on white, so it is not used for text. |
| `ink` | `#0B0C0F` | Full-screen child lock surfaces (time's up, bedtime) |

Child identity colours are unchanged: Maya `#B4460C`, Leo `#0E7490`, Sam `#7C3AED`, Ada `#8E4F7A`.

### Colour (dark)

Dark mode is required in the native apps. The design canvas shows light mode only.

| Token | Dark value |
|---|---|
| `bg.grouped` | `#000000` |
| `bg.cell` | `#1C1C1E` |
| `bg.bar` | `rgba(30,30,30,0.94)` |
| `label` | `#FFFFFF` |
| `label.secondary` | `#AEAEB2` |
| `separator` | `#38383A` |
| `fill` | `#2C2C2E` |
| `tint` | `#FF8A4C` |
| `tint.soft` | `#3A2015` |
| `destructive` | `#FF6961` |
| `success` | `#30D158` (rev 2): 10.39:1 on `#000000`, 8.42:1 on `#1C1C1E` |
| `tint.pressed` | `#FFA574` (rev 2): lighter than the dark tint, so a pressed control stays ≥ 4.5:1 on dark cells (8.82:1 on `#1C1C1E`) |
| `on-tint` | `#0B0C0F` (rev 2): ink text on filled tint buttons (8.37:1 on `#FF8A4C`); the light value is `#FFFFFF` |
| `lamp` | `#F5A524`, unchanged (rev 2): decorative only, as in light mode |
| `label.tertiary` | `#8E8E93`, unchanged (rev 2): non-text only (5.22:1 on `#1C1C1E`) |

**Filled buttons in dark mode (rev 1):** `background: #FF8A4C` with **ink** text `#0B0C0F` (8.37:1), never white (white on `#FF8A4C` is 2.34:1). This is the same rule as the ink surfaces (§3), applied to every dark screen.

### Type

Use San Francisco through the system font stack. On non-Apple systems, Inter is the fallback. The design files may load it from Google Fonts; **production makes no Google Fonts request** (rev 1; NFR-5 egress test):

`font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", Inter, system-ui, sans-serif;`

**Production uses the system stack only; Inter is used only if it is installed locally** (v1.2 code review, CR1v-10: no font is bundled or fetched, NFR-5).

| Style | Size / line height | Weight | Letter spacing |
|---|---|---|---|
| Large Title | 34 / 41 | 700 | 0.37px |
| Title 1 | 28 / 34 | 700 | 0.36px |
| Title 2 | 22 / 28 | 700 | 0.35px |
| Title 3 | 20 / 25 | 600 | 0.38px |
| Headline | 17 / 22 | 600 | -0.41px |
| Body | 17 / 22 | 400 | -0.41px |
| Callout | 16 / 21 | 400 | -0.32px |
| Subheadline | 15 / 20 | 400 | -0.24px |
| Footnote | 13 / 18 | 400 | -0.08px |
| Caption 1 | 12 / 16 | 400 | 0 |
| Caption 2 | 11 / 13 | 400 | 0.07px |

Big numbers (time left) use Large Title with `font-variant-numeric: tabular-nums`. The native apps support Dynamic Type up to AX5. No text is set in a fixed-height box.

### Layout and shape

- **Phone frame:** 390 × 844 (iPhone 14/15).
- **Spacing:** 16px screen margins; the spacing scale is 4, 8, 12, 16, 20, 24 and 32.
- **Status bar:** 47px, **canvas only** (rev 1).
- **Navigation bar:** 44px, plus 52px for the large title.
- **Tab bar:** 49px, plus 34px for the home indicator in the canvas. In the PWA and native builds the bottom inset is the platform's safe area (`env(safe-area-inset-bottom)` on the web), not a drawn indicator.
- **Status bar and home indicator (rev 1):** drawn in the design canvas only, to frame the phone. They **never** appear in the PWA or the native builds.
- **Wide screens, ≥ 1024 px (rev 1, NFR-21):** the PWA replaces the tab bar with a **sidebar**, the iPadOS/macOS source list:
  - 260px wide, full height, on the leading side, `bg.grouped` with a 0.5px `separator` on its trailing edge;
  - the family name at the top in Headline, then the four destinations (Today, Rules, Places, Family) as rows at least 44px tall with a 22px line glyph and a Body label, 8px side margins and radius 10;
  - the selected row is `tint.soft` with the tint glyph and label (the filled glyph, as in the tab bar); the others are `label` with a `label.secondary` glyph;
  - the content column sits to the right of the sidebar, with the same inset grouped layout as on phones; the large title stays at the top of the content.
- **Inset grouped list:**
  - 16px side margins, 10px corner radius;
  - rows at least 44px tall, 16px leading padding, 11px vertical padding;
  - 35px between sections;
  - section header: Footnote, uppercase, `label.secondary`, 16px from the cell edge and 7px above the cell;
  - section footer: Footnote, `label.secondary`.
- **Corner radii:** cells and cards 10; large cards 16; buttons 12; sheets 10 (top corners); alerts 14; app icons 22.37%.
- **Touch targets:** at least 44 × 44.

## 2. Components

The snippets are the reference markup for the `.dc.html` design files (inline styles, as the canvas requires).

**Status bar** (phone screens in the **design canvas only**; never in the PWA or native builds, rev 1):
```html
<div aria-hidden="true" style="height: 47px; display: flex; align-items: center; justify-content: space-between; padding: 0 28px 0 36px; font-size: 17px; font-weight: 600; letter-spacing: -0.41px"><span>9:41</span><span style="display: flex; gap: 6px; align-items: center"><svg width="18" height="12" viewBox="0 0 18 12"><rect x="0" y="8" width="3" height="4" rx="1" fill="currentColor"/><rect x="5" y="5.5" width="3" height="6.5" rx="1" fill="currentColor"/><rect x="10" y="3" width="3" height="9" rx="1" fill="currentColor"/><rect x="15" y="0" width="3" height="12" rx="1" fill="currentColor"/></svg><svg width="16" height="12" viewBox="0 0 16 12"><path d="M8 2.5c2.3 0 4.4.9 6 2.4l1.1-1.1A10 10 0 0 0 8 1 10 10 0 0 0 .9 3.8L2 4.9a8.5 8.5 0 0 1 6-2.4zm0 3.2c1.4 0 2.7.5 3.7 1.4l1.1-1.1A7 7 0 0 0 8 4.2 7 7 0 0 0 3.2 6l1.1 1.1c1-.9 2.3-1.4 3.7-1.4zm0 3.2c.6 0 1.1.2 1.5.6L8 11 6.5 9.5c.4-.4.9-.6 1.5-.6z" fill="currentColor"/></svg><svg width="27" height="13" viewBox="0 0 27 13"><rect x=".5" y=".5" width="23" height="12" rx="3.5" fill="none" stroke="currentColor" opacity=".35"/><rect x="2" y="2" width="20" height="9" rx="2" fill="currentColor"/><path d="M25 4.5v4c.8-.3 1.3-1.1 1.3-2s-.5-1.7-1.3-2z" fill="currentColor" opacity=".4"/></svg></span></div>
```

**Navigation bar with a large title.** The top row holds the back button (tint chevron plus the previous title) and a trailing tint button; the large title sits below it.
```html
<div style="height: 44px; display: flex; align-items: center; justify-content: space-between; padding: 0 8px">
  <a href="Prev.dc.html" style="display: flex; align-items: center; gap: 2px; min-height: 44px; padding: 0 8px; color: #B4460C; text-decoration: none; font-size: 17px; letter-spacing: -0.41px"><svg width="13" height="21" viewBox="0 0 13 21" aria-hidden="true"><path d="M11 2 2.5 10.5 11 19" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>Today</a>
  <a href="#" style="min-height: 44px; padding: 0 8px; display: flex; align-items: center; color: #B4460C; text-decoration: none; font-size: 17px">Edit</a>
</div>
<h1 style="margin: 0; padding: 3px 16px 8px; font-size: 34px; line-height: 41px; font-weight: 700; letter-spacing: 0.37px">Rules</h1>
```
An inline (small) title is Headline, centred in the 44px row.

**Inset grouped section:**
```html
<section style="margin: 0 16px 35px">
  <h2 style="margin: 0 16px 7px; font-size: 13px; line-height: 18px; font-weight: 400; text-transform: uppercase; color: #6C6C70; letter-spacing: -0.08px">Daily time</h2>
  <div style="background: #FFFFFF; border-radius: 10px; overflow: hidden">
    <!-- rows; every row but the first carries the inset hairline -->
    <a href="X.dc.html" style="display: flex; align-items: center; gap: 12px; min-height: 44px; padding: 11px 16px; color: #000; text-decoration: none; font-size: 17px; letter-spacing: -0.41px">
      <span style="flex: 1">Weekdays</span><span style="color: #6C6C70">3 h</span>
      <svg width="8" height="13" viewBox="0 0 8 13" aria-hidden="true"><path d="m1.5 1.5 5 5-5 5" fill="none" stroke="#8E8E93" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </a>
    <div style="margin-left: 16px; border-top: 0.5px solid #C6C6C8"></div>
    ...
  </div>
  <p style="margin: 7px 16px 0; font-size: 13px; line-height: 18px; color: #6C6C70">Footer text.</p>
</section>
```
A row with an icon has a 29×29 rounded square (radius 7) in a solid colour with a white glyph, as in Settings. The hairline is then inset to 60px.

**Buttons:**
- Filled: `height: 50px; border-radius: 12px; background: #B4460C; color: #FFF; font-size: 17px; font-weight: 600; letter-spacing: -0.41px;` In dark mode: `background: #FF8A4C; color: #0B0C0F` (ink text, rev 1).
- Tinted: the same shape with `background: #FBEADF; color: #B4460C`.
- Plain: a tint-coloured 17px label, at least 44px tall.
- Destructive: plain or tinted, using `#D70015`.

**Primary actions sit at the bottom (rev 1, NFR-21):** on phones, a screen's or a sheet's primary action is a filled button at the bottom, 16px from the sides and above the bottom safe area, inside the bottom 40% of a 360×780 viewport. The HIG allows this, and NFR-21 requires it. A trailing navigation-bar button (such as "Edit") is fine for secondary actions.

**Switch (51 × 31):**
```html
<span role="switch" aria-checked="true" style="width: 51px; height: 31px; border-radius: 16px; background: #B4460C; position: relative; flex: none"><span style="position: absolute; top: 2px; right: 2px; width: 27px; height: 27px; border-radius: 14px; background: #FFF; box-shadow: 0 3px 8px rgba(0,0,0,.15), 0 1px 1px rgba(0,0,0,.16)"></span></span>
```
Off: `background: #E5E5EA`; the knob moves to `left: 2px`. The off track is 1.26:1 on white, as on iOS; the control stays identifiable by its white knob and the knob's shadow, its position, and its `role="switch"` with `aria-checked`. On Android and Windows, use the platform switch (§0).

**Segmented control:**
- the track is `#EEEEEF` with radius 9 and height 32;
- the selected segment is white with radius 7 and `box-shadow: 0 3px 8px rgba(0,0,0,.12), 0 3px 1px rgba(0,0,0,.04)`;
- labels are 13px, weight 600 when selected and 500 otherwise.

**Tab bar:**
```html
<nav aria-label="Main" style="position: absolute; left: 0; right: 0; bottom: 0; height: 83px; box-sizing: border-box; padding: 7px 0 0; background: rgba(249,249,249,0.94); backdrop-filter: blur(20px); border-top: 0.5px solid #C6C6C8; display: grid; grid-template-columns: repeat(4, 1fr)">
  <a href="#" aria-current="page" style="display: flex; flex-direction: column; align-items: center; gap: 2px; color: #B4460C; text-decoration: none; font-size: 10px; font-weight: 500; letter-spacing: 0.1px"><svg width="26" height="26" ...>…</svg>Today</a>
</nav>
```
- The selected tab is tint with a **filled** glyph; the others are `#6C6C70` with an outline glyph.
- The home indicator is a 134 × 5 bar, radius 3, `#000`, centred 8px from the bottom. It appears on every phone screen **in the canvas only**; never in the PWA or native builds (rev 1).
- At ≥ 1024 px the tab bar is replaced by the sidebar (§1, Layout).

**Sheet:**
- the dimmed screen behind it is `rgba(0,0,0,0.4)`;
- the sheet is `bg.grouped` with a 10px top radius and a grabber (36 × 5, `#C6C6C8`, radius 3, 5px from the top);
- the sheet's title bar has Cancel (plain tint) on the left and the title (Headline) centred;
- **the confirming action is a filled button at the bottom of the sheet** on phones (rev 1, NFR-21). A confirming action on the right of the title bar (tint, weight 600) is optional and is never the only way to confirm.

**Alert:**
- 270px wide, radius 14, `rgba(242,242,242,0.92)` with blur;
- the title is Headline and the message is Footnote, both centred;
- the buttons are 44px rows split by hairlines; the preferred button is weight 600.

**Progress (time left):**
- the track is a `#E5E5EA` bar, 8px tall with radius 4, filled in tint (or the child's colour on parent screens);
- below 15 minutes, the fill **stays in the tint** (or the child's colour) and the text label "Almost out" appears next to the time left, so the state is never shown by colour alone (rev 1; a lamp fill on the track was 1.63:1).

**Badges:** a 10px dot in the tint `#B4460C` (5.49:1 on white) with a 2px white ring; a count badge is 18px tall, `#D70015`, with white Caption 1 semibold text. The lamp is never a badge dot (rev 1).

**Icons:**
- simple 1.8–2px-stroke rounded line glyphs, drawn to sit beside SF Symbols;
- filled variants for selected tabs;
- never copy SF Symbols artwork into the web.

## 3. Platform surfaces

- **macOS menu bar extra (tray):** a 320px popover with a translucent `rgba(246,246,246,0.86)` background, blur and radius 10. Body 13px, sections separated by hairlines, a header with an 18px app glyph. Controls are macOS-sized (22px buttons, radius 6).
- **Computer lock screens (time's up, bedtime):** a full-screen `ink` surface with a centred card. The type follows the macOS sizes ×1.5 for distance reading. The actions are a filled tint button and a plain button.
- **Child phone lock surfaces** (and any ink surface):
  - use the **dark** tokens: `#1C1C1E` cells, `#AEAEB2` secondary text, `#38383A` hairlines and the `#FF8A4C` tint (8.4:1 on ink);
  - filled buttons are `#FF8A4C` with **ink** text, because white on `#FF8A4C` is below 3:1 (the same rule applies on every dark screen, §1);
  - the home indicator is white (canvas only).

## 4. Content rules (unchanged)

- Use plain words and sentence case. Never "monitoring" on child surfaces; say what the parent sees.
- Every child surface says what the parent can see.
- Numbers: "3 h 10", "25 min".

## 5. Removal protection surfaces (PRD v1.4.3, FR-7, FR-7b, FR-87)

These screens are part of the canvas:
- **Protection** (parent onboarding): per-device protection status and the step that turns it on. On a Mac, setup explains the macOS "managed" notice that the child's browser profile shows, to the parent and in the child's words (rev 2, PRD FR-7b).
- **Can't remove** (child), per platform (rev 1):
  - **computer, standard account:** Openkin's sheet, "Only a parent can remove Openkin from your account. An adult with this computer's admin password can also remove it." (rev 2, PRD FR-7), with "Ask a parent" and "Enter parent code". The line is shown only while the device's effective protection state is on; otherwise the sheet says "Your parent is told if Openkin is removed.";
  - **Android (rev 3, PRD v1.4.3, Q-19 closed: parity):** Openkin's guard sheet covers the Settings or package-installer screen about Openkin (device-admin deactivation, App info, the uninstall prompt, and Openkin's accessibility, usage access and VPN switches): "Only a parent can remove Openkin", with "Ask a parent" and "Enter parent code", and a line telling the child that their parent can see they tried (PRD FR-7b, FR-59). The child's home line is "Only a parent can remove Openkin." while the device's effective protection state is on; otherwise "Your parent is told if Openkin is removed." Uses Android platform controls inside the HIG layout and tokens (§0);
  - **iOS:** Apple's own prompt, plus an Openkin explanation, "Removing Openkin needs your parent's approval in Family Sharing", with **"Ask a parent" only: no parent-code entry on iOS**. After a lapse, or with protection turned off, Apple's gate stays and the explanation reads "Ask a parent in Family Sharing to approve removing Openkin" (rev 2, PRD FR-7b).
- **Allow removal** (parent): approve a removal for 10 minutes, or show a one-time code (not for iOS devices). Both ask the parent to confirm it is them first (step-up); the allow action is a filled bottom button.
