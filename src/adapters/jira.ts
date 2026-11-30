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
    if (count > LIMITS.jqlCountCap || (nextPageToken && count >= LIMITS.jqlCountCap)) {
      throw new Error(`More than ${LIMITS.jqlCountCap} issues match; narrow the JQL so the count is exact.`);
    }
  } while (nextPageToken);
  return count;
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

  async findTripComment(issueKey: string, tripId: string, since?: string): Promise<string | undefined> {
    const sinceMs = since ? Date.parse(since) - 60_000 : 0;
    for (let startAt = 0; startAt < 1000; startAt += 100) {
      const res = await this.r.requestJira(
        route`/rest/api/3/issue/${issueKey}/comment?orderBy=-created&maxResults=100&startAt=${String(startAt)}`,
        { headers: { Accept: 'application/json' } },
      );
      const data = await readJson(res, `Reading comments of ${issueKey}`);
      const comments: any[] = data.comments ?? [];
      const hit = comments.find((c) => adfHasTripMarker(c.body, tripId));
      if (hit) return String(hit.id);
      const oldest = comments[comments.length - 1];
      // Newest first: once we pass the trip's opening time, the marker cannot be further back.
      if (comments.length < 100 || (oldest?.created && Date.parse(oldest.created) < sinceMs)) return undefined;
    }
    return undefined;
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

/** Reads a numeric field as the current user, throwing when they cannot see the issue. */
export async function readNumberFieldAsUser(issueKey: string, fieldId: string): Promise<number | null> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=${fieldId}`, {
    headers: { Accept: 'application/json' },
  });
  const data = await readJson(res, `Reading ${issueKey}`);
  if (!data.fields || !(fieldId in data.fields)) throw new Error(`${issueKey} has no field ${fieldId}.`);
  const v = data.fields[fieldId];
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** Validates JQL as the current user by running it. Returns the count or throws. */
export function countJqlAsUser(jql: string): Promise<number> {
  return countJql(api.asUser(), jql);
}
