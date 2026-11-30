// Forge KVS implementation of DecisionStore.
//
// Keys:
//   decision:<id>                      -> Decision
//   idx:metric:<metricKey>             -> string[] decision ids
//   idx:issue:<ISSUE-KEY>              -> string[] decision ids (linked work)
//   idx:field:<ISSUE-KEY>              -> string[] decision ids (ISSUE_FIELD sources)
//   idx:macro:<contentId>:<localId>    -> decision id
//   lock:<name>                        -> short-lived lock marker (TTL)
import { kvs, WhereConditions } from '@forge/kvs';
import { Decision } from '../core/types';
import { DecisionStore } from '../services/ports';

const DECISION = 'decision:';
const LOCK_TTL_SECONDS = 30;
const LOCK_WAIT_MS = 15_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function metricKeys(d?: Decision): string[] {
  if (!d) return [];
  return [...new Set(d.tripwires.flatMap((tw) => (tw.source.kind === 'METRIC' ? [tw.source.metricKey] : [])))];
}

function fieldIssueKeys(d?: Decision): string[] {
  if (!d) return [];
  return [...new Set(d.tripwires.flatMap((tw) => (tw.source.kind === 'ISSUE_FIELD' ? [tw.source.issueKey] : [])))];
}

function diff(prev: string[], next: string[]) {
  return { added: next.filter((x) => !prev.includes(x)), removed: prev.filter((x) => !next.includes(x)) };
}

export class KvsDecisionStore implements DecisionStore {
  async get(id: string): Promise<Decision | undefined> {
    return kvs.get<Decision>(DECISION + id);
  }

  async put(next: Decision, prev?: Decision): Promise<void> {
    await kvs.set(DECISION + next.id, next);
    const changes: Array<[string, { added: string[]; removed: string[] }]> = [
      ['idx:metric:', diff(metricKeys(prev), metricKeys(next))],
      ['idx:issue:', diff(prev?.issueKeys ?? [], next.issueKeys)],
      ['idx:field:', diff(fieldIssueKeys(prev), fieldIssueKeys(next))],
    ];
    const touched = changes.some(([, c]) => c.added.length || c.removed.length);
    if (touched) {
      await this.withLock('idx', async () => {
        for (const [prefix, c] of changes) {
          for (const k of c.added) await this.addToIndex(prefix + k, next.id);
          for (const k of c.removed) await this.removeFromIndex(prefix + k, next.id);
        }
      });
    }
    if (!prev && next.page.localId) {
      await kvs.set(`idx:macro:${next.page.contentId}:${next.page.localId}`, next.id);
    }
  }

  private async addToIndex(key: string, id: string) {
    const ids = (await kvs.get<string[]>(key)) ?? [];
    if (!ids.includes(id)) await kvs.set(key, [...ids, id]);
  }

  private async removeFromIndex(key: string, id: string) {
    const ids = (await kvs.get<string[]>(key)) ?? [];
    const rest = ids.filter((x) => x !== id);
    if (rest.length === 0) await kvs.delete(key);
    else if (rest.length !== ids.length) await kvs.set(key, rest);
  }

  async all(): Promise<Decision[]> {
    const out: Decision[] = [];
    let cursor: string | undefined;
    do {
      let q = kvs.query().where('key', WhereConditions.beginsWith(DECISION)).limit(100);
      if (cursor) q = q.cursor(cursor);
      const page = await q.getMany<Decision>();
      out.push(...page.results.map((r) => r.value));
      cursor = page.nextCursor;
    } while (cursor);
    return out;
  }

  async idsForMetric(metricKey: string): Promise<string[]> {
    return (await kvs.get<string[]>('idx:metric:' + metricKey)) ?? [];
  }

  async idsForIssue(issueKey: string): Promise<string[]> {
    return (await kvs.get<string[]>('idx:issue:' + issueKey)) ?? [];
  }

  async idsForFieldIssue(issueKey: string): Promise<string[]> {
    return (await kvs.get<string[]>('idx:field:' + issueKey)) ?? [];
  }

  async idForMacro(contentId: string, localId: string): Promise<string | undefined> {
    return kvs.get<string>(`idx:macro:${contentId}:${localId}`);
  }

  async withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const key = 'lock:' + name;
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (let attempt = 0; ; attempt++) {
      try {
        await kvs.set(key, Date.now(), { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: LOCK_TTL_SECONDS, unit: 'SECONDS' } });
        break;
      } catch (e) {
        if (Date.now() > deadline) throw new Error(`Busy: ${name} is being updated, try again.`);
        await sleep(150 + Math.min(attempt, 10) * 100);
      }
    }
    try {
      return await fn();
    } finally {
      await kvs.delete(key).catch(() => undefined);
    }
  }
}

// Metric endpoint secret. Stored as a Forge secret, never returned by list/query APIs.
const SECRET_KEY = 'metric-endpoint-secret';

export async function getMetricSecret(): Promise<string | undefined> {
  return kvs.getSecret<string>(SECRET_KEY);
}

export async function setMetricSecret(secret: string): Promise<void> {
  await kvs.setSecret(SECRET_KEY, secret);
}
