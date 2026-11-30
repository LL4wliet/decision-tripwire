# Decision Tripwire — Design

Date: 2026-11-30
Hackathon: Atlassian Codegeist 2026 (deadline 2026-12-22 12:00 PST)
Category: Apps for Software Teams
Bonus targets: Best Rovo agent, Best app with Atlassian MCP, Best Teamwork Graph integration

## Problem

Engineering teams write decision records (ADRs) in Confluence: "We will not add a cache layer",
"Checkout stays in the monolith", "We pin Postgres 14". Every one of those decisions rests on
assumptions that were true *at the time*: p95 latency was 120 ms, two teams touched checkout,
nobody needed a Postgres 16 feature.

The assumptions drift. Nobody re-reads the ADR. Months later a team pays for a decision whose
premise died quietly: an incident, a rewrite, or a week of arguing about something that was
"already decided".

Persona: a staff engineer / tech lead who owns a handful of architecture decisions and is the
person who gets paged when one of them stops being true.

## Idea

When you record a decision, you also record **what would make you change your mind** — as
machine-checkable tripwires:

- "p95 checkout latency stays **under 200 ms**"            (metric pushed from monitoring)
- "open bugs labelled `checkout-perf` stay **at most 5**"  (Jira search count)
- "fewer than **3** teams have work in the `CHECKOUT` component" (Jira search count)
- "revisit by **2027-03-01**"                              (date)

Decision Tripwire keeps checking. While every tripwire holds, the decision shows **Holding**.
The moment one breaks, the decision flips to **Tripped**, and the app puts the original
assumption, the value at decision time, the value now, who signed it, and the work that
depends on it side by side, then asks the owner to **Reaffirm** or **Revise**.

Demo moment: push `p95 = 248` from a terminal. The ADR page in Confluence flips red, the Jira
epic that relies on it gets a comment mentioning the owner, and the Rovo agent explains exactly
which assumption broke and what work is affected.

## Users and surfaces

1. **Confluence macro "Decision Tripwire"** (block macro, UI Kit) — lives in the ADR page.
   - Empty state: inline setup form (title, decision statement, owner, linked Jira issues,
     tripwires). Saving creates the decision; the macro stores only the decision id in app
     storage keyed by `pageId + macro localId`.
   - View state: status card (Holding / Tripped / In review / Retired), each tripwire with
     baseline value, current value, last checked time, small value history.
   - Actions when tripped: *Start review*, *Reaffirm* (with a required note, optional new
     threshold), *Mark revised* (link to the superseding page; decision becomes Retired).
2. **Jira issue panel "Decisions this work relies on"** — lists linked decisions with status;
   red banner when any is tripped; link/unlink a decision to this issue.
3. **Jira global page "Decision Register"** — table of all decisions, filter by status,
   "Check now", metric endpoint setup (shows the web-trigger URL and lets an admin rotate the
   secret), recent trip events.
4. **Rovo agent "Decision Keeper"** — answers "which decisions are tripped?", "is the
   no-cache decision still valid?", "what does PROJ-12 depend on?", and drafts a review brief
   from the returned evidence.
5. **MCP server (`rovo:mcp`)** exposing the same read actions so coding agents (Claude Code,
   Cursor, Rovo Dev) can check a decision before writing code that depends on it.
6. **Metric web trigger** — `POST {"metric":"checkout.p95_ms","value":248}` with
   `Authorization: Bearer <secret>` from Datadog / Grafana webhooks / CI / curl.

## Domain model

```
Decision {
  id, title, statement, rationale?,
  ownerAccountId, createdBy, createdAt, updatedAt,
  status: HOLDING | TRIPPED | IN_REVIEW | RETIRED,
  page: { contentId, localId, spaceKey?, url? },
  issueKeys: string[],
  tripwires: Tripwire[],
  history: DecisionEvent[]           // capped, newest first
}

Tripwire {
  id, label,                        // human sentence shown everywhere
  source: JQL_COUNT { jql } | METRIC { metricKey } | ISSUE_FIELD { issueKey, fieldId } | DATE { revisitBy },
  holdsWhile: { op: lt|lte|gt|gte|eq|neq, threshold: number },   // not used by DATE
  sustain: number                   // consecutive breaching observations before trip (default 1)
  baseline?: Observation            // first observation after creation / last reaffirm
  last?: Observation
  breachStreak: number
  state: HOLDING | BREACHED | UNKNOWN
  samples: Observation[]            // capped ring buffer (20) for sparkline
}

Observation { value: number | null, at: ISO, error?: string }

DecisionEvent { type: CREATED|TRIPPED|REVIEW_STARTED|REAFFIRMED|REVISED|SOURCE_ERROR, at, by?, tripwireId?, note?, value? }
```

