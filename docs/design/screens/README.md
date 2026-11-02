# Openkin screen designs

These are the source of the "Openkin app designs" canvas, the UI reference for the apps. There is one `.dc.html` file per screen, and `canvas.json` gives the layout and titles. Each file opens in a browser as plain HTML; the holes in `{{…}}` are filled by the small script at the bottom of each file.

| Area | Screens |
|---|---|
| Onboarding | Main (welcome), AddChild, ConnectDevices, AndroidSetup, IOSSetup, Protection (removal protection) |
| Parent app | ParentToday, ChildDay, Rules, Location (paid), Requests, Activity (under 13), TeenActivity, AllowRemoval |
| Child phone | ChildHome, AskMore, TimeUp, Bedtime, CantRemove (Android guard) |
| Child computer | TrayPopover, LockScreen |

**Design system (since 2026-11-02):** Apple Human Interface Guidelines, specified in [`../design-system.md`](../design-system.md) (ADR-0017): system font (SF Pro, Inter fallback), `#F2F2F7` grouped background, inset grouped lists, large titles, HIG tab bar and sheets, tint `#B4460C`, lamp `#F5A524` (non-text), ink `#0B0C0F` for child lock surfaces. The cream-and-Figtree look of 2026-10-31 is retired.
