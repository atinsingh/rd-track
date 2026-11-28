#!/usr/bin/env bash
# End-to-end: the real Rust agent (simulated input) against the real API + worker.
# Requires Postgres (DATABASE_URL) and a Rust toolchain. Exits non-zero on mismatch.
#
# Two phases on one API:
#   1. Track: enrol with a code, run a simulated work session, check what was ingested.
#   2. Family (OK-157, OK-115b; skip with E2E_FAMILY=0): the agent opens a link request with its
#      install fingerprint, the parent approves it through the API, the agent enrols with its own
#      device key, fetches the signed family rules (every call signed with x-ok-sig), feeds them
#      through the removal guard, heartbeats, and its long-poll wakes on a rules change. It counts
#      the (simulated) foreground app and uploads `usage.v1` (OK-117): the API stores the day
#      with 0 rejected days, items or 400s. Then ask → answer → +15 min (OK-125): the agent asks
#      for 15 minutes (`rd-agent ask`), a second ask is refused as already open, the parent
#      answers +15 through the API, and the sync wake brings the answer ("+15 min from Ana" in
#      `rd-agent status`) and the signed bonus (the effective budget grows by 15).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DATABASE_URL="${E2E_DATABASE_URL:-postgres://rd:rd@localhost:5432/rd_track_e2e}"
export NODE_ENV=development STORAGE=local MFA_REQUIRED_FOR_ADMINS=false PORT="${E2E_PORT:-4100}"
export PUBLIC_API_URL="http://127.0.0.1:${PORT}" LOCAL_STORAGE_DIR="$(mktemp -d)"
DATA_DIR="$(mktemp -d)"
DURATION="${E2E_DURATION:-150}"

psql "${DATABASE_URL%/*}/postgres" -qc "DROP DATABASE IF EXISTS ${DATABASE_URL##*/}" -c "CREATE DATABASE ${DATABASE_URL##*/}"
cd "$ROOT/apps/api"
SETUP="$(npx tsx test/e2e/setup.ts)"
CODE="$(node -e "console.log(JSON.parse(process.argv[1]).code)" "$SETUP")"
PROJECT="$(node -e "console.log(JSON.parse(process.argv[1]).project_id)" "$SETUP")"
USER_ID="$(node -e "console.log(JSON.parse(process.argv[1]).user_id)" "$SETUP")"
if [ "${E2E_FAMILY:-1}" != "0" ]; then FAMILY="$(npx tsx test/e2e/setup-family.ts)"; fi

# The setup above runs as the database owner, but the servers never do (F-B2B-1, as in
# tests/e2e/global-setup.ts): an owner is a superuser here and would bypass row-level security.
# Let the server roles sign in (once per cluster; never superuser or BYPASSRLS), then run the API
# as rd_app and the worker as rd_system, as in every deploy (ADR-0014).
ROLE_PASSWORD="${E2E_ROLE_PASSWORD:-}"
role_url() { # owner URL with another user: postgres://user:pass@host/db -> postgres://role:pw@host/db
  local pw="${ROLE_PASSWORD:-$1}"
  printf '%s' "$DATABASE_URL" | sed -E "s#^(postgres(ql)?://)[^@]*@#\1$1:$pw@#"
}
for role in rd_app rd_system rd_platform; do
  flags="$(psql "$DATABASE_URL" -Atc "SELECT rolsuper OR rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname = '$role'")"
  case "$flags" in
    t\|*) echo "role $role must not bypass row-level security" >&2; exit 1 ;;
    f\|f) psql "$DATABASE_URL" -qc "ALTER ROLE $role LOGIN PASSWORD '${ROLE_PASSWORD:-$role}'" ;;
    f\|t) ;;
    *) echo "role $role is missing: the migrations create it" >&2; exit 1 ;;
  esac
done
APP_URL="$(role_url rd_app)" SYSTEM_URL="$(role_url rd_system)" PLATFORM_URL="$(role_url rd_platform)"

DATABASE_URL="$APP_URL" SYSTEM_DATABASE_URL="$SYSTEM_URL" PLATFORM_DATABASE_URL="$PLATFORM_URL" \
  setsid npx tsx src/main.ts > "$DATA_DIR/api.log" 2>&1 &
