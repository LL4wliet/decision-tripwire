import { adfHasTripMarker } from '../src/core/adf';
import { Decision } from '../src/core/types';
import { Engine } from '../src/services/engine';
import { DecisionStore, JiraPort } from '../src/services/ports';
import { at, noCacheDecision } from './fixtures';

class MemStore implements DecisionStore {
  data = new Map<string, Decision>();
  locks = 0;
  async get(id: string) {
    return this.data.get(id);
  }
  async put(next: Decision) {
    this.data.set(next.id, next);
  }
  async all() {
    return [...this.data.values()];
  }
  async idsForMetric(k: string) {
    return [...this.data.values()]
      .filter((d) => d.tripwires.some((t) => t.source.kind === 'METRIC' && t.source.metricKey === k))
      .map((d) => d.id);
  }
  async idsForIssue(k: string) {
    return [...this.data.values()].filter((d) => d.issueKeys.includes(k)).map((d) => d.id);
  }
  async idsForFieldIssue(k: string) {
    return [...this.data.values()]
      .filter((d) => d.tripwires.some((t) => t.source.kind === 'ISSUE_FIELD' && t.source.issueKey === k))
      .map((d) => d.id);
  }
  async idForMacro() {
    return undefined;
  }
  async withLock<T>(_id: string, fn: () => Promise<T>) {
    this.locks += 1;
    return fn();
  }
}

class FakeJira implements JiraPort {
  count = 2;
  failJql = false;
  failCommentOn = new Set<string>();
  comments: Array<{ id: string; issueKey: string; body: unknown }> = [];
  async countJql() {
    if (this.failJql) throw new Error('Field "labels" does not exist');
    return this.count;
  }
  async readNumberField() {
    return 7;
  }
  async addComment(issueKey: string, body: unknown) {
    if (this.failCommentOn.has(issueKey)) throw new Error('boom');
    const id = `c${this.comments.length + 1}`;
    this.comments.push({ id, issueKey, body });
    return id;
  }
  async findTripComment(issueKey: string, tripId: string) {
    return this.comments.find((c) => c.issueKey === issueKey && adfHasTripMarker(c.body, tripId))?.id;
  }
}

function setup(decision = noCacheDecision()) {
  const store = new MemStore();
  const jira = new FakeJira();
  let minute = 0;
  let id = 0;
  const engine = new Engine({ store, jira, clock: { now: () => at(minute) }, ids: { next: () => `trip-${++id}` } });
  store.data.set(decision.id, decision);
  return { store, jira, engine, tick: (m: number) => (minute = m) };
}

const sample = (value: number, id?: string) => ({ metric: 'checkout.p95_ms', value, id, at: at(0).toISOString() });

