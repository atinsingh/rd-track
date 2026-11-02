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
#      with 0 rejected days, items or 400s.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
export DATABASE_URL="${E2E_DATABASE_URL:-postgres://rd:rd@localhost:5432/openkin_e2e}"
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

setsid npx tsx src/main.ts > "$DATA_DIR/api.log" 2>&1 &
API_PID=$!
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
  --duration "${E2E_FAMILY_DURATION:-45}" > "$DATA_DIR/family-run.log" 2>&1 &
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
wait $RUN_PID || ffail "rd-agent run (family) exited non-zero"
"$AGENT" status --data-dir "$FDIR" || true
FINAL="$(fstatus)" # written after the last usage upload (on the way out)

DEV_KEY=$(q "SELECT count(*) FROM devices WHERE id = '$DEVICE_ID' AND device_public_key IS NOT NULL AND install_fingerprint_hmac IS NOT NULL")
DEV_REV=$(q "SELECT applied_policy_revision FROM devices WHERE id = '$DEVICE_ID'")
DEV_PROT=$(q "SELECT coalesce(protection_state, '') FROM devices WHERE id = '$DEVICE_ID'")
GUARD_V="$(node -e "const g=JSON.parse(require('fs').readFileSync(process.argv[1])); console.log(g.v === 1 && !!g.trusted && !!g.view ? 'ok' : 'bad')" "$FDIR/removal-guard.json" 2>/dev/null || echo missing)"
UNSIGNED=$(tail -n +"$((LOG0 + 1))" "$DATA_DIR/api.log" | grep -c '"statusCode":401' || true)
TRACK=$(q "SELECT count(*) FROM ingest_events WHERE device_id = '$DEVICE_ID'")
echo "family: device=$DEVICE_ID revision $REV0 -> $REV1 in ${APPLY_MS} ms; protection=$(j "$STATUS" protection) stale=$(j "$STATUS" stale) guard=$GUARD_V db_revision=$DEV_REV db_protection=$DEV_PROT key+fingerprint=$DEV_KEY 401s=$UNSIGNED track_events=$TRACK"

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

[ "$DEV_KEY" -eq 1 ] || { echo "expected the device key and the fingerprint HMAC on the device row"; fail=1; }
[ "$REV1" -gt "$REV0" ] || { echo "the rules change never reached the agent"; fail=1; }
[ "$APPLY_MS" -le 5000 ] || { echo "the rules change took ${APPLY_MS} ms (> 5 s)"; fail=1; }
[ "$GUARD_V" = "ok" ] || { echo "removal guard state missing or incomplete ($GUARD_V)"; fail=1; }
[ "$(j "$STATUS" stale)" = "false" ] || { echo "the agent is stale"; fail=1; }
[ "$DEV_REV" = "$REV1" ] || { echo "the heartbeat did not report revision $REV1 (db: $DEV_REV)"; fail=1; }
[ "$DEV_PROT" = "$(j "$STATUS" protection)" ] || { echo "heartbeat protection $DEV_PROT != agent $(j "$STATUS" protection)"; fail=1; }
[ "$UNSIGNED" -eq 0 ] || { echo "$UNSIGNED call(s) were refused 401"; fail=1; }
[ "$TRACK" -eq 0 ] || { echo "a family device sent Track events"; fail=1; }
if [ $fail -ne 0 ]; then ffail "checks failed"; fi
echo "E2E Family OK"
echo "E2E OK"
