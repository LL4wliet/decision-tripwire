#!/usr/bin/env bash
# Judge walkthrough: healthy value, retried push (deduplicated), breach (trips once),
# a second breach (no second notification).
#
# Prerequisite: a decision recorded with the macro's "Fill with example" button, which watches
# metric "checkout.p95_ms" (holds while < 200 ms), linked to at least one Jira work item.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
run="run-$(date +%s)"

step() { printf '\n== %s\n' "$1"; }

step "1. Healthy reading: 120 ms (sets the baseline)"
"$here/push-metric.sh" checkout.p95_ms 120 "$run-1"

step "2. The monitoring tool retries the same event: counted once"
"$here/push-metric.sh" checkout.p95_ms 120 "$run-1"

step "3. Latency regresses to 248 ms: the decision trips and linked work is told"
"$here/push-metric.sh" checkout.p95_ms 248 "$run-2"

step "4. Still bad at 260 ms: no second notification while the trip is open"
"$here/push-metric.sh" checkout.p95_ms 260 "$run-3"

step "5. Unknown metric keys are rejected, never stored"
"$here/push-metric.sh" nobody.watches.this 1 "$run-4" || true

printf '\nOpen the decision page: it is Tripped, with the evidence sentence.\n'
printf 'Open the linked Jira work item: exactly one Decision Tripwire comment.\n'