describe('Engine', () => {
  it('ingests a healthy metric then a breach: one trip, one comment per linked issue', async () => {
    const { engine, jira, store } = setup(noCacheDecision({ issueKeys: ['SHOP-12', 'SHOP-14'] }));
    await engine.ingestMetric(sample(120, 'e1'));
    const r = await engine.ingestMetric(sample(248, 'e2'));
    expect(r.tripped).toEqual(['d1']);
    expect(jira.comments.map((c) => c.issueKey)).toEqual(['SHOP-12', 'SHOP-14']);
    const d = store.data.get('d1')!;
    expect(d.status).toBe('TRIPPED');
    expect(d.openTrip?.notified).toEqual({ 'SHOP-12': 'c1', 'SHOP-14': 'c2' });
    expect(d.history.filter((e) => e.type === 'NOTIFIED')).toHaveLength(2);

    await engine.ingestMetric(sample(300, 'e3'));
    expect(jira.comments).toHaveLength(2);
  });

  it('ignores a retried push with the same id', async () => {
    const { engine, jira } = setup();
    await engine.ingestMetric(sample(120, 'e1'));
    const r = await engine.ingestMetric(sample(120, 'e1'));
    expect(r.duplicates).toBe(1);
    expect(jira.comments).toHaveLength(0);
  });

  it('rejects unknown metric keys', async () => {
    const { engine } = setup();
    const r = await engine.ingestMetric({ ...sample(1), metric: 'nobody.uses.this' });
    expect(r.known).toBe(false);
  });

  it('retries only the issues whose comment failed', async () => {
    const { engine, jira, store } = setup(noCacheDecision({ issueKeys: ['SHOP-12', 'SHOP-14'] }));
    jira.failCommentOn.add('SHOP-14');
    await engine.ingestMetric(sample(248, 'e1'));
    expect(store.data.get('d1')!.openTrip?.notified).toEqual({ 'SHOP-12': 'c1' });
    jira.failCommentOn.clear();
    await engine.check('d1');
    expect(jira.comments.map((c) => c.issueKey)).toEqual(['SHOP-12', 'SHOP-14']);
  });

  it('adopts a comment that was posted but not recorded', async () => {
    const { engine, jira, store } = setup();
    await engine.ingestMetric(sample(248, 'e1'));
    const d = store.data.get('d1')!;
    // Simulate a crash after Jira accepted the comment but before we saved the record.
    store.data.set('d1', { ...d, openTrip: { ...d.openTrip!, notified: {} } });
    await engine.check('d1');
    expect(jira.comments).toHaveLength(1);
    expect(store.data.get('d1')!.openTrip?.notified).toEqual({ 'SHOP-12': 'c1' });
  });

  it('JQL errors make the tripwire UNKNOWN without tripping', async () => {
    const { engine, jira, store } = setup();
    jira.failJql = true;
    const r = await engine.check('d1');
    expect(r.tripped).toBe(false);
    const tw = store.data.get('d1')!.tripwires[1];
    expect(tw.state).toBe('UNKNOWN');
    expect(tw.last?.error).toMatch(/does not exist/);
  });

  it('scheduled run trips on a JQL count and skips retired decisions', async () => {
    const { engine, jira, store } = setup();
    store.data.set('d2', { ...noCacheDecision(), id: 'd2', status: 'RETIRED' });
    jira.count = 9;
    const r = await engine.runScheduled();
    expect(r).toEqual({ checked: 1, tripped: 1, failed: 0 });
    expect(store.data.get('d1')!.openTrip?.label).toBe('Open checkout-perf bugs');
  });

  it('reports decisions whose update failed so the web trigger can ask for a retry', async () => {
    const { engine, store } = setup();
    store.withLock = async () => {
      throw new Error('Busy');
    };
    const r = await engine.ingestMetric(sample(248, 'e1'));
    expect(r.failed).toBe(1);
  });

  it('issue update samples only the tripwire on the changed issue and field', async () => {
    const d = noCacheDecision({
      tripwires: [
        { label: 'A', source: { kind: 'ISSUE_FIELD', issueKey: 'SHOP-1', fieldId: 'customfield_1' }, op: 'lt', threshold: 100 },
        { label: 'B', source: { kind: 'ISSUE_FIELD', issueKey: 'SHOP-2', fieldId: 'customfield_2' }, op: 'lt', threshold: 100 },
      ],
    });
    const { engine, store } = setup(d);
    await engine.onIssueUpdated('SHOP-1', ['customfield_1']);
    const [a, b] = store.data.get('d1')!.tripwires;
    expect(a.lastSuccess?.value).toBe(7);
    expect(b.last).toBeUndefined();
  });

  it('issue update re-checks only ISSUE_FIELD tripwires on that issue', async () => {
    const d = noCacheDecision({
      tripwires: [
        { label: 'Story points left', source: { kind: 'ISSUE_FIELD', issueKey: 'SHOP-1', fieldId: 'customfield_10016' }, op: 'lt', threshold: 5 },
      ],
    });
    const { engine, store } = setup(d);
    expect(await engine.onIssueUpdated('SHOP-1', ['summary'])).toBe(0);
    expect(await engine.onIssueUpdated('SHOP-1', ['customfield_10016'])).toBe(1);
    expect(store.data.get('d1')!.status).toBe('TRIPPED');
  });
});
