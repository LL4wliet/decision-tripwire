// "Who and what is affected" for a decision, read as the viewer.
//
// Primary source: Teamwork Graph curated queries (Preview API):
//   - jiraWorkItemGoals(id: <issue ARI>)          goals the dependent work rolls up to
//   - confluencePageContributors(id: <page ARI>)  people who shaped the decision record
// Fallback: Jira issue links of the dependent work, so the panel is never silently empty.
//
// Teamwork Graph quirks handled here (Preview behaviour, Nov 2026):
//   - errors can arrive with HTTP 200 inside `errors`, and "empty + errors" means "could not
//     read", never "nothing there";
//   - operation names must look like `<company>_<operation>`;
//   - requestTeamworkGraph exists on asUser() only, so results are permission-filtered.
import api, { route } from '@forge/api';
import { Decision } from '../core/types';

export interface RelatedWork {
  source: 'Teamwork Graph' | 'Jira links';
  goals: Array<{ name: string; url?: string; viaIssue: string }>;
  people: Array<{ accountId: string; name: string }>;
  relatedIssues: Array<{ key: string; summary: string; relation: string; viaIssue: string }>;
  warnings: string[];
}

const USER = '... on AtlassianUser { accountId name }';

async function twg(op: string, query: string, variables: Record<string, unknown>): Promise<any> {
  const operationName = `tripwire_${op}`;
  const res = await api.asUser().requestTeamworkGraph(`query ${operationName}${query}`, variables, operationName);
  const json: any = await res.json().catch(() => null);
  const errors = Array.isArray(json?.errors) ? json.errors : [];
  if (!res.ok || errors.length || !json?.data) {
    const msg = errors[0]?.message ?? `HTTP ${res.status}`;
    throw new Error(String(msg).slice(0, 200));
  }
  return json.data;
}

/** One request that runs `field(id: …)` for every id, aliased o0, o1, … */
async function perObject(op: string, field: string, ids: string[], fragment: string): Promise<any[][]> {
  if (ids.length === 0) return [];
  const decl = ids.map((_, i) => `$i${i}: ID!`).join(', ');
  const body = ids
    .map((_, i) => `o${i}: ${field}(id: $i${i}, first: 25) { edges { node { __typename ${fragment} } } }`)
    .join(' ');
  const data = await twg(op, `(${decl}) { ${body} }`, Object.fromEntries(ids.map((id, i) => [`i${i}`, id])));
  return ids.map((_, i) => (data[`o${i}`]?.edges ?? []).map((e: any) => e.node).filter(Boolean));
}

async function issueIds(keys: string[]): Promise<Array<{ key: string; id: string; links: any[] }>> {
  if (keys.length === 0) return [];
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql: `key in (${keys.map((k) => `"${k}"`).join(',')})`,
      fields: ['issuelinks', 'parent'],
      maxResults: 50,
    }),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  return (data.issues ?? []).map((i: any) => ({
    key: i.key,
    id: String(i.id),
    links: [
      ...(i.fields?.issuelinks ?? []),
      ...(i.fields?.parent ? [{ type: { outward: 'is a child of' }, outwardIssue: i.fields.parent }] : []),
    ],
  }));
}

function jiraLinks(issues: Array<{ key: string; links: any[] }>): RelatedWork['relatedIssues'] {
  const out: RelatedWork['relatedIssues'] = [];
  for (const issue of issues) {
    for (const l of issue.links) {
      const other = l.outwardIssue ?? l.inwardIssue;
      if (!other?.key) continue;
      out.push({
        key: other.key,
        summary: other.fields?.summary ?? '',
        relation: (l.outwardIssue ? l.type?.outward : l.type?.inward) ?? 'relates to',
        viaIssue: issue.key,
      });
    }
  }
  return out.slice(0, 25);
}

async function childIssues(keys: string[]): Promise<RelatedWork['relatedIssues']> {
  if (keys.length === 0) return [];
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql: `parent in (${keys.map((k) => `"${k}"`).join(',')})`, fields: ['summary', 'parent'], maxResults: 25 }),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  return (data.issues ?? []).map((i: any) => ({
    key: i.key,
    summary: i.fields?.summary ?? '',
    relation: 'is the parent of',
    viaIssue: i.fields?.parent?.key ?? '',
  }));
}

export async function relatedWork(d: Decision, cloudId?: string): Promise<RelatedWork> {
  const issues = await issueIds(d.issueKeys);
  // Keys come from our own validated store (ISSUE_KEY_RE), and only the visible ones are reused.
  const relatedIssues = [...jiraLinks(issues), ...(await childIssues(issues.map((i) => i.key)))].slice(0, 25);
  const warnings: string[] = [];

  if (!cloudId) {
    return { source: 'Jira links', goals: [], people: [], relatedIssues, warnings: ['Site id unavailable.'] };
  }

  const goals: RelatedWork['goals'] = [];
  const people: RelatedWork['people'] = [];
  let graphWorked = false;

  try {
    const perIssue = await perObject(
      'decisionGoals',
      'jiraWorkItemGoals',
      issues.map((i) => `ari:cloud:jira:${cloudId}:issue/${i.id}`),
      '... on AtlassianGoal { name url }',
    );
    perIssue.forEach((nodes, i) => {
      for (const g of nodes) {
        if (g?.name && !goals.some((x) => x.name === g.name)) {
          goals.push({ name: g.name, url: g.url ?? undefined, viaIssue: issues[i].key });
        }
      }
    });
    graphWorked = true;
  } catch (e) {
    warnings.push(`Goals could not be read from Teamwork Graph: ${e instanceof Error ? e.message : e}`);
  }

  try {
    const [contributors] = await perObject(
      'decisionPeople',
      'confluencePageContributors',
      [`ari:cloud:confluence:${cloudId}:page/${d.page.contentId}`],
      USER,
    );
    for (const u of contributors ?? []) {
      if (u?.accountId && !people.some((p) => p.accountId === u.accountId)) {
        people.push({ accountId: u.accountId, name: u.name ?? u.accountId });
      }
    }
    graphWorked = true;
  } catch (e) {
    warnings.push(`Page contributors could not be read from Teamwork Graph: ${e instanceof Error ? e.message : e}`);
  }

  return { source: graphWorked ? 'Teamwork Graph' : 'Jira links', goals, people, relatedIssues, warnings };
}