API_PID=$!
DATABASE_URL="$SYSTEM_URL" SYSTEM_DATABASE_URL="$SYSTEM_URL" PLATFORM_DATABASE_URL="$PLATFORM_URL" \
  setsid npx tsx src/worker.ts > "$DATA_DIR/worker.log" 2>&1 &
WORKER_PID=$!
# Each runs in its own process group (setsid), so the tsx child processes stop with it.
trap 'kill -- -$API_PID -$WORKER_PID 2>/dev/null || kill $API_PID $WORKER_PID 2>/dev/null || true' EXIT
for _ in $(seq 1 50); do curl -sf "http://127.0.0.1:${PORT}/healthz" >/dev/null && break; sleep 0.2; done

cd "$ROOT/agent"
cargo build -q -p rd-agent
AGENT="${CARGO_TARGET_DIR:-$ROOT/agent/target}/debug/rd-agent"
"$AGENT" enroll --server "http://127.0.0.1:${PORT}" --code "$CODE" --data-dir "$DATA_DIR/agent"
"$AGENT" run --simulate --project "$PROJECT" --seed 86 --duration "$DURATION" --data-dir "$DATA_DIR/agent"
"$AGENT" status --data-dir "$DATA_DIR/agent" || true
sleep 3 # let the worker drain

q() { psql "$DATABASE_URL" -Atc "$1"; }
SESSIONS=$(q "SELECT count(*) FROM work_sessions WHERE user_id = '$USER_ID' AND state = 'stopped'")
BUCKETS=$(q "SELECT count(*) FROM activity_buckets WHERE user_id = '$USER_ID'")
TRACKED=$(q "SELECT COALESCE(sum(active_seconds + idle_seconds), 0) FROM activity_buckets WHERE user_id = '$USER_ID'")
APPS=$(q "SELECT count(*) FROM app_usage WHERE user_id = '$USER_ID'")
SHOTS=$(q "SELECT count(*) FROM screenshots WHERE user_id = '$USER_ID' AND status = 'stored' AND blurred")
REJECTED=$(q "SELECT count(*) FROM ingest_events WHERE status = 'rejected'")
PENDING=$(q "SELECT count(*) FROM ingest_events WHERE status = 'pending'")
echo "sessions=$SESSIONS buckets=$BUCKETS tracked_seconds=$TRACKED app_usage=$APPS screenshots=$SHOTS rejected=$REJECTED pending=$PENDING"

fail=0
[ "$SESSIONS" -eq 1 ] || { echo "expected 1 stopped session"; fail=1; }
[ "$BUCKETS" -ge $((DURATION / 60 - 1)) ] || { echo "expected at least $((DURATION / 60 - 1)) buckets"; fail=1; }
[ "$TRACKED" -le "$DURATION" ] || { echo "tracked time exceeds wall-clock run time"; fail=1; }
[ "$APPS" -ge 1 ] || { echo "expected app usage"; fail=1; }
[ "$SHOTS" -ge 1 ] || { echo "expected a stored, blurred screenshot"; fail=1; }
[ "$REJECTED" -eq 0 ] || { echo "events were rejected:"; q "SELECT event_type, reason FROM ingest_events WHERE status = 'rejected'"; fail=1; }
[ "$PENDING" -eq 0 ] || { echo "events still pending"; fail=1; }
if [ $fail -ne 0 ]; then echo "--- api.log"; tail -40 "$DATA_DIR/api.log"; echo "--- worker.log"; tail -20 "$DATA_DIR/worker.log"; exit 1; fi
echo "E2E Track OK"

[ "${E2E_FAMILY:-1}" = "0" ] && { echo "E2E OK"; exit 0; }

