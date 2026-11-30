# Decision Tripwire Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Forge app that turns Confluence decision records into live, checkable decisions that trip when their assumptions break and tell the Jira work that depends on them.

**Architecture:** Pure TypeScript domain core (`src/core`) with no Forge imports, unit-tested with Jest. Thin adapters (`src/adapters`) wrap `@forge/api`, `@forge/kvs`, Jira and Confluence REST. Handlers (`src/handlers`) wire resolvers, Rovo actions, web trigger and scheduled trigger. UI Kit frontends for the Confluence macro, Jira issue panel and Jira global page.

**Tech Stack:** Forge (nodejs24.x runtime), TypeScript, UI Kit (`@forge/react` 12), `@forge/resolver`, `@forge/kvs`, `@forge/api`, Jest + ts-jest.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-11-30-decision-tripwire-design.md` — "Co-design review decisions" override earlier text.
- Confluence required, Jira optional (`app.compatibility`).
- Bounds: ≤ 5 tripwires, ≤ 20 linked issues, statement ≤ 2,000 chars, notes ≤ 1,000 chars, history ≤ 50, samples ≤ 20.
- Metric key regex `^[a-z0-9._-]{1,64}$`; web-trigger body ≤ 4 KB.
- JQL count capped at 1,000; caller-relative JQL rejected.
- Staleness: METRIC 24 h, JQL_COUNT 3 h, ISSUE_FIELD 3 h.
- Core never imports `@forge/*`.

## File map

| File | Responsibility |
|---|---|
| `src/core/types.ts` | Domain types |
| `src/core/compare.ts` | `holds(op, value, threshold)`, op symbols |
| `src/core/evaluate.ts` | `applyObservation`, `decisionStatus`, `freshness` |
| `src/core/transitions.ts` | `startReview`, `reaffirm`, `revise` with guards |
| `src/core/evidence.ts` | evidence sentence, condition sentences |
| `src/core/validate.ts` | draft validation (bounds, JQL guard, metric key) |
| `src/core/metricPayload.ts` | web-trigger body parsing |
| `src/core/adf.ts` | Jira comment ADF |
| `src/adapters/store.ts` | KVS repository + indexes + lock + dedupe keys |
| `src/adapters/jira.ts` | JQL count, field read, comment, issue lookup |
| `src/adapters/confluence.ts` | page view check, page url |
| `src/adapters/graph.ts` | Teamwork Graph related work + Jira fallback |
| `src/services/engine.ts` | evaluate decision(s), open trips, notify |
| `src/handlers/*.ts` | resolvers, actions, webtrigger, scheduled, events |
| `src/frontend/*.tsx` | macro, issue panel, register, shared components |

## Tasks

### Task 1: Project setup
Copy scaffold, convert to TypeScript, Jest config, manifest with compatibility. Verify `npx jest` (no tests) and `npx tsc --noEmit` pass. Commit.

### Task 2: Core compare + evaluate (TDD)
Tests: each operator; breach increments streak; streak reaches sustain → BREACHED; UNKNOWN on error never trips and keeps streak; recovery resets streak but tripwire returns HOLDING; DATE trips at instant; freshness awaiting/stale/fresh; duplicate sample id ignored; samples capped at 20.

### Task 3: Core transitions + evidence + validate + payload + ADF (TDD)
Tests: trip opens once per breach episode with immutable snapshot; open trip persists through recovery; startReview only from TRIPPED by owner/editor; reaffirm rejected when any latest observation fails (lists failing labels); reaffirm with new threshold; revise → RETIRED terminal; evidence sentence text exact; validation of bounds/JQL/metric key; payload parsing; ADF includes trip id marker.

### Task 4: Adapters + engine
Store with indexes (metric, issue, macro), lock, notified record. Jira search count pagination. Engine: `evaluateDecision(id, sources)`, `ingestMetric(key, sample)`, `runScheduled()`, notify once per (tripId, issueKey). Engine tested with in-memory fakes.

### Task 5: Handlers + manifest + Confluence macro UI
Resolvers: getMacroDecision, createDecision, checkNow, startReview, reaffirm, revise, linkIssue, unlinkIssue, listDecisions, getIssueDecisions, getMetricEndpoint, rotateSecret. Macro UI (setup form + status card + review controls + poll). `forge lint`, `forge deploy -e development`.

### Task 6: Jira issue panel + Decision Register global page
### Task 7: Rovo agent + read actions + rovo:mcp
### Task 8: Teamwork Graph related work (viewer context) with fallback
### Task 9: Demo scripts (`demo/seed`, `demo/push-metric`), README, Codex review pass, final deploy
