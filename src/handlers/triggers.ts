// Non-UI entry points: metric web trigger, hourly schedule, Jira issue-updated event.
import { privacy, WebTriggerRequest, WebTriggerResponse } from '@forge/api';
import { eraseAccount, mentionsAccount, storedAccounts } from '../core/privacy';
import { bearerMatches, headerValue, parseMetricPayload } from '../core/metricPayload';
import { getMetricSecret } from '../adapters/store';
import { clock, engine, store } from './deps';

function json(statusCode: number, body: unknown): WebTriggerResponse {
  return {
    statusCode,
    headers: { 'Content-Type': ['application/json'] },
    body: JSON.stringify(body),
  } as WebTriggerResponse;
}

/**
 * POST {"metric":"checkout.p95_ms","value":248,"id":"evt-123"}
 * Authorization: Bearer <secret shown on the Decision Register page>
 */
export async function metricWebtrigger(req: WebTriggerRequest): Promise<WebTriggerResponse> {
  // The URL is public: authenticate before doing anything else.
  const secret = await getMetricSecret();
  if (!secret) return json(503, { error: 'Metric endpoint is not set up yet. Generate a secret on the Decision Register page.' });
  if (!bearerMatches(headerValue(req.headers, 'authorization'), secret)) {
    return json(401, { error: 'Missing or wrong bearer token.' });
  }
  if (req.method !== 'POST') return json(405, { error: 'Use POST.' });

  const parsed = parseMetricPayload(req.body, clock.now());
  if (!parsed.ok) return json(parsed.status, { error: parsed.error });

  const r = await engine.ingestMetric(parsed.sample);
  if (!r.known) {
    return json(404, { error: `No decision watches metric "${parsed.sample.metric}". Nothing was stored.` });
  }
  if (r.failed > 0) {
    return json(503, { error: 'Some decisions could not be updated. Retry with the same id.', failed: r.failed });
  }
  return json(202, {
    accepted: true,
    metric: parsed.sample.metric,
    decisions: r.decisions,
    duplicates: r.duplicates,
    tripped: r.tripped,
  });
}

export async function scheduledCheck(): Promise<void> {
  const r = await engine.runScheduled();
  console.log('[decision-tripwire] scheduled check', r);
}

interface IssueUpdatedEvent {
  issue?: { key?: string };
  changelog?: { items?: Array<{ fieldId?: string; field?: string }> };
}

export async function issueUpdated(event: IssueUpdatedEvent): Promise<void> {
  const key = event.issue?.key;
  if (!key) return;
  const changed = event.changelog?.items?.map((i) => i.fieldId ?? i.field ?? '').filter(Boolean);
  await engine.onIssueUpdated(key, changed && changed.length ? changed : undefined);
}

/**
 * Daily personal data report: asks Atlassian which stored account ids were closed and erases
 * them from every decision. Batches of 90, the API's limit.
 */
export async function personalDataReport(): Promise<void> {
  const decisions = await store.all();
  const accounts = storedAccounts(decisions);
  const closed: string[] = [];
  for (let i = 0; i < accounts.length; i += 90) {
    const updates = await privacy.reportPersonalData(accounts.slice(i, i + 90));
    closed.push(...(updates ?? []).filter((u) => u.status === 'closed').map((u) => u.accountId));
  }
  for (const accountId of closed) {
    for (const d of decisions.filter((x) => mentionsAccount(x, accountId))) {
      await store.withLock(d.id, async () => {
        const prev = await store.get(d.id);
        if (prev && mentionsAccount(prev, accountId)) await store.put(eraseAccount(prev, accountId), prev);
      });
    }
  }
  console.log('[decision-tripwire] personal data report', { accounts: accounts.length, closed: closed.length });
}