# ── Family phase (OK-157, OK-115b) ──────────────────────────────────────────────────────────
API="http://127.0.0.1:${PORT}"
FDIR="$DATA_DIR/family"
j() { node -e "const v=JSON.parse(process.argv[1]); console.log(process.argv[2].split('.').reduce((o,k)=>o==null?o:o[k], v) ?? '')" "$1" "$2"; }
CHILD_ID="$(j "$FAMILY" child_id)"
COOKIES="$DATA_DIR/cookies.txt"
ffail() { echo "FAMILY: $1"; echo "--- agent"; cat "$DATA_DIR"/family-*.log 2>/dev/null | tail -40; echo "--- api.log"; tail -40 "$DATA_DIR/api.log"; exit 1; }
fstatus() { cat "$FDIR/family-status.json" 2>/dev/null || echo '{}'; }
LOG0=$(wc -l < "$DATA_DIR/api.log")

# 1. Link: the agent opens a request (with its fingerprint) and waits for the parent.
RD_AGENT_DEVICE_NAME="Maya's laptop" "$AGENT" login --server "$API" --data-dir "$FDIR" > "$DATA_DIR/family-login.log" 2>&1 &
LOGIN_PID=$!
for _ in $(seq 1 100); do grep -q "request=" "$DATA_DIR/family-login.log" 2>/dev/null && break; sleep 0.1; done
APPROVE_URL="$(grep -o 'http[^ ]*request=[^ ]*' "$DATA_DIR/family-login.log" | head -1)"
[ -n "$APPROVE_URL" ] || ffail "no approve_url from rd-agent login"
REQUEST_ID="$(node -e "console.log(new URL(process.argv[1]).searchParams.get('request'))" "$APPROVE_URL")"
NONCE="$(node -e "console.log(new URL(process.argv[1]).searchParams.get('n'))" "$APPROVE_URL")"

# 2. The parent signs in and approves for Maya with the attestation (through the API).
curl -sf -c "$COOKIES" -H 'content-type: application/json' \
  -d "{\"email\":\"$(j "$FAMILY" parent_email)\",\"password\":\"$(j "$FAMILY" parent_password)\"}" "$API/v1/auth/login" > /dev/null \
  || ffail "parent login"
curl -sf -b "$COOKIES" -H 'content-type: application/json' -H 'x-rd-csrf: 1' \
  -d "{\"child_id\":\"$CHILD_ID\",\"nonce\":\"$NONCE\",\"attestation\":{\"confirmed\":true,\"statement_version\":\"device-attestation-v1\"}}" \
  "$API/v1/devices/link-requests/$REQUEST_ID/approve" > /dev/null || ffail "approve"

# 3. The agent collects the code and enrols with its own key.
wait $LOGIN_PID || ffail "rd-agent login failed"
grep -q "Connected device" "$DATA_DIR/family-login.log" || ffail "not connected"
DEVICE_ID="$(node -e "console.log(JSON.parse(require('fs').readFileSync(process.argv[1])).device_id)" "$FDIR/device.json")"
[ -f "$FDIR/secrets/device_key" ] || ffail "no device key in the credential store"
[ "$(stat -c %a "$FDIR/secrets/device_key")" = "600" ] || ffail "the device key file is not 0600"

# 4. The sync loop: signed rules, removal guard, heartbeat, then a rules change wakes the long-poll.
# --simulate: the simulated foreground app feeds usage.v1 (OK-117); nothing else is simulated.
# ≥ 45 s so the day holds at least one whole minute of the app (sent on the way out).
"$AGENT" run --data-dir "$FDIR" --simulate --foreground-app com.mojang.minecraft \
  --duration "${E2E_FAMILY_DURATION:-60}" > "$DATA_DIR/family-run.log" 2>&1 &
RUN_PID=$!
for _ in $(seq 1 100); do [ -n "$(j "$(fstatus)" last_rules_at)" ] && break; sleep 0.1; done
REV0="$(j "$(fstatus)" applied_policy_revision)"
[ -n "$(j "$(fstatus)" last_rules_at)" ] || ffail "the agent never applied signed family rules"
for _ in $(seq 1 50); do [ "$(j "$(fstatus)" last_heartbeat_ok)" = "true" ] && break; sleep 0.1; done
sleep 1 # let the long-poll be held
RULES="$(curl -sf -b "$COOKIES" "$API/v1/family/children/$CHILD_ID/rules")" || ffail "GET rules"
VERSION="$(j "$RULES" version)"
T0=$(date +%s%3N)
curl -sf -b "$COOKIES" -X PUT -H 'content-type: application/json' -H 'x-rd-csrf: 1' \
  -d "{\"rules\":{\"daily_budget\":{\"sat\":240}},\"version\":$VERSION}" \
  "$API/v1/family/children/$CHILD_ID/rules" > /dev/null || ffail "PUT rules"
