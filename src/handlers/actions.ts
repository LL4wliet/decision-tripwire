// Rovo actions (also exposed as MCP tools). All read-only: asking an agent "why did this trip?"
// never re-evaluates or notifies anyone. Results are filtered to decisions whose record the
// asking user can view in Confluence.
import { visibleToUser } from '../adapters/confluence';
import { issueSummariesAsUser } from '../adapters/jira';
import { relatedWork } from '../adapters/graph';
import { Decision } from '../core/types';
import { ISSUE_KEY_RE } from '../core/validate';
import { toAgentSummary } from '../core/view';
import { clock, store } from './deps';

interface ActionPayload {
  context?: { cloudId?: string; jira?: { issueKey?: string }; confluence?: { contentId?: string } };
  [input: string]: unknown;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

async function visible(decisions: Decision[]): Promise<Decision[]> {
  return visibleToUser(decisions, (d) => d.page.contentId);
}

/** Linked issue keys the asking user can see in Jira, so agents never reveal hidden work. */
async function visibleKeys(decisions: Decision[]): Promise<string[]> {
  const keys = [...new Set(decisions.flatMap((d) => d.issueKeys))];
  const seen: string[] = [];
  for (let i = 0; i < keys.length; i += 50) {
    seen.push(...(await issueSummariesAsUser(keys.slice(i, i + 50))).map((x) => x.key));
  }
  return seen;
}

const STATUS_FILTER: Record<string, Decision['status'][]> = {
  tripped: ['TRIPPED', 'IN_REVIEW'],
  holding: ['HOLDING'],
  retired: ['RETIRED'],
  all: ['HOLDING', 'TRIPPED', 'IN_REVIEW', 'RETIRED'],
};

export async function listDecisionsAction(payload: ActionPayload) {
  const filter = STATUS_FILTER[str(payload.status).toLowerCase()] ?? STATUS_FILTER.all;
  const now = clock.now();
  const decisions = (await visible(await store.all())).filter((d) => filter.includes(d.status));
  const keys = await visibleKeys(decisions.slice(0, 25));
  return {
    count: decisions.length,
    decisions: decisions.slice(0, 25).map((d) => {
      const s = toAgentSummary(d, now, keys);
      return { id: s.id, title: s.title, status: s.status, evidence: s.evidence, reliedOnBy: s.reliedOnBy, decisionRecord: s.decisionRecord };
    }),
  };
}

function score(d: Decision, q: string): number {
  const hay = `${d.title} ${d.statement}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 2)
    .reduce((n, w) => n + (hay.includes(w) ? 1 : 0), 0);
}

export async function getDecisionAction(payload: ActionPayload) {
  const q = str(payload.decision);
  if (!q) return { error: 'Say which decision: its id or a few words from its title.' };
  const all = await visible(await store.all());
  const exact = all.find((d) => d.id === q);
  const ranked = exact ? [exact] : all.map((d) => ({ d, s: score(d, q) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).map((x) => x.d);
  if (ranked.length === 0) return { error: `No decision you can see matches "${q}".` };
  const d = ranked[0];
  const affected = await relatedWork(d, payload.context?.cloudId).catch(() => undefined);
  const keys = await visibleKeys([d]);
  return {
    ...toAgentSummary(d, clock.now(), keys),
    history: d.history
      .filter((e) => !e.issueKey || keys.includes(e.issueKey))
      .slice(0, 10)
      .map((e) => ({ what: e.type, when: e.at, note: e.note, issue: e.issueKey })),
    affected: affected && {
      source: affected.source,
      goalsAtRisk: affected.goals.map((g) => g.name),
      peopleToInvolve: affected.people.map((p) => p.name),
      relatedWork: affected.relatedIssues.map((i) => `${i.viaIssue} ${i.relation} ${i.key} ${i.summary}`.trim()),
    },
    otherMatches: ranked.slice(1, 4).map((x) => ({ id: x.id, title: x.title })),
  };
}

export async function decisionsForIssueAction(payload: ActionPayload) {
  const issueKey = (str(payload.issueKey) || payload.context?.jira?.issueKey || '').toUpperCase();
  if (!ISSUE_KEY_RE.test(issueKey)) return { error: 'Give a Jira work item key such as SHOP-12.' };
  const ids = await store.idsForIssue(issueKey);
  const decisions = (await Promise.all(ids.map((id) => store.get(id)))).filter((d): d is Decision => Boolean(d));
  const now = clock.now();
  const shown = await visible(decisions);
  const keys = await visibleKeys(shown);
  return {
    issueKey,
    reliesOn: shown.map((d) => toAgentSummary(d, now, keys)),
  };
}
