# Openkin screen designs

These are the source of the "Openkin app designs" canvas, the UI reference for the apps. There is one `.dc.html` file per screen, and `canvas.json` gives the layout and titles. Each file opens in a browser as plain HTML; the holes in `{{…}}` are filled by the small script at the bottom of each file.

| Area | Screens |
|---|---|
| Onboarding | Main (welcome), AddChild, ConnectDevices, AndroidSetup, IOSSetup |
| Parent app | ParentToday, ChildDay, Rules, Location (paid), Requests, Activity (under 13), TeenActivity |
| Child phone | ChildHome, AskMore, TimeUp, Bedtime |
| Child computer | TrayPopover, LockScreen |

Tokens: primary `#B4460C`, primary-on-dark `#FFB46B`, lamp `#F5A524`, ink `#0B0C0F`, surface `#FFFFFF`, warm surface `#FFF7EC`, muted `#5B6370`, info `#0E7490`. Font: Figtree.