Rules (pure, in `src/core`):
- A tripwire **breaches** when its observation violates `holdsWhile`. It becomes `BREACHED`
  once `breachStreak >= sustain`. DATE breaches when `now >= revisitBy`.
- A failed observation (JQL error, missing field, metric never received) sets tripwire state
  `UNKNOWN` and records the error; it never trips a decision and never resets a streak.
- Decision status: `HOLDING` → `TRIPPED` when any tripwire is `BREACHED`. `TRIPPED` →
  `IN_REVIEW` (owner starts review). `TRIPPED|IN_REVIEW` → `HOLDING` via Reaffirm (resets
  baselines; note required; optional threshold change). Any → `RETIRED` via Revise.
- A decision in `IN_REVIEW` or `RETIRED` is still evaluated (for display) but emits no new
  notifications. A `TRIPPED` decision notifies once per trip, not on every evaluation.

## Evaluation

- **Scheduled trigger (hourly)**: evaluates JQL_COUNT, ISSUE_FIELD and DATE tripwires of all
  non-retired decisions, as the app.
- **Jira issue-updated event**: re-evaluates ISSUE_FIELD tripwires that reference that issue,
  so field-based demos react in seconds.
- **Metric web trigger**: stores the observation and immediately evaluates METRIC tripwires
  referencing that metric key.
- **"Check now"** from any UI or Rovo action: evaluates one decision on demand.

On a new trip the app:
1. Records a `TRIPPED` event with the breaching value.
2. Adds one ADF comment to each linked Jira issue, mentioning the owner, quoting the broken
   assumption, baseline vs now, and linking the ADR page.
3. Shows the tripped state in the macro, issue panel and register.

## Impact (Teamwork Graph)

When a decision is shown tripped, the app lists **work and people affected**: the linked
issues plus related work found through the Teamwork Graph (issues/pages connected to the
linked issues and the ADR page, and their owners). Implemented behind a single
`findAffected(decision)` adapter; if the graph query is unavailable (preview API, scope not
consented) it falls back to Jira issue links and child issues, and the UI says which source
was used.

## Permissions and security

- Web trigger: per-installation random 32-byte secret, stored in Forge secret storage
  (`kvs.setSecret`), compared in constant time; body must be JSON ≤ 4 KB with a metric key
  matching `^[a-z0-9._-]{1,64}$` and a finite number. Unknown metric keys are stored but trip
  nothing. Rotating the secret is limited to Jira admins.
- Rovo / MCP actions run with the invoking user's context. They only return decisions whose
  ADR page the user can view (checked with an `asUser` Confluence request); others are hidden.
- Reaffirm / Revise / Start review only by the owner or a user who can edit the ADR page.
- JQL tripwires are evaluated as the app on schedule; the setup form validates the JQL as the
  creating user first.

## Architecture

```
src/
  core/        pure TypeScript: types, evaluate.ts (observation → tripwire/decision state),
               transitions.ts (review/reaffirm/revise), format.ts (sentences, ADF builders)
  adapters/    jira.ts (search count, field read, comment), confluence.ts (page access, url),
               store.ts (KVS repository), graph.ts (Teamwork Graph + fallback), metrics.ts
  handlers/    resolvers.ts (UI Kit bridge), actions.ts (Rovo/MCP), scheduled.ts,
               events.ts, webtrigger.ts
  frontend/    macro.tsx, issuePanel.tsx, register.tsx, components/
```

Core has no Forge imports and is covered by unit tests (Jest). Adapters are thin and tested
with mocked `@forge/api` / `@forge/kvs`. Handlers compose core + adapters.

## Testing

- Unit: every operator, sustain/streak behaviour, UNKNOWN never trips, DATE, notify-once,
  transitions and their permission guards, web-trigger validation and auth.
- Contract: action handlers return stable JSON shapes.
- Manual demo script in `demo/` (seed decisions + `push-metric.sh`).

## Co-design review decisions (Claude × Codex, 2026-11-30)

These override anything above that conflicts.

