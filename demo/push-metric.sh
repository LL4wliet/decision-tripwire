#!/usr/bin/env bash
# Pushes one metric value to Decision Tripwire.
#
#   export TRIPWIRE_URL='<web trigger URL from Decision Register > Connect monitoring>'
#   export TRIPWIRE_SECRET='<secret from the same tab>'
#   ./demo/push-metric.sh checkout.p95_ms 248 [event-id]
#
# Sending the same event id twice is safe: the second push is counted as a duplicate.
set -euo pipefail

: "${TRIPWIRE_URL:?set TRIPWIRE_URL}"
: "${TRIPWIRE_SECRET:?set TRIPWIRE_SECRET}"
metric="${1:?metric key, e.g. checkout.p95_ms}"
value="${2:?numeric value}"
id="${3:-demo-$(date +%s)}"

curl -sS -X POST "$TRIPWIRE_URL" \
  -H "Authorization: Bearer $TRIPWIRE_SECRET" \
  -H 'Content-Type: application/json' \
  -d "{\"metric\":\"$metric\",\"value\":$value,\"id\":\"$id\"}" \
  -w '\nHTTP %{http_code}\n'
