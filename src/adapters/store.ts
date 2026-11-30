// Forge KVS implementation of DecisionStore.
//
// Keys:
//   decision:<id>                      -> Decision
//   idx:metric:<metricKey>             -> string[] decision ids
//   idx:issue:<ISSUE-KEY>              -> string[] decision ids (linked work)
//   idx:field:<ISSUE-KEY>              -> string[] decision ids (ISSUE_FIELD sources)
//   idx:macro:<contentId>:<localId>    -> decision id
//   lock:<name>                        -> short-lived lock marker (TTL)
import { randomUUID } from 'crypto';
import { kvs, WhereConditions } from '@forge/kvs';
import { Decision } from '../core/types';
import { DecisionStore } from '../services/ports';

const DECISION = 'decision:';
const LOCK_TTL_SECONDS = 30;
const LOCK_WAIT_MS = 15_000;

interface Lease {
  owner: string;
  expiresAt: number;
}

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
    // Indexes are written before the decision. If an index write fails the decision keeps its
    // previous state, so a retry recomputes the same diff instead of skipping the missing entry.
    // A stale index entry is harmless: readers load the decision and re-check it.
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
    await kvs.set(DECISION + next.id, next);
  }

  /**
   * Atomically claims a macro instance for a new decision id. Returns false if another save
   * already claimed it, so two concurrent saves can never create two decisions for one macro.
   */
  async claimMacro(contentId: string, localId: string, id: string): Promise<boolean> {
    try {
      await kvs.set(`idx:macro:${contentId}:${localId}`, id, { keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch {
      return false;
    }
  }

  /** Points a macro instance at an existing decision (used when a page re-keys its macros). */
  async remapMacro(contentId: string, localId: string, id: string): Promise<void> {
    await kvs.set(`idx:macro:${contentId}:${localId}`, id);
  }

  async releaseMacro(contentId: string, localId: string, id: string): Promise<void> {
    const key = `idx:macro:${contentId}:${localId}`;
    if ((await kvs.get<string>(key)) === id) await kvs.delete(key);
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

  /**
   * Lease-style lock: { owner, expiresAt } written with FAIL_IF_EXISTS. A lease whose holder died
   * is reclaimed once expiresAt passes (we do not rely on when the platform purges TTL keys), and
   * release only deletes the lock if we still own it. Work under the lock is bounded well below
   * LOCK_TTL_SECONDS (engine: at most 5 sources + 20 comments).
   */
  async withLock<T>(name: string, fn: () => Promise<T>): Promise<T> {
    const key = 'lock:' + name;
    const owner = randomUUID();
    const deadline = Date.now() + LOCK_WAIT_MS;
    for (let attempt = 0; ; attempt++) {
      const lease: Lease = { owner, expiresAt: Date.now() + LOCK_TTL_SECONDS * 1000 };
      try {
        await kvs.set(key, lease, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: LOCK_TTL_SECONDS * 2, unit: 'SECONDS' } });
        break;
      } catch {
        const held = await kvs.get<Lease>(key).catch(() => undefined);
        if (held && typeof held === 'object' && held.expiresAt < Date.now()) {
          // Expired lease from a dead invocation: remove it if it is still that same lease.
          const again = await kvs.get<Lease>(key).catch(() => undefined);
          if (again && again.owner === held.owner) await kvs.delete(key).catch(() => undefined);
          continue;
        }
        if (Date.now() > deadline) throw new Error(`Busy: ${name} is being updated, try again.`);
        await sleep(150 + Math.min(attempt, 10) * 100);
      }
    }
    try {
      return await fn();
    } finally {
      const held = await kvs.get<Lease>(key).catch(() => undefined);
      if (held && held.owner === owner) await kvs.delete(key).catch(() => undefined);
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