REV1="$REV0"
for _ in $(seq 1 100); do REV1="$(j "$(fstatus)" applied_policy_revision)"; [ "$REV1" -gt "$REV0" ] && break; sleep 0.05; done
T1=$(date +%s%3N)
APPLY_MS=$((T1 - T0))
STATUS="$(fstatus)"

# 5. Ask → answer → +15 min (OK-125), while the loop runs.
BONUS0="$(j "$STATUS" budget.bonus_minutes)"; BUDGET0="$(j "$STATUS" budget.effective_budget)"
ASK="$("$AGENT" ask --minutes 15 --note "Finishing my build" --json --data-dir "$FDIR")" || ffail "rd-agent ask: $ASK"
echo "$ASK" > "$DATA_DIR/family-ask.log"
ASK_ID="$(j "$ASK" request_id)"
[ "$(j "$ASK" code)" = "sent" ] && [ -n "$ASK_ID" ] || ffail "the ask was not sent: $ASK"
AGAIN="$("$AGENT" ask --minutes 30 --json --data-dir "$FDIR" || true)" # exit 2: refused
PLIST="$(curl -sf -b "$COOKIES" "$API/v1/family/requests")" || ffail "GET /v1/family/requests"
SEEN="$(node -e "const l=JSON.parse(process.argv[1]); const r=l.items.find(i=>i.id===process.argv[2]); console.log(r ? r.status+'/'+r.minutes+'/'+r.note : '')" "$PLIST" "$ASK_ID")"
T2=$(date +%s%3N)
curl -sf -b "$COOKIES" -H 'content-type: application/json' -H 'x-rd-csrf: 1' \
  -d '{"decision":"approve","minutes":15,"note":"Then dinner!"}' \
  "$API/v1/family/requests/$ASK_ID/answer" > /dev/null || ffail "answer +15"
for _ in $(seq 1 200); do
  A="$(fstatus)"
  [ "$(j "$A" requests.latest.status)" = "approved" ] && [ "$(j "$A" budget.bonus_minutes)" = "$((BONUS0 + 15))" ] && break
  sleep 0.05
done
T3=$(date +%s%3N)
ANSWER_MS=$((T3 - T2))
ANSWERED="$(fstatus)"
STATUS_TXT="$("$AGENT" status --data-dir "$FDIR" 2>&1 || true)"
BUDGET1="$(j "$ANSWERED" budget.effective_budget)"
DB_BONUS=$(q "SELECT coalesce(sum(minutes), 0) FROM daily_bonuses WHERE child_id = '$CHILD_ID'")
REQ_STATUS=$(q "SELECT status FROM time_requests WHERE id = '$ASK_ID'")
echo "ask: code=$(j "$ASK" code) message=\"$(j "$ASK" message)\" again=$(j "$AGAIN" code) parent_sees=$SEEN answer_in=${ANSWER_MS}ms latest=$(j "$ANSWERED" requests.latest.status) detail=\"$(j "$ANSWERED" requests.latest.detail)\" bonus=$(j "$ANSWERED" budget.bonus_minutes) effective_budget $BUDGET0 -> $BUDGET1 db_bonus=$DB_BONUS db_status=$REQ_STATUS"
echo "$STATUS_TXT" | grep -E "^(Today|Requests):" || true
wait $RUN_PID || ffail "rd-agent run (family) exited non-zero"
"$AGENT" status --data-dir "$FDIR" || true
FINAL="$(fstatus)" # written after the last usage upload (on the way out)

