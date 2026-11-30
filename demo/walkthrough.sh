#!/usr/bin/env bash
# Judge walkthrough: healthy value, retried push (deduplicated), breach (trips once),
# a second breach (no second notification), unknown key rejected. Fails loudly if any
# response is not what the design promises.
#
# Prerequisite: a decision recorded with the macro's "Fill with example" button, which watches
# metric "checkout.p95_ms" (holds while < 200 ms), linked to at least one Jira work item.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
run="run-$(date +%s)"

step() { printf '\n== %s\n' "$1"; }
expect() { # expect <output> <grep pattern> <message>
  if ! grep -q -- "$2" <<<"$1"; then printf 'FAIL: %s\n%s\n' "$3" "$1"; exit 1; fi
  printf 'ok: %s\n' "$3"
}

step "1. Healthy reading: 120 ms (sets the baseline)"
out=$("$here/push-metric.sh" checkout.p95_ms 120 "$run-1"); echo "$out"
expect "$out" 'HTTP 202' 'accepted'

step "2. The monitoring tool retries the same event: counted once"
out=$("$here/push-metric.sh" checkout.p95_ms 120 "$run-1"); echo "$out"
expect "$out" '"duplicates":[1-9]' 'retry recognised as a duplicate'

step "3. Latency regresses to 248 ms: the decision trips and linked work is told"
out=$("$here/push-metric.sh" checkout.p95_ms 248 "$run-2"); echo "$out"
expect "$out" '"tripped":\["' 'decision tripped'

step "4. Still bad at 260 ms: the trip is already open, nobody is notified again"
out=$("$here/push-metric.sh" checkout.p95_ms 260 "$run-3"); echo "$out"
expect "$out" '"tripped":\[\]' 'no second trip'

step "5. Unknown metric keys are rejected, never stored"
out=$("$here/push-metric.sh" nobody.watches.this 1 "$run-4"); echo "$out"
expect "$out" 'HTTP 404' 'unknown key rejected'

printf '\nNow open the decision page (Tripped, with the evidence sentence) and the linked Jira\n'
printf 'work item (exactly one Decision Tripwire comment, mentioning the owner).\n'
