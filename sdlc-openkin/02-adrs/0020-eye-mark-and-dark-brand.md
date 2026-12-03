# ADR-0020: The Clear brand family: Clearkin and Clerwork

- Status: Accepted (revision 4, 2026-12-01; owner chose the Open C mark; replaces the eye, dark-gradient and two-window drafts)
- Supersedes: ADR-0018's colour and logo parts. ADR-0018's type scale, spacing and component rules stay.

## Context

One backend now serves two products (ADR-0019): **Clearkin** for families (was Openkin) and **Clerwork** for business time tracking (was RoundDigital Track). Both promise the same thing: the person being supervised sees exactly what the supervisor sees, and nothing is hidden.

Both categories look alike. Parental control apps (Qustodio, Bark, Norton Family) use shields, locks and "protect" blues. Employee-monitoring tools (Hubstaff, Time Doctor, ActivTrak) use corporate-blue dashboards and screenshot grids. Both read as watching someone. An eye mark (revision 1) would have joined that, which is why it was dropped. The owner asked for a plain, flat, Apple-like look, with no gradients.

## Decision

1. **One family, two colours.** Same mark, type and layout, so "Clear" reads as one maker of honest software. Each product has its own colour and tone.
2. **Mark: the Open C.** A heavy rounded "C" for Clear, left open on the right so light gets through. Inside sits a solid dot, and in the opening a lighter dot: two people, the supervisor and the supervised, with nothing walled off between them. Flat shapes, no gradient, no glow. Not a shield, lock, eye or dashboard.
   - App icon: the mark in white (outer dot at 62% opacity) on a product-colour rounded square.
   - Tray and menu bar: the mark in solid coral, readable on light and dark bars and the Windows taskbar. States: idle (outer dot as a ring), active (outer dot filled), paused (no outer dot).
   - Files: `brand/clearkin-icon.svg`, `brand/clerwork-icon.svg`, `brand/clearkin-mark.svg`, `brand/clerwork-mark.svg`, `brand/tray-{idle,tracking,paused}.svg`. Every PNG, ICO and ICNS size is generated from these SVGs.
3. **Colours.**
   - Clearkin: warm coral `#E8402F`. Families: warm, not alarm-red.
   - Clerwork: deep teal `#0E6E5C`, text accent `#13997F` on light and `#3CC4A6` on dark. Deliberately not the category's corporate blue.
   - Neutral surfaces follow the system light or dark setting (backgrounds `#F7F8F9` and `#0B0F14`). No gradients.
   - Destructive stays crimson `#9F1239` and always carries its warning glyph (ADR-0018), so coral never reads as danger.
   - Every text and background pair must pass WCAG AA (`validate_contrast`). Coral on white is for the mark and large type only. Body text in coral uses a darker shade that passes.
4. **Wordmark.** One word, with the product part in its colour: Clear**kin**, Cler**work**. Set in the ADR-0018 display face.
5. **Signature screen: "The shared view".** Every app's home has a card listing what the other side sees and what they never see, in the same words on both sides. No competitor leads with this. It is the brand in use, not decoration.
6. **Scope.** Applies to the parent web app, the Clerwork web app, the desktop app (window, popover, tray, installer), the browser extension, favicons, emails and store listings. Identifiers, bundle IDs and data paths keep their old names (upgrade safety).

## Consequences

- One design system to maintain. A third product would get a new colour, not a new system.
- A "C" monogram is a common shape; the two dots, the product colour and the wordmark carry recognition. The "two people" meaning needs telling once (store listing, About). A trademark search on the mark is needed before launch, along with the names.
- Coral and teal both need tested darker text shades. Tokens are defined once and shared by both products.
- The old Openkin eye and house marks are removed everywhere.