1. **Build order.** (a) core loop: seeded ADR macro → metric push → trip → one Jira comment →
   owner response; (b) Jira issue panel + register page; (c) Rovo agent; (d) `rovo:mcp`;
   (e) Teamwork Graph. Each step must be demoable before the next starts.
2. **One installation, two products.** `app.compatibility`: Confluence required, Jira
   optional. Storage is shared through the single installation id.
3. **Macro** is a native UI Kit block macro with a backend resolver, a Refresh button and a
   bounded status poll (every 10 s while open, stop after 5 min) so a terminal push visibly
   changes the open page.
4. **Scheduled checks** use `api.asApp()`. JQL tripwires reject caller-relative functions
   (`currentUser()`, `membersOf(` of the caller, etc.) and are capped at 1,000 issues; the
   count is exact via paginated `/rest/api/3/search/jql` (fields `id` only).
   The "three teams" example is dropped (needs distinct aggregation).
5. **ISSUE_FIELD** ships last, numeric fields only, via `avi:jira:updated:issue`, filtered by
   referenced issue + changed field. The timed demo uses the metric path.
6. **Web trigger.** Secret in `kvs.setSecret`, constant-time bearer check before anything
   else, metric key must be referenced by some decision (unknown keys → 404, not stored),
   payload may carry `id` (producer event id) and `at`; a repeated `id` is ignored.
7. **Bounds.** ≤ 5 tripwires and ≤ 20 linked issues per decision, statement ≤ 2,000 chars,
   notes ≤ 1,000 chars, history ≤ 50 events, samples ≤ 20. Reverse index keys:
   `metric:<key>` → decision ids, `issue:<KEY>` → decision ids, `macro:<pageId>:<localId>` → id.
8. **Visibility.** Every read path (register, issue panel, link picker, Rovo, MCP) filters
   decisions by whether the viewer can view the ADR page (`asUser` Confluence check, cached
   per request). Writes are authorised server-side.
9. **Jira comments are minimal**: title, the one-line evidence sentence, link to the ADR. No
   rationale text.
10. **Freshness.** Each tripwire tracks `lastSuccessAt` separately from state. No observation
    yet → "Awaiting data"; older than its staleness window (METRIC 24 h, JQL 3 h) → "Stale".
    A decision with any awaiting/stale tripwire shows "Holding (unverified)", never plain green.
11. **Evidence is immutable.** `baseline` is set once at creation and never overwritten.
    Each trip stores a `Trip` snapshot `{tripId, openedAt, tripwireId, threshold, op,
    baseline, observed, notified: {issueKey: commentId}}`.
12. **Trips stay open through recovery** until the owner acts. *Reaffirm* is allowed only if
    the latest observation of every tripwire satisfies the (possibly updated) thresholds;
    otherwise the UI explains which one still fails. Reaffirm closes the trip.
13. **Retired is terminal.** DATE tripwires are an instant (`revisitBy` ISO with offset),
    displayed in the viewer's time zone.
14. **Idempotent notifications.** One comment per `(tripId, issueKey)`; the trip id is written
    into the comment and recorded after success; a re-run checks the record first.
    Writes per decision go through a short KVS lock (`lock:<id>`, 30 s TTL semantics via
    timestamp) to stop webhook/schedule/manual races.
15. **Rovo first, read-only.** The Decision Keeper agent gets read-only `GET` actions
    (list decisions, get decision with trip evidence, decisions for an issue). Evaluation and
    state changes stay in the UI so asking "why did this trip?" never re-notifies anyone.
16. **MCP** exposes those same read actions; documented with the hosted endpoint
    `https://mcp.atlassian.com/forge/<appId>` and the admin toggle.
17. **Teamwork Graph** runs as the viewer when a decision is opened, labelled "visible related
    work (source: Teamwork Graph | Jira links)". Graph scopes are added last; if they block
    installation they are moved to a separate build flag.
18. **Evidence sentence** above review controls, identical in macro, Jira comment and Rovo:
    "Checkout p95 rose from 120 to 248 ms — 48 ms past the agreed limit of < 200 ms.
    PROJ-12 relies on this decision."
19. **Demo walkthrough script** seeds data, pushes twice with the same id (shows dedupe),
    then pushes a breach, and verifies exactly one Jira comment exists.

## Out of scope (YAGNI)

Bitbucket signals, multiple metric aggregations, editing tripwires after creation except via
Reaffirm, Marketplace publishing, Forge LLM calls (Rovo does the language work).