DEV_KEY=$(q "SELECT count(*) FROM devices WHERE id = '$DEVICE_ID' AND device_public_key IS NOT NULL AND install_fingerprint_hmac IS NOT NULL")
DEV_REV=$(q "SELECT applied_policy_revision FROM devices WHERE id = '$DEVICE_ID'")
DEV_PROT=$(q "SELECT coalesce(protection_state, '') FROM devices WHERE id = '$DEVICE_ID'")
GUARD_V="$(node -e "const g=JSON.parse(require('fs').readFileSync(process.argv[1])); console.log(g.v === 1 && !!g.trusted && !!g.view ? 'ok' : 'bad')" "$FDIR/removal-guard.json" 2>/dev/null || echo missing)"
UNSIGNED=$(tail -n +"$((LOG0 + 1))" "$DATA_DIR/api.log" | grep -c '"statusCode":401' || true)
TRACK=$(q "SELECT count(*) FROM ingest_events WHERE device_id = '$DEVICE_ID'")
echo "family: device=$DEVICE_ID revision $REV0 -> $REV1 in ${APPLY_MS} ms; protection=$(j "$STATUS" protection) policy=$(j "$STATUS" protection_policy) stale=$(j "$STATUS" stale) guard=$GUARD_V db_revision=$DEV_REV db_protection=$DEV_PROT key+fingerprint=$DEV_KEY 401s=$UNSIGNED track_events=$TRACK"

