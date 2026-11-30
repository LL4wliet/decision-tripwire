# Decision Tripwire: demo video script

## Scene 1 (00:00:00 – 00:00:09)
**On screen:** title card

**Narration:** This is Decision Tripwire, an Atlassian Forge app for Confluence and Jira. It makes your decisions tell you when they stop being true.

## Scene 2 (00:00:09 – 00:00:31)
**On screen:** problem card

**Narration:** Engineering teams record decisions, like: no cache layer in front of checkout. Every decision rests on assumptions that were true at the time. Latency was 120 milliseconds. There were two performance bugs. Then the assumptions drift, nobody re-reads the decision record, and months later the team pays for a decision whose premise quietly died.

## Scene 3 (00:00:31 – 00:00:38)
**On screen:** Confluence: insert the macro on any decision record

**Narration:** You start in Confluence. On any decision record, type slash Decision Tripwire.

## Scene 4 (00:00:38 – 00:00:44)
**On screen:** Record the decision, the reasoning, the owner and the work that relies on it

**Narration:** Record what was decided, why, who owns it, and which Jira work relies on it.

## Scene 5 (00:00:44 – 00:00:57)
**On screen:** Tripwires: what would change your mind, as checks a machine can run

**Narration:** Then the important part: what would change your mind. Each tripwire is a check a machine can run. A metric pushed from monitoring, a count of Jira issues, a Jira field, or a revisit date.

## Scene 6 (00:00:57 – 00:01:07)
**On screen:** While every assumption holds, the decision is Holding

**Narration:** While every assumption holds, the decision shows Holding. Missing or stale data shows Holding, unverified. Never a misleading green.

## Scene 7 (00:01:07 – 00:01:26)
**On screen:** terminal card

**Narration:** Monitoring tools push numbers to a secured web trigger. A retried webhook is recognised as a duplicate. Then checkout latency regresses to 248 milliseconds, and the decision trips. A second bad reading notifies nobody twice, and unknown metrics are rejected.

## Scene 8 (00:01:26 – 00:01:40)
**On screen:** The decision record turns red, with one sentence of evidence

**Narration:** The decision record turns red, with one sentence of evidence. Latency rose from 120 to 248 milliseconds, 48 past the agreed limit. And KAN-1 relies on this decision.

## Scene 9 (00:01:40 – 00:01:48)
**On screen:** Value at decision time, value now, and the trend against the agreed limit

**Narration:** The table shows each assumption's value at decision time, its value now, and the trend against the agreed limit.

## Scene 10 (00:01:48 – 00:01:54)
**On screen:** Jira: the dependent work item shows the same warning

**Narration:** In Jira, the work that relies on the decision shows the same warning, in the Decisions panel.

## Scene 11 (00:01:54 – 00:02:03)
**On screen:** Exactly one comment per trip, mentioning the owner

**Narration:** And the app posts exactly one comment, mentioning the owner. Each comment carries a trip marker, so retries never post twice.

## Scene 12 (00:02:03 – 00:02:10)
**On screen:** Decision Register: every decision you can see, tripped first

**Narration:** The Decision Register in Jira lists every decision you are allowed to see, tripped ones first.

## Scene 13 (00:02:10 – 00:02:20)
**On screen:** Connect Datadog, Grafana or CI with a webhook URL and a rotating secret

**Narration:** Admins connect monitoring here, with a webhook address and a rotating secret. Datadog, Grafana, or a CI pipeline can call it.

## Scene 14 (00:02:20 – 00:02:27)
**On screen:** Who and what relies on it, people from the Teamwork Graph, and the full history

**Narration:** The owner sees who and what relies on the decision, the people who shaped it from the Teamwork Graph, and the full history.

## Scene 15 (00:02:27 – 00:02:39)
**On screen:** Reaffirm only when every assumption holds again, with a required note

**Narration:** To close the trip, the owner reaffirms or revises. Reaffirm is only allowed once every assumption holds again, optionally against a new agreed limit, and a note is required.

## Scene 16 (00:02:39 – 00:02:45)
**On screen:** Green again, for a real reason, with the reason in the history

**Narration:** The decision is green again, for a real reason, and the reason is kept in its history.

## Scene 17 (00:02:45 – 00:03:03)
**On screen:** ai card

**Narration:** For AI, a Rovo agent called Decision Keeper and an MCP server expose read-only tools. Which decisions have tripped? Is this decision still valid? What does this work item rely on? So a coding agent can check a decision before writing code that depends on it.

## Scene 18 (00:03:03 – 00:03:15)
**On screen:** trust card

**Narration:** Every read is filtered by Confluence page permissions, and every write is authorised on the server. Closed accounts are erased daily, and 74 automated tests cover the core rules.

## Scene 19 (00:03:15 – 00:03:22)
**On screen:** end card

**Narration:** Decision Tripwire. Write down what would change your mind, and let the app keep watch.

_Total length: 202 seconds._
