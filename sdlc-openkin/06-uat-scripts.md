# 06 — UAT scripts (Epic 1, Batch 1, Batch 2 and Batch 2b)

**Version:** v1.3 (v1.0: Epic 1 Batch 1 and Batch 2; v1.1 added slice 2g, UAT-31 – UAT-38; v1.2: Batch 2 / slice 1 built: UAT-21 – UAT-27 rewritten against the build with the real agent, UAT-39 – UAT-42 added, dry-run in §4.3; **v1.3: Batch 2b built: UAT-28 – UAT-30 rewritten against the build, UAT-43 – UAT-60 added (§2b), dry-run in §4.4**) · **Date:** 2026-11-07 · **Branch:** `sdlc/parent-web` (head `5973b33` when Batch 1 was dry-run; head `269b5d8` plus the working tree for slice 2g; **head `13c0667` for Batch 2**; **head `ccd4003` for Batch 2b**)
**Derived from:** [01-prd.md](01-prd.md) v1.3.1 (journeys P1–P3, safeguards §5.1, visibility matrix §5.9) · [03-stories.md](03-stories.md) v1.1 (Epic 1 acceptance criteria, §10 Batch 1, §10.5 Batch 2) · [04-implementation-notes.md](04-implementation-notes.md) (what was built, deviations) · `docs/design/screens/*.dc.html` (Batch 2 screens).
**Companion:** [06-uat-checklist.md](06-uat-checklist.md) (roles, environments, entry and exit criteria, sign-off).

