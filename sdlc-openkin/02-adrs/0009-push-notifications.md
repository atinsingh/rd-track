# ADR-0009: Push as data-only nudges (Web Push, FCM, APNs) sent by the worker; email carries no child data

- **Status:** accepted, amended in v1.1 (2026-11-02)
- **Date:** 2026-11-02
- **Deciders:** Engineering lead, privacy officer

## Context
Parents must learn of new requests and tamper alerts in-app and by email (FR-39); web push is a Could (FR-40); Android wakes on rule changes and answers via FCM (FR-62); iOS via APNs (R3). Push services and email providers are processors outside Openkin's control (§7.2). NFR-4 (v1.2): email and push carry no child data; push tokens are device identifiers stored only to deliver nudges and deleted with the device. In-app notifications already exist (`engine/notify.ts`, children never notified directly; device notices go to parents).

## Decision drivers
- No child names, notes, sites, apps or categories leave AWS through email or push (FR-39, NFR-4).
- Request → parent notification p95 ≤ 10 s (NFR-11).
- Few processors; no third-party push aggregator (NFR-5).

## Options considered
1. **Data-only nudges sent directly by our worker (VAPID Web Push, FCM HTTP v1, APNs token auth); the client fetches content over the authenticated API. Email generic with a link.** Pros: nothing sensitive at Google/Apple/Mozilla; no aggregator. Cons: the notification text shown by the OS is generic ("Openkin needs your attention").
2. **Rich push (child name and request in the payload).** Pros: better UX. Cons: child data at push providers; violates NFR-4.
3. **A push aggregator (OneSignal, Pusher Beams).** Pros: convenience. Cons: another processor, usually US, often with analytics.

## Decision
Option 1. The in-app notification is written in the same transaction as the request or alert; the worker fans out `notification.email` (SES, generic family templates) and `notification.push` jobs. Payloads are `{"t":"inbox"}` or `{"t":"sync"}` (encrypted for Web Push); the service worker or app then calls the API and, for web, shows a notification whose text it builds locally from the fetched data. `push_subscriptions` rows are deleted with the device, on sign-out, and after 60 days unused; 404/410 responses from push services delete them at once.

## Consequences
- Positive: processors see only tokens and opaque nudges; one fan-out path.
- Negative: iOS web push only from a home-screen PWA; generic lock-screen text unless the client fetches first.
- Follow-ups: ~~family-specific generic email templates (E3)~~ moved to **E1** (v1.1 amendment); VAPID keys in Secrets Manager.

## Links
FR-29, FR-39, FR-40, FR-62, NFR-4 (v1.2), NFR-5, NFR-11; ADR-0002, ADR-0008; architecture §3.2 C10, C11.

## Amendments (v1.1, 2026-11-02, after architecture reviews)

- **Generic family email ships in E1, as the gate for any family notification (R1-1):** today `notify()` queues `notification.email` whenever the preference is on (`engine/notify.ts:85`) and `sendNotificationEmail` sends the stored title as the subject and the body (`:92–107`, `email/templates.ts:45`). E1 adds `notifications.email_template` (`new_request`, `needs_attention`, `account_security`, `consent_status`), stores references instead of text for family orgs, and adds `familyNotificationEmail()` that renders only the template from the EN/FR catalogue, with "Openkin" as sender and footer (no organisation name, which is often the child's surname) and a generic link with no child id. The worker never reads `title`/`body` for family orgs and refuses a family row without a template (`email_refused_total`, paged). Family categories are not in `MANDATORY_CATEGORIES`. A CI test renders every queued email for the seed and asserts no seeded child name, family name, note, domain, app, title or category appears.
- **In-app text (R1-2):** the bell is rebuilt at read through `visibility.shapeNotification`, so a teen switch never leaves stored detail in notifications.