# 5. Usage (OK-117): the agent's usage.v1 was stored, nothing refused.
U_SEQ="$(j "$FINAL" usage.seq)"; U_ACC="$(j "$FINAL" usage.accepted_days)"
U_REJ_DAYS="$(j "$FINAL" usage.rejected_days)"; U_REJ_ITEMS="$(j "$FINAL" usage.rejected_items)"
U_DROPPED="$(j "$FINAL" usage.dropped_days)"; U_PENDING="$(j "$FINAL" usage.pending_days)"
U_DAYS=$(q "SELECT count(*) FROM screen_time_days WHERE device_id = '$DEVICE_ID' AND seq >= 1")
U_MIN=$(q "SELECT coalesce(sum(minutes), 0) FROM screen_time_days WHERE device_id = '$DEVICE_ID'")
U_APPS=$(q "SELECT count(*) FROM usage_app_days WHERE device_id = '$DEVICE_ID' AND app_id = 'com.mojang.minecraft' AND minutes >= 1")
U_CATS=$(q "SELECT count(*) FROM usage_category_days WHERE device_id = '$DEVICE_ID'")
# The request line names the URL, the response line its status: joined by reqId.
U_400=$(tail -n +"$((LOG0 + 1))" "$DATA_DIR/api.log" | node -e '
  const ids = new Set(); let n = 0, calls = 0;
  for (const l of require("fs").readFileSync(0, "utf8").split("\n")) {
    let r; try { r = JSON.parse(l); } catch { continue; }
    if (r.req?.url === "/v1/device/usage") { ids.add(r.reqId); calls++; }
    else if (ids.has(r.reqId) && r.res?.statusCode >= 400) n++;
  }
  console.log(calls ? n : -1);')
echo "usage: seq=$U_SEQ accepted_days=$U_ACC rejected_days=$U_REJ_DAYS rejected_items=$U_REJ_ITEMS dropped=$U_DROPPED pending=$U_PENDING db_days=$U_DAYS db_minutes=$U_MIN db_app_rows=$U_APPS db_category_rows=$U_CATS 4xx=$U_400"
[ "${U_ACC:-0}" -ge 1 ] || { echo "no usage day was accepted"; fail=1; }
[ "${U_SEQ:-0}" -ge 1 ] || { echo "no usage seq was used"; fail=1; }
[ "$U_REJ_DAYS" = "0" ] && [ "$U_REJ_ITEMS" = "0" ] && [ "$U_DROPPED" = "0" ] || { echo "usage was rejected"; fail=1; }
[ "$U_PENDING" = "0" ] || { echo "usage days still pending"; fail=1; }
[ "$U_DAYS" -ge 1 ] || { echo "no screen_time_days row for the device"; fail=1; }
[ "$U_MIN" -ge 1 ] || { echo "the stored day has no minutes"; fail=1; }
[ "$U_APPS" -ge 1 ] || { echo "the app minutes were not stored (detail tier)"; fail=1; }
[ "$U_CATS" -ge 1 ] || { echo "no category minutes stored"; fail=1; }
[ "$U_400" -eq 0 ] || { echo "$U_400 usage upload(s) answered 4xx"; fail=1; }

# Ask → answer → +15 min (OK-125).
[ "$(j "$ASK" message)" = "Asked. Your parent will see it now." ] || { echo "the ask did not say it was sent"; fail=1; }
[ "$(j "$AGAIN" code)" = "request_open" ] || { echo "a second ask was not refused as already open: $AGAIN"; fail=1; }
[ "$SEEN" = "open/15/Finishing my build" ] || { echo "the parent did not see the open request as asked ($SEEN)"; fail=1; }
[ "$(j "$ANSWERED" requests.latest.status)" = "approved" ] || { echo "the agent never showed the answer"; fail=1; }
[ "$(j "$ANSWERED" requests.message)" = "Your parent said yes: +15 min" ] || { echo "the agent did not say yes: $(j "$ANSWERED" requests.message)"; fail=1; }
echo "$STATUS_TXT" | grep -q "+15 min from Ana" || { echo "rd-agent status does not show +15 min from Ana"; fail=1; }
[ "$(j "$ANSWERED" budget.bonus_minutes)" = "$((BONUS0 + 15))" ] || { echo "the signed bonus did not reach the agent"; fail=1; }
[ -n "$BUDGET0" ] && [ "$BUDGET1" = "$((BUDGET0 + 15))" ] || { echo "the effective budget did not grow by 15 ($BUDGET0 -> $BUDGET1)"; fail=1; }
[ "$DB_BONUS" -eq 15 ] || { echo "daily_bonuses holds $DB_BONUS, not 15"; fail=1; }
[ "$REQ_STATUS" = "approved" ] || { echo "the request is $REQ_STATUS"; fail=1; }
[ "$ANSWER_MS" -le 10000 ] || { echo "the answer took ${ANSWER_MS} ms to reach the agent (> 10 s)"; fail=1; }

[ "$DEV_KEY" -eq 1 ] || { echo "expected the device key and the fingerprint HMAC on the device row"; fail=1; }
[ "$REV1" -gt "$REV0" ] || { echo "the rules change never reached the agent"; fail=1; }
[ "$APPLY_MS" -le 5000 ] || { echo "the rules change took ${APPLY_MS} ms (> 5 s)"; fail=1; }
[ "$GUARD_V" = "ok" ] || { echo "removal guard state missing or incomplete ($GUARD_V)"; fail=1; }
[ "$(j "$STATUS" stale)" = "false" ] || { echo "the agent is stale"; fail=1; }
REV2="$(j "$FINAL" applied_policy_revision)" # the answer bumped the revision again (OK-123)
[ "$REV2" -gt "$REV1" ] || { echo "the answer did not bring a new revision ($REV1 -> $REV2)"; fail=1; }
[ "$DEV_REV" = "$REV2" ] || { echo "the heartbeat did not report revision $REV2 (db: $DEV_REV)"; fail=1; }
[ "$DEV_PROT" = "$(j "$STATUS" protection)" ] || { echo "heartbeat protection $DEV_PROT != agent $(j "$STATUS" protection)"; fail=1; }
# CCb-1: the policy is on (REMOVAL_PROTECTION_DEFAULT), but no platform guard holds it on this
# build, so the agent and the server both say unsupported, never on.
[ "$DEV_PROT" = "unsupported" ] && [ "$(j "$STATUS" protection_policy)" = "on" ] || { echo "protection: db=$DEV_PROT policy=$(j "$STATUS" protection_policy) (expected unsupported, policy on)"; fail=1; }
[ "$UNSIGNED" -eq 0 ] || { echo "$UNSIGNED call(s) were refused 401"; fail=1; }
[ "$TRACK" -eq 0 ] || { echo "a family device sent Track events"; fail=1; }
if [ $fail -ne 0 ]; then ffail "checks failed"; fi
echo "E2E Family OK"
echo "E2E OK"