Every script names its story keys, role, preconditions, steps, expected result and a pass/fail box. Scripts marked **SG** check a safeguard (PRD §5.1); one SG failure fails the batch (checklist §5). **Batch 1** scripts (UAT-01 – UAT-20) run against the API today with `curl`; the commands below were run as written on a local seed (results in §4). **Batch 2** scripts (UAT-21 – UAT-27, UAT-39 – UAT-42; v1.2) run against the build: the real agent (`rd-agent`) on "Maya's computer", the screens in a browser; their dry-run is §4.3. UAT-28 – UAT-30 are **pending build** (later slices). **Slice 2g** scripts (UAT-31 – UAT-38, §2g) check removal protection and the HIG look: their API steps were dry-run (§4.2), their screen steps run in a browser, and UAT-38 (the child's devices) is **pending build**.

**Contents:** §0 common setup · §1 Batch 1 scripts · §2 Batch 2 scripts (§2.0 setup with the agent; UAT-21 – UAT-27 and UAT-39 – UAT-42 built; UAT-28 – UAT-30 moved to §2b) · **§2b Batch 2b scripts (v1.3: §2b.0 setup with the API as `rd_app` and signed computers; UAT-28 – UAT-30 and UAT-43 – UAT-60)** · §2g slice 2g scripts (removal protection and the HIG look; API steps dry-run, UAT-38 pending build) · §3 traceability · §4 dry-run log and findings (§4.2: slice 2g; §4.3: Batch 2; **§4.4: Batch 2b**).

---

## 0. Common setup (Batch 1)

### 0.1 Start the stack (local dev)

The API does **not** read `apps/api/.env` (`pnpm dev:api` runs `tsx watch src/main.ts` with no env file; finding F-3), so export the variables in each terminal. Set a fixed signing key: in development the API otherwise makes a new one at every start, and every device enrolled before a restart then refuses its rules (finding F-4).

```bash
openssl genpkey -algorithm ed25519 -out /tmp/uat-signing.pem          # once
export DATABASE_URL=postgres://rd:rd@localhost:5432/openkin
export MFA_REQUIRED_FOR_ADMINS=false
export POLICY_SIGNING_KEY_PEM="$(cat /tmp/uat-signing.pem)"
```

```bash
pnpm db:seed          # migrates; seeds "The Morenos" and "The Lees"; ends with its own privacy assertions
pnpm dev:api          # terminal 1, http://localhost:4000 — its stdout is the email sink for API-sent mail
pnpm dev:worker       # terminal 2 — its stdout is the email sink for queued family notification emails
```

Keep both outputs in files for UAT-12 and UAT-17: `pnpm dev:api 2>&1 | tee /tmp/uat-api.log`, `pnpm dev:worker 2>&1 | tee /tmp/uat-worker.log`.

### 0.2 Shell helpers (source once per tester shell)

Requires `curl`, `jq`, `psql` (dev only) and Node 22. `as <who>` sends a parent's session cookie and the `x-rd-csrf: 1` header every write needs; `dev <key>` sends a device credential. `sysql` is the operator's database check: **local dev only** (it runs as `rd_system` in the all-families scope; in staging only the operator runs equivalent checks under the access procedure, checklist §2.2).

```bash
export API=${API:-http://localhost:4000}            # staging: https://<app_domain>
export PW=${PW:-openkin-demo-2026}                  # DEMO_PASSWORD
export U=${U:-$(mktemp -d)}                         # cookie jars, credentials, saved responses
export DB=${DB:-$DATABASE_URL}

login() { curl -s -c "$U/$1.jar" -H 'content-type: application/json' \
  -d "{\"email\":\"$2\",\"password\":\"${3:-$PW}\"}" "$API/v1/auth/login"; echo; }
as()    { local who=$1; shift; curl -s -b "$U/$who.jar" -H 'x-rd-csrf: 1' -H 'content-type: application/json' "$@"; }
dev()   { local key=$1; shift; curl -s -H "authorization: Device $(cat "$U/$key.cred")" -H 'content-type: application/json' "$@"; }
seq_no(){ date +%s%N | cut -c1-16; }                # usage.v1 needs a rising per-device seq
day()   { TZ=America/Toronto date -d "$1" +%F; }    # a local date for the seeded children
now()   { date -u +%Y-%m-%dT%H:%M:%SZ; }
sysql() { psql -qAt "$DB" -v ON_ERROR_STOP=1 -c "SET ROLE rd_system; SET rd.org_id = '*';" -c "$1"; }

# Connect a computer the way the agent does today (Track link flow, before OK-109a/OK-157):
# open a link request, the parent approves it for a child, collect the code, enroll.
link_device() { # <parent> <child_id> <key> <device name> <os>
  local lr rid ps code
  lr=$(curl -s -H 'content-type: application/json' -d "{\"device_name\":\"$4\",\"os\":\"$5\"}" "$API/v1/devices/link-requests")
  rid=$(jq -r .request_id <<<"$lr"); ps=$(jq -r .poll_secret <<<"$lr")
  as "$1" -X POST "$API/v1/devices/link-requests/$rid/approve" -d "{\"child_id\":\"$2\"}"; echo
  code=$(curl -s -H 'content-type: application/json' -d "{\"poll_secret\":\"$ps\"}" \
    "$API/v1/devices/link-requests/$rid/token" | jq -r .enrollment_code)
  curl -s -H 'content-type: application/json' "$API/v1/devices/enroll" \
    -d "{\"enrollment_code\":\"$code\",\"device_name\":\"$4\",\"os\":\"$5\",\"os_version\":\"uat\",\"agent_version\":\"0.0.0-uat\"}" > "$U/$3.enroll.json"
  jq -r .device_credential "$U/$3.enroll.json" > "$U/$3.cred"
  jq -c '{device_id, organization_id, key: .policy_signing_key.key_id}' "$U/$3.enroll.json"; }

uat_ids() {
  export MAYA=$(as ana "$API/v1/family" | jq -r '.children[]|select(.display_name=="Maya").id')
  export LEO=$(as ana "$API/v1/family"  | jq -r '.children[]|select(.display_name=="Leo").id')
  export SAM=$(as ana "$API/v1/family"  | jq -r '.children[]|select(.display_name=="Sam").id')
  export ADA=$(as jin "$API/v1/family"  | jq -r '.children[]|select(.display_name=="Ada").id')
  echo "MAYA=$MAYA LEO=$LEO SAM=$SAM ADA=$ADA"; }
```

**Why the scripts enroll their own computers.** The seed stores only the hash of each seeded computer's credential, so a tester cannot act as "Maya's MacBook". UAT-03, UAT-06 and UAT-13 connect a second computer per child with `link_device` (named "UAT …"). Until OK-110a a child may have two computers, and Today sums them; that is expected. **After OK-109a ships** the approval body needs the nonce and the attestation (`{child_id, nonce, attestation:{confirmed:true, statement_version}}`): update `link_device` then.

**Signature checker** used by UAT-15 (save as `/tmp/verify.mjs`):

```js
// node /tmp/verify.mjs <envelope.json> <public_key_b64> [byte-to-flip]
import { readFileSync } from 'node:fs';
import { createPublicKey, verify } from 'node:crypto';
const [file, pubB64, tamper] = process.argv.slice(2);
const env = JSON.parse(readFileSync(file, 'utf8'));
const bytes = Buffer.from(env.payload_b64, 'base64');
if (tamper !== undefined) bytes[Number(tamper)] ^= 0x01;
const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: Buffer.from(pubB64, 'base64').toString('base64url') }, format: 'jwk' });
const ok = verify(null, bytes, key, Buffer.from(env.signature_b64, 'base64'));
const p = JSON.parse(Buffer.from(env.payload_b64, 'base64').toString('utf8'));
console.log(JSON.stringify({ signature_valid: ok, revision: p.revision, device_id: p.device_id, not_after: p.not_after }));
process.exit(ok ? 0 : 1);
```

**httpie equivalents** (for testers who prefer it; not dry-run, `httpie` was not installed on the dry-run machine):

```bash
http --session=ana POST :4000/v1/auth/login email=ana@morenos.example password=$PW
http --session=ana :4000/v1/family/today
http --session=ana PUT :4000/v1/family/children/$MAYA/rules x-rd-csrf:1 version:=1 rules:='{"web":{"blocked_domains":["kidshelpphone.ca"]}}'
http :4000/v1/device/family-rules "authorization:Device $(cat $U/maya.cred)"
```

### 0.3 Sign in (every Batch 1 script starts here)

```bash
login ana ana@morenos.example; login marc marc@morenos.example; login jin jin@lees.example
uat_ids
```

Expected: three `{"mfa_required":false,"mfa_enrolled":false}` lines and four ids. Sign-in is limited to 10 attempts per IP per minute (UAT-11); wait a minute if a `429` appears.

---

## 1. Batch 1 scripts (server and API; executable now)

### UAT-01 — Seeded families, sign-in and consent state
- **Stories:** OK-119, OK-108 (AC4) · **Role:** QA lead · **Env:** dev, staging
- **Preconditions:** §0.1 seed loaded; §0.3 done.

| # | Step | Expected |
|---|---|---|
| 1 | `as ana "$API/v1/family" \| jq -c '{name, parents, kids: [.children[].display_name], consent}'` | `"The Morenos"`, parents Ana and Marc Moreno (names only, no email), kids Leo, Maya, Sam, `consent: {"status":"verified","methods":["stripe_card","signed_form"]}` |
| 2 | Same as `jin` | `"The Lees"`, parent Jin Lee, kid Ada, consent `verified` |
| 3 | Seed output (terminal of `pnpm db:seed`) | Prints both families and the three demo sign-ins; no assertion failure. A second `pnpm db:seed` leaves the same counts (OK-119 AC4). |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-02 — Today is shaped by tier (SG: teen category-only)
- **Stories:** OK-120, OK-105a · **Role:** parent (Ana), teen (Sam) observes · **Env:** dev, staging
- **Preconditions:** §0.3.

| # | Step | Expected |
|---|---|---|
| 1 | `as ana "$API/v1/family/today" > "$U/today.json"; jq -c '.family_name, (.children[] \| {display_name, tier, has_top_apps: has("top_apps"), apps: [.top_apps[]?.name], cats: [.categories[]?.category], state, budget: .budget.minutes, time_left})' "$U/today.json"` | `"The Morenos"`; **Maya** `tier: detail`, `top_apps` ≤ 3 (Minecraft first); **Sam** `tier: category`, **no `top_apps` key**, ≤ 3 categories; **Leo** `state: no_devices`. Budgets come from the resolved rules for today's weekday. |
| 2 | `jq '.children[]\|select(.display_name=="Sam")' "$U/today.json" \| grep -ciE 'fortnite\|discord\|spotify\|app_id\|top_apps\|domain\|title'` | `0` (the seed posted Sam's Fortnite, Discord and Spotify; none appears) |
| 3 | `curl -s -o /dev/null -w '%{http_code}\n' -b "$U/ana.jar" "$API/v1/family/children/$MAYA/today"` | `404` (the old per-child route is gone, no alias) |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-03 — A teen's apps, sites and blocked targets are never stored (SG: teen category-only)
- **Stories:** OK-116b, OK-105b, OK-104 · **Role:** teen (Sam's computer, simulated) and privacy officer (DB check) · **Env:** dev (DB step), staging (API steps)
- **Preconditions:** §0.3. Connect a computer for Sam: `link_device ana "$SAM" sam "UAT Sam laptop" windows` → `{"status":"approved"}` and a device id.

| # | Step | Expected |
|---|---|---|
| 1 | Post a back-dated day and yesterday with apps, a site and a blocked target: <br>`dev sam -X POST "$API/v1/device/usage" -d '{"schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day '6 days ago')'","total_minutes":95,"categories":[{"category":"games","minutes":60},{"category":"social","minutes":35}],"apps":[{"app_id":"com.uat.secretgame","name":"UatSecretGame","minutes":60}],"sites":[{"domain":"uat-teen-site.example","visits":3,"minutes":10}],"blocked":[{"kind":"site","target":"uat-blocked.example","count":2}]},{"local_date":"'$(day yesterday)'","total_minutes":40,"categories":[{"category":"video","minutes":40}],"apps":[{"app_id":"com.uat.secretgame","name":"UatSecretGame","minutes":40}]}]}' \| jq -c .` | `200`, `accepted_days: 2`, `stored: {categories: 3, apps: 0, sites: 0, videos: 0, blocked: 1}` — the response echoes no app, site or target |
| 2 | A limit event naming an app: <br>`dev sam -X POST "$API/v1/device/usage" -d '{"schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day yesterday)'","total_minutes":40,"categories":[{"category":"video","minutes":40}],"limit_events":[{"rule":"app_limits","revision":1,"at":"'$(now)'","app_id":"com.uat.secretgame"}]}]}' \| jq -c '.error \| {code, details}'` | `400` `forbidden_field`, path `days.0.limit_events.0.app_id` "not for the category tier"; nothing stored |
| 3 | (dev, privacy officer) `sysql "SELECT 'apps', count(*) FROM usage_app_days WHERE child_id = '$SAM' UNION ALL SELECT 'sites', count(*) FROM activity_sites WHERE child_id = '$SAM' UNION ALL SELECT 'videos', count(*) FROM video_views WHERE child_id = '$SAM' UNION ALL SELECT 'blocked_targets', count(*) FROM blocked_attempts WHERE child_id = '$SAM' AND target <> '*'"` | `apps\|0`, `sites\|0`, `videos\|0`, `blocked_targets\|0` (includes the seed's week and the back-dated day) |
| 4 | `as ana "$API/v1/family/today" \| grep -ciE 'uatsecretgame\|uat-teen-site\|uat-blocked'` | `0` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-04 — Teen category-only on every surface built so far (SG)
- **Stories:** OK-113 (AC2), OK-120 (AC3), OK-105a · **Role:** teen (Sam) with a parent · **Env:** dev, staging
- **Preconditions:** UAT-03 done (Sam's UAT computer connected).
- **Scope note:** "everywhere" in E1 also means alerts, the bell, a child's day and Activity; those surfaces are built in slices 2b–2d and are covered by **UAT-28** and **UAT-30 (pending build)**. Batch 1 surfaces are Today, the signed rules on the teen's device and the notification bell.

| # | Step | Expected |
|---|---|---|
| 1 | `dev sam "$API/v1/device/family-rules" \| jq -r .payload_b64 \| base64 -d \| jq -c '{tier: .child.tier, adults: .child.adults}'` | `{"tier":"category","adults":[{"name":"Ana Moreno"},{"name":"Marc Moreno"}]}` — names only, no email |
| 2 | `dev sam "$API/v1/device/family-rules" \| jq -r .payload_b64 \| base64 -d \| grep -ciE 'uatsecretgame\|fortnite\|discord'` | `0` |
| 3 | Today for Sam (UAT-02 step 2, rerun after UAT-03) | `0` app, site or title strings |
| 4 | `as ana "$API/v1/me/notifications" \| jq -c '[.items[] \| {title, body}] \| unique'` | Only generic texts (no child name, app, site or category) |
| 5 | `as ana "$API/v1/family/children/$SAM/transparency" \| jq -c '{can_see, never_sees}'` | `can_see` names no app: time by category, time left, the rules, devices, requests (when on), blocked attempts by category. `never_sees` starts with "Which apps, websites or videos you use." (FR: "Les applications, les sites ou les vidéos que tu utilises."). DEF-UAT-01, **fixed** (test `family.test.ts` › "never tells a teen their parents see apps"). |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-05 — Help lines can't be blocked, in any written form (SG: crisis and health)
- **Stories:** OK-106 (AC3), OK-112 (AC5), OK-105b; review fix CR1-1 · **Role:** parent (Ana) · **Env:** dev, staging
- **Preconditions:** §0.3.

| # | Step | Expected |
|---|---|---|
| 1 | `V=$(as ana "$API/v1/family/children/$MAYA/rules" \| jq .version)` then for each `d` in `kidshelpphone.ca chat.kidshelpphone.ca KidsHelpPhone.ca. kidshelpphone.ca:443 https://kidshelpphone.ca/chat kidshelpphone.ca/chat sexandu.ca youthline.ca telejeunes.com`: <br>`as ana -o "$U/r.json" -w '%{http_code} ' -X PUT "$API/v1/family/children/$MAYA/rules" -d "{\"version\":$V,\"rules\":{\"web\":{\"blocked_domains\":[\"$d\"]}}}"; jq -r .error.code "$U/r.json"` | Bare domains, subdomains, mixed case and the trailing dot: `422 protected_resource`, message "This is a help line. Openkin keeps help lines open for every child." (never names the entry). Port, scheme and path forms: `400 validation_failed` (not a registrable domain). **No form is saved.** |
| 2 | `as ana "$API/v1/family/children/$MAYA/rules" \| jq -c '{version, blocked: .document.web.blocked_domains}'` | `version` unchanged; no protected domain in the document |
| 3 | French, family document: `as ana -H 'accept-language: fr-CA' -X PUT "$API/v1/family/rules" -d "{\"version\":$(as ana "$API/v1/family/rules" \| jq .version),\"rules\":{\"web\":{\"blocked_domains\":[\"kidshelpphone.ca\"]}}}" \| jq -c '.error \| {code, message}'` | `protected_resource`, "C’est une ligne d’aide. Openkin garde les lignes d’aide ouvertes pour tous les enfants." |
| 4 | Control: `notkidshelpphone.ca` (same command as step 1) | `200`, saved (not a subdomain). Remove it again afterwards with the returned version. |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-06 — Crisis and health visits are never stored, in any form (SG)
- **Stories:** OK-116b (AC3), OK-105b (AC2), OK-119 (AC2); CR1-1 · **Role:** under-13 child (Maya's computer, simulated) and privacy officer · **Env:** dev (DB steps), staging (API steps)
- **Preconditions:** §0.3; `link_device ana "$MAYA" maya "UAT Maya laptop" macos`.

| # | Step | Expected |
|---|---|---|
| 1 | `dev maya -X POST "$API/v1/device/usage" -d '{"schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day '2 days ago')'","total_minutes":60,"categories":[{"category":"games","minutes":60}],"sites":[{"domain":"kidshelpphone.ca","visits":1,"minutes":5},{"domain":"chat.kidshelpphone.ca","visits":1,"minutes":5},{"domain":"KidsHelpPhone.ca.","visits":1,"minutes":5},{"domain":"sexandu.ca","visits":1,"minutes":5},{"domain":"youthline.ca","visits":1,"minutes":5},{"domain":"telejeunes.com","visits":1,"minutes":5},{"domain":"uat-ok-site.example","visits":2,"minutes":7}],"blocked":[{"kind":"site","target":"kidshelpphone.ca","count":1},{"kind":"site","target":"uat-bad.example","count":1}]}]}' \| jq -c .` | `200`, `stored.sites: 1` (only `uat-ok-site.example`), `stored.blocked: 1` (only `uat-bad.example`); the response names nothing that was dropped |
| 2 | For each `d` in `kidshelpphone.ca:443 https://kidshelpphone.ca/chat kidshelpphone.ca/chat`: <br>`dev maya -X POST "$API/v1/device/usage" -d '{"schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day '3 days ago')'","total_minutes":5,"categories":[],"sites":[{"domain":"'$d'","visits":1,"minutes":5}]}]}' \| jq -c '[.error.code, .error.details[0].path]'` | `["forbidden_field","days.0.sites.0.domain"]` each (a URL is never collected); nothing stored |
| 3 | (dev) `sysql "SELECT count(*) AS protected_rows FROM (SELECT domain AS v FROM activity_sites UNION ALL SELECT target FROM blocked_attempts UNION ALL SELECT app_id FROM usage_app_days) x WHERE EXISTS (SELECT 1 FROM protected_resources p WHERE x.v = p.domain OR x.v LIKE '%.' \|\| p.domain OR x.v = p.app_id)"` | `0` across both families (also covers the seed's `kidshelpphone.ca`, `sexandu.ca`, `youthline.ca` visits) |
| 4 | (dev) `sysql "SELECT domain FROM activity_sites WHERE child_id = '$MAYA' AND domain LIKE 'uat-%'"` | `uat-ok-site.example` (ordinary sites are kept for an under-13) |
| 5 | Today for Maya | No protected domain or app in `top_apps` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-07 — The help-line list the parent sees and the device receives (SG)
- **Stories:** OK-106 (AC1, AC2), OK-113 (AC1) · **Role:** parent (Ana) · **Env:** dev, staging
- **Preconditions:** UAT-06 preconditions.

| # | Step | Expected |
|---|---|---|
| 1 | `as ana -H 'accept-language: fr-CA' "$API/v1/family/protected-resources" \| jq -c '[.items[] \| .name] \| unique'` | French names, CA and CA-QC entries: 988, Jeunesse, J’écoute, Tel-jeunes, 811 / 811 Info-Santé, Interligne, LGBT YouthLine, Sexualité et Vous, The Trevor Project |
| 2 | `dev maya "$API/v1/device/family-rules" \| jq -r .payload_b64 \| base64 -d \| jq -c .protected_domains` | `["988.ca","interligne.co","jeunessejecoute.ca","kidshelpphone.ca","sexandu.ca","telejeunes.com","thetrevorproject.org","youthline.ca"]` (Maya is `CA-QC`: Québec's Tel-jeunes plus Canada's list) |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-08 — Never-collected fields are refused on the device channel (SG: FR-6)
- **Stories:** OK-116a (AC3), OK-102 · **Role:** QA lead (device simulated) · **Env:** dev, staging
- **Preconditions:** UAT-06 preconditions.

| # | Step | Expected |
|---|---|---|
| 1 | `dev maya -X POST "$API/v1/device/usage" -d '{"url":"https://x.example/a","schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day yesterday)'","total_minutes":1,"categories":[]}]}' \| jq -c '[.error.code, .error.details[0].path]'` | `["forbidden_field","url"]` |
| 2 | For each `k` in `content message keystrokes window_title`: same body with `"apps":[{"app_id":"a.b","name":"x","minutes":1,"'$k'":"x"}]` in the day | `["forbidden_field","days.0.apps.0.<k>"]` each; the error carries paths only, never the value |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-09 — The Morenos and the Lees can't reach each other (SG: fail-closed tenancy)
- **Stories:** OK-101a (AC1, AC3, AC5), OK-101b, OK-102 · **Role:** parent (Ana), second family (Jin) · **Env:** dev, staging
- **Preconditions:** §0.3.

| # | Step | Expected |
|---|---|---|
| 1 | Ana uses Ada's id on every child route: `GET /v1/family/children/$ADA`, `…/rules`, `…/transparency`; `PATCH /v1/family/children/$ADA` `{"display_name":"Changed"}`; `PUT …/rules` `{"version":0,"rules":{"daily_budget":{"sat":600}}}`; `DELETE /v1/family/children/$ADA` — e.g. `as ana -o "$U/r.json" -w '%{http_code} ' -X PATCH "$API/v1/family/children/$ADA" -d '{"display_name":"Changed"}'; jq -r .error.code "$U/r.json"` | `404 not_found` each, body `{"error":{"code":"not_found",…}}` only (no stack, no row content) |
| 2 | Reverse: `as jin -o "$U/r.json" -w '%{http_code} ' "$API/v1/family/children/$MAYA"` | `404 not_found` |
| 3 | Ana approves a link request for Ada: `lr=$(curl -s -H 'content-type: application/json' -d '{"device_name":"X","os":"linux"}' "$API/v1/devices/link-requests"); as ana -X POST "$API/v1/devices/link-requests/$(jq -r .request_id <<<"$lr")/approve" -d "{\"child_id\":\"$ADA\"}"` | `404 not_found` (a body id from the other family is refused) |
| 4 | `as jin "$API/v1/family" \| jq -c .children` | Ada unchanged (name, no new device) |
| 5 | No auth: `curl -s -o /dev/null -w '%{http_code}\n' "$API/v1/family/today"` | `401` |
| 6 | (QA lead) The generated per-route test: `pnpm --filter @openkin/api exec vitest run test/isolation.test.ts test/tenancy.test.ts` with `TEST_DATABASE_URL` set | All pass: every family/shared route that takes an id, called with the other family's ids, is `404` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-10 — Family credentials never reach Track or business routes (SG: FR-6)
- **Stories:** OK-102 (AC2, AC3, AC6) · **Role:** QA lead · **Env:** dev, staging
- **Preconditions:** UAT-06 preconditions.

| # | Step | Expected |
|---|---|---|
| 1 | Maya's device on Track routes: `GET /v1/device/policy`, `/v1/device/projects`, `/v1/device/work-limits`, `/v1/device/schedule-today`; `POST /v1/ingestion/event-batches`, `POST /v1/sessions` with `{}` (e.g. `dev maya -o "$U/r.json" -w '%{http_code} ' "$API/v1/device/policy"; jq -r .error.code "$U/r.json"`) | `403 not_available` each; nothing stored |
| 2 | Ana on business routes: `GET /v1/admin/users`, `GET /v1/audit-events` | `403 not_available` |
| 3 | `as ana -H 'accept-language: fr-CA' "$API/v1/admin/users" \| jq -c '.error \| {code, message, details}'` | `"Cette fonction n’est pas offerte aux familles."`, `details.message_key = error.not_available` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-11 — Session cookie, CSRF and sign-in rate limit
- **Stories:** OK-102 (AC7) · **Role:** QA lead · **Env:** dev (cookie `Secure` checked in staging only)
- **Preconditions:** §0.3; **wait 60 s** so earlier sign-ins don't count.

| # | Step | Expected |
|---|---|---|
| 1 | `curl -s -b "$U/ana.jar" -o "$U/r.json" -w '%{http_code} ' -X PUT -H 'content-type: application/json' "$API/v1/family/rules" -d '{"version":1,"rules":{}}'; jq -r .error.code "$U/r.json"` | `403 csrf_failed` |
| 2 | `curl -s -D - -o /dev/null -H 'content-type: application/json' -d "{\"email\":\"jin@lees.example\",\"password\":\"$PW\"}" "$API/v1/auth/login" \| grep -i '^set-cookie'` | `rd_session=…; HttpOnly; SameSite=Lax`; **staging also `Secure`** |
| 3 | `for i in $(seq 1 11); do curl -s -o /dev/null -w '%{http_code} ' -H 'content-type: application/json' -d '{"email":"jin@lees.example","password":"not-the-password"}' "$API/v1/auth/login"; done` | `401` up to the 10th attempt in the minute (step 2 counts as one), then `429` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-12 — No device connects before consent (SG: consent gate)
- **Stories:** OK-108 (AC1, AC4, AC7), FR-3 check · **Role:** a new parent ("Pat Uat") · **Env:** dev (staging needs a deliverable signup address)
- **Preconditions:** API output captured in `/tmp/uat-api.log` (§0.1).

| # | Step | Expected |
|---|---|---|
| 1 | `curl -s -w ' %{http_code}\n' -H 'content-type: application/json' "$API/v1/signup" -d '{"org_name":"The Uat Family","display_name":"Pat Uat","email":"pat@uat.example","password":"openkin-uat-2026!","accept_terms":true}'` | `{"ok":true} 202`; the API log prints "Confirm your Openkin account" with a `/signup/verify?token=` link and no family name |
| 2 | `TOKEN=$(grep -o 'signup/verify?token=[A-Za-z0-9_-]*' /tmp/uat-api.log \| tail -1 \| cut -d= -f2); curl -s -c "$U/pat.jar" -H 'content-type: application/json' "$API/v1/signup/verify" -d "{\"token\":\"$TOKEN\"}"` | `{"ok":true}` `201`, signed in |
| 3 | `as pat "$API/v1/family" \| jq -c .consent` | `{"status":"none","methods":["stripe_card","signed_form"]}` |
| 4 | `ROBIN=$(as pat -X POST "$API/v1/family/children" -d '{"display_name":"Robin","birth_year":2016,"birth_month":4,"region":"CA"}' \| jq -r .id)` | A child id (profiles may exist before consent, PRD P1 edge) |
| 5 | Open a link request and approve it: `lr=$(curl -s -H 'content-type: application/json' -d '{"device_name":"UAT Robin laptop","os":"windows"}' "$API/v1/devices/link-requests"); RID=$(jq -r .request_id <<<"$lr"); as pat -X POST "$API/v1/devices/link-requests/$RID/approve" -d "{\"child_id\":\"$ROBIN\"}" \| jq -c '.error \| {code, message, details}'` | `403 consent_required`, "We couldn’t confirm you’re the parent. No device can connect until we do.", `details.message_key = error.consent_required` |
| 6 | Same with `-H 'accept-language: fr-CA'` | "Nous n’avons pas pu confirmer que vous êtes le parent. Aucun appareil ne peut se connecter tant que ce n’est pas fait." |
| 7 | `curl -s -H 'content-type: application/json' -d "{\"poll_secret\":\"$(jq -r .poll_secret <<<"$lr")\"}" "$API/v1/devices/link-requests/$RID/token"` and (dev) `sysql "SELECT count(*) FROM devices d JOIN organizations o ON o.id = d.organization_id WHERE o.name = 'The Uat Family'"` | `{"status":"pending"}`; `0` devices |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-13 — Revoked consent stops data, rules keep flowing (SG: consent gate)
- **Stories:** OK-108 (AC1–AC3), ADR-0004 v1.2 (review CR2-3, CR2-4) · **Role:** operator / privacy officer (revokes), QA lead · **Env:** dev only (no operator route to revoke consent before E3; the operator stands in with SQL)
- **Preconditions:** §0.3; `link_device jin "$ADA" ada "UAT Ada laptop" windows`.

| # | Step | Expected |
|---|---|---|
| 1 | Operator revokes: `sysql "UPDATE consent_records SET status = 'revoked', updated_at = now() WHERE organization_id = (SELECT id FROM organizations WHERE slug = 'the-lees') RETURNING method, status"` | `seeded\|revoked` |
| 2 | `as jin "$API/v1/family" \| jq -c .consent` | `status: "revoked"` |
| 3 | `dev ada -X POST "$API/v1/device/usage" -d '{"schema":"usage.v1","seq":'$(seq_no)',"sent_at":"'$(now)'","days":[{"local_date":"'$(day yesterday)'","total_minutes":10,"categories":[{"category":"games","minutes":10}]}]}' \| jq -c .error.code` | `"consent_required"` (403); nothing stored |
| 4 | `dev ada -o /dev/null -w '%{http_code}\n' "$API/v1/device/family-rules"` | `200` (rules keep flowing after revocation so the child's device never runs on stale rules; ADR-0004 v1.2) |
| 5 | Try to flip the record back: `sysql "UPDATE consent_records SET status = 'verified' WHERE organization_id = (SELECT id FROM organizations WHERE slug = 'the-lees')"` | `ERROR: consent_transition_forbidden` (the legal record is kept) |
| 6 | Restore with a new record: `sysql "INSERT INTO consent_records (organization_id, parent_id, method, status, verified_at, created_at, updated_at) SELECT o.id, u.id, 'seeded', 'verified', now(), now(), now() FROM organizations o JOIN users u ON u.organization_id = o.id AND u.email = 'jin@lees.example' WHERE o.slug = 'the-lees' RETURNING status"`, then repeat step 3 with a new `seq` | `verified`; usage `200`, `accepted_days: 1` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-14 — A rule saved by a parent reaches the device within 2 s (SG: signed rules)
- **Stories:** OK-112 (AC2), OK-113 (AC3), Batch 1 exit step 1 · **Role:** parent (Ana), under-13 child's computer (simulated) · **Env:** dev, staging
- **Preconditions:** UAT-06 preconditions.

| # | Step | Expected |
|---|---|---|
| 1 | `REV=$(dev maya "$API/v1/device/family-rules" \| jq -r .payload_b64 \| base64 -d \| jq .revision)` | The revision the device holds |
| 2 | Behind: `dev maya -w ' %{http_code} %{time_total}s\n' "$API/v1/device/sync?revision=0"` | `200` at once, `{"policy_revision":<REV>,"inbox":false}` |
| 3 | Hold a sync, then save: `( dev maya -w ' %{http_code} %{time_total}s\n' "$API/v1/device/sync?revision=$REV" > "$U/sync.out" ) & sleep 3; T0=$(date +%s.%N); V=$(as ana "$API/v1/family/children/$MAYA/rules" \| jq .version); as ana -X PUT "$API/v1/family/children/$MAYA/rules" -d "{\"version\":$V,\"rules\":{\"daily_budget\":{\"mon\":120,\"tue\":120,\"wed\":120,\"thu\":120,\"fri\":150,\"sat\":240}}}" \| jq -c '{version, revision}'; wait; T1=$(date +%s.%N); cat "$U/sync.out"; echo "$T1 - $T0" \| bc` | The PUT answers the next `version` and `revision`; the held sync returns `200 {"policy_revision":<REV+1>}`; **wake after save < 2 s** |
| 4 | `dev maya "$API/v1/device/family-rules" > "$U/env.json"; jq -r .payload_b64 "$U/env.json" \| base64 -d \| jq -c '{revision, sat: .rules.daily_budget.sat, device_id, not_after}'` | `revision` = new, `sat: 240`, the UAT device's id, `not_after` = issued + 8 days |
| 5 | With nothing changing, a held sync ends at 25 s with `304` and no body; a second concurrent sync from the same device gets `429 rate_limited` | As stated |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-15 — The device verifies the signed rules; a tampered document is rejected (SG: signed rules)
- **Stories:** OK-113 (AC1, AC7), OK-115a (AC2, AC6) · **Role:** QA lead · **Env:** dev (needs the Rust toolchain); staging envelope can be checked the same way
- **Preconditions:** UAT-14 step 4 (`$U/env.json`); `/tmp/verify.mjs` (§0.2).

| # | Step | Expected |
|---|---|---|
| 1 | `PUB=$(jq -r .policy_signing_key.public_key_b64 "$U/maya.enroll.json"); node /tmp/verify.mjs "$U/env.json" "$PUB"` | `signature_valid: true`, the new revision |
| 2 | `for i in 0 100 400; do node /tmp/verify.mjs "$U/env.json" "$PUB" $i; done` | `signature_valid: false` each (one flipped byte) |
| 3 | Build the agent's fixture and verify with the agent's own code: <br>`jq -n --slurpfile e "$U/env.json" --slurpfile k "$U/maya.enroll.json" --arg now "$(now)" '{now: $now, device_id: $k[0].device_id, key_set: {keys: [{key_id: $k[0].policy_signing_key.key_id, public_key: $k[0].policy_signing_key.public_key_b64, status: "current"}]}, envelope: $e[0]}' > "$U/uat-envelope.json"` <br>`(cd agent && OPENKIN_EXIT_ENVELOPE="$U/uat-envelope.json" cargo test -p rd-agent-core --test family_rules_fixture)` | `test result: ok. 2 passed` (the `FamilyRulesStore` accepts it and refuses a one-byte change at three positions) |
| 4 | Tamper the rules (Saturday 240 → 999) and run the agent check again: <br>`jq '.envelope.payload_b64 \|= (@base64d \| sub("\"sat\":240"; "\"sat\":999") \| @base64)' "$U/uat-envelope.json" > "$U/uat-envelope-tampered.json"; (cd agent && OPENKIN_EXIT_ENVELOPE="$U/uat-envelope-tampered.json" cargo test -p rd-agent-core --test family_rules_fixture verifies_the_exit_test_envelope)` | The test **fails** with `InvalidSignature`: the agent refuses the tampered document and keeps its last good one |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-16 — Rules API: two parents, a child override, refusals
- **Stories:** OK-112 (AC1, AC3–AC6) · **Role:** parent (Ana) and second parent (Marc) · **Env:** dev, staging
- **Preconditions:** §0.3.

| # | Step | Expected |
|---|---|---|
| 1 | Both open Maya's rules: `V=$(as ana "$API/v1/family/children/$MAYA/rules" \| jq .version)` | |
| 2 | Marc saves first: `as marc -X PUT "$API/v1/family/children/$MAYA/rules" -d "{\"version\":$V,\"rules\":{\"daily_budget\":{\"sat\":180}}}" \| jq -c '{version}'` | `version: V+1` |
| 3 | Ana saves from the version she opened: same with `"sat":60` as `ana` | `409 stale_revision`, "These rules changed since you opened them. Reload to see the latest."; Marc's 180 is kept |
| 4 | `as ana "$API/v1/family/children/$MAYA/rules" \| jq -c '{sat: .resolved.daily_budget.sat, src: .sources["daily_budget.sat"], sun_src: .sources["daily_budget.sun"]}'` | `{"sat":180,"src":"child","sun_src":"family"}` — Saturday from Maya, Sunday from the family (sub-field resolution) |
| 5 | Over a day: `"daily_budget":{"sat":1441}` at the current version | `400 validation_failed`, path `rules.daily_budget.sat` (the value is not echoed) |
| 6 | Conflict: `{"blocked_apps":["org.khanacademy.app"],"always_allowed_apps":["org.khanacademy.app"]}` | `rule_conflict`, "An app can’t be both blocked and always allowed." |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-17 — No child data in any family email: inspect the dev mail sink (SG)
- **Stories:** OK-107 (AC1, AC2, AC4), OK-159 (AC2, AC4) · **Role:** privacy officer; second parent (Marc) triggers · **Env:** dev (the sink is stdout: `EMAIL_PROVIDER=console`, `ConsoleEmailSender` prints "── email to <address>: <subject>" and the text part). Staging: SES to a tester inbox (checklist §2.2).
- **How email is captured in dev:** queued family notification emails are sent by the **worker** (`/tmp/uat-worker.log`); direct sends (signup, email change, password reset) by the **API** (`/tmp/uat-api.log`). A message the family guard refuses is not printed; the API logs `{"msg":"family email refused","template":…}` with no address or content. The console prints text only, not the HTML part, `From` name or tags: those are covered by UAT-18.
- **Preconditions:** §0.3; worker running.

| # | Step | Expected |
|---|---|---|
| 1 | Marc changes his password and back (one session; don't sign in again in between): <br>`as marc -X POST "$API/v1/me/password" -d "{\"current_password\":\"$PW\",\"new_password\":\"openkin-uat-temp-2026\"}"` then `as marc -X POST "$API/v1/me/password" -d "{\"current_password\":\"openkin-uat-temp-2026\",\"new_password\":\"$PW\"}"` | `{"ok":true}` twice |
| 2 | Within ~15 s: `grep -A9 '── email to' /tmp/uat-worker.log` | Two emails to `marc@morenos.example`, subject "A change to your Openkin account", body "Your Openkin account was changed. If this wasn’t you, sign in and check your account settings now." and "Open Openkin: <web>/me/settings", footer "Openkin. This email says only that something is waiting; the details are in Openkin, behind your sign-in." |
| 3 | `grep -A9 '── email to' /tmp/uat-worker.log \| grep -v '── email to' \| grep -ciE 'moreno\|maya\|leo\|sam\|minecraft\|fortnite\|kidshelp\|macbook\|laptop\|[0-9a-f]{8}-[0-9a-f]{4}'` | `0` (no family, child or device name, app, site or id in any body line; the header line is excluded because it holds the recipient's own address) |
| 4 | Password reset for a family parent and for an unknown address: `curl -s -w ' %{http_code}\n' -H 'content-type: application/json' "$API/v1/auth/password-reset" -d '{"email":"ana@morenos.example"}'` and the same with `nobody@nowhere.example` | `202` both, same body (no disclosure); **nothing** printed for Ana; the API log has `family email refused` (`template: unregistered`) — the reset email is withheld until its family template ships (E3, OK-322; implementation notes OK-159) |
| 5 | Bell: `as marc "$API/v1/me/notifications" \| jq -c '[.items[] \| {title, body}] \| unique'` | `"A change to your Openkin account"` / `"If this wasn’t you, open your account settings now."` only |
| 6 | (dev) `sysql "SELECT DISTINCT email_template, title, body FROM notifications WHERE organization_id = (SELECT id FROM organizations WHERE slug = 'the-morenos')"` | `account_security\|notify.family.account_security.title\|notify.family.account_security.body` — keys, never text |
| 7 | (dev) Email change: `as marc -X POST "$API/v1/me/email" -d "{\"new_email\":\"marc.new@uat.example\",\"current_password\":\"$PW\"}"`; inspect `/tmp/uat-api.log` | "Confirm your new email address", footer "Openkin · Openkin" (never "The Morenos"); the notice to the old address is refused (logged). Do not confirm the link. |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-18 — Every family email template, EN and FR, and the deletion certificate (SG)
- **Stories:** OK-159 (AC1, AC3, AC5, AC6), OK-107 (AC5) · **Role:** QA lead runs; privacy officer reviews the output · **Env:** dev (CI evidence for staging)
- **Why automated:** the templates that no Batch 1 API action sends yet (`new_request`, `needs_attention`, `consent_status`, `deletion_certificate`) and the HTML part, `From` name, `Reply-To` and SES tags can't be seen in the console sink.

| # | Step | Expected |
|---|---|---|
| 1 | `cd apps/api && TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/<scratch db> npx vitest run test/integration/family-email-privacy.test.ts test/family-email-guard.test.ts test/family-notifications.test.ts` | All pass: every sendable key rendered EN and FR to the Morenos has 0 matches of any seeded name, note, domain, app, title, category, device name or id in subject, text, HTML, From name, Reply-To and tags; a hand-built or copied message to a family address is refused; the deletion certificate reads "Your Openkin deletion certificate is ready" with no organisation name |
| 2 | Privacy officer reads one EN and one FR render of `deletion_certificate` and `new_request` from the test output | Wording matches PRD P2 step 1 ("There's a new request in Openkin. Open the app to answer.") |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-19 — Minors only, jurisdictions and the teen boundary
- **Stories:** OK-104 (AC1, AC3, AC6), FR-3 regression · **Role:** parent (Ana) · **Env:** dev, staging
- **Preconditions:** §0.3.

| # | Step | Expected |
|---|---|---|
| 1 | `as ana "$API/v1/family/children" \| jq -c '.items[] \| {display_name, jurisdiction, age, teen, category_tier_from, adult_on}'` | Maya `CA-QC`, 12, `teen:false`, `category_tier_from: 2028-05-01` (14 in Québec); Leo `CA`, 9, `2030-09-01`; Sam `CA`, 15, `teen:true`, `2024-03-01` |
| 2 | `as ana -X POST "$API/v1/family/children" -d '{"display_name":"TooOld","birth_year":2008,"birth_month":1,"region":"CA"}' \| jq -c '.error \| {code, message}'` | `422` `adult`, "Openkin is for children under 18." |
| 3 | `region: "QC"` or `"ca-qc"` | `400 validation_failed` |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-20 — The Batch 1 exit test, rerun by the QA lead (SG: all four rules)
- **Stories:** all 18 Batch 1 stories (§10.4) · **Role:** QA lead · **Env:** dev and CI
- **Preconditions:** a scratch database the run may drop (the suite drops and re-migrates its schema; never point it at a database another person is using).

| # | Step | Expected |
|---|---|---|
| 1 | `cd apps/api && OPENKIN_EXIT_ENVELOPE=/tmp/exit-envelope.json TEST_DATABASE_URL=postgres://rd:rd@localhost:5432/<scratch db> npx vitest run test/integration/batch1-exit.test.ts test/integration/family-email-privacy.test.ts test/family-email-guard.test.ts` | `3 passed (3)`, `19 passed (19)` |
| 2 | `cd agent && OPENKIN_EXIT_ENVELOPE=/tmp/exit-envelope.json cargo test -p rd-agent-core --test family_rules_fixture` | `2 passed` |
| 3 | CI on the head commit: job "Batch 1 exit (§10.4)" | Green, and listed as a required check on `main` (owner: repository admin) |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

---

## 2. Batch 2 scripts: slice 1 (screens, the real agent and the slice-1 loop) — v1.2, built

**v1.2 (2026-11-03): rewritten against the build** (head `13c0667`, Batch 2 closed with the review and counsel fixes). UAT-21 – UAT-27 were written ahead from the acceptance criteria; they now use the real agent CLI and the built screens, and UAT-39 – UAT-42 are new (the agent's offline ask, the protection status, EN/FR, phone and desktop layouts). UAT-28 – UAT-30 still belong to later slices. The dry-run of every script is in §4.3.

Screens run on a desktop (1024 and 1440 px) and a phone (a real phone, or 390×844 / 360×780), in EN and in FR (`fr-CA`). "Teen DOM check" means: open the browser dev tools on the page and search the DOM for each seeded teen string (`Fortnite`, `Discord`, `reddit.com`, `com.epicgames.fortnite`, `com.discord`, `adult.example`, `com.tiktok`); 0 hits.

### 2.0 Setup for slice 1 (adds to §0)

**Roles.** **Ana** (`ana@morenos.example`, primary parent) and **Marc** (`marc@morenos.example`, co-parent) on their phones and a desktop browser. **Maya** (12, `CA-QC`, French) is role-played by an adult at "Maya's computer": a desktop or VM with the agent built from `agent/`. Her language in the signed rules is fr-CA, so **the agent speaks French**. The privacy officer reads the email sink and runs the `sysql` steps (dev only). The QA lead times the 60-second bounds.

**Preconditions.**
- The seed (§2.3 of the checklist): the Morenos and the Lees, password `openkin-demo-2026`.
- The stack of §0.1 **plus** the worker (the request expiry job and the emails) and the **production web build** with `API_URL` pointing at the API:
  ```bash
  export PUBLIC_WEB_URL=http://localhost:3000             # the agent prints <PUBLIC_WEB_URL>/connect?request=…
  export POLICY_SIGNING_KEY_NEXT_PEM="$(cat /tmp/uat-signing-next.pem)"   # also fixed: the agent pins both keys (F-4)
  pnpm db:seed; pnpm dev:api; pnpm dev:worker 2>&1 | tee /tmp/uat-worker.log
  (cd apps/web && API_URL=http://localhost:4000 npx next build && API_URL=http://localhost:4000 npx next start -p 3000)
  ```
  (`pnpm dev:web` works for the screen steps, but the service worker and the offline Today of UAT-26 exist only in a production build.)
- **The agent binary** on Maya's computer: `cd agent && cargo build -p rd-agent` → `agent/target/debug/rd-agent` (Windows: `rd-agent.exe`). One data directory per computer: `export A=$(mktemp -d)`; every command below adds `--data-dir $A`. On Linux the agent needs `--simulate` to count a foreground app; Windows and macOS read the real one.
- **One machine, one computer.** The install fingerprint comes from the machine id: a second `rd-agent login` from the same machine *is the same computer* (UAT-21 step 5 relies on it). To connect a second child's computer, use a second machine or VM.
- Ana signs in on her browser before each script (§0.3 for the `curl` steps).

```bash
ag()  { rd-agent "$@" --data-dir "$A"; }                                  # Maya's computer
agst(){ jq "${1:-.}" "$A/family-status.json"; }                           # what the agent last reported (rd-agent status reads it)
```

### UAT-21 — Connect Maya's computer: a link code on the agent, approval on `/connect` with the attestation, the agent enrols (P1 step 4; SG)
- **Stories (ACs):** OK-157 (AC1–AC5), OK-109a (AC1–AC4, AC6–AC8), OK-109b (AC1–AC5), OK-110a (AC1), OK-111 (AC1, AC2), OK-155 · **Role:** parent (Ana), child (Maya, at the computer), co-parent (Marc: the notice) · **Board:** `ConnectDevices.dc.html` (tokens, voice); PRD P1 step 4
- **Preconditions:** §2.0; Maya's computer has no data directory yet.

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | On Maya's computer: `ag login --server $API` | "Your browser will show the code ABCD-EFGH — check they match, then confirm." and a `/connect?request=…` link; the command waits | ☐ |
| 2 | Ana opens the link (she signs in if asked) | "Is this code ABCD-EFGH? Only approve if it is on the screen in front of you." with the same code; a screen reader reads it letter by letter; the group "Whose computer is this?" with Maya, Leo and Sam; Approve disabled | ☐ |
| 3 | (Only from another network, e.g. Ana's phone on mobile data) | "This computer seems to be on a different network from you. Are you sitting in front of it?" must be ticked before Approve | ☐ |
| 4 | Pick Maya → the statement "This computer is used by my child, Maya, who is under 18" appears; tick it; Approve | "Maya's computer is connected."; on the computer the command ends with "Connected device …"; `ag status --json` → `enrolled: true`; on Linux `$A/secrets/device_key` is `-rw-------`; Marc's bell has a generic security notice (no child or device name) | ☐ |
| 5 | **One computer, one child:** a second `rd-agent login --server $API --data-dir $(mktemp -d)` on the **same** machine; Ana approves it for **Leo** | Refused: "In this version, one computer belongs to one child." (409 `device_bound`); nothing connected for Leo. Stop the waiting command (Ctrl-C) | ☐ |
| 6 | **Expired code:** start a new `login` in a fresh directory, wait more than 5 minutes (dev: `sysql "UPDATE device_link_requests SET expires_at = now() - interval '1 second' WHERE id = '<request id from the link>'"`), then Ana approves for Maya | Page: "This code expired. Start again on Maya's computer."; the computer: "This code expired. Start again on this computer." (« Ce code a expiré… » for a French computer) | ☐ |
| 7 | **Refuse:** a new `login`; Ana taps "This isn't my child's computer" | Page: "Refused. Nothing was connected."; the computer: "Your parent refused this computer. Nothing was connected." | ☐ |
| 8 | Keyboard only (desktop): Tab to the radio group, arrows to Maya, Space on the statement, Enter on Approve | Possible without a mouse; the focus ring is visible on every stop | ☐ |
| 9 | The UAT family without consent (UAT-12) approves a code | The consent copy ("Confirm you're <child>'s parent…"); nothing connects | ☐ |

**First-run notice (FR-1, checklist B2-02):** the device-side notice that names the account holders belongs to the child's app (E2: OK-202, OK-203); the CLI has none. Record "N/A (E2)".

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-22 — Rules screen: Maya's budget, "Maya differs", a stale save (P3)
- **Stories (ACs):** OK-114 (AC1–AC8; OK-112 underneath) · **Role:** parent (Ana), co-parent (Marc) · **Board:** `Rules.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Open Rules | Tabs **Everyone · Maya · Leo · Sam** (the order the children were added); Mon–Sun bars with values ("2 h", "1 h 30") | ☐ |
| 2 | Maya tab → Edit daily screen time → Saturday 4 h → Save rules | "Saved. Maya's devices will use the new rules within a minute."; Saturday shows "Maya differs"; Reset to family removes it after a save | ☐ |
| 3 | Marc saves Maya's Sunday from his browser; Ana, with the page open since before, changes Sunday and saves | "These rules changed since you opened them. Reload to see Marc's changes." with Reload; Marc's value kept | ☐ |
| 4 | Turn the network off, Save | "That didn't work. Nothing changed. Try again in a moment."; the edits stay (offline, Save is disabled with "Connect to the internet to change rules." — UAT-26) | ☐ |
| 5 | Set a day to "No limit", save | Saves; "No limit" (FR « Aucune limite ») | ☐ |
| 6 | Sam's tab | The same editor as Maya's | ☐ |
| 7 | Keyboard: arrows between tabs; a screen reader on the badge | `tablist` navigation; "Maya differs from the family rule" | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-23 — Today: Maya's under-13 card and Sam's teen category card (P2 step 2; SG)
- **Stories (ACs):** OK-121 (AC1–AC3, AC5–AC7), OK-120, OK-150a (AC3) · **Role:** parent (Ana); teen (Sam) looks over her shoulder · **Board:** `ParentToday.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Open Today | The date and "The Morenos"; one card per child with initial and colour | ☐ |
| 2 | Maya's card | "12 · <computer> online" (or when last seen), "… left of …", a meter ("25 minutes left of 3 hours" to a screen reader), up to three apps with time ("Minecraft 1 h 10") | ☐ |
| 3 | Sam's card | The Teen badge and "… left of 2 h · Social, Video, Games"-style categories; **teen DOM check: 0 hits** | ☐ |
| 4 | Leo's card | "No devices yet. Add Leo's computer to see today here." with Connect devices | ☐ |
| 5 | Switch to another tab and back | Exactly one new `GET /v1/family/today` (Network tab); the time left updates without a reload | ☐ |
| 6 | Stop the API, Retry | "That didn't work. Try again in a moment." with Retry; Retry loads Today once the API is back | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-24 — Maya asks for 15 more minutes with `rd-agent ask`; Ana answers on Requests; the agent shows +15 and its budget rises (P2; SG for the email and the help line)
- **Stories (ACs):** OK-125 (AC1, AC2, AC5, AC6), OK-122 (AC1, AC2, AC5), OK-123 (AC1, AC7), OK-160 (AC1, AC4), OK-124 (AC1, AC2, AC6), OK-121 (AC4), OK-126 (AC2) · **Role:** child (Maya), parent (Ana), privacy officer (the email sink), QA lead (the timer) · **Board:** `Requests.dc.html`, `AskMore.dc.html`
- **Preconditions:** UAT-21 done; `ag run [--simulate --foreground-app com.mojang.minecraft]` running on Maya's computer; no open request for Maya.

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `ag ask --minutes 15 --note "Finishing my Minecraft build with Zoe" --json` | Exit 0, `code: sent`, "C'est demandé. Ton parent va le voir tout de suite." (EN: "Asked. Your parent will see it now.") | ☐ |
| 2 | Ask again: `ag ask --minutes 30 --json` | Exit 2, `request_open`, "Tu as déjà demandé. Ton parent va bientôt répondre." | ☐ |
| 3 | The worker's email sink (privacy officer) | One "new request" email per parent with a link to Openkin and **no child name, note, app or minutes** | ☐ |
| 4 | Ana's Today | A "Waiting for you" banner: "Maya asks for 15 more minutes" and the note in quotes, with **Answer** | ☐ |
| 5 | Answer | Requests opens on that card: "Maya asks for more time", "… ago · … left today", the note, **+15 min** (filled), **+30 min**, **+60 min**, **Not now**, "Add a note for Maya (optional)" with an `n/140` counter | ☐ |
| 6 | Type "Then dinner!", tap +15 min; start the timer | "You said yes: +15 min" (announced); back on Today the banner is gone | ☐ |
| 7 | On Maya's computer: `ag status` (repeat) | **Within 60 s:** "Requests: Ton parent a dit oui : +15 min · +15 min de Ana" and "Today: … + 15 min bonus = … min"; `agst .budget.effective_budget` grew by exactly 15 | ☐ |
| 8 | `ag ask --site kidshelpphone.ca --json` | Refused (`protected_resource`, "Ce site est toujours accessible. Il n'y a rien à demander."); no request appears for Ana | ☐ |
| 9 | Desktop (≥ 1024 px): the answers are in the card; phone: in a bottom sheet (UAT-42) | As stated | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-25 — Two parents answer at once; a request that expires (P2 edge E7)
- **Stories (ACs):** OK-123 (AC2, AC5, AC6), OK-124 (AC3, AC4, AC7), OK-125 (AC2) · **Role:** parent (Ana), co-parent (Marc), child (Maya)
- **Preconditions:** UAT-24 done; the agent running.

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `ag ask --minutes 30 --json`; Ana and Marc both open Requests | The same card on both | ☐ |
| 2 | Marc taps +30 min first; then Ana taps +15 min | Marc: "You said yes: +30 min". Ana: "Marc already answered: +30 min", no buttons left; Maya's agent shows +30 (her bonus grows by 30, not 45) | ☐ |
| 3 | `ag ask --minutes 15 --json`; Ana opens Requests and leaves it open; the request expires (at Maya's local midnight, or 30 min after it was sent if later; dev: `sysql "UPDATE time_requests SET created_at = now() - interval '2 seconds', expires_at = now() - interval '1 second' WHERE id = '<request_id>'"`; both columns, because the table requires `expires_at > created_at`, and a `created_at` that keeps it Maya's newest request, which is the one her agent shows (F-B2-3)); then Ana taps +15 min | "Not answered" and "This request expired before you answered."; no buttons; after a reload it is under **Earlier** | ☐ |
| 4 | Wait up to 1 minute (the `requests.expire` job) and run `ag status` | The agent shows the request as not answered (« … n'a pas eu de réponse … »); no bonus | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-26 — App shell, navigation and the offline Today (PWA)
- **Stories (ACs):** OK-149 (AC1–AC5, AC7) · **Role:** parent (Ana) on a phone · **Preconditions:** the **production** web build (§2.0)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Phone | Bottom tab bar **Today · Rules · Places · Family**; Places says "Coming soon"; Family lists the children and "Connect a computer" | ☐ |
| 2 | Install (Chrome "Install app", Safari "Add to Home Screen") | Installable; the lamp icon | ☐ |
| 3 | Load Today, then turn on airplane mode and reopen the app | The cached Today with "You're offline. Showing Today as of 16:05." and "Connect to the internet to change rules."; no button enabled; Maya's apps shown, Sam's categories only | ☐ |
| 4 | Offline, open Rules | Lands on the cached Today | ☐ |
| 5 | Online again, sign out; then offline, reopen | No family data; sign-in page only (the cache was cleared) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-27 — A rule changed on Rules reaches the agent within 60 s; a tampered cached document is refused (FR-29; SG for signed rules)
- **Stories (ACs):** OK-126 (AC1, AC3), OK-115b (AC1, AC2, AC5), OK-156 (AC1), OK-117 (AC1), OK-115a · **Role:** parent (Ana), child (Maya), QA lead (timer)
- **Preconditions:** UAT-21 done; `ag run …` running; `agst '{applied_policy_revision, budget}'` noted.

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Ana sets **today's** weekday for Maya on Rules (e.g. 8 h) and saves; start the timer | "Saved. Maya's devices will use the new rules within a minute." | ☐ |
| 2 | Watch `agst '{applied_policy_revision, budget: .budget.daily_minutes}'` | **Within 60 s** the new revision and today's new value (in practice under 1 s); the heartbeat reports it (dev: `sysql "SELECT applied_policy_revision FROM devices WHERE name LIKE '%Maya%' ORDER BY created_at DESC LIMIT 1"`); `stale: false` | ☐ |
| 3 | Stop the agent (Ctrl-C), change one value inside `$A/family-rules.json` (decode `payload_b64`, change a day, encode it back), start `ag run …` again | The changed copy is refused (signature); the agent fetches the signed rules again and today's budget is the value Ana saved, not the edited one | ☐ |
| 4 | Stop the agent and leave it stopped > 10 min (dev: `sysql "UPDATE devices SET last_seen_at = now() - interval '11 minutes' WHERE …"`) | The agent uploads its usage on the way out; Maya's card no longer says "online" (it shows when the computer was last seen) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-39 — Asking while the computer is offline: queued, sent once on reconnect (FR-56; OK-125 AC3)
- **Stories (ACs):** OK-125 (AC3; D2 `client_request_id`, D3 `local_date`; CCb-2), OK-122 (AC1), OK-124 (Not now), OK-160 · **Role:** child (Maya), parent (Ana)
- **Preconditions:** the agent running; no open request for Maya.

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Take Maya's computer offline (Wi-Fi off; dev: stop the API) and run `ag ask --minutes 15 --note "asked offline" --json` | Exit 0, `code: queued`, "Tu es hors ligne. Tes règles s'appliquent toujours. Ta demande sera envoyée quand tu seras de nouveau en ligne." | ☐ |
| 2 | Ask again while offline | "You already asked" (one waiting request), not a second queued one | ☐ |
| 3 | Back online; wait (the queue retries from 30 s, backing off to 10 min) | The request reaches Ana **once** (dev: `sysql "SELECT count(*), bool_and(client_request_id IS NOT NULL) FROM time_requests WHERE note = 'asked offline'"` → `1`, `t`) | ☐ |
| 4 | Ana answers **Not now** | "You said not now."; the agent shows « Pas maintenant » | ☐ |
| 5 | (Dev, optional) Queue an ask offline, set the computer's clock to the next day, reconnect | It is not sent: "That request was from yesterday, so it wasn't sent." | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-40 — The protection status says "Not supported on this computer yet" (FR-7; CCb-1; SG for "never claim protection")
- **Stories (ACs):** OK-164 (AC1), OK-156 (`protection`), OK-115b (heartbeat), counsel CCb-1 · **Role:** parent (Ana), child (Maya)
- **Preconditions:** UAT-21 done, the agent running. Removal protection is **on** by default (`REMOVAL_PROTECTION_DEFAULT`).

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `ag status` on Maya's computer | "protection unsupported (policy on)"; `agst '{protection, protection_reason, protection_policy}'` → `unsupported`, `platform_guard_missing`, `on` | ☐ |
| 2 | Ana: Family → Removal protection | Maya's computer reads "Not supported on this computer yet. Openkin can't stop Maya removing it here, and you're told if it happens." with "Not supported yet" (secondary colour), **never** "Protected."; Allow removal and Turn off are still offered | ☐ |
| 3 | (Dev) `sysql "SELECT protection_state FROM devices WHERE name LIKE '%Maya%' ORDER BY created_at DESC LIMIT 1"` | `unsupported` | ☐ |
| 4 | French (Marc in fr-CA) | « Pas encore pris en charge sur cet ordinateur… » | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-41 — English and French across slice 1 (NFR-16)
- **Stories (ACs):** OK-109b (AC5), OK-114 (AC6), OK-121 (AC8), OK-124 (AC6), OK-149 (AC4), OK-157 (AC5), OK-125 (AC5), OK-150a (AC2) · **Role:** co-parent (Marc) with a French browser (`fr-CA`); child (Maya, French)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Marc signs in (« Se connecter ») and opens Today, Rules, Requests, Family, Places, Removal protection | Every page in French, `<html lang="fr-CA">`, no English left, no raw key, no `[i18n]` warning in the console; dates and durations in the fr-CA form ("1 h 30", « 25 min ») | ☐ |
| 2 | A `/connect` link in French | « Est-ce le code ABCD-EFGH ? … » and the French statement | ☐ |
| 3 | Requests in French | « +15 min », « Pas maintenant », the note field label and counter | ☐ |
| 4 | Rules in French | Weekday names and « Enregistré… » | ☐ |
| 5 | The offline Today in French (UAT-26 step 3) | « Vous êtes hors ligne. … » and « Connectez-vous à Internet pour modifier les règles. »; record the wording for the owner (open item) | ☐ |
| 6 | Maya's agent messages (UAT-24, UAT-25, UAT-39) | French, from Maya's language in the signed rules | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-42 — Phone and desktop layouts (NFR-21, NFR-22)
- **Stories (ACs):** OK-149 (AC1), OK-121 (AC8), OK-124 (NFR-21), OK-114 (AC7), OK-162 (AC7) · **Role:** parent (Ana) on a phone (or 360×780 and 390×844) and a desktop (1024 and 1440 px)
- **Preconditions:** an open request for Maya (`ag ask --minutes 60 --note "film night"`).

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Phone: Today | The tab bar at the bottom; no horizontal scroll; **Answer** a full-width filled button ≥ 44 px in the bottom 40 % of the screen | ☐ |
| 2 | Phone: Answer | A bottom sheet with the request, the note field and the answers as full-width buttons in the bottom 40 %; +60 min → "You said yes: +60 min" | ☐ |
| 3 | Phone: Rules, Requests, `/connect`, Family, Places | No horizontal scroll; targets ≥ 44 px | ☐ |
| 4 | Desktop at 1024 and at 1440 px: Today, Rules, Requests, Removal protection, Family, Places | The 260 px sidebar, no tab bar, no horizontal scroll; on Requests the answers sit in the card | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-28 – UAT-30 — moved to §2b (v1.3)

Written ahead in v1.0 as "pending build" (slices 2a – 2d); **rewritten against the build in §2b** (v1.3), with their safeguard steps kept: teen category-only on alerts, the bell and the device's mirror (UAT-28), "What my parent can see" with the help lines (UAT-29), a child's day and Activity (UAT-30).

---

## 2g. Slice 2g scripts: removal protection and the Apple HIG look (v1.1)

Stories **OK-162** (HIG tokens), **OK-163a** (removal protection API) and **OK-164** (removal protection screens); PRD v1.4.3 FR-7, FR-7b, FR-87, NFR-21, NFR-22; ADR-0016, ADR-0017; `docs/design/design-system.md`; boards `Protection.dc.html`, `AllowRemoval.dc.html`, `Rules.dc.html`. Each script has **API steps** (run with `curl`, dry-run in §4.2) and **screen steps** (a person in a browser: a phone, 390×844 or a real iPhone/Android phone, and a desktop at 1024 and 1440 px). The device side (OK-220, OK-221, OK-511, OK-807) is not built: **UAT-38 is pending build**, and no step here claims that a real child's device is protected.

### 2g.0 Setup (adds to §0)

Start the stack as in §0.1, plus the web app for the screen steps (`pnpm dev:web`, or `next build && next start` with `API_URL` set to the API). New devices start with protection **on** (`REMOVAL_PROTECTION_DEFAULT`, default `on`; the seed gives each seeded computer a removal secret). Source §0.2, then these helpers:

```bash
# Every POST below sends a JSON body, even an empty one: with content-type JSON and no body the API answers 400 bad_request.
age()    { local h; h=$(awk '$6=="rd_session"{print $7}' "$U/$1.jar" | tr -d '\n' | sha256sum | cut -d' ' -f1)   # dev only
           sysql "UPDATE user_sessions SET authenticated_at = now() - interval '10 minutes' WHERE token_hash = '$h' RETURNING 'aged'"; }
stepup() { as "$1" -X POST "$API/v1/auth/step-up" -d "{\"password\":\"${2:-$PW}\"}"; echo; }   # "Confirm it's you"
devid()  { as "$1" "$API/v1/family/devices" | jq -r --arg n "$2" '.items[] | select(.name == $n) | .id' | head -1; }
rules()  { dev "$1" "$API/v1/device/family-rules" | jq -r .payload_b64 | base64 -d; }           # the signed payload a device gets
```

`age` makes a parent's session look 10 minutes old, so the next removal action needs step-up (≤ 5 min, FR-87). **In staging** (no database access) wait 6 minutes after signing in instead. Then sign in (§0.3) and connect the UAT computers (each enrolment returns `removal_secret.version: 1` once):

```bash
link_device ana "$MAYA" maya  "UAT Maya laptop"   macos
link_device ana "$MAYA" maya2 "UAT Maya laptop 2" windows    # a second computer for Maya: "this device only"
link_device ana "$SAM"  sam   "UAT Sam laptop"    windows
link_device jin "$ADA"  ada   "UAT Ada laptop"    windows
```

**Roles.** Parent **Ana** (`ana@morenos.example`) acts; co-parent **Marc** (`marc@morenos.example`) receives the notices on his bell and in his email (the worker's console sink, §0.1); **Jin** (`jin@lees.example`) is the other family and the family whose consent is revoked; the privacy officer runs the `sysql` steps (dev only); the teen **Sam** (role-played by an adult) looks over the parent's shoulder in UAT-34.

### UAT-31 — The parent turns protection on through "Confirm it's you" (FR-87 step-up; FR-7)
- **Stories (ACs):** OK-164 (AC1, AC3, AC5), OK-163a (AC4, AC6) · **Role:** parent (Ana); co-parent (Marc) checks his notices · **Env:** dev (step 1 uses `age`), staging (wait 6 min instead)
- **Preconditions:** 2g.0 done; `D=$(devid ana "UAT Maya laptop")`.

| # | Step | Expected |
|---|---|---|
| 1 | `rules maya \| jq -c '{revision, removal_protection}'`; then `age ana` | `removal_protection: "on"` (the default); `aged` |
| 2 | Stale session: `as ana -w ' %{http_code}\n' -X PUT "$API/v1/family/devices/$D/removal-protection" -d '{"state":"off"}'` | `403 step_up_required` ("Sign in again to do this."); nothing changes |
| 3 | Wrong password: `as ana -w ' %{http_code}\n' -X POST "$API/v1/auth/step-up" -d '{"password":"not-the-password"}'`; then `as ana -o /dev/null -w '%{http_code}\n' "$API/v1/me"` | `401 step_up_failed` ("That password is not right."), **not** `unauthenticated`; `/v1/me` still `200` (Ana stays signed in) |
| 4 | `stepup ana`, then the PUT of step 2 again | `{"ok":true,"authenticated_at":…}`; `200 {"removal_protection":"off"}` |
| 5 | `age ana`; PUT `{"state":"on"}` → `403`; `stepup ana`; PUT `{"state":"on"}` | `403 step_up_required`, then `200 {"removal_protection":"on"}` |
| 6 | `rules maya \| jq -c '{revision, removal_protection}'`; `rules maya2 \| jq -c .removal_protection` | The revision rose at each change and ends `on`; Maya's other computer was never changed (`"on"`) |
| 7 | Marc: `as marc "$API/v1/me/notifications" \| jq -c '[.items[].title]'`; worker log `grep -A6 '── email to marc' /tmp/uat-worker.log` | "Removal protection was turned off for a device", "…turned on for a device"; emails "Removal protection was changed in Openkin" with a link to `/family/protection`, **no device or child name**. Ana gets no notice of her own change |
| 8 | (dev) `sysql "SELECT action, count(*) FROM audit_logs WHERE action IN ('family.removal_protection_changed','auth.step_up') GROUP BY 1"` | `family.removal_protection_changed` 2; `auth.step_up` 3 (two successes, one denied) |
| 9 | **Screen** (phone and desktop): sign in as Ana, wait 6 min (or `age ana`'s browser cookie), Connect → Removal protection (or Rules → Protection → Removal protection) | Large title "Removal protection"; "Only a parent can remove Openkin from a protected device. Your children can always see that Openkin is on."; a section per child; the selected sidebar row / tab is **Rules** (DEF-UAT-2G-03, fixed). A computer whose agent has **not** reported `protection.state: on` reads "Waiting for <device> to confirm protection. Maya can still remove Openkin until then." (CC-2: no device enforces protection until OK-220/OK-221); after `dev maya -X POST "$API/v1/device/heartbeat"` with `"protection":{"state":"on"}` it reads "Protected. Only a parent can remove Openkin from Maya's account. A Mac admin can still remove it." |
| 10 | **Screen:** Turn off for a device, then Turn on | A confirmation that **names the device** ("Turn on removal protection for <device>?"); then the "Confirm it's you" sheet (password field, filled Confirm at the bottom); a wrong password → "That isn't right. Try again." in the sheet, still on the page; the right one → "Removal protection is on for <device>."; Cancel at any point leaves nothing changed |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-32 — The parent allows a removal for 10 minutes (FR-87; FR-7 release row (a))
- **Stories (ACs):** OK-164 (AC2, AC3), OK-163a (AC5, AC8) · **Role:** parent (Ana); other family (Jin) · **Env:** dev, staging (steps 6–7 need a device credential: dev, or the agent once OK-220 ships)
- **Preconditions:** UAT-31 done; `D=$(devid ana "UAT Maya laptop")`.

| # | Step | Expected |
|---|---|---|
| 1 | `age ana; as ana -w ' %{http_code}\n' -X POST "$API/v1/family/devices/$D/removal-approvals" -d '{}'` | `403 step_up_required`; nothing written |
| 2 | `stepup ana`; the same POST | `201 {"device_id":…,"approved_at":T,"expires_at":T+10 min}` |
| 3 | `rules maya \| jq -c '{revision, removal_protection, removal_allowed_until, removal_allowed_issued_at}'` | `removal_allowed_until` = `expires_at`, `removal_allowed_issued_at` = `approved_at`, revision up, protection still `on` |
| 4 | **This device only:** `rules maya2 \| jq -c .removal_allowed_until`; `rules sam \| jq -c .removal_allowed_until` | `null` both (Maya's other computer and Sam's keep their rules) |
| 5 | Other family: `as jin -w ' %{http_code}\n' -X POST "$API/v1/family/devices/$D/removal-approvals" -d '{}'` | `404 not_found` |
| 6 | The device starts the removal: `dev maya2 -w ' %{http_code}\n' -X POST "$API/v1/device/removal-started" -d '{"via":"approval"}'` (no approval there), then `dev maya …` the same | `409 no_removal_approval` for `maya2`; `200 {"state":"ended","reason":"removed_with_approval"}` for `maya` |
| 7 | `rules maya \| jq -c '{lifecycle, removal_protection, has_rules: has("rules")}'`; `as ana "$API/v1/family/devices" \| jq -c '[.items[].name]'`; `stepup ana` and the POST of step 2 again | A **signed** `ended` (`removed_with_approval`), protection `off`, no rules (the lifecycle-only document); "UAT Maya laptop" is gone from the list; `409 device_ended` |
| 8 | **Screen:** on Removal protection, "Allow removal" for a protected computer (after step-up) | The "Allow removal?" sheet: the device and platform, "HOW" with "Allow for 10 minutes on this device" **checked first** and "Show a one-time parent code"; "Removing Openkin ends rules on <device> only. <Child>'s other devices keep their rules…"; a **filled bottom** button "Allow for 10 minutes" (≥ 44 px, in the bottom 40 % of a phone screen) and "Don't allow" |
| 9 | **Screen:** tap "Allow for 10 minutes" | "Removal allowed until hh:mm" in the sheet; Done; the device row also shows "Removal allowed until hh:mm" |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-33 — The parent shows a code; it disappears on close; the co-parent gets a notice (FR-87; SG for "never logged")
- **Stories (ACs):** OK-164 (AC2, AC3, AC4), OK-163a (AC3, AC7, AC8), OK-162 (AC6, the email look) · **Role:** parent (Ana), co-parent (Marc), privacy officer (logs) · **Env:** dev (logs, `sysql`), staging (screen and bell)
- **Preconditions:** 2g.0; `D=$(devid ana "UAT Maya laptop 2")`.

| # | Step | Expected |
|---|---|---|
| 1 | `age ana; as ana -w ' %{http_code}\n' -X POST "$API/v1/family/devices/$D/removal-code" -d '{}'` | `403 step_up_required`; no code |
| 2 | `stepup ana`; the same POST twice, saved to `$U/c1.json` and `$U/c2.json`; `jq -c . "$U/c1.json"` | `{"code":"NNNNNNNN","counter":…,"expires_at":<end of the 10-min step>}`, plus `next` when under 2 min are left; **both calls return the same code and counter** (idempotent) |
| 3 | Marc: `as marc "$API/v1/me/notifications" \| jq -c '[.items[].title]'` | One "A removal code was viewed" per view (two here) |
| 4 | Worker log: the emails to Marc | "A removal code was viewed in Openkin", "A parent in your family was shown a one-time code to remove Openkin from a device. Sign in to Openkin to see more.", link `/family/protection`; `grep -A6 '── email to' /tmp/uat-worker.log \| grep -v '── email to' \| grep -ciE 'maya\|sam\|moreno\|laptop\|macbook'` → `0` |
| 5 | (privacy officer) `C=$(jq -r .code "$U/c1.json"); grep -c "$C" /tmp/uat-api.log /tmp/uat-worker.log; sysql "SELECT count(*) FROM audit_logs WHERE metadata::text LIKE '%$C%'"`; `sysql "SELECT action, count(*) FROM audit_logs WHERE action = 'family.removal_code_viewed' GROUP BY 1"` | The code is in **no** log and **no** audit row (`0`, `0`, `0`); 2 `family.removal_code_viewed` rows naming the actor |
| 6 | Email look (OK-162 AC6): open one of the emails' HTML in a mail client (staging: the tester inbox) | `#F2F2F7` background, a white cell, the system font, the filled `#B4460C` button; no cream, no Figtree (the console sink shows text only; `email-hig.test.ts` checks every template, EN and FR) |
| 7 | The device uses the code: `N=$(jq .counter "$U/c1.json")`; `dev maya2 … removal-started -d "{\"via\":\"code\",\"counter\":$N,\"code\":\"00000000\"}"`, then a wrong counter (`$N+5`) with the right code, then the right pair | `409 no_removal_approval`, `409`, then `200 {"state":"ended","reason":"removed_with_approval"}`; `rules maya2` is a signed `ended` |
| 8 | **Screen:** "Show a one-time parent code <device>" → the sheet with the code option checked → "Show a one-time parent code" | The code as `1234 5678` with "Expires in mm:ss" counting down (and the next code in the last 2 minutes); it is **not** in the address bar; dev tools › Application: not in local or session storage |
| 9 | **Screen:** Cancel (or swipe the sheet down), then reopen the sheet | The code is gone from the page (dev tools: search the DOM for the 8 digits → 0 hits); reopening shows the choice again, not the old code |
| 10 | **iOS device** (OK-164 AC4) | Pending build (E8, OK-807): no iOS device can be connected yet; the "Allow for 10 minutes" only sheet and the Family Sharing line are unit-tested. Mark N/A |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-34 — The teen's attempts show no detail (SG: teen category-only; FR-7, PIA)
- **Stories (ACs):** OK-164 (AC6), OK-163a (AC10) · **Role:** parent (Ana), teen (Sam) looks over her shoulder; privacy officer (DB) · **Env:** dev (device events need a credential)
- **Preconditions:** 2g.0 (Sam's UAT computer connected).

| # | Step | Expected |
|---|---|---|
| 1 | Sam's computer reports one attempt of each kind: `dev sam -X POST "$API/v1/device/events" -d '{"events":[{"type":"removal_attempt","kind":"uninstall","at":"'$(now)'"}, … ]}'` with the kinds `uninstall stop_service extension permission vpn device_admin admin_uninstall` | `200 {"accepted":7}` |
| 2 | (dev) `sysql "SELECT kind, count(*) FROM device_removal_events GROUP BY 1"` | 7 rows: the kind and time only (no app, setting, title or URL column exists) |
| 3 | `as ana "$API/v1/family/devices" > "$U/devs.json"; grep -ciE 'uninstall\|stop_service\|extension\|permission\|vpn\|device_admin\|attempt' "$U/devs.json"` | `0`: the parent's list carries no attempt and no kind |
| 4 | `rules sam \| grep -ciE 'removal_attempt\|stop_service\|device_admin'`; `as ana "$API/v1/family/today" \| grep -ciE 'uninstall\|attempt'` | `0`, `0` |
| 5 | Bell: `as ana "$API/v1/me/notifications" \| jq '.items \| length'` before and after step 1 | Unchanged: **no alert yet**. The attempt alert ("Sam tried to turn off Openkin", no app or setting) is **OK-163b, pending build** |
| 6 | **Screen:** Removal protection with Sam's computers; teen DOM check (§2) plus the kinds above | Sam's rows show only the protection state; 0 hits |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-35 — Consent revoked locks protection off (FR-7 release row (e), FR-79; SG: consent gate)
- **Stories (ACs):** OK-163a (AC6, AC9), OK-164 (AC5) · **Role:** operator / privacy officer (revokes), parent (Jin) · **Env:** dev only (no operator revoke route before OK-307; the operator stands in with SQL, as in UAT-13)
- **Preconditions:** 2g.0 (Ada's UAT computer connected); `D=$(devid jin "UAT Ada laptop")`.

| # | Step | Expected |
|---|---|---|
| 1 | `rules ada \| jq -c '{revision, removal_protection, lifecycle}'` | `on`, `active` |
| 2 | Revoke: `sysql "UPDATE consent_records SET status = 'revoked', updated_at = now() WHERE organization_id = (SELECT id FROM organizations WHERE slug = 'the-lees') RETURNING method, status"` | `seeded\|revoked` |
| 3 | `as jin "$API/v1/family/devices" \| jq -c '{protection_locked, items: [.items[] \| {name, removal_protection, protection}]}'` | `protection_locked: "consent"`; every device `off`, `not_protected` |
| 4 | `rules ada \| jq -c '{revision, removal_protection, lifecycle, has_rules: has("rules")}'`; `dev ada -o /dev/null -w '%{http_code}\n' "$API/v1/device/family-rules"` | `removal_protection: "off"` with `lifecycle: active` and the rules still there (row (e): the rules keep enforcing); `200`. The revision is **one higher** than in step 1 (DEF-UAT-2G-01, fixed: a consent decision bumps the revision and wakes held syncs). *Note:* the SQL `UPDATE` of step 2 bypasses the consent module; to see the bump, revoke through `setConsentStatus` (the OK-307 operator route will) or check it with the API test `removal-counsel-v12.test.ts` › DEF-UAT-2G-01 |
| 5 | `stepup jin; as jin -w ' %{http_code}\n' -X PUT "$API/v1/family/devices/$D/removal-protection" -d '{"state":"on"}'`; again with `-H 'accept-language: fr-CA'` | `403 consent_required`, `details.message_key: "error.removal_protection_consent_required"`: "Removal protection can't be turned on while your consent isn't confirmed." / in French for fr-CA (DEF-UAT-2G-02, fixed); nothing changes |
| 6 | **Screen** (Jin): Removal protection | Every "Turn on" is **disabled**, with the reason (consent); no device reads "Protected" |
| 7 | Restore: the INSERT of UAT-13 step 6; then step 3 and step 1 again | `verified`; `protection_locked: null`; the devices read `on` / `protected` again |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-36 — The dark-mode and light-mode look, on a phone and on the desktop sidebar (NFR-22, NFR-21)
- **Stories (ACs):** OK-162 (AC1, AC2, AC4, AC5, AC7, AC8), OK-164 (AC7) · **Role:** parent (Ana) on a phone and on a desktop browser; designer optional · **Env:** dev, staging
- **Preconditions:** the web app running; the OS (or the browser's dev tools › Rendering › `prefers-color-scheme`) switched between light and dark. Pages: Today (`/family`), Rules, Removal protection, Settings.

| # | Step | Expected |
|---|---|---|
| 1 | **Phone, light** (390×844, or a real phone): each page | Background `#F2F2F7`, white cells, black labels; the tint `#B4460C` on links and the selected tab; the tab bar Today · Rules · Connect · Account pinned to the bottom (bar material), 44 px targets; **no** fake status bar ("9:41") or home indicator; no horizontal scroll |
| 2 | **Phone, dark** | Background `#000000`, cells `#1C1C1E`, white labels, the tint `#FF8A4C`; the tab bar `rgba(30,30,30,0.94)`; filled buttons ("Add a child", "Allow for 10 minutes") are **ink `#0B0C0F` text on `#FF8A4C`, never white** |
| 3 | **Phone:** the Allow removal sheet, light and dark | A bottom sheet with a grabber, Cancel at the top left, the title centred, the filled confirming button at the bottom (in the bottom 40 % of the screen) |
| 4 | **Desktop at 1024 px and 1440 px**, light and dark | The 260 px sidebar (source list) instead of the tab bar; rows ≥ 44 px; the selected row `tint.soft` (`#FBEADF` light, `#3A2015` dark) with the tint label and `aria-current="page"`; **no horizontal scroll** on any of the four pages |
| 5 | Fonts: dev tools › Network, reload | No request to `fonts.googleapis.com` or `fonts.gstatic.com`; the computed font family starts `-apple-system, BlinkMacSystemFont` |
| 6 | Contrast: axe DevTools (or Lighthouse) on each page, light and dark | 0 serious or critical; colour-contrast passes |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-37 — The screens match the canvas boards (NFR-22 design match)
- **Stories (ACs):** OK-164 (AC1, AC2, AC7), OK-162 (DoD: the restyled boards) · **Role:** designer or product owner, with the parent (Ana) · **Env:** dev, staging
- **Preconditions:** open `docs/design/screens/` on the design canvas (`canvas.json`): boards **Protection**, **AllowRemoval** and **Rules**; the built pages next to them on a phone.
- **Checklist per board** (the OK-150b checklist until it is built): section order, copy, tokens, states. The board's text has `{{placeholders}}`; compare the structure and the fixed copy.

| # | Board | Expected on the built screen | Recorded deviations (04 implementation notes, OK-164) — accept or raise |
|---|---|---|---|
| 1 | **Protection** | Large title "Removal protection"; the intro; a section per child (CHILD NAME header) with a row per device, its state line, "On" or "Turn on"; "YOUR PARENT CODE" section; "Use it on a device to allow a removal when you're not online. Each code works once."; the "No protection is perfect…" footer | Plain "Allow removal" and "Turn off" buttons per protected device instead of a switch; no "Done" (a page, not a sheet); the footer ends "…we tell you." (the board adds "and Maya or Leo"); the code rows are per device |
| 2 | **AllowRemoval** | Cancel, "Allow removal?", the device and its platform, "HOW" with the two options (allow first), "Removing Openkin ends rules on <device> only. <Child>'s other devices keep their rules, and you'll see if this device stops checking in.", the filled primary and "Don't allow" | **No "<CHILD>'S NOTE" and no "asked … ago"**: the sheet opens from the device page, not from a request (OK-163b, OK-124); "this device" for the board's "this tablet" |
| 3 | **Rules** (Removal protection row) | A "Protection" inset grouped section with the "Removal protection" row and its summary (On / Off / "On for n of m devices"), opening the page | The row sits in a new section under the Rules form (the Rules page is a form, not a settings list) |
| 4 | Every board, dark mode | The boards are light only (design-system.md: "The design canvas shows light mode only"): check dark against design-system.md §1 instead (UAT-36) | — |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-38 — Removal protection on the child's devices (FR-7, FR-7b, FR-87; SG) — **pending build**
- **Stories:** OK-220, OK-221 (E2: Windows, macOS), OK-511 (E5: Android), OK-807 (E8: iOS) · **Role:** teen and under-13 child (role-played on lab devices), parent (Ana) · **Env:** the device labs of `tests/native/README.md` §4
- **Preconditions:** the device builds; for Android, the **RK-19 Play pre-review** passed (or the fallback build with `protection.state: 'unsupported'`).

| # | Step | Expected |
|---|---|---|
| 1 | Windows, standard child account: uninstall, `sc stop`, remove the extension, open a Guest window | Refused; the guard sheet with Ask a parent / Enter parent code; `removal_attempt` reaches the API; the parent is alerted ≤ 5 min (OK-163b) |
| 2 | Windows and macOS, the **admin** account, no code | The uninstall **succeeds** (the admin escape); case (d) "Openkin was removed by an administrator of <device>"; "Report misuse" in the uninstaller |
| 3 | macOS profile lab: can the standard child remove the user-scoped profile (Settings, `profiles remove`)? | Record "blocked" or "alert only" (RC14-8); the heartbeat's `protection.state` matches |
| 4 | Android OEM lab (Pixel, Samsung, Xiaomi): device-admin deactivation, Force stop, Uninstall, accessibility, usage access, VPN | The guard covers each with "Only a parent can remove Openkin"; alert ≤ 5 min; an approval (UAT-32) or a code (UAT-33) lets it through within 10 min |
| 5 | iOS (a real device, child account in Family Sharing) | "Removing Openkin needs your parent's approval in Family Sharing"; Apple's prompt; Ask a parent only, **no code field**; offline 16 days → shields still applied, no revoke; a signed `ended` → revoked |
| 6 | Every platform: a forged 401, the clock moved forward 16 days, and the 18th birthday passed with no new document | Protection stays on for the 401 and the clock; it lifts at the lapse and at `protection_until` on trusted time only |
| 7 | The child's line (FR-7, OK-129) | "Only a parent can remove Openkin…" only while the device reports `protection.state: on`; otherwise "Your parent is told if Openkin is removed." |

**Result:** ☐ Pass ☐ Fail ☐ Pending build · Notes: ____________________

---

## 2b. Batch 2b scripts: the rest of Epic 1's parent web app and the gate's safeguards (v1.3, built)

**v1.3 (2026-11-07): written against the build** (head `ccd4003`: Batch 2b's 31 stories, both gate-fix lanes, and Phase 5's fixes: the harness's database role, F-B2B-1, and the Answer dock over Sign out on phones, DEF-P5-B2B-01). UAT-28 – UAT-30, written ahead in v1.0 as "pending build", are **rewritten here** against the build (their old text in §2 is replaced by a pointer); UAT-43 – UAT-60 are new. The dry-run of every script is §4.4.

Screens run as in §2 (a phone, 390×844 or a real one, and a desktop at 1024 and 1440 px; EN and fr-CA). **Teen DOM check** (§2): search the page's DOM for `Fortnite`, `Discord`, `reddit.com`, `com.epicgames.fortnite`, `com.discord`, `adult.example`, `com.tiktok`: 0 hits. (Roblox and Communication are the seed's **Maya and Leo** limits, not Sam's; `code.org` is **Sam's own** unblock request, the one teen string a parent may see, on Requests only: PRD §5.9.)

### 2b.0 Setup (adds to §0 and §2g.0)

**The API must not connect as the database owner (F-B2B-1, found in this dry-run).** A superuser bypasses row-level security, and the Batch 2b child routes find the child through RLS alone (fail-closed tenancy, ADR-0014). With §0.1's `DATABASE_URL=postgres://rd:rd@…` the Lees' parent got **500** for Maya's day and Activity and **200 (empty)** for who looked, where a deploy answers **404** (no data reached the Lees: the view-log write failed on its foreign key and rolled the answer back). Locally, run the API as `rd_app`, the worker as `rd_system`, and seed as the owner; staging already does (Terraform `db-role.mjs`):

```bash
export OWNER_URL=postgres://rd:rd@localhost:5432/openkin
psql "$OWNER_URL" -c "ALTER ROLE rd_app LOGIN PASSWORD 'rd_app'" -c "ALTER ROLE rd_system LOGIN PASSWORD 'rd_system'" -c "ALTER ROLE rd_platform LOGIN PASSWORD 'rd_platform'"   # once per cluster, dev only
(cd apps/api && DATABASE_URL=$OWNER_URL npx tsx src/seed.ts)
export DATABASE_URL=postgres://rd_app:rd_app@localhost:5432/openkin SYSTEM_DATABASE_URL=postgres://rd_system:rd_system@localhost:5432/openkin PLATFORM_DATABASE_URL=postgres://rd_platform:rd_platform@localhost:5432/openkin
pnpm dev:api                                     # as rd_app
DATABASE_URL=$SYSTEM_DATABASE_URL pnpm dev:worker   # as rd_system
export DB=$OWNER_URL                             # sysql (§0.2) sets ROLE rd_system itself
```

**Computers since OK-111 sign every call.** §0.2's `link_device` and `dev` predate OK-109a (the nonce and the attestation) and OK-111 (the device key and `x-ok-sig`), and no longer connect anything. The scripts below use a small helper that does what the agent does: it opens a link request with an install fingerprint (CR2c-6), the parent approves it with the nonce and the attestation, it enrols with its own Ed25519 key, and it signs each `/v1/device/*` call (method, path, body hash, time). Save it as `/tmp/uat-device.mjs` (Node 22, no dependencies; the dry-run (§4.4) inlined the same calls in its runner):

```js
// UAT device helper (06 scripts §2b.0): a family computer as the agent is, with its own Ed25519
// key, every /v1/device/* call signed (`x-ok-sig`, OK-111). Node 22, no dependencies.
//   node uat-device.mjs link  <dir> <parent.jar> <child_id> "<device name>" <os> [fingerprint]
//   node uat-device.mjs call  <dir> <METHOD> <path> ['<json body>']
//   node uat-device.mjs open  <dir> "<device name>" <os> [fingerprint]   (a link request only; prints request id, code, nonce)
//   node uat-device.mjs finish <dir>                                     (collect the code and enrol after an approval)
// API base: $API (default http://localhost:4000). <dir> holds key.pem, cred, link.json, enroll.json.
import { createHash, generateKeyPairSync, sign, createPrivateKey, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';

const API = process.env.API ?? 'http://localhost:4000';
const [, , cmd, dir, ...rest] = process.argv;
mkdirSync(dir, { recursive: true });
const f = (n) => `${dir}/${n}`;
const cookieOf = (jar) => readFileSync(jar, 'utf8').split('\n').filter((l) => l.includes('rd_session')).map((l) => l.split('\t')).map((c) => `${c[5]}=${c[6]}`).join('; ');

async function j(method, path, body, headers = {}) {
  const raw = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body);
  const r = await fetch(API + path, { method, body: raw, headers: { ...(raw !== undefined ? { 'content-type': 'application/json' } : {}), ...headers } });
  const text = await r.text();
  return { status: r.status, body: text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null };
}
async function open(name, os, fp) {
  const r = await j('POST', '/v1/devices/link-requests', { device_name: name, os, install_fingerprint: fp ?? randomBytes(32).toString('hex') });
  if (r.status !== 201) throw new Error(`link request ${r.status} ${JSON.stringify(r.body)}`);
  const link = { ...r.body, name, os, nonce: new URL(r.body.approve_url).searchParams.get('n') };
  writeFileSync(f('link.json'), JSON.stringify(link));
  return link;
}
async function finish() {
  const link = JSON.parse(readFileSync(f('link.json'), 'utf8'));
  const tok = await j('POST', `/v1/devices/link-requests/${link.request_id}/token`, { poll_secret: link.poll_secret });
  if (tok.status !== 200 || !tok.body.enrollment_code) { console.log(JSON.stringify({ token: tok.status, body: tok.body })); process.exit(1); }
  const key = generateKeyPairSync('ed25519');
  const der = key.publicKey.export({ format: 'der', type: 'spki' });
  const pub = Buffer.from(der.subarray(der.length - 32)).toString('base64');
  const en = await j('POST', '/v1/devices/enroll', { code: tok.body.enrollment_code, device_name: link.name, os: link.os, os_version: 'uat', agent_version: '0.3.0', device_public_key: pub });
  if (en.status !== 201) { console.log(JSON.stringify({ enroll: en.status, body: en.body })); process.exit(1); }
  writeFileSync(f('key.pem'), key.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  writeFileSync(f('cred'), en.body.device_credential);
  writeFileSync(f('enroll.json'), JSON.stringify(en.body));
  console.log(JSON.stringify({ device_id: en.body.device_id, removal_secret_version: en.body.removal_secret?.version }));
}
if (cmd === 'open') {
  const l = await open(rest[0], rest[1], rest[2]);
  console.log(JSON.stringify({ request_id: l.request_id, user_code: l.user_code, nonce: l.nonce }));
} else if (cmd === 'finish') {
  await finish();
} else if (cmd === 'link') {
  const [jar, child, name, os, fp] = rest;
  const l = await open(name, os, fp);
  const ap = await j('POST', `/v1/devices/link-requests/${l.request_id}/approve`,
    { child_id: child, nonce: l.nonce, attestation: { confirmed: true, statement_version: process.env.STATEMENT_VERSION ?? 'device-attestation-v1' } },
    { cookie: cookieOf(jar), 'x-rd-csrf': '1' });
  if (ap.status !== 200) { console.log(JSON.stringify({ approve: ap.status, body: ap.body })); process.exit(1); }
  await finish();
} else if (cmd === 'call') {
  const [method, path, body] = rest;
  const raw = body ?? '';
  const t = Math.floor(Date.now() / 1000);
  const base = `openkin-device-sig-v1\n${method.toUpperCase()}\n${path}\n${createHash('sha256').update(raw).digest('hex')}\n${t}`;
  const s = sign(null, Buffer.from(base), createPrivateKey(readFileSync(f('key.pem')))).toString('base64');
  const r = await j(method, path, body, { authorization: `Device ${readFileSync(f('cred'), 'utf8').trim()}`, 'x-ok-sig': `t=${t},s=${s}` });
  console.log(`${r.status} ${typeof r.body === 'string' ? r.body : JSON.stringify(r.body)}`);
} else {
  console.error('usage: link|open|finish|call'); process.exit(2);
}
```

Then:

```bash
dlink() { API=$API node /tmp/uat-device.mjs link "$U/$1" "$U/$2.jar" "$3" "$4" "${5:-windows}" ${6:-}; }   # <dir> <parent> <child_id> "<name>" [os] [fingerprint]
dcall() { local d=$1; shift; API=$API node /tmp/uat-device.mjs call "$U/$d" "$@"; }                       # <dir> METHOD path ['json']
dopen() { API=$API node /tmp/uat-device.mjs open "$U/$1" "$2" "${3:-windows}" ${4:-}; }                   # a link request only (UAT-48)
dfin()  { API=$API node /tmp/uat-device.mjs finish "$U/$1"; }                                            # collect the code and enrol
hb()    { local ext=${3:-'{"chrome":{"state":"installed_enabled","alive":true}}'} caps=${4:+",\"capabilities\":[$4]"}   # <dir> [revision] [extension_state] [capability]
          dcall "$1" POST /v1/device/heartbeat "{\"schema\":\"heartbeat.v1\",\"minor\":1,\"client_version\":\"0.4.0\",\"trigger\":\"interval\",\"applied_policy_revision\":${2:-0},\"revision_floor\":${2:-0},\"extension_state\":$ext,\"account_type\":\"standard\",\"going_offline\":false,\"resolver_errors\":0,\"protection\":{\"state\":\"unsupported\",\"reason\":\"platform_guard_missing\"}$caps}"; }
job()   { sysql "INSERT INTO jobs (organization_id, kind, payload, run_at, max_attempts) VALUES (NULL, '$1', '{}', now(), 1)"; }   # run a system job now (dev)
uat_ids; export LEO=$(as ana "$API/v1/family" | jq -r '.children[]|select(.display_name=="Leo").id')
dlink maya ana "$MAYA" "UAT Maya laptop" macos; dlink sam ana "$SAM" "UAT Sam laptop"; hb maya; hb sam
```

**Roles.** Ana and Marc (the Morenos), Jin (the Lees: the other family, and the family that adds and removes a child here), Luz, Linh and Ravi (seed v2's families with consent `pending`, `rejected` and none), the teen Sam and the child Maya role-played at "their computers" (the helper), the privacy officer (the `sysql` and log steps, dev only), the designer (UAT-58).

**Order.** Run the scripts in the order of §4.4 (28, 29, 30, 43, 44, 45, 47, 46, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57): UAT-47 removes the teen UAT-44 adds, and UAT-46 then binds her computer to a new child.

### UAT-28 — Teen alerts, the bell and the device's mirror are category-only (SG: teen category-only, alerts) — v1.3, built
- **Stories (ACs):** OK-133 (AC1–AC6, CCb-4), OK-134 (AC1, AC2, AC4), OK-135 (AC3, AC7), OK-139 (AC1), OK-147 (AC1); gate fixes CR1c-1, CR1c-3, CCc-5, CCc-7 · **Role:** parent (Ana, Marc), teen (Sam, over the shoulder) · **Board:** `Requests.dc.html` (alerts)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `as ana "$API/v1/family/alerts?child=$SAM" \| jq -c '[.items[] \| {tier, kind, rule_kind, category}]'` | Seed v2's alerts of every R1 kind for Sam, **every item `tier: category`**; the limit alert is `{rule_kind: app_limit, category: communication}`; no `app`, `domain`, `browser`, `minutes` or `attempt` key; teen strings 0 | ☐ |
| 2 | The same for Maya | Her limit alert is detail: `{app: com.roblox.client, minutes: 30, category: games}` | ☐ |
| 3 | **Screen:** Requests and alerts (phone and desktop) | "Earlier today", newest first, each alert a list item with a time and a named dot; Sam's read "Sam reached a Communication limit" (no app, no time); **teen DOM check 0 hits** | ☐ |
| 4 | Sam's and Maya's computers report Chrome missing: `hb sam 0 '{"chrome":{"state":"missing","alive":false}}'`, the same for `maya`; list both children's alerts | One `extension_off` each, written inline; **Sam's names no browser** (`{}`), Maya's `browser: chrome, state: missing` | ☐ |
| 5 | Marc: `as marc "$API/v1/me/notifications" \| jq -c '[.items[] \| .shaped \| select(.) \| {tier, message_key, vars}]'` | Generic titles ("Openkin needs your attention"); `shaped.message_key` a catalogue key (`notify.alert.extension_off`); Sam's `vars` hold `child_name` (and `category` for a limit) only; no browser, app or device name anywhere in the response | ☐ |
| 6 | Sam's computer reads its own alerts: `dcall sam GET /v1/device/alerts` | Exactly the parents' list for Sam (deep-equal; FR-45, OK-139) | ☐ |
| 7 | `hb sam` (Chrome back on); list Sam's alerts | The alert closes, `closed_reason: extension_back` | ☐ |
| 8 | (10 min later) the worker log: `grep -A6 '── email to' /tmp/uat-worker.log` | The tamper alerts (b) send "Openkin needs your attention" with a link and **no child data**, once per 24 h even if the extension flaps (CCc-7); a closed alert sends nothing | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-29 — "What my parent can see": a teen, an under-13 in French, the help lines, parity (FR-2, FR-77; SG) — v1.3, built
- **Stories (ACs):** OK-129 (AC1–AC8), OK-139 (AC1), OK-158 (AC5); closes DEF-UAT-01 · **Role:** teen (Sam), child (Maya), parent preview (Ana)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `as ana "$API/v1/family/children/$SAM/transparency" \| jq '{title, tier, parent_sees, never_seen, can_see, never_sees}'` | "What Ana and Marc Moreno can see"; `tier: category`; `parent_sees` time by category, screen time, rules, devices, requests, blocked count — **no apps, sites or videos**; `never_sees` starts "Which apps, websites or videos you use." | ☐ |
| 2 | Maya's computer: `dcall maya GET /v1/device/transparency \| jq '{title, summary}'` | In **French**: « Ce qu’Ana et Marc Moreno peuvent voir », the rules one per line, and « Les lignes d’écoute et les sites de santé te sont toujours ouverts et ne sont jamais montrés à tes parents. » (the parent's: "Help lines and health sites are always open to you, and never shown to your parents.") | ☐ |
| 3 | Ana changes Maya's Sunday budget (PUT `…/children/$MAYA/rules` with `{version, rules}`); Maya's computer reads it again | The facts change at once (the device's next rules fetch carries them; the agent's long-poll wakes ≤ 5 s, UAT-27) | ☐ |
| 4 | Parent preview vs device, Sam and Maya: compare `.facts` | Deep-equal (the one builder, OK-139) | ☐ |
| 5 | **Screen:** Sam's settings → **Preview what Sam sees**; then Maya's | Sam: "This is what Sam’s own app shows, word for word…", time by category, "Never seen by anyone: Which apps, websites or videos you use."; **teen DOM check 0**. Maya: French, under-13 wording, the rules as a definition list | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-30 — A child's day and Activity: help lines never shown, a teen's by category, the device's mirror (FR-5, FR-77, FR-32, FR-43, FR-44; SG) — v1.3, built
- **Stories (ACs):** OK-130 (AC1–AC6), OK-131 (AC1–AC6), OK-136 (AC1–AC6), OK-137 (AC1–AC7), OK-138 (AC1–AC6), OK-139 (AC1–AC3) · **Role:** parent (Ana), teen (Sam), child (Maya) · **Boards:** `ChildDay.dc.html`, `Activity.dc.html`, `TeenActivity.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `as ana "$API/v1/family/children/$MAYA/day"` and `…/activity?range=7d`; grep for `kidshelpphone.ca`, `sexandu.ca`, `jeunessejecoute.ca`, `988.ca` | Maya's apps with their rule notes and minutes, her sites, her YouTube titles (CA-QC's flag is on in the dev seed); **0 help-line hits** in either | ☐ |
| 2 | Sam's day and 7-day activity | `tier: category`; **no `apps`, `sites` or `videos` key**; categories with minutes and `pct`; `badge.age: 15`; `blocked_count`; 0 teen strings | ☐ |
| 3 | **Screen:** Sam's day, then Sam's activity | Day: "Sam's day", "3 h 30 of 4 h"-style, "Time by category", "Rules today: No app rule for Sam."; Activity: "TEEN · 15", "Since Sam turned 13 you see time by category only: not the apps, sites or videos.", "Blocked today: 1 try · Sam saw the block page"; **teen DOM check 0**. Maya's activity: **Websites \| Apps and social**, "khanacademy.org · School · always allowed", "casino.example · Other · 1 try · Blocked", the footer "From Maya’s MacBook and UAT Maya laptop. Maya can see this same list. Messages and posts are never shown." | ☐ |
| 4 | Maya's computer: `dcall maya GET /v1/device/day` and `GET '/v1/device/activity?range=7d'` | Each deep-equals the parents' answer for the same day (FR-45) | ☐ |
| 5 | Jin: `as jin -o /dev/null -w '%{http_code}\n' "$API/v1/family/children/$MAYA/day"` (and `activity`, `views`); Ana: `…/day?date=2020-01-01`, `…/activity?range=1y` | **404** for another family (**with the API as `rd_app`: 2b.0**); 400 for a date past the 30 days and for a bad range | ☐ |
| 6 | 32 reads from Maya's computer within a minute (`for i in $(seq 32); do dcall maya GET /v1/device/views \| cut -c1-3; done`) | 429 after 30 a minute (OK-139 AC3); wait a minute before the next script | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-43 — Who looked: one view per 10 minutes, the parents' list, the child's list (FR-47; SG for "never logged what was on the page")
- **Stories (ACs):** OK-132 (AC1–AC4), OK-158 (AC4, AC7), OK-139 · **Role:** parent (Ana, Marc), child (Maya)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Ana opens Leo's day three times: `for i in 1 2 3; do as ana "$API/v1/family/children/$LEO/day" >/dev/null; done`; `sysql "SELECT count(*) FROM view_log WHERE child_id = '$LEO' AND surface = 'day'"` | **1** row (one per viewer, child and surface per 10 minutes) | ☐ |
| 2 | Ana opens Leo's activity; Ana changes Leo's colour (`PATCH …/children/$LEO {"color":"sky"}`) | 200 | ☐ |
| 3 | Marc: `as marc "$API/v1/family/children/$LEO/views" \| jq -c '.items[:4]'` | Newest first: `{kind: change, field_names: ["color"]}` (**field names only, no value**), Ana's `activity` view, Ana's `day` view; reading the list is not itself a view | ☐ |
| 4 | Maya's computer: `dcall maya GET /v1/device/views` vs Ana's `…/children/$MAYA/views` | The same items (the child's "Ana looked at your day at 16:07" is E2's display) | ☐ |
| 5 | (dev) `sysql "SELECT action, metadata FROM audit_logs WHERE action = 'family.child_viewed' LIMIT 3"` | Each logged view is audited with `{surface}` only | ☐ |
| 6 | **Screen:** Maya's settings → Who looked | "Ana looked at Maya’s activity at 2:41 p.m."-style lines, newest first, in `<time>` elements; FR: « Ana a regardé … » | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-44 — Add a child: the rules, private defaults, the limits (FR-13, FR-3, FR-4; NFR-18 (e))
- **Stories (ACs):** OK-140 (AC1–AC5, CCb-7), OK-141 (AC1–AC8) · **Role:** parent (Jin; Ana for the limit) · **Board:** `AddChild.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Jin: `as jin -X POST "$API/v1/family/children" -d '{"display_name":"Noor","birth_month":3,"birth_year":2012,"jurisdiction":"CA-ON","color":"rose"}'` | 201; `age: 14`, `teen: true`, `jurisdiction: CA` (stored as the listed code its rules start from: OK-140's recorded deviation) | ☐ |
| 2 | (dev) `sysql "SELECT c.location_sharing, c.youtube_titles, u.tracking_enabled, u.locale, u.timezone FROM child_profiles c JOIN users u ON u.id=c.user_id WHERE u.display_name='Noor'"`; `as jin "$API/v1/family" \| jq .preferences` | **Privacy by default:** location off, titles off (the region's flag is off), tracking off; language and time zone the parent's; the parent's preferences `web_push: false`, email on for `new_request` and `needs_attention` only, `weekly_summary: false` | ☐ |
| 3 | Refusals: born 2007 (18+); a `birth_day`; `"jurisdiction":"Canada"`; a 61-character name | `422 adult` "Openkin is for children under 18."; then **400** for each of the other three; nothing saved | ☐ |
| 4 | Ana adds children until refused (the Morenos have 3) | The 6th → `409 family_full` ("A family can have up to 5 children."). Remove the extras (UAT-47's steps) | ☐ |
| 5 | **Screen:** Family → Add a child: Maya, May 2014, Québec; then Ontario; then 2011; then 2007 | "Step 1 of 3"; "In Québec, teen settings start at 14." and Maya's sentence; Ontario "…start at 13" without a reload; "Sam is 15, so Sam has teen settings…"; "Openkin is for children under 18." and Continue disabled; colours are named radio buttons; the language offers English and Français | ☐ |
| 6 | **Screen:** Continue with a valid child | Saved; lands on **Connect <Name>'s devices, Step 2 of 3** | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-45 — Connect devices and the consent states (FR-17, FR-18, FR-79; SG: consent gate)
- **Stories (ACs):** OK-145 (AC1–AC6), OK-146 (AC1–AC5), OK-147 (AC3) · **Role:** parents of four families · **Board:** `ConnectDevices.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `as <luz\|linh\|ravi\|ana> "$API/v1/family" \| jq -c '{consent, platforms}'` | `pending`, `rejected`, none, `verified`; methods `stripe_card`, `signed_form`; platforms computer `available`, android and ios `coming_soon`, chromebook `coming_later` | ☐ |
| 2 | **Screen** as Ravi (none): Connect devices | "Confirm you're Isha's parent." with the two methods (placeholders: "Available in the beta"); every option disabled, its accessible name says why | ☐ |
| 3 | **Screen** as Luz (pending) and Linh (rejected) | "We're checking your consent form. This usually takes 1 business day." / "We couldn't confirm you're An's parent. No device can connect until we do", with the methods again | ☐ |
| 4 | Ravi approves a link code for Isha (`dopen isha "UAT Isha laptop"`, then the approve call with the nonce) | `403 consent_required` "We couldn’t confirm you’re the parent. No device can connect until we do."; nothing connects | ☐ |
| 5 | **Screen** as Ana: Connect Leo's devices | The four options with their status in the name; "Openkin shows Leo a notice on every device, and they can always open it to see what you see.", "One device belongs to one child.", "School-managed computers and tablets can’t be connected."; Maya's page lists "Maya’s MacBook online" | ☐ |
| 6 | **Screen:** link a computer for Leo with the page open | The page refetches (on focus, then every 5 s while visible) and shows **Connected** | ☐ |
| 7 | **Screen** (setup path): "I'll do this later" | Rules, "Step 3 of 3"; Today keeps Leo's no-devices state | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-46 — A teen's downgrade waits for a device that can show it, then 7 days; the tombstone hold (FR-4, E14; SG: teen category-only)
- **Stories (ACs):** OK-142a (AC1–AC5), OK-142b (AC1–AC4), OK-143 (AC1–AC3), OK-110b (AC2), OK-158 (AC3); gate fixes **CCc-1** (delivered means shown), **CCc-2** (the tombstone hold can't be cancelled), **CR2c-5** (the database owns the dates) · **Role:** parent (Ana, Jin), teen (Sam) · **Owner assumption:** A-1 (Q-18), as amended by CCc-1: pending the product owner

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Ana: `as ana -X PATCH "$API/v1/family/children/$SAM" -d '{"birth_year":2016}'` | **202** `pending_change {effective_at: null, message_key: family.downgrade.waiting_for_device}`; Sam's profile unchanged | ☐ |
| 2 | Sam's day | Still `tier: category` while pending (no `apps` key) | ☐ |
| 3 | **CCc-1:** Sam's computer reads its rules (`dcall sam GET /v1/device/family-rules`, decode `payload_b64`) and heartbeats at that revision **without** a capability: `hb sam <rev>` | The signed rules carry `notice {kind: downgrade, message_key: notice.downgrade}`; **no clock starts** (`sysql "SELECT delivered_at, effective_at FROM pending_profile_changes WHERE child_id='$SAM' AND applied_at IS NULL AND cancelled_at IS NULL"` → both null): today's desktop agent can't show the notice, so nothing counts as shown | ☐ |
| 4 | **Screen:** Sam's settings | The banner "This change makes Sam's settings less private. Sam will be told, and it takes effect 7 days after Sam's device shows it." with **Cancel the change**, and "Waiting for Sam’s device to show this change." | ☐ |
| 5 | Cancel: `as ana -X DELETE "$API/v1/family/children/$SAM/pending-change"`; Sam's rules again | 204; the next signed notice is `downgrade_cancelled`; audit `profile.downgrade_cancelled` | ☐ |
| 6 | PATCH again; Sam's computer heartbeats at the notice's revision **with** `"downgrade_notice"`: `hb sam <rev> '{"chrome":{"state":"installed_enabled","alive":true}}' '"downgrade_notice"'` | `delivered_at` set once, `effective_at` = **delivered + 7 days**; the parents read `family.downgrade.takes_effect` | ☐ |
| 7 | Sam acknowledges: `dcall sam POST /v1/device/acknowledgements '{"kind":"downgrade","version":<rev>}'` | 200; `effective_at` **unchanged** (OK-143 AC3: acknowledging doesn't shorten it) | ☐ |
| 8 | **CR2c-5** (dev): as `rd_app`, `UPDATE pending_profile_changes SET effective_at = now()` | Refused: "permission denied" (only the database's definers set the dates) | ☐ |
| 9 | Day 7 (staging: wait; dev: frozen-clock tests `downgrade-unacknowledged.test.ts`) | The change applies once, `profile.downgrade_applied {acknowledged: true\|false}`; the next signed rules carry `notice.downgrade_applied`; Sam's day turns detail | ☐ |
| 10 | Cancel step 6's change (Sam back to 2011) | 204 | ☐ |
| 11 | **CCc-2:** after UAT-47 (Noor, a teen, removed with her computer), Jin adds **Pia** (2017) and the **same computer** links to Pia (`dlink pia jin "$PIA" "UAT Noor laptop" windows <Noor's fingerprint>`) | Accepted; Pia starts **category** with a pending change `reason: tombstone` | ☐ |
| 12 | Jin cancels it: `DELETE …/children/$PIA/pending-change` | **409 `hold_not_cancellable`** "This change keeps the settings more private for now and can’t be cancelled."; the signed notice carries `notice.downgrade_tombstone`; **screen:** the banner's tombstone wording and **no** Cancel button | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-47 — Remove a child: step-up, the typed name, erasure, the computer's last document (FR-14, FR-8; SG: erasure)
- **Stories (ACs):** OK-144a (AC1–AC7), OK-144b (AC1–AC4), OK-148 (AC5); gate fixes **CR2c-2** (step-up), CR2c-4 (the device scrub, UAT-51) · **Role:** parent (Jin), privacy officer · **Preconditions:** UAT-44's Noor with a computer: `dlink noor jin "$NOOR" "UAT Noor laptop"; hb noor` (keep its fingerprint for UAT-46 step 11)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `age jin`; `as jin -X DELETE "$API/v1/family/children/$NOOR" -d '{"confirm_name":"Noor"}'` | **403 `step_up_required`** "Sign in again to do this."; nothing changed | ☐ |
| 2 | `stepup jin`; `confirm_name: "Nora"`; then Ana tries Noor | `422 confirmation_mismatch`; Ana (another family) **404**; nothing changed | ☐ |
| 3 | `confirm_name: "Noor"` | **204**; audit `child.removed` (actor and child id only), written before the erasure | ☐ |
| 4 | (dev) Noor's profile, views, usage; `child_tombstones`; `erasure_ledger`; the family's `consent_records` and the device's attestation | Profile and family rows gone; **a tombstone** (Noor was a teen: kept 90 days for OK-110b); a ledger row with a `cert_…`; consent and attestation counts **unchanged** (keep-list) | ☐ |
| 5 | Noor's computer: `dcall noor GET /v1/device/family-rules` (decode) and `hb noor` | A signed document with `lifecycle {state: ended, reason: child_removed}`; every other route **401 `device_revoked`** | ☐ |
| 6 | `dcall noor POST /v1/device/lifecycle-ack '{"schema":"lifecycle-ack.v1","state":"ended","revision":<rev>}'`; rules again | `200 {acknowledged: true}`; then **401** for every call | ☐ |
| 7 | **Screen** (a family with two parents: add and remove a child as Ana): Remove <Name> in child settings | The dialog "Openkin will turn off on <Name>'s devices and delete what it keeps about <Name>. Records of your consent stay as the law requires."; Remove disabled until the name is typed; the step-up sheet if the sign-in is old; focus trapped, Escape returns to the trigger; "<Name> was removed." on Family; **Marc** gets the security notice and email `child_removed` with **no child name** | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-48 — A computer moved to another family: held without proof, ended with it (FR-78, FR-7; SG: removal protection)
- **Stories (ACs):** OK-110b (AC1, AC3); gate fixes **CCc-3**, CR2c-1, CR2c-6, CCc-4 · **Role:** parents of two families (Ana; Jin) · **Owner decision (default):** FR-78/E16 vs FR-7, recorded in PRD §11 and architecture §17 v1.2.8, awaiting confirmation

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Ana connects a computer for Maya with fingerprint `$FP` (`dlink shared ana "$MAYA" "UAT shared laptop" windows $FP; hb shared`) | Enrolled | ☐ |
| 2 | **No proof:** the Lees link the same machine for Ada (`dopen shared2 "UAT shared laptop" windows $FP`, Jin approves, `dfin shared2`) | Jin's enrolment **completes** (one device, one child holds inside each family) | ☐ |
| 3 | The Morenos' computer, and both families' notices | The Morenos' computer is **still active and protected** (its rules have `lifecycle.state: active`; `devices.move_held_at` set); **Ana** has "One of your family’s computers was connected to another Openkin account" / "It is still connected and protected in your family. If you expected it to move, allow its removal in Removal protection." and the email `device_move_held` (no child, no device, nothing of the Lees); **Jin learns nothing** (no alert: no oracle for "is this machine enrolled elsewhere") | ☐ |
| 4 | **With proof:** the Lees open a new link request; the Morenos' computer says it is leaving for it, signed with its own key: `dcall shared POST /v1/device/leaving '{"link_request_id":"<id>"}'` (what `rd-agent login --force` sends); Jin approves; enrol | `200 {status: recorded}`; enrolled | ☐ |
| 5 | The Morenos' computer | A signed `ended (reenrolled)`, then 401 | ☐ |
| 6 | Both families' alerts | Each gets `device_reenrolled {device_name}` with **its own** device: Ana "UAT shared laptop is no longer connected to your family" (also emailed, CCc-4), Jin "…was connected to your family" (in-app) | ☐ |
| 7 | (Alternative to 4) Ana allows the removal of the held computer (Removal protection → Allow, step-up) | It ends (`reenrolled`); Ana's family gets its `device_reenrolled` alert | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-49 — The removal-attempt alert and the `removal` request: Review, then Allow (FR-7, FR-38 (d), FR-87, FR-28; SG)
- **Stories (ACs):** OK-163b (AC1–AC3, CC-6, CC-8, CC-9, CC-11, CCb-5), OK-164 (AC2, AC6); gate fixes **CCc-6**, CR1c-4, CR2c-7 · **Role:** child (Maya), teen (Sam), parents (Ana, Marc) · **Board:** `AllowRemoval.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Maya's computer reports an attempt: `dcall maya POST /v1/device/events '{"events":[{"type":"removal_attempt","kind":"uninstall","at":"<now>","event_id":"<uuid>"}]}'`; the same body again; then `kind: stop_service` | `{accepted: 1, results:[{result: accepted}]}` with the alert written inline; the resend `duplicate`; the second attempt **counts on the open alert** (`count: 2`, `last_at` the latest), no new alert | ☐ |
| 2 | Marc's bell | One notice (`notify.alert.removal_attempt`), keys only; no second one for the counted attempt | ☐ |
| 3 | Sam's computer reports `kind: vpn_off`; Sam's alerts | `{count, last_at}` only: **no attempt kind** anywhere (no "vpn"); **screen:** "Sam tried to turn off Openkin on UAT Sam laptop · Openkin stayed on." (the same words for any kind) | ☐ |
| 4 | Maya's computer reports `admin_uninstall` | Its own alert with `admin_removal: true`: "Openkin was removed by an administrator of UAT Maya laptop" — never counted with the blocked attempts | ☐ |
| 5 | Maya asks for 15 minutes, then for a removal with a note (`{"schema":"device-request.v1","kind":"removal","note":"We are giving this laptop to Grandma"}`), then a second removal | 201 (beside the open time request, even with asking off); the second from that computer **409 `request_open`** | ☐ |
| 6 | Marc: `as marc "$API/v1/family/requests"` | The removal request names its computer (`device_name: UAT Maya laptop`) and the note | ☐ |
| 7 | **Screen:** Ana: Requests → **Review** | Removal protection opens with the **Allow sheet on that computer** and the child's note; `age ana` first: Allow asks "Confirm it's you"; then "Removal allowed until hh:mm" | ☐ |
| 8 | (API equivalent) `age ana`; `POST …/devices/<maya laptop>/removal-approvals '{}'` → 403; `stepup ana`; again | 403 `step_up_required`, then **201**; the open removal request is **approved by Ana** in the same transaction (CCc-6, no `request_id` needed) | ☐ |
| 9 | Marc taps Not now (`POST …/requests/<id>/answer '{"decision":"not_now"}'`) | **409 `already_answered`** "Ana Moreno already answered: Allowed"; the request's unread notices are resolved (CR1c-4); Maya's computer reads `approved` | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-50 — The bell: count, words shaped at read, read and unread, nine and more (FR-37, FR-39; NFR-21)
- **Stories (ACs):** OK-134 (AC1–AC4, CCb-15) and the wave D "9+" fix · **Role:** parent (Marc)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `as marc "$API/v1/me/notifications/unread-count"` | `{unread: n}` | ☐ |
| 2 | Mark the newest unread read: `as marc -X POST "$API/v1/me/notifications/<id>/read" -d '{}'` | 200; the count is `n − 1` | ☐ |
| 3 | (dev) `sysql "SELECT count(*) FROM notifications WHERE title !~ '^[a-z0-9_.]+$'"` | **0**: every stored title and body is a catalogue key (OK-107's CHECK) | ☐ |
| 4 | **Screen:** the bell; then, on a phone with a request waiting, open the menu and **Sign out** (DEF-P5-B2B-01, fixed in Phase 5) | Sign out works (the Answer dock stays under the menu sheet); "Notifications, 9 unread" (or "9+") as its name, the visible badge part of it (axe clean); the list: "Maya asked for 15 more minutes", "Sam reached a Communication limit"; tapping an item opens Requests on it; keyboard: Tab to the bell, Enter, Tab through the items; FR « Notifications, 1 non lues » | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-51 — Retention: 90 days, 30 days, and the ended computer scrubbed after 7 (FR-8, NFR-3; SG: erasure)
- **Stories (ACs):** OK-148 (AC1, AC3, AC4); gate fixes CR2c-4, CCc-15, CCc-8 · **Role:** privacy officer (dev only: it moves rows back in time)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | (dev) Move one of Maya's `view_log` rows and one of Leo's alerts 91 days back; Noor's ended computer's `lifecycle_at` 8 days back (UAT-47) | — | ☐ |
| 2 | `job retention.run`; wait for `sysql "SELECT status FROM jobs WHERE kind='retention.run' ORDER BY created_at DESC LIMIT 1"` = `done` | Done | ☐ |
| 3 | The two rows; the computer's row; `sysql "SELECT metadata FROM audit_logs WHERE action='retention.run' ORDER BY created_at DESC LIMIT 1"` | Both rows **deleted**; the computer's fingerprint HMAC, public key and leaving proof **null** (the row stays, "Erased device"); the audit counts per table; no log line holds a domain, title or note | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-52 — The weekly privacy check (NFR-2, FR-5, FR-77; SG: the backstop)
- **Stories (ACs):** OK-152 (AC1–AC3); gate fixes CR1c-2, CR1c-5, CCc-10 · **Role:** privacy officer · **Env:** dev (steps 1–2), staging (step 3: the alarm, a beta-gate check with OK-412)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `job privacy.weekly_check`; the worker log's `{"msg":"privacy.weekly_check",…}` line | `violations: 0` (detail rows, alert keys, notification text, protected rows all 0) | ☐ |
| 2 | (dev, owner, triggers off) plant one row in `usage_app_days` for Sam (`com.discord`); run the job again; then delete the row | `violations: 1`, `detail_rows: 1`; **the line names no child, app or id** | ☐ |
| 3 | (staging) The `privacy_check_violations` alarm fires Sev-1 and pages on-call; `privacy_check_age` alarms after 8 days of silence (CCc-10) | **Needs staging** (beta gate, E4 OK-412) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-53 — The regional YouTube-titles switch is a kill switch (FR-43b flag, LQ-2; SG: privacy by default)
- **Stories (ACs):** OK-136, OK-129 (AC7), OK-147; gate fix **CR2c-3** · **Role:** privacy officer (the owner connection flips the region's flag; no app role may)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Maya's 7-day activity | `videos` present (Maya's flag on and CA-QC's on in the dev seed) | ☐ |
| 2 | (owner) `UPDATE jurisdiction_rules SET youtube_titles = false WHERE code = 'CA-QC'`; Maya's activity and transparency | **No `videos`**; `parent_sees` without `youtube_titles` | ☐ |
| 3 | Maya's computer uploads a usage day with a video title | 200, and **the title is not stored** (`video_views` 0 for it) | ☐ |
| 4 | Turn CA-QC back on | The stored titles show again (only those stored while it was on) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-54 — Rules: bedtime and school, websites, always allowed, the help lines (FR-23, FR-25, FR-26, FR-77; SG: help lines)
- **Stories (ACs):** OK-127 (AC1–AC6), OK-128 (AC1–AC7) · **Role:** parent (Ana) · **Board:** `Rules.dc.html`

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | API: PUT `/v1/family/rules` `{version, rules}` with `web.blocked_domains: ["kidshelpphone.ca"]` | **422 `protected_resource`** "This is a help line. Openkin keeps help lines open for every child." | ☐ |
| 2 | … `blocked_domains: ["khan academy"]`; 501 domains; a routine 20:30–20:30; Khan Academy both blocked and always allowed | 400; 400; the routine refused; **422 `rule_conflict`** | ☐ |
| 3 | `GET /v1/family/rules` | `version` unchanged: nothing saved | ☐ |
| 4 | **Screen:** Rules → Bedtime | "Every day, 8:30 pm – 7:00 am" (FR: « Tous les jours, 20 h 30 – 7 h 00 »); a child's own bedtime → "Maya differs", Reset; days as toggle buttons, labelled hour and minute fields; "The routine needs an end time different from its start."; "Calls always work. Other messaging apps follow the rules unless you add them to always allowed." | ☐ |
| 5 | **Screen:** School | "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed" | ☐ |
| 6 | **Screen:** Websites: paste `https://khanacademy.org/x`, type `khan academy`, add `kidshelpphone.ca` | Normalised to `khanacademy.org`; "Use a domain such as example.com."; the help-line message inline, nothing added; the categories with their source; keyboard only | ☐ |
| 7 | **Screen:** Apps: Khan Academy always allowed; a blocked app | It shows in the Apps row (and "Always allowed" on Maya's day); "… is blocked. Remove it from blocked apps first." | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-55 — An unblock request: Allow, the grant, Remove; a teen's own request (FR-36, FR-26, PRD §5.9)
- **Stories (ACs):** OK-135 (AC1, AC2, AC6, AC8), OK-128 (AC6), OK-123 · **Role:** child (Maya), parent (Ana)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Maya's computer: `{"schema":"device-request.v1","kind":"unblock_site","target":"scratch.mit.edu","note":"for my coding class"}` | 201 (one open request per child: end any open one first) | ☐ |
| 2 | **Screen:** Requests: "Maya asks to unblock scratch.mit.edu" → **Allow** | "You allowed it. It is on the always-allowed list now."; Allow failing (network off) → "That didn't work. Nothing changed. Try again in a moment." and the buttons stay | ☐ |
| 3 | `GET …/children/$MAYA/rules \| jq .grants` | A `domain` grant for `scratch.mit.edu` with its `request_id`; **screen:** Rules: "Allowed after Maya asked" with Remove | ☐ |
| 4 | Remove: `DELETE …/children/$MAYA/grants/<id>` | **204** | ☐ |
| 5 | Sam's own request in the parents' list | Its site (`code.org`) shows, as asked: the one place a teen's site may appear | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-56 — The Family tab and child settings: edit, time zone, preview (FR-14, FR-47, FR-2, FR-4)
- **Stories (ACs):** OK-158 (AC1–AC7, CCb-7), OK-140 (CCb-7) · **Role:** parent (Ana)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `PATCH …/children/$LEO {"display_name":"Leo","language":"fr-CA"}`; the audit row | 200; `child.edited {fields: ["display_name","language"]}`: **names, no values** | ☐ |
| 2 | `PATCH … {"timezone":"Europe/Paris"}`; `GET …/children/$LEO` | 200; `timezone` still America/Toronto, `timezone_from {tz: Europe/Paris, effective_at: <next local midnight>}`; **screen:** "Leo’s day will follow Paris time from tomorrow." Put it back | ☐ |
| 3 | **Screen:** Family tab | Each child with initial, colour, name, age and device count; Add a child | ☐ |
| 4 | **Screen:** Leo's settings, keyboard only: edit the name, Save | Saved; a network failure keeps the edit (shared DoD 8) | ☐ |
| 5 | **Screen:** Preview what Maya sees | Her language (French) and the under-13 register (UAT-29 step 5) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-57 — No child data in the logs; the metrics (NFR-23, NFR-4, FR-6; SG)
- **Stories (ACs):** OK-151 (AC1–AC4) · **Role:** privacy officer · **Env:** dev (logs), staging (the Postgres parameter group and the alarms)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | After every script above, grep the API and worker logs for the strings the scripts wrote: `Minecraft`, `kidshelpphone`, `scratch.mit.edu`, `Grandma`, `one more level`, `coding class`, `UAT region off video`, `com.discord`, `Noor`, `Fortnite`, `reddit.com` | **0 hits** (email bodies in the console sink are generic; refused device calls log one `device call refused` line with a code and the device id only) | ☐ |
| 2 | (staging) The RDS parameter group: `log_statement=none`, `log_parameter_max_length=0`, `…_on_error=0`, `log_error_verbosity=terse`; the Postgres log after a run | No bind parameter, no `DETAIL`; **needs staging** (the local test reads the Debian log path) | ☐ |
| 3 | (staging) The E1 metrics in CloudWatch EMF; the alarms in `app-metrics.tf` with their runbooks | **Needs staging** | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-58 — Every E1 board matches its screen (NFR-22) — needs the designer
- **Stories (ACs):** OK-150b (AC1) · **Role:** designer, QA lead · **Evidence:** `docs/design/review/<Board>.md` (the checklists) and `docs/design/review/screenshots/<Board>/<project>.png` (from `board-review.spec.ts`, `BOARD_SCREENSHOTS=1`)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | For each of the 10 boards (Activity, AddChild, AllowRemoval, ChildDay, ConnectDevices, ParentToday, Protection, Requests, Rules, TeenActivity): open the board, its checklist and the three screenshots | Section order, copy, tokens and states match, or the deviation is annotated on the board (§9 O-7: the "Websites \| Apps and social" tabs, the teen's blocked line, no "Talk about it" link, no stretch controls on a child's day) | ☐ |
| 2 | Accept or raise each recorded deviation | Signed in checklist §9.1 (designer) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-59 — Seed v2: every state for every screen (FR-48)
- **Stories (ACs):** OK-147 (AC1–AC3) · **Role:** QA lead

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | `pnpm db:seed` on an empty database | Ends with the privacy and coverage assertions passing and the sign-ins printed (the Morenos, the Lees, the Garcias `pending`, the Nguyens `rejected`, the Patels none, the Okafors' admin PC) | ☐ |
| 2 | Run it again | Adds nothing (idempotent) | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

### UAT-60 — Performance with 10k families (NFR-10, NFR-11) — needs staging
- **Stories (ACs):** OK-153 (AC1–AC3, CCb-12) · **Role:** QA lead, ops · **Env:** staging (architecture §7.1)

| # | Step | Expected | ☐ |
|---|---|---|---|
| 1 | Generate 10k families (`PERF_FAMILIES=10000`, `apps/api/test/perf/generate-families.ts`); `infra/perf/k6/family-reads.js` | p95 ≤ 300 ms for Today, a child's day, activity and rules | ☐ |
| 2 | `infra/perf/lighthouse/lighthouserc.cjs` (Moto G-class, Slow 4G) | p75 LCP ≤ 2.5 s, TBT ≤ 200 ms (INP p75 from RUM) | ☐ |
| 3 | 50 slice-1 runs | Rule save → applied p95 ≤ 60 s; request → parent notification p95 ≤ 10 s | ☐ |

**Result:** ☐ Pass ☐ Fail · Notes: ____________________

---

## 3. Traceability: UAT script → stories → FRs

| Script | SG | Batch | Stories | FRs (NFRs) | Journey |
|---|---|---|---|---|---|
| UAT-01 | | 1 | OK-119, OK-108 | FR-48, FR-79 (NFR-17) | — |
| UAT-02 | ✔ | 1 | OK-120, OK-105a | FR-31, FR-5, FR-22, FR-17 (NFR-2, NFR-10) | P2 step 2 |
| UAT-03 | ✔ | 1 | OK-116b, OK-105b, OK-104 | FR-5, FR-42 (NFR-2) | P4, T1 |
| UAT-04 | ✔ | 1 | OK-113, OK-120, OK-105a (step 5: OK-129) | FR-5, FR-2, FR-29 | P2 step 5 |
| UAT-05 | ✔ | 1 | OK-106, OK-112, OK-105b | FR-77, FR-25, FR-26 | P3 edge |
| UAT-06 | ✔ | 1 | OK-116b, OK-105b, OK-119 | FR-77, FR-42, FR-6 | C1 |
| UAT-07 | ✔ | 1 | OK-106, OK-113 | FR-77, FR-2, FR-29 | P1 step 6 |
| UAT-08 | ✔ | 1 | OK-116a, OK-102 | FR-6, FR-42, FR-70 (NFR-1) | — |
| UAT-09 | ✔ | 1 | OK-101a, OK-101b, OK-102, OK-103 | FR-5 (NFR-6) | — |
| UAT-10 | ✔ | 1 | OK-102 | FR-6 (NFR-1, NFR-6) | — |
| UAT-11 | | 1 | OK-102 | — (NFR-8) | — |
| UAT-12 | ✔ | 1 | OK-108 | FR-79, FR-3 (NFR-17) | P1 edge (leaves at consent) |
| UAT-13 | ✔ | 1 | OK-108 | FR-79 (NFR-17, NFR-9) | — |
| UAT-14 | ✔ | 1 | OK-112, OK-113 | FR-21, FR-29 (NFR-11) | P3 step 3 |
| UAT-15 | ✔ | 1 | OK-113, OK-115a | FR-29, FR-21 (NFR-7) | P3 step 3 |
| UAT-16 | | 1 | OK-112 | FR-21, FR-22, FR-25 (NFR-9) | P3 edge (two parents) |
| UAT-17 | ✔ | 1 | OK-107, OK-159 | FR-39 (NFR-4, NFR-16) | P2 step 1 |
| UAT-18 | ✔ | 1 | OK-159, OK-107 | FR-39, FR-14, FR-51 (NFR-4) | P2 step 1 |
| UAT-19 | | 1 | OK-104 | FR-4, FR-13, FR-3 | P1 step 3 and edge |
| UAT-20 | ✔ | 1 | OK-101a, OK-101b, OK-102, OK-103, OK-104, OK-105a, OK-105b, OK-106, OK-107, OK-159, OK-108, OK-112, OK-113, OK-115a, OK-116a, OK-116b, OK-119, OK-120 | FR-5, FR-77, FR-29, FR-79, FR-39, FR-6 (NFR-2, NFR-4, NFR-6, NFR-7) | — |
| UAT-21 | ✔ | 2 | OK-157, OK-109a, OK-109b, OK-110a, OK-111, OK-155 | FR-18, FR-78, FR-79, FR-1 (NFR-7, NFR-16) | P1 step 4 |
| UAT-22 | | 2 | OK-114, OK-112 | FR-21, FR-22 (NFR-15, NFR-21) | P3 |
| UAT-23 | ✔ | 2 | OK-121, OK-120, OK-150a | FR-31, FR-5 (NFR-15) | P2 step 2, P1 edge |
| UAT-24 | ✔ | 2 | OK-125, OK-122, OK-123, OK-160, OK-124, OK-121, OK-126 | FR-34, FR-35, FR-36, FR-39, FR-77 (NFR-11) | P2 steps 1–4 |
| UAT-25 | | 2 | OK-123, OK-124, OK-125 | FR-36 (NFR-9) | P2 edge (E7) |
| UAT-26 | | 2 | OK-149 | — (NFR-14, NFR-21, NFR-5) | — |
| UAT-27 | ✔ | 2 | OK-126, OK-115b, OK-115a, OK-117, OK-156, OK-157 | FR-21, FR-29, FR-42, FR-17 (NFR-7, NFR-11) | P3 step 3 |
| UAT-28 | ✔ | 2b | OK-133, OK-134, OK-135, OK-139, OK-147 | FR-37, FR-5, FR-39, FR-38, FR-45 | — |
| UAT-29 | ✔ | 2b | OK-129, OK-139, OK-158 | FR-2, FR-77, FR-30, FR-45 | P1 step 6, C1 |
| UAT-30 | ✔ | 2b | OK-130, OK-131, OK-136, OK-137, OK-138, OK-139 | FR-5, FR-77, FR-32, FR-43, FR-44, FR-45 | P2 steps 5–6, P4 |
| UAT-31 | ✔ | 2g | OK-164, OK-163a | FR-87, FR-7 (NFR-22) | — |
| UAT-32 | ✔ | 2g | OK-164, OK-163a | FR-87, FR-7, FR-20 (NFR-21) | — |
| UAT-33 | ✔ | 2g | OK-164, OK-163a, OK-162 | FR-87, FR-7, FR-39 (NFR-22) | — |
| UAT-34 | ✔ | 2g | OK-164, OK-163a | FR-7, FR-5 | — |
| UAT-35 | ✔ | 2g | OK-163a, OK-164 | FR-7, FR-79 (NFR-17) | — |
| UAT-36 | | 2g | OK-162, OK-164 | — (NFR-22, NFR-21, NFR-5, NFR-15) | — |
| UAT-37 | | 2g | OK-164, OK-162 | FR-7, FR-87 (NFR-22) | — |
| UAT-38 | ✔ | 2g native | OK-220, OK-221, OK-511, OK-807 | FR-7, FR-7b, FR-87 | — |
| UAT-39 | | 2 | OK-125, OK-122, OK-124, OK-160 | FR-34, FR-36, FR-56 (NFR-14) | P2 edge (offline) |
| UAT-40 | ✔ | 2 | OK-164, OK-156, OK-115b | FR-7 (NFR-22) | — |
| UAT-41 | | 2 | OK-109b, OK-114, OK-121, OK-124, OK-149, OK-157, OK-125, OK-150a | — (NFR-16) | — |
| UAT-42 | | 2 | OK-149, OK-121, OK-124, OK-114, OK-162 | — (NFR-21, NFR-22) | — |
| UAT-43 | ✔ | 2b | OK-132, OK-158, OK-139 | FR-47, FR-45 (NFR-9) | P2 step 6 |
| UAT-44 | | 2b | OK-140, OK-141 | FR-13, FR-3, FR-4 (NFR-18, NFR-15, NFR-16) | P1 step 3 |
| UAT-45 | ✔ | 2b | OK-145, OK-146, OK-147 | FR-17, FR-18, FR-79, FR-1 (NFR-17) | P1 step 4 |
| UAT-46 | ✔ | 2b | OK-142a, OK-142b, OK-143, OK-110b, OK-158 | FR-4, FR-5 (NFR-9) | E14 |
| UAT-47 | ✔ | 2b | OK-144a, OK-144b, OK-148 | FR-14, FR-8 (NFR-3, NFR-9) | — |
| UAT-48 | ✔ | 2b | OK-110b | FR-78, FR-7, FR-18 | E16 |
| UAT-49 | ✔ | 2b | OK-163b, OK-164 | FR-7, FR-87, FR-34, FR-36 | — |
| UAT-50 | | 2b | OK-134 | FR-37, FR-39 (NFR-21, NFR-15) | P2 step 1 |
| UAT-51 | ✔ | 2b | OK-148 | FR-8 (NFR-3) | — |
| UAT-52 | ✔ | 2b | OK-152 | FR-5, FR-77 (NFR-2) | — |
| UAT-53 | ✔ | 2b | OK-136, OK-129, OK-147 | FR-43 (NFR-18) | — |
| UAT-54 | ✔ | 2b | OK-127, OK-128 | FR-23, FR-25, FR-26, FR-77 (NFR-15, NFR-16) | P3 |
| UAT-55 | | 2b | OK-135, OK-128, OK-123 | FR-36, FR-26, FR-35 | P2 |
| UAT-56 | | 2b | OK-158, OK-140 | FR-14, FR-47, FR-2, FR-4 (NFR-15) | — |
| UAT-57 | ✔ | 2b | OK-151 | FR-6 (NFR-23, NFR-4) | — |
| UAT-58 | | 2b | OK-150b | — (NFR-22) | — |
| UAT-59 | | 2b | OK-147 | FR-48 | — |
| UAT-60 | | 2b | OK-153 | — (NFR-10, NFR-11) | — |

**Coverage check.** Every Batch 1 story has at least one script: OK-101a/b (UAT-09, 20), OK-102 (08–11), OK-103 (09, 20), OK-104 (03, 19), OK-105a (02, 04), OK-105b (03, 05, 06), OK-106 (05, 07), OK-107 (17, 18), OK-159 (17, 18), OK-108 (01, 12, 13), OK-112 (05, 14, 16), OK-113 (04, 07, 14, 15), OK-115a (15), OK-116a (08), OK-116b (03, 06), OK-119 (01, 06), OK-120 (02, 04). Every Batch 2 screen story (OK-149, OK-109b, OK-114, OK-121, OK-124) has one. **Slice 2g:** OK-162 (UAT-33 step 6, 36, 37), OK-163a (UAT-31 – 35: AC2–AC10, AC8 and AC9 in part, the rest in the Rust shared vectors and UAT-38), OK-164 (UAT-31 – 37, every AC; AC2's "Review" from Requests and AC4's iOS sheet wait for OK-163b, OK-124 and OK-807); the native stories OK-220, OK-221, OK-511 and OK-807 have UAT-38. **Batch 2 (v1.2):** every Batch 2 story has a script: OK-155 (UAT-21), OK-109a, OK-109b, OK-110a, OK-111 (21), OK-157 (21, 27, 41), OK-115b (27, 40), OK-156 (27, 40), OK-117 (27), OK-114 (22, 41, 42), OK-121 (23, 24, 41, 42), OK-122 (24, 39), OK-123 (24, 25), OK-160 (24, 39), OK-124 (24, 25, 39, 41, 42), OK-125 (24, 25, 39, 41), OK-126 (24, 27), OK-149 (26, 41, 42), OK-150a (23, 41); OK-118 and OK-161 are CI and database checks (05 §2.3), with no tester step. **Batch 2b (v1.3):** every one of its 31 stories has a script: OK-127, OK-128 (UAT-54; OK-128 also 55), OK-129 (29, 53), OK-130 (30), OK-131 (30), OK-132 (43), OK-133 (28), OK-134 (28, 50), OK-135 (28, 55), OK-136 (30, 53), OK-137, OK-138 (30), OK-139 (28, 29, 30, 43), OK-140 (44, 56), OK-141 (44), OK-142a, OK-142b, OK-143 (46), OK-144a, OK-144b (47), OK-145, OK-146 (45), OK-147 (28, 45, 53, 59), OK-148 (47, 51), OK-150b (58), OK-151 (57), OK-152 (52), OK-153 (60), OK-158 (29, 43, 46, 56), OK-110b (46, 48), OK-163b (49); and every gate fix a tester can see: CCc-1, CCc-2, CR2c-5 (46), CCc-3, CCc-4 (48), CCc-6, CR1c-4 (49), CR2c-2 (47), CR2c-3 (53), CR2c-4 (51), CCc-7 (28 step 8). The four Batch 1 safety rules each have API scripts: teen category-only (UAT-02, 03, 04), crisis and health (05, 06, 07), fail-closed tenancy (09, 10), no child data in email (17, 18); plus the consent gate (12, 13) and signed rules (14, 15).

---

## 4. Dry-run log and findings

### 4.1 Batch 1 dry-run (UAT-01 – UAT-20)

**Run:** 2026-11-02, local dev, PostgreSQL 16, Node 22, a fresh database seeded with `pnpm db:seed`, `pnpm dev:api` and `pnpm dev:worker` with the §0.1 variables, head `5973b33`. UAT-01 – UAT-17 and UAT-19 were run with the §0 helpers and the commands above (one shell script); UAT-18 and UAT-20 as the test commands shown.

| Script | Result | Observed |
|---|---|---|
| UAT-01 | Pass | Both families, names only, consent `verified` |
| UAT-02 | Pass | Sam `category`, no `top_apps`, 0 forbidden strings; Maya Minecraft / Khan Academy / Chrome; Leo `no_devices`; old route 404 |
| UAT-03 | Pass | `stored: {categories 3, apps 0, sites 0, videos 0, blocked 1}`; limit event → `forbidden_field`; DB 0/0/0/0 |
| UAT-04 | Pass, step 5 **Fail** → fixed | Payload `tier: category`, adults by name; 0 app strings. Step 5: DEF-UAT-01, fixed since (re-run step 5) |
| UAT-05 | Pass | 6 forms → 422, 3 URL/port forms → 400, version unchanged; FR message |
| UAT-06 | Pass | `stored.sites 1`, `stored.blocked 1`; URL/port forms `forbidden_field`; 0 protected rows in the database |
| UAT-07 | Pass | FR names; 8 protected domains in Maya's signed payload |
| UAT-08 | Pass | `url`, `content`, `message`, `keystrokes`, `window_title` → `forbidden_field` with paths |
| UAT-09 | Pass | 6 routes and the reverse → 404; cross-family approval → 404; Ada unchanged; no auth → 401; step 6: 15 tests passed (after one unexplained first-run failure, F-8) |
| UAT-10 | Pass | 6 Track routes and 2 business routes → 403 `not_available`; FR message |
| UAT-11 | Pass | `csrf_failed`; `HttpOnly; SameSite=Lax` (dev has no `Secure`, by config); 429 on the 11th attempt in the minute |
| UAT-12 | Pass | Consent `none`; approval 403 EN and FR; token `pending`; 0 devices |
| UAT-13 | Pass | Usage 403 after revocation, family-rules 200; flip back refused (`consent_transition_forbidden`); new record restores |
| UAT-14 | Pass | Held sync woke **0.07 s** after the save (revision 1 → 2); `sat: 240` in the signed document; second concurrent sync 429 |
| UAT-15 | Pass | Node: valid, 3 flipped bytes invalid. Rust `family_rules_fixture` on the live envelope: 2 passed; tampered (240 → 999): `InvalidSignature` |
| UAT-16 | Pass | Marc first → v+1; Ana 409 `stale_revision`; `sat 180` from `child`, `sun` from `family`; 1441 → 400; `rule_conflict` |
| UAT-17 | Pass | Generic "A change to your Openkin account" emails only; 0 child-data matches; reset for Ana withheld (`family email refused`), 202 both; bell and rows hold keys |
| UAT-18 | Pass | 3 files, 21 tests passed |
| UAT-19 | Pass | Boundaries 2028-05-01 / 2030-09-01 / 2024-03-01; 18+ → 422 `adult` |
| UAT-20 | Pass | API 3 files, 19 tests passed (12 s); Rust 2 passed |
| UAT-21 – UAT-30 | Not run | Pending build |

**Findings** (log them in the defect tracker with these ids):

| Id | Severity | Finding | Owner |
|---|---|---|---|
| **DEF-UAT-01** | **Major** (safeguard copy, no data leak) | `GET /v1/family/children/:id/transparency` for a teen lists "Which apps you use and for how long each day, as totals." (`family.see.apps.teen`), rendered on the web child page. A teen's parents see categories, not apps (PRD §5.9, FR-2, FR-5). | **Fixed** 2026-11-02: teen `can_see` is time and blocks by category, rules, time left, devices, requests; no app line; "Which apps, websites or videos you use" added to `never_sees` (EN, FR). API test added. OK-129 keeps the DTO work |
| F-2 | Minor (docs) | The root README says to sign in as `parent@family.example`; the seed's accounts are `ana@morenos.example`, `marc@morenos.example`, `jin@lees.example` (apps/api/README.md is right). | Docs |
| F-3 | Minor (dev setup) | `cp apps/api/.env.example apps/api/.env` has no effect: nothing loads it. With the default `MFA_REQUIRED_FOR_ADMINS=true` a tester's first sign-in asks for an authenticator. | Eng (load `--env-file` in the dev scripts, or fix the README) |
| F-4 | Minor (dev setup) | Without `POLICY_SIGNING_KEY_PEM` the dev API makes a new signing key at each start; devices enrolled earlier then refuse every new rules document. | Docs / ops (UAT sets a fixed key, §0.1) |
| F-5 | **Blocker for staging UAT** | Staging runs `NODE_ENV=production` (Terraform `app-stack`, `ecs`): `seed.ts` refuses to run and `seeded` consent is refused unless `SEEDED_CONSENT_ALLOWED=true`. There is no way yet to load "seeded demo families only" (architecture §8). The seed's `.example` addresses also can't receive SES mail. | Ops + eng: a staging-only seed task with deliverable tester addresses |
| F-6 | Info | No operator route to revoke consent before E3; UAT-13 uses SQL as `rd_system`. | E3 |
| F-7 | Info | Rules saves answer `400 validation_failed` for URL, port and path forms of a protected domain (UAT-05) rather than `422 protected_resource`; nothing is saved either way. The Rules screen (OK-128) should show "Use a domain such as example.com." for them. | OK-128 |
| F-8 | Info (test hygiene) | Several sessions share the dry-run machine's Postgres and ports (another session's API was on :4100 with `openkin_e2e`). Testers use their own database and port; the exit test drops its schema, so never point `TEST_DATABASE_URL` at a shared database. The roles `rd_app`, `rd_platform` and `rd_system` are cluster-wide, so parallel suites on one cluster can still meet: UAT-09 step 6 failed once on its first run (error not captured) and passed on three reruns, including on a fresh database. | QA lead (one Postgres cluster per tester or CI job) |

### 4.2 Slice 2g dry-run (UAT-31 – UAT-38)

**Run:** 2026-11-02, local dev, PostgreSQL 16, Node 22, head `269b5d8` plus the working tree. A private database `openkin_uat_p6` seeded with `pnpm db:seed`; the API on port 4192 and the worker (console email sink) with the §0.1 variables (a fixed `POLICY_SIGNING_KEY_PEM`, `MFA_REQUIRED_FOR_ADMINS=false`); the §0.2 and 2g.0 helpers, run in order UAT-31 → UAT-35 in one family state. **API steps** were run as written. **Screen steps** were checked two ways: by the e2e run (`removal-protection.spec.ts`, `hig.spec.ts`, 05 §1.1) and by a scripted Playwright pass against the production build (a second API on 4191 on the same database, the web on 3192): light and dark, an iPhone 14 viewport and a desktop at 1024 and 1440 px, with screenshots, and the board text against the page text. A person still runs every screen step at UAT; the scripted pass is evidence for the dry-run only.

| Script | Result | Observed |
|---|---|---|
| UAT-31 | Pass | Default `on` (revision 1); stale → 403 `step_up_required`; wrong password → 401 `step_up_failed`, `/v1/me` still 200; step-up 200; off → revision 2, on → revision 3; Maya's other computer stayed `on`; Marc's bell "…turned off for a device" and "…turned on for a device", two generic emails linking `/family/protection`, 0 names; Ana's bell empty; audit `family.removal_protection_changed` 2, `auth.step_up` 3. Screen: e2e turn-on journey green in the three projects. |
| UAT-32 | Pass | Stale → 403; approval 201 with `expires_at` = +10 min; signed `removal_allowed_until` / `removal_allowed_issued_at` on that device only (Maya's other computer and Sam's: `null`); Jin → 404; `removal-started` 409 on the device without an approval, 200 `ended (removed_with_approval)` on the approved one; signed lifecycle-only `ended`, protection `off`, no rules; gone from the list; a new approval → 409 `device_ended`. Screen: sheet with the allow option first and a filled 44 px button at y 610 of 664 (bottom 40 %), "Removal allowed until hh:mm". |
| UAT-33 | Pass | Stale → 403; two calls → the same 8-digit code and counter, `next` present (under 2 min left); Marc: 2 × "A removal code was viewed", 2 generic emails; the code in 0 log lines and 0 audit rows, 2 `family.removal_code_viewed` rows; `removal-started` with a wrong code 409, a wrong counter 409, the right pair 200 `ended`. Screen: e2e code journey (code off the page after Cancel, not in the URL or web storage). Step 10 (iOS): N/A, pending E8. |
| UAT-34 | Pass (step 5: no alert yet, OK-163b) | 7 kinds accepted, stored as kind and time; 0 kind strings in the parent's device list, Sam's signed rules and Today; the bell unchanged (the attempt alert is OK-163b). |
| UAT-35 | Pass (2 findings, **both fixed** since: see below) | Revoked → `protection_locked: consent`, every device `off`/`not_protected`; Ada's signed rules `off` with `active` and the rules kept; family-rules 200; `{state:'on'}` → 403 `consent_required`; restore → `on`/`protected` again. **DEF-UAT-2G-01**: the revision stayed 0 through revoke and restore. **DEF-UAT-2G-02**: the 403 is English under `Accept-Language: fr-CA`, with the device-connection wording. |
| UAT-36 | Pass (1 finding) | Light: body `rgb(242,242,247)`, tint `#b4460c`, filled "Add a child" white on `rgb(180,70,12)`, tab bar fixed at the bottom (`rgba(249,249,249,0.94)`). Dark: body `rgb(0,0,0)`, label white, tint `#ff8a4c`, filled buttons and the sheet's "Allow for 10 minutes" **ink `rgb(11,12,15)` on `rgb(255,138,76)`**, tab bar `rgba(30,30,30,0.94)`, selected row `rgb(58,32,21)`. Desktop 1024 and 1440, both modes, four pages: sidebar 260 px, tab list hidden, **no horizontal scroll**. **DEF-UAT-2G-03**: on Removal protection the selected tab/row is Today. (Axe ran in the e2e, light only.) |
| UAT-37 | Pass with recorded deviations | Protection: section order and fixed copy match (title, intro, per-child sections, the device lines, YOUR PARENT CODE and its two lines); deviations as listed (buttons, no Done, footer without "and Maya or Leo"). AllowRemoval: matches except the child's note and "asked …" (OK-163b, OK-124). Rules: the Protection section row. To be signed off by the designer. |
| UAT-38 | Not run | Pending build (OK-220, OK-221, OK-511, OK-807); Android also waits for the RK-19 Play pre-review |

**Findings (slice 2g)** (log them with these ids; details and owners in 05 §4.1):

| Id | Severity | Finding | Owner |
|---|---|---|---|
| **DEF-UAT-2G-01** | Major for OK-307 (no effect today: there is no revoke route yet) | Consent revocation changes the signed `removal_protection` without bumping the rules revision or waking held syncs | **Fixed (2026-11-02, counsel and UAT fixes v1.2):** `recordConsent` and `setConsentStatus` bump the family's revision (`consent`) and wake held syncs. Test: `apps/api/test/removal-counsel-v12.test.ts` › DEF-UAT-2G-01 (red: the held sync answered 304; green: 200 at revision + 1, protection `off`; restore → + 2, `on`) |
| DEF-UAT-2G-02 | Minor (i18n) | `PUT …/removal-protection` while consent is revoked: the 403 message is English for fr-CA and talks about connecting a device | **Fixed:** `message_key: 'error.removal_protection_consent_required'` in the parent's language (EN/FR); the web maps it to `rp.locked`. Tests: API › DEF-UAT-2G-02 (fr-CA French), web `removal.test.ts` › DEF-UAT-2G-02 |
| DEF-UAT-2G-03 | Minor (navigation) | `/family/protection` selects Today in the sidebar and the tab bar | **Fixed:** `sectionPath` in `lib/nav.ts` maps it to Rules (its row lives there). Tests: web `misc.test.ts` › DEF-UAT-2G-03; e2e `removal-protection.spec.ts` › Rules › Removal protection (one visible `aria-current` link, "Rules", in the three projects) |
| F-2G-1 | Info (test hygiene) | `E2E_API_PORT=4190` cannot work: 4190 is a Fetch "bad port", so the e2e global setup times out though the API is up. Use 4191 or another port off the list (05 §3) | QA lead |
| F-2G-2 | Info (scripts) | A `curl` POST with `content-type: application/json` and no body answers 400 `bad_request`; the 2g scripts send `-d '{}'` | — |
| FLAKE-1 | Minor | The sign-out navigation race (05 §4.1): reproduced 4/90, desktop only; the session always ends | **Fixed** (05 §4.1): a "signing out" flag stops `redirectForAuth()`; evidence there |

### 4.3 Batch 2 dry-run (UAT-21 – UAT-27, UAT-39 – UAT-42)

**Run:** 2026-11-03, local dev in one container, head `13c0667`. A private database `openkin_uat_b2` seeded with `apps/api/src/seed.ts`; the API on port 4441 (`NODE_ENV=development`, `MFA_REQUIRED_FOR_ADMINS=false`, `REMOVAL_PROTECTION_DEFAULT=on`, **both** signing keys fixed: `POLICY_SIGNING_KEY_PEM` and `POLICY_SIGNING_KEY_NEXT_PEM`, so the agent's pinned set survives the API restart of UAT-39), the worker (the console email sink and the `requests.expire` job), and the **production web build** on 3461 (`next start`, its `/v1` proxy built for 4441). **Agent steps:** the real `agent/target/debug/rd-agent` (built at `13c0667`) on Linux, a throwaway data directory per simulated computer, `run --simulate --foreground-app com.mojang.minecraft`. **Screen steps:** scripted with Playwright (Chromium) on that build: desktop at 1280, 1024 and 1440 px, iPhone 14 (390×664 visible) and Pixel 7 at 360×780, EN and fr-CA, with screenshots. **SQL steps** (expiry and "last seen" moved in time) as `rd_system`, dev only. A first pass ran every script in one family state; five steps were run again (a "recheck") because the script read a page before it rendered, used an SQL statement the table refuses, or left a request open that a later step depended on — each is marked. A person still runs every step at UAT; this is evidence for the dry-run only.

| Script | Result | Observed |
|---|---|---|
| UAT-21 | Pass (step 3 by e2e; step 8 by the e2e and the slice-1 exit; step 9 by e2e) | `rd-agent login` printed "Your browser will show the code 68KY-PZ95 — check they match, then confirm." and `…/connect?request=…&n=…`. The page (recheck, after it rendered): "Is this code BJA4-MNYG?" with the agent's code, "Only approve if it is on the screen in front of you.", the code spelled out ("B J A 4 M N Y G"), the group "Whose computer is this?" (Leo, Maya, Sam), no statement until a pick, then "This computer is used by my child, Maya, who is under 18", Approve disabled until ticked. Approve → "Maya’s computer is connected."; the agent: "Connected device …", `enrolled: true`, `secrets/device_key` `600`, the device row keyed, with a fingerprint HMAC, Maya's; 1 attestation `device-attestation-v1`; Marc's notice `account_security`, `ref_type device_link_request`, catalogue keys only, 0 names. Step 5: a second login from the same machine approved for Leo → **409 `device_bound`** "In this version, one computer belongs to one child." Step 6 (expiry moved in SQL): "This code expired. Start again on Maya’s computer." / agent "This code expired. Start again on this computer." Step 7: "Refused. Nothing was connected." / agent "Your parent refused this computer. Nothing was connected." First-run notice: **N/A** (none in the CLI; E2) |
| UAT-22 | Pass (steps 4 and 5 by e2e) | Recheck: tabs **Everyone · Maya · Leo · Sam** (creation order, CR1b-9); "Mon 1 h 30 … Sat 3 h Sun 2 h 30". Today's weekday for Maya saved: "Saved. Maya’s devices will use the new rules within a minute." and "Maya differs". Stale save after Marc saved Sunday: "Unsaved changes. These rules changed since you opened them. **Reload to see Marc’s changes.**" with Reload, Discard changes; Marc's value kept |
| UAT-23 | Pass | "MONDAY, NOV 2", "The Morenos"; Maya: "12 · Maya’s MacBook and UAT Maya laptop online", "5 h 43 left of 8 h", meter "5 hours 43 minutes left of 8 hours", "Minecraft 58 min · Khan Academy 25 min · Chrome 21 min"; Sam: Teen, "0 min left of 1 h 30 · Games, Social, School"; **teen DOM check 0 hits** (7 strings); Leo: "No devices yet. Add Leo’s computer to see today here." with Connect devices |
| UAT-24 | Pass (1 finding: DEF-UAT-B2-01) | `ask --minutes 15 --note …` → exit 0, `sent`, « C’est demandé. Ton parent va le voir tout de suite. »; a second ask → exit 2, `request_open`, « Tu as déjà demandé… ». 2 emails (Ana, Marc): "There’s a new request in Openkin … Sign in to Openkin to see it and answer." + a link; **0 with child data**. Banner "Maya asks for 15 more minutes “Finishing my Minecraft build with Zoe” Answer" → the card "Maya asks for more time · just now · 5 h 43 left today", the note, +15 / +30 / +60 / Not now, "Add a note for Maya (optional)" with `12/140` after "Then dinner!". +15 → "You said yes: +15 min"; the banner gone on Today. **The agent showed it 364 ms after the answer**: « Ton parent a dit oui : +15 min », budget 480 → 495, `rd-agent status`: "Today: 480 min + 15 min bonus = 495 min", "Requests: Ton parent a dit oui : +15 min · **+15 min de Ana Moreno**" (DEF-UAT-B2-01). `ask --site kidshelpphone.ca` → exit 2, `protected_resource`, « Ce site est toujours accessible. Il n’y a rien à demander. », 0 rows |
| UAT-25 | Pass (recheck; F-B2-3) | Marc +30 → "You said yes: +30 min"; Ana's +15 → **409**, "Marc already answered: +30 min", 0 buttons; the row `approved/30`; the agent's bonus +30 only (105 → 135), « Ton parent a dit oui : +30 min · +30 min de Marc Moreno ». Expired while open (SQL): +15 → **410**, "This request expired before you answered.", then after a reload under **EARLIER** as "Maya asked for 15 more minutes · Not answered", 0 buttons; the expiry job marked it `expired` and the agent showed « Ton parent n’a pas répondu à temps. » (114 s after the answer: the job runs every 60 s). First pass: the SQL moved only `expires_at` and the table refused it (F-B2-3) |
| UAT-26 | Pass | iPhone 14, service worker on: offline reload → "You’re offline. Showing Today as of 9:21 p.m." and "Connect to the internet to change rules.", **0 enabled controls**; Rules opened offline → `/family`; sign-out → `caches.keys()` empty; offline again → no family data |
| UAT-27 | Pass (1 info: F-B2-1) | Rules save of today's weekday (Monday, 480 min) at revision 3: **the agent applied it 65 ms after the save, the heartbeat reported it at 66 ms**, `stale: false`. Tamper: every day set to 1439 in the cached `family-rules.json`, restart → log "cached family rules not restored: **signature verification failed**", the agent re-fetched and kept 480. Stopped and last seen 11 min ago (SQL): "UAT Maya laptop last seen at 9:12 p.m." The stop upload was **rate-limited** (429, usage 1 a minute; it had uploaded under a minute before), so one day stayed pending for the next run (F-B2-1) |
| UAT-39 | Pass (recheck) | API stopped: `ask --minutes 15 --note …` → exit 0, `queued`, « Tu es hors ligne. Tes règles s’appliquent toujours. Ta demande sera envoyée quand tu seras de nouveau en ligne. »; a second ask → `request_open` (one waiting). API restarted: **the request arrived once, 18 s later**, with `client_request_id` and `local_date` 2026-11-02. Ana: Not now → "You said not now."; the agent « Pas maintenant ». First pass: UAT-25's failed SQL had left a request open, so the queued ask was refused on reconnect with `request_open` and dropped, as OK-125 specifies (F-B2-4) |
| UAT-40 | Pass | Agent `protection: unsupported`, `platform_guard_missing`, policy `on`; `rd-agent status`: "Family rules: revision 4 (floor 4) · protection unsupported (policy on) · online"; device row `unsupported`; Protection: "UAT Maya laptop · Not supported on this computer yet. Openkin can’t stop Maya removing it here, and you’re told if it happens. · Not supported yet · Allow removal · Turn off"; no "Protected." |
| UAT-41 | Pass (1 finding: DEF-UAT-B2-02) | Marc in fr-CA: Today, Rules (« Règles »), Requests (« Demandes et alertes »), Protection (« Protection contre le retrait »), Family (« Famille »), Places (« Lieux »): `lang="fr-CA"`, **0 `[i18n]` warnings**; Today « LUNDI 2 NOV. … En attente de votre réponse · Maya demande 15 minutes de plus « one more level » · Répondre »; `/connect` « Est-ce bien le code B G W T … »; offline « Vous êtes hors ligne. **Voici Aujourd’hui tel qu’à 21 h 21.** Connectez-vous à Internet pour modifier les règles. » (DEF-UAT-B2-02); the agent in Maya's language (`lang: fr`) throughout |
| UAT-42 | Pass (iPhone 14 by recheck) | Pixel 7 at 360×780: tab bar Today · Rules · Places · Family, no horizontal scroll, **Answer 50 px at y 669** (bottom 40 % starts at 468); the sheet's +60 min at y 656 → "You said yes: +60 min". iPhone 14 (390×664): Answer 50 px at y 553, the sheet's +60 min at y 540, "You said yes: +60 min". Desktop 1024 and 1440 px: the 260 px sidebar and no horizontal scroll on Today, Rules, Requests, Protection, Family and Places. First pass on iPhone: no request was left open (Pixel 7 had answered it) |
| UAT-28 – UAT-30 | Not run | Pending build (slices 2a – 2d) |

**Totals:** 11 scripts, **11 pass** (5 with a recheck of a script-side problem), 0 fail; SG scripts UAT-21, 23, 24, 27, 40 all pass. First pass: 34 steps pass, 6 fail, 1 N/A, all six failures were in the script (a page read before it rendered ×3, the SQL constraint ×1, an open request left by that failure ×1, no request left for the iPhone ×1); the recheck re-ran nine steps (all pass, after one more probe of UAT-25 steps 3–4, whose recheck had moved `created_at` 31 minutes back so the agent's newest request was another one: F-B2-3). No product defect blocks Batch 2. Screenshots and the raw logs are kept with the run, outside the repository.

**Findings (Batch 2)** (log them with these ids):

| Id | Severity | Finding | Owner |
|---|---|---|---|
| **DEF-UAT-B2-01** | Minor (child-facing copy, FR) | The agent's answer line names the parent by **full display name**, and the French doesn't elide before a vowel: « +15 min **de Ana Moreno** » (EN "+15 min from Ana Moreno"), « +30 min de Marc Moreno ». The web says "Marc already answered" (first name, `parentName`). Cause: `answered_by_name` is the account's display name (the server gap OK-124 reported), and `answer_from` is "+{minutes} min de {name}" | OK-125 follow-up: render the first name with the elided form (« d’Ana »), or a server `given_name` (OK-139/OK-135); a Rust test per language |
| **DEF-UAT-B2-02** | Minor (FR wording; owner decision) | The French offline banner reads « Vous êtes hors ligne. Voici Aujourd’hui tel qu’à 21 h 21. »: "tel qu’à" is not idiomatic. Already an open owner item (README §7.4) | Product owner (FR review, D-9), with OK-149's CCb-10 label (the day when it isn't today) |
| F-B2-1 | Info (by design) | Usage is limited to 1 upload a minute per device; an agent stopped within a minute of its last upload gets 429 on its stop upload and keeps the day pending (`usage.sqlite`) until it runs again. Today shows those minutes only after the next start | Note for OK-202/OK-206 (shutdown upload) |
| F-B2-2 | Info (test mode) | In `--simulate` mode the agent sends the app id as the app's name, so Today lists "com.mojang.minecraft" for the agent's minutes next to the seed's "Minecraft". The native Windows and macOS collectors send names; check on a real computer at UAT | QA lead (UAT-23 on Windows/macOS) |
| F-B2-3 | Info (scripts) | Moving a request's expiry in SQL must move `created_at` too (`CHECK (expires_at > created_at)`), and keep it the child's newest request, which is the one the agent shows. UAT-25 step 3 now says so | — |
| F-B2-4 | Info (works as specified) | A queued offline ask is refused on reconnect with 409 `request_open` when another request is already open, and is dropped with that refusal shown (OK-125) | — |
| F-B2-5 | Info | The CLI has no first-run notice naming the account holders (FR-1, checklist B2-02): it is the child app's (E2: OK-202, OK-203) | E2 |

### 4.4 Batch 2b dry-run (UAT-28 – UAT-30, UAT-43 – UAT-60)

**Run:** 2026-11-07, local dev in one container, head `b73a70d` (the API and worker are unchanged at `ccd4003`; Phase 5 changed the e2e harness and one web style, the Answer dock's layer, DEF-P5-B2B-01: no step here opened the phone menu with a request waiting, so the dry-run neither saw nor needs that fix; 05 §4.3 has its proof). A private database `openkin_uat_p6b2b` seeded with `apps/api/src/seed.ts` (seed v2, as the owner); the API on port 4661 (`NODE_ENV=development`, `MFA_REQUIRED_FOR_ADMINS=false`, `REMOVAL_PROTECTION_DEFAULT=on`, both signing keys fixed) and the worker (the console email sink), and the **production web build** on 3661 (`next start`, its `/v1` proxy built for 4661). **API steps:** one Node script (`fetch`, the 2b.0 computer helper inlined: every computer linked with the nonce, the attestation and an install fingerprint, enrolled with its own Ed25519 key, every call signed), run in the order of 2b.0, recording each step's observation; `sysql` steps as `rd_system`, the owner only for UAT-52's planted row and UAT-53's region flag. **Screen steps:** a scripted Chromium pass (an iPhone 14 viewport and a 1440 px desktop) on Sam's day, Sam's and Maya's Activity, Requests and alerts, Sam's preview, Maya's settings, Add a child and Connect Leo's devices, plus the e2e journeys of 05 §2.5 (three projects, two runs, all green), which carry the screen steps of every script. Not run here: the steps marked staging or device lab, and the designer's review (below).

**First pass, as written in §0.1 (the API as the owner `rd`): 18 steps (UAT-28 – UAT-30), 15 pass, 3 fail.** Two were the script's (the bell check expected keys in `title`, which the API renders as generic text, keeping the key in `shaped.message_key`; a rules PUT with the wrong body shape). The third was real: **UAT-30 step 5, the Lees' parent got 500 for Maya's day and Activity (and 200, an empty list, for who looked) instead of 404.** The API log: `view_log` insert refused by its foreign key `(organization_id, child_id)`. The cause is the environment, not the routes: the owner is a superuser, superusers bypass row-level security, and these routes find the child through RLS alone (fail-closed tenancy, ADR-0014); in every deploy the API is `rd_app`, which the API tests use too. No Morenos data reached the Lees (the write failed and rolled the transaction back), but neither §0.1 nor the e2e harness ran the API as a deploy does, so RLS was not under test in either. **F-B2B-1**, fixed for the e2e suite in Phase 5 (05 §4.3: `isolation.spec.ts` red at 500, green at 404) and for UAT in 2b.0.

**Recheck, the stack as 2b.0 (the API as `rd_app`, the worker as `rd_system`), every script from a fresh seed: 75 API steps, 75 pass**, after the script's own fixes (column names in four `sysql` checks; an open time request left by UAT-49 that UAT-55's unblock ask had to end first, one open request per child). **Screen pass: 18 checks, 18 pass** on the recheck (first pass 3 script-side failures: `Roblox` was in the script's teen list though it is Maya's and Leo's seeded limit, and two checks read a truncated page text).

| Script | Result | Observed |
|---|---|---|
| UAT-28 | Pass (step 8: the 10-minute email not waited for; e2e and API tests) | Sam's 11 seeded alerts (every R1 kind) all `tier: category`; his limit `{rule_kind: app_limit, category: communication}`, no app; Maya's `{app: com.roblox.client, minutes: 30, category: games}`. Chrome missing → `extension_off` written inline (38 ms): Sam's `{}` (no browser), Maya's `browser: chrome, state: missing`. Marc's bell: titles "Openkin needs your attention", `shaped.message_key` `notify.alert.extension_off`, Sam's `vars` only `child_name` (a limit: `category`), no browser, app or device name in the response. **Sam's computer read the same 12 alerts as the parents (deep-equal).** Chrome back → closed `extension_back`. Screen: Requests and alerts, phone and desktop: "Sam tried to turn off Openkin on UAT Sam laptop · Openkin stayed on.", **teen DOM check 0** (`code.org`, Sam's own request, is the one teen string, as PRD §5.9 allows) |
| UAT-29 | Pass (1 finding: DEF-UAT-B2B-01) | Sam: "What Ana and Marc Moreno can see", `tier: category`, `parent_sees` time by category, screen time, rules, devices, requests, blocked count; `never_sees` "Which apps, websites or videos you use." first. Maya's computer: « Ce qu’Ana et Marc Moreno peuvent voir », the rules in French, « Les lignes d’écoute et les sites de santé te sont toujours ouverts et ne sont jamais montrés à tes parents. » (parent: "Help lines and health sites are always open to you, and never shown to your parents."). Facts deep-equal for Sam and Maya; a Sunday change showed on Maya's side at once (27 ms). Screen: Sam's preview "This is what Sam’s own app shows, word for word…", time by category, teen DOM check 0. **DEF-UAT-B2B-01:** the server-rendered `summary` lines name an always-allowed app by its id and keep the 24-hour clock in English: "School: Monday to Friday, 08:30–15:00 · **org.khanacademy.app** allowed" (FR « … · org.khanacademy.app permis »), while the web's own Rules row says "Mon – Fri, 8:30 am – 3:00 pm · Khan Academy allowed" |
| UAT-30 | Pass (step 5 after F-B2B-1) | Maya's day 137 min: "Minecraft 58, Khan Academy 25, Chrome 21"; 7-day sites youtube.com, khanacademy.org, casino.example, roblox.com, 7 titles; **0 help-line hits** (kidshelpphone.ca, sexandu.ca, jeunessejecoute.ca, 988.ca). Sam: day and activity `tier: category`, **no `apps`/`sites`/`videos` key**, games 595 min 47 %, social 378 30 %, school 147 12 %, communication 140 11 %, `badge.age: 15`, `blocked_count: 10`, 0 teen strings. Maya's computer: day and activity deep-equal the parents'. Jin → **404** (as `rd_app`; 500 as the owner: F-B2B-1); a date before the 30 days and `range=1y` → 400. 32 reads in a minute → 26 × 200, 6 × **429**. Screen: Sam's day "3 h 30 of 4 h · Time by category · Rules today: No app rule for Sam."; Sam's activity "TEEN · 15", "Since Sam turned 13 you see time by category only: not the apps, sites or videos.", "Blocked today: 1 try · Sam saw the block page", teen DOM check 0; Maya's "Websites · Apps and social", "khanacademy.org · School · always allowed", "casino.example · Other · 1 try · Blocked", the footer "From Maya’s MacBook and UAT Maya laptop. Maya can see this same list. Messages and posts are never shown." |
| UAT-43 | Pass | Three views of Leo's day → **1** `view_log` row; Marc's list newest first: `{kind: change, field_names: ["color"]}` (no value), Ana's `activity`, Ana's `day`; Maya's computer's list = the parents'; 9 audit rows `family.child_viewed {surface}`. Screen: "Ana looked at Maya’s activity at 2:41 p.m.", "Ana looked at Maya’s alerts at 2:41 p.m." |
| UAT-44 | Pass | Noor (2012, `CA-ON`) → 201, `jurisdiction: CA`, `age: 14`, `teen: true`, `language: en-US` (Jin's), time zone the family's; stored location off, titles off, tracking off; preferences `web_push: false`, email `new_request` and `needs_attention` only. 2007 → `422 adult` "Openkin is for children under 18."; `birth_day`, "Canada", 61 characters → 400 each. The Morenos' 6th child → `409 family_full` "A family can have up to 5 children." Screen: "Step 1 of 3" (the hints and Continue: e2e `add-child`, three projects) |
| UAT-45 | Pass | Garcias `pending`, Nguyens `rejected`, Patels none, Morenos `verified`; methods `stripe_card`, `signed_form`; platforms computer available, Android and iOS coming soon, Chromebook coming later. Ravi approving a code → **403 `consent_required`**, nothing connected. Screen: Connect Leo's devices: the four options with their status, "Openkin shows Leo a notice on every device, and they can always open it to see what you see.", "One device belongs to one child.", "School-managed computers and tablets can’t be connected."; the consent blocks, the refetch to Connected and "I'll do this later": e2e `connect-consent`, `connect-devices` |
| UAT-46 | Pass (step 9 by the frozen-clock API tests; staging: wait 7 days) | Sam → 2016: **202**, `effective_at: null`, `family.downgrade.waiting_for_device`; still category. The signed notice `{kind: downgrade, message_key: notice.downgrade}`; **a heartbeat at its revision without the capability started no clock** (both dates null, CCc-1). Cancel → 204, `downgrade_cancelled`. Again, with `downgrade_notice` → delivered 19:42:23, **effective 7 days later to the second**; acknowledged on day 0 → date unchanged; **`rd_app` moving the date: "permission denied"** (CR2c-5). **CCc-2:** Noor's computer (removed in UAT-47) bound to Pia (8): accepted, Pia `category` with `reason: tombstone`; cancel → **409 `hold_not_cancellable`** "This change keeps the settings more private for now and can’t be cancelled."; signed `notice.downgrade_tombstone`. Screen: the banner (e2e `child-settings` AC3) |
| UAT-47 | Pass (step 7's dialog by e2e `remove-child`, three projects) | Stale sign-in → **403 `step_up_required`**; "Nora" → `422 confirmation_mismatch` "That isn't this child's name."; Ana (another family) → 404; "Noor" → **204**, audit `child.removed {actor_role}` only. Profile and views 0; a **tombstone** (teen) and a ledger row; consent records 1 → 1. The computer: signed `{state: ended, reason: child_removed}`, heartbeat **401 `device_revoked`**; `lifecycle-ack` → `{acknowledged: true}`, then 401. The two-parent case (UAT-44's extra children removed by Ana): Marc's email "A child was removed from your family" with no child name and a link to `/family/members` |
| UAT-48 | Pass | No proof: Jin's enrolment of the same machine completed; **the Morenos' computer stayed `active`** (`move_held_at` set); Ana: "One of your family’s computers was connected to another Openkin account" / "It is still connected and protected in your family…" and the emails "A computer in your family was connected elsewhere" (Ana, Marc; link `/family/protection`; no child or device name); **Jin: no alert** (0 new). With proof: `POST /v1/device/leaving` → `{status: recorded}`, Jin's next enrolment → the Morenos' computer signed `ended (reenrolled)`; both families got `device_reenrolled` naming "UAT shared laptop" with their own device id |
| UAT-49 | Pass | An attempt → `accepted`, alert inline (12 ms); the resend `duplicate`; a second attempt → the open alert `count: 2`; one bell notice per parent (keys only). Sam's `vpn_off` → `{count: 1, last_at}`, no kind, no "vpn". `admin_uninstall` → its own alert `admin_removal: true`. A removal ask beside an open time request → 201 (24 h); a second → **409 `request_open`** (« Tu as déjà demandé… », Maya's language); the parents' list `device_name: UAT Maya laptop` and the note. Stale → 403; step-up; **Allow → 201 and the open removal request `approved` by Ana in the same transaction** (CCc-6); Marc's Not now → **409** "Ana Moreno already answered: Allowed"; his notices for it resolved (0 unread); the computer reads `approved`. The Review → Allow sheet on screen: e2e `removal-review` (desktop) |
| UAT-50 | Pass | Marc 16 unread → read one → 15; **0** stored notifications whose title or body isn't a catalogue key. Screen: the bell's name "Notifications, 9 unread" (phone and desktop; "9+" at ten or more: e2e `bell`, EN and FR) |
| UAT-51 | Pass | `retention.run` → `done`: the 91-day `view_log` row and Leo's 91-day alert deleted; Noor's ended computer (8 days) scrubbed: fingerprint HMAC, device key and leaving proof null, the row kept as "Erased device"; the audit row counts per table (`view_log: 1`, `family_alerts: 1`, …) |
| UAT-52 | Pass (step 3 needs staging) | Clean: `{violations: 0, detail_rows: 0, alert_keys: 0, notification_text: 0, protected_rows: 0}`; a planted Discord row for Sam (owner, triggers off) → `violations: 1, detail_rows: 1`, the line naming nothing; the row removed |
| UAT-53 | Pass | CA-QC on: 7 titles; off: **no `videos` key**, `parent_sees` without `youtube_titles`, an uploaded title accepted (200) and **not stored** (0 rows); on again: the 7 stored titles show |
| UAT-54 | Pass (screen steps by e2e `rules-routines`, `rules-web`, `rules-protected`) | `kidshelpphone.ca` → **422 `protected_resource`** "This is a help line. Openkin keeps help lines open for every child."; 20:30–20:30 → 400 "The routine needs an end time different from its start."; "khan academy" → 400; 501 sites → 400; Khan Academy blocked and always allowed → **422 `rule_conflict`** "An app can’t be both blocked and always allowed."; `version` 1 → 1 |
| UAT-55 | Pass | Maya's unblock ask → 201; Allow → 200, a `domain` grant `scratch.mit.edu` with its `request_id`; Remove → **204**; Sam's own `unblock_site code.org` in the parents' list as asked |
| UAT-56 | Pass | Leo's name and language → 200, `child.edited {fields: ["display_name","language"]}` (no values); `Europe/Paris` → 200, the zone unchanged, `timezone_from {tz: Europe/Paris, effective_at: 2026-11-08T05:00Z}` (Toronto midnight). The parent's preview from the API is in the **reader's** language (Ana: English); the web page asks for Maya's (French: e2e `child-settings` AC5) |
| UAT-57 | Pass (steps 2–3 need staging) | After every script: the API log (469 lines) and the worker log hold **none** of the 11 strings the scripts wrote; 2 `device call refused` lines (code and device id) |
| UAT-58 | Needs the designer | The checklists and the screenshots exist for all 10 boards (`docs/design/review/`); `board-review.spec.ts` (11 tests) checks the copy the checklists mark as matching, runs axe and takes the screenshots, green in the three projects (05 §2.5). Accepting the deviations is a person's decision |
| UAT-59 | Pass | The seed ended with its privacy and coverage assertions and printed the six families' sign-ins. Run again on the same fresh database **after a minute**: 6 families, 4 requests, 31 alerts, 1 pending change before and after (idempotent). Within the same minute the second run stops at a usage upload, 429 (F-B2B-3) |
| UAT-60 | Needs staging | 10k families need the staging database (2.4 GB) and k6/Lighthouse there; this machine's numbers (1k and 3k families, all p95s within budget and flat) are OK-153's (04 notes) |

**Totals:** 21 scripts. **19 pass** (all their dev steps), **1 needs the designer** (UAT-58), **1 needs staging** (UAT-60); the steps of other scripts that need staging, a device lab or people are listed below; 0 Critical, 0 Major product defects. The SG scripts run here (UAT-28, 29, 30, 43, 45, 46, 47, 48, 49, 51, 52, 53, 54, 57) pass; UAT-52 step 3 and UAT-57 steps 2–3 need staging.

**Needs staging, a device lab or people (not faked):**

| Script, step | Why | Where |
|---|---|---|
| UAT-28 step 8, UAT-50 step 4 (on a real phone) | The 10-minute unread email and web push to a real phone; push is off by default (OK-140) | Staging, a phone |
| UAT-46 step 9 | Seven real days, or the staging clock | Staging; the frozen-clock tests prove it in CI |
| UAT-46, UAT-48 (the child's side) | No child app shows a downgrade notice yet (no client declares `downgrade_notice`, CCc-1), and the computer move on Windows/macOS with `rd-agent login --force` runs on a real second computer | E2 (OK-203), the device lab (OK-126b) |
| UAT-49 (attempt events from a real computer) | No platform guard sends `removal_attempt` yet (OK-220, OK-221); the helper sends them | Device lab with OK-220/221 (beta gate: tamper case (d)) |
| UAT-52 step 3, UAT-57 steps 2–3 | The Sev-1 alarm, paging, the RDS parameter group and CloudWatch | Staging (E4 OK-412) |
| UAT-58 | The designer's acceptance | People |
| UAT-60 | 10k families, k6, Lighthouse on a Moto G-class profile | Staging |

**Findings (Batch 2b)** (log them with these ids):

| Id | Severity | Finding | Owner |
|---|---|---|---|
| **F-B2B-1** | **Major (test environment; no product defect, no data exposed)** | The e2e harness (`tests/e2e/global-setup.ts`) and §0.1's local setup ran the API as the database owner, a superuser that bypasses RLS. The Batch 2b child routes (day, Activity, who looked) find the child through RLS alone, so for another family's child they answered 500 / 200-empty instead of 404, and no suite ran the stack as a deploy runs it | **Fixed** for e2e in Phase 5 (`5a82d9a` red, `7da0bce` green: the API as `rd_app`, the worker as `rd_system`; `isolation.spec.ts`); 2b.0 for UAT. Still open: `scripts/e2e-agent.sh` and §0.1 for the older scripts (QA lead), and the README's dev instructions |
| **DEF-UAT-B2B-01** | Minor (copy; no screen shows it today) | `GET …/transparency` and `GET /v1/device/transparency` `summary` lines name an always-allowed app by its id ("· org.khanacademy.app allowed") and keep the 24-hour clock in English ("Bedtime: every day, 20:30–07:00"); the seed's routine names "Bedtime"/"School" stay English in French (known: seed data). The web preview renders from `facts`, so no parent sees it; the child app (E2) would | **OK-165** (the server renders the child's transparency text): app names and the reader's clock |
| F-B2B-2 | Info (scripts) | §0.2's `link_device` and `dev` can no longer connect a computer since OK-109a and OK-111 (nonce, attestation, device key, signed calls); 2b.0 gives the helper. UAT-03, 06, 13 and the 2g scripts need it on their next run | QA lead |
| F-B2B-3 | Info (by design) | `pnpm db:seed` run twice within a minute on the same database fails on its second usage upload: 429 (usage is one upload a minute per device, OK-117). After a minute it is idempotent (UAT-59) | — |
| F-B2B-4 | Info | The API's `already_answered` message uses the full display name ("Ana Moreno already answered: Allowed"); the web shows the first name. Same gap as DEF-UAT-B2-01 | OK-125 follow-up / OK-139 |
