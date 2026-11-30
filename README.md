# Decision Tripwire

**Decisions that tell you when they stop being true.**

Engineering teams record decisions in Confluence: *"No cache layer in front of checkout."*
*"Checkout stays in the monolith."* Each one rests on assumptions that were true when it was
written: p95 latency was 120 ms, there were two open perf bugs. Then the assumptions drift, nobody
re-reads the decision record, and months later the team pays for a decision whose premise quietly
died.

Decision Tripwire makes you write down **what would change your mind**, as checks a machine can
run. Then it keeps checking.

```
Checkout p95 latency rose from 120 to 248 ms — 48 ms past the agreed limit of < 200 ms.
SHOP-12 relies on this decision.
```

That one sentence appears in the decision page, in a comment on every Jira work item that relies
on the decision, and in the Rovo agent's answer.

Built for **Atlassian Codegeist 2026**, *Apps for Software Teams*.

## How it works

1. **Record a decision** with the *Decision Tripwire* macro on any Confluence page: what was
   decided, why, who owns it, the Jira work that relies on it, and up to five **tripwires**:
   - **Metric** pushed from Datadog, Grafana, CI or `curl`, e.g. `checkout.p95_ms < 200`
   - **Jira count** (JQL), e.g. open `checkout-perf` bugs `≤ 5`, counted hourly
   - **Jira field**, a number on an issue, re-checked when the issue changes
   - **Revisit date**, for when the decision should be looked at regardless
2. **It keeps checking.** While every tripwire holds, the decision is *Holding*. Missing or stale
   data shows *Holding (unverified)*, never a misleading green.
3. **When one breaks**, the decision is *Tripped*. The page shows the assumption, the value at
   decision time, the value now and the trend. Each linked Jira work item gets **one** comment
   mentioning the owner. Retries never post twice.
4. **The owner responds.** They can *Reaffirm* the decision, which is only allowed once every
   assumption holds again, possibly against a new agreed limit. Or they can *Revise and retire*
   it, linking the decision that replaces it. Either way the trip, the evidence and the note stay
   in the history.

## Where it shows up

| Surface | What it does |
|---|---|
| Confluence macro | Setup form; live status card with evidence, assumption table, trend chart, review controls, affected goals, people and work, history. Refreshes while open. |
| Jira issue panel *Decisions this relies on* | Red banner when anything this work relies on has tripped; link or unlink decisions. |
| Jira page *Decision Register* | Every decision you can see, tripped first; connect monitoring (endpoint URL + secret). |
| Rovo agent *Decision Keeper* | "Which decisions tripped?", "Is the no-cache decision still valid?", "What does SHOP-12 rely on?", "Draft a review brief". |
| MCP server | The same read-only tools for Claude Code, Cursor, Rovo Dev and others, so a coding agent can check a decision before writing code that depends on it. |
| Metric web trigger | `POST {"metric":"checkout.p95_ms","value":248,"id":"evt-1"}` with `Authorization: Bearer <secret>`. |

**Teamwork Graph**: when you open a decision, the app reads, as you, the goals that the
dependent work rolls up to (`jiraWorkItemGoals`) and the people who shaped the decision record
(`confluencePageContributors`). It labels the source, and falls back to Jira issue links if the
graph can't be read.

## Install (judges and reviewers)

1. Open the **[installation link](https://developer.atlassian.com/console/install/32b47ff5-ab03-4158-bfe0-689cf90aaa0b?signature=AYABeGpE5yiJkPzImSmIml%2FDst0AAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBs5Iihsn2fbFvmO6fVkxwewAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDJR8QqJZbxJDxTX%2BNwIBEIA7zBuQXRKOgnfWig%2FcDocWvDExrf0ldjLRVjW1KwH%2F1qaKq6NbxxSyGO8aT7lWKy2gDmYqHwyhfpKniDEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgHpNhmx2IFHNeqL1Wh5UINmAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMzNTdl4%2BB%2BtW56Q9yAgEQgDvNldf9VpmiGl4pA3AbzvhemBnF5U%2FfsBkrN53NdJALj4HESQ3OR%2BTQfvqIyxXpRBzvLWd8KU6sa94MvgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAY6SKAH5D5MiLyHBjLiLe3kAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAxFh9nWTDOd5mVfAQwCARCAOztHVH5mDW0cyX%2FI6ZijwZQRHl1tOdd40X6raVSD8gF3ylLPaZW7F9PVUYC6phJ%2F8Uoy6kkjoGoQrDaGAgAAAAAMAAAQAAAAAAAAAAAAAAAAAEwpvVGE%2BfSEDQmz0cjVwVz%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADKzt17Y4fvVwKdf%2FhmfEOAXqYpTxg%2FNcKZou2WKLV2xGY3KrSVqN2LfkJNmmFVzVWmIDK13Q925Gx9B1ni26qjQ0IY%3D&product=confluence&product=jira)** and install into **Confluence** (the
   required app). Then connect **Jira** from the same flow. Both share one installation and one
   data store.
