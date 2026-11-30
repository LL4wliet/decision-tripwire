// Jira REST adapter. App-context calls are used by the engine (schedule, web trigger);
// user-context helpers are used by resolvers so Jira enforces the viewer's permissions.
import api, { APIResponse, route } from '@forge/api';
import { adfHasTripMarker } from '../core/adf';
import { LIMITS } from '../core/types';
import { JiraPort } from '../services/ports';

type Requester = ReturnType<typeof api.asApp> | ReturnType<typeof api.asUser>;

async function readJson(res: APIResponse, what: string): Promise<any> {
  if (!res.ok) {
    let detail = '';
    try {
      const body: any = await res.json();
      detail = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].join('; ');
    } catch {
      /* body was not JSON */
    }
    throw new Error(`${what} failed (${res.status})${detail ? `: ${detail}` : ''}`);
  }
  return res.json();
}

export async function countJql(requester: Requester, jql: string): Promise<number> {
  let count = 0;
  let nextPageToken: string | undefined;
  do {
    const res = await requester.requestJira(route`/rest/api/3/search/jql`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ jql, fields: ['id'], maxResults: 100, nextPageToken }),
    });
    const data = await readJson(res, 'Jira search');
    count += (data.issues ?? []).length;
    nextPageToken = data.isLast === false ? data.nextPageToken : undefined;
  } while (nextPageToken && count < LIMITS.jqlCountCap);
  return Math.min(count, LIMITS.jqlCountCap);
}

export class AppJira implements JiraPort {
  private readonly r = api.asApp();

  countJql(jql: string) {
    return countJql(this.r, jql);
  }

  async readNumberField(issueKey: string, fieldId: string): Promise<number | null> {
    const res = await this.r.requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fieldId}`, {
      headers: { Accept: 'application/json' },
    });
    const data = await readJson(res, `Reading ${issueKey}`);
    const v = data.fields?.[fieldId];
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : null;
  }

  async addComment(issueKey: string, adfBody: unknown): Promise<string> {
    const res = await this.r.requestJira(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ body: adfBody }),
    });
    const data = await readJson(res, `Commenting on ${issueKey}`);
    return String(data.id);
  }

  async findTripComment(issueKey: string, tripId: string): Promise<string | undefined> {
    const res = await this.r.requestJira(route`/rest/api/3/issue/${issueKey}/comment?orderBy=-created&maxResults=50`, {
      headers: { Accept: 'application/json' },
    });
    const data = await readJson(res, `Reading comments of ${issueKey}`);
    const hit = (data.comments ?? []).find((c: any) => adfHasTripMarker(c.body, tripId));
    return hit ? String(hit.id) : undefined;
  }
}

export interface IssueSummary {
  key: string;
  summary: string;
  status: string;
  statusCategory: string;
  url?: string;
}

/** Issues the current user can see; invisible or missing keys are dropped. */
export async function issueSummariesAsUser(keys: string[], siteUrl?: string): Promise<IssueSummary[]> {
  if (keys.length === 0) return [];
  const jql = `key in (${keys.map((k) => `"${k}"`).join(',')})`;
  const res = await api.asUser().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jql, fields: ['summary', 'status'], maxResults: 50 }),
  });
  if (!res.ok) return [];
  const data: any = await res.json();
  return (data.issues ?? []).map((i: any) => ({
    key: i.key,
    summary: i.fields?.summary ?? '',
    status: i.fields?.status?.name ?? '',
    statusCategory: i.fields?.status?.statusCategory?.key ?? '',
    url: siteUrl ? `${siteUrl}/browse/${i.key}` : undefined,
  }));
}

/** Whether the current user may edit an issue (needed to link/unlink a decision on it). */
export async function userCanEditIssue(issueKey: string): Promise<boolean> {
  const res = await api
    .asUser()
    .requestJira(route`/rest/api/3/mypermissions?issueKey=${issueKey}&permissions=EDIT_ISSUES`, {
      headers: { Accept: 'application/json' },
    });
  if (!res.ok) return false;
  const data: any = await res.json();
  return Boolean(data.permissions?.EDIT_ISSUES?.havePermission);
}

/** Validates JQL as the current user by running it. Returns the count or throws. */
export function countJqlAsUser(jql: string): Promise<number> {
  return countJql(api.asUser(), jql);
}
