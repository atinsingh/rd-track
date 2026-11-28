# ADR-0018: Openkin takes RoundDigital's colours and type

- **Status:** accepted (2026-11-24). Revises the colour, type and corner tokens of ADR-0017; its structure (inset grouped lists, sidebar at 1024 px, tab bar, 44-pt targets, dark mode, Dynamic Type) stands.
- **Date:** 2026-11-24
- **Deciders:** product owner (decision), engineering

## Context
ADR-0017 and `docs/research/brand.md` gave Openkin a warm orange (`#B4460C`) so it would read as its own product, apart from RoundDigital Track's red. On 2026-11-24 the owner asked for Openkin to look "very modern" in **RoundDigital's colours**, choosing the full RoundDigital look over keeping orange as Openkin's accent or using red only for the mark.

RoundDigital's values, read from rounddigital.co's stylesheet on 2026-11-24: brand red `#FD3F42` (solid `#C81E22` on light, `#FF7175` as text on dark), near-black `#0B0F14`, cool greys (`#47515C`, `#5F6A77`, `#F7F8F9`, `#EDEFF2`), dark surfaces `#0B0F14` / `#131A21` / `#1C242D`, a 28px "bowl" radius, Nunito for text and Bricolage Grotesque for display.

## Decision
- **Colour:** the tokens in `docs/design/design-system.md` §1 become RoundDigital's: tint `#C81E22` (5.73:1 on white), dark tint `#FF7175` with ink text, the logo and app icons in `#FD3F42`. The lamp window in the mark stays `#F5A524`.
- **Destructive is not the brand red.** With red as the action colour, a delete button must not look like a normal one: destructive is crimson `#9F1239` (dark `#FDA4AF`) **and** every destructive button shows a warning glyph. Colour is never the only signal.
- **Type:** Nunito (UI) and Bricolage Grotesque (headings), OFL, **bundled from `@fontsource-variable`** and served by Openkin. NFR-5 holds: no request to Google Fonts or any third party. This reverses CR1v-10's "no font is bundled", which was about the Google request, not the bundle.
- **Shape:** cards 16px, large cards 28px, pill buttons.

## Consequences
- Openkin and RoundDigital Track now look alike; the product name and the lamp mark carry Openkin's identity ("Openkin by RoundDigital", brand.md).
- Child identity colour Maya `#B4460C` stays orange, so it is never confused with an action.
- Font files add about 150 KB (woff2, Latin subsets load on demand).
- Still to re-theme on the same tokens: the family emails, the desktop app, the browser extension's popup and block page.