2. In Confluence, create a page, type `/Decision Tripwire`, publish, then click
   **Fill with example** → **Save decision**. Optionally add a Jira key under
   *Work that relies on this decision*.
3. In Jira, open **Apps → Decision Register → Connect monitoring** and click **Generate secret**.
   Copy the URL and the secret.
4. Run the walkthrough:
   ```bash
   export TRIPWIRE_URL='…'  TRIPWIRE_SECRET='…'
   ./demo/walkthrough.sh
   ```
   Within about 10 seconds the open decision page flips to **Tripped**. The linked work item has
   exactly one comment.
5. Ask Rovo: *"Which decisions have tripped?"*, then *"Draft a review brief for the no-cache
   decision."*
6. MCP (optional): a site admin enables external MCP clients for Forge apps in Atlassian
   Administration. Then point an MCP client at
   `https://mcp.atlassian.com/forge/32b47ff5-ab03-4158-bfe0-689cf90aaa0b`.

## Security and permissions

- **Every read is filtered by Confluence page access.** The register, issue panel, link picker,
  Rovo and MCP only return decisions whose record the viewer can open.
- **Writes are authorised on the server.** Creating a decision needs edit access to the page.
  Review, reaffirm and revise need the owner or a page editor. Linking needs edit access to the
  Jira issue. Rotating the metric secret needs Jira admin.
- **The web trigger is public by design**, so the bearer secret is checked in constant time
  before anything else. The secret lives in Forge secret storage and is shown once. The body is
  capped at 4 KB and validated. Metric keys no decision watches are rejected and never stored.
- **Jira comments are minimal**: the decision title, the evidence sentence and a link. No
  rationale, since the issue's audience may differ from the page's audience.
- **Scheduled JQL runs as the app**, so caller-relative JQL (`currentUser()`, `watcher =`, …) is
  rejected at setup. JQL is also run once as the author when saving, to catch typos.
- **Rovo and MCP tools are read-only.** Asking "why did this trip?" never re-evaluates anything
  or notifies anyone.

## Privacy

The app stores only Atlassian account ids as personal data and erases them daily when accounts
close. See [PRIVACY.md](PRIVACY.md).

## Architecture

```
src/core/        pure TypeScript domain: evaluation, trip lifecycle, transitions,
                 evidence sentences, validation, payload parsing, ADF, view models
src/services/    engine: observe → evaluate under a per-decision lock → save → notify once
src/adapters/    Forge KVS store (+ reverse indexes, TTL lock), Jira, Confluence, Teamwork Graph
src/handlers/    UI resolvers, web/scheduled/event triggers, Rovo actions
src/frontend/    UI Kit: macro, issue panel, register
```

`src/core` has no Forge imports and carries most of the tests.

```bash
npm install
npm test           # 74 unit tests: core rules + engine with in-memory fakes
npm run typecheck
forge lint && forge deploy && forge install
```

## Design notes

The spec and the decisions taken while designing it with a second AI reviewer are in
[`docs/superpowers/specs`](docs/superpowers/specs/2026-11-30-decision-tripwire-design.md).
Highlights:
- The baseline is immutable, and every trip stores an evidence snapshot.
- A trip stays open through recovery until the owner acts: a brief dip back to green doesn't
  silently erase an incident.
- Producer event ids make webhook retries idempotent, and `sustain` lets noisy metrics require
  N consecutive breaches.
- Comments carry a trip marker, so a crash between "Jira accepted the comment" and "we saved
  that" never causes a duplicate.

## License

MIT
