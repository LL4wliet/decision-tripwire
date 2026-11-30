// Orchestrates evaluation: gathers observations, applies core rules under a lock, saves, notifies.
import { tripCommentAdf } from '../core/adf';
import { evaluateDecision, observeDate } from '../core/evaluate';
import { MetricSample } from '../core/metricPayload';
import { Decision, Observation, SourceKind, Trip } from '../core/types';
import { Clock, DecisionStore, Ids, JiraPort } from './ports';

export interface EngineDeps {
  store: DecisionStore;
  jira: JiraPort;
  clock: Clock;
  ids: Ids;
  log?: (msg: string, extra?: unknown) => void;
}

export interface CheckOutcome {
  decision: Decision;
  tripped: boolean;
}

const PULLED: SourceKind[] = ['JQL_COUNT', 'ISSUE_FIELD', 'DATE'];

export class Engine {
  constructor(private readonly deps: EngineDeps) {}

  private log(msg: string, extra?: unknown) {
    this.deps.log?.(msg, extra);
  }

  /** Reads current values for the pull-based tripwires of a decision. Never throws. */
  async observe(
    d: Decision,
    kinds: SourceKind[] = PULLED,
    only?: (tw: Decision['tripwires'][number]) => boolean,
  ): Promise<Record<string, Observation>> {
    const now = this.deps.clock.now();
    const out: Record<string, Observation> = {};
    await Promise.all(
      d.tripwires.map(async (tw) => {
        if (!kinds.includes(tw.source.kind)) return;
        if (only && !only(tw)) return;
        const at = now.toISOString();
        try {
          switch (tw.source.kind) {
            case 'JQL_COUNT':
              out[tw.id] = { value: await this.deps.jira.countJql(tw.source.jql), at };
              break;
            case 'ISSUE_FIELD': {
              const v = await this.deps.jira.readNumberField(tw.source.issueKey, tw.source.fieldId);
              out[tw.id] = v === null ? { value: null, at, error: 'Field is empty or not a number' } : { value: v, at };
              break;
            }
            case 'DATE':
              out[tw.id] = observeDate(now);
              break;
            default:
              break;
          }
        } catch (e) {
          out[tw.id] = { value: null, at, error: errorText(e) };
        }
      }),
    );
    return out;
  }

  /**
   * Applies observations to one decision under its lock and notifies if a trip opened.
   * `observe` runs inside the lock so the stored decision it reads is current.
   */
  async apply(
    id: string,
    observe: (d: Decision) => Promise<Record<string, Observation>>,
  ): Promise<CheckOutcome & { duplicates: number }> {
    return this.deps.store.withLock(id, async () => {
      const prev = await this.deps.store.get(id);
      if (!prev) throw new Error(`Decision ${id} not found`);
      const observations = await observe(prev);
      const r = evaluateDecision(prev, observations, this.deps.clock.now(), () => this.deps.ids.next());
      let decision = r.decision;
      if (r.changed) await this.deps.store.put(decision, prev);
      if (r.newTrip) {
        decision = await this.notify(decision, r.newTrip);
      } else if (
        decision.status === 'TRIPPED' &&
        decision.openTrip &&
        decision.issueKeys.some((k) => !decision.openTrip?.notified[k])
      ) {
        // A previous notification attempt partly failed: retry the missing issues only.
        decision = await this.notify(decision, decision.openTrip);
      }
      return { decision, tripped: Boolean(r.newTrip), duplicates: r.duplicates };
    });
  }

  /** Pull-based check of one decision ("Check now", schedule). */
  check(
    id: string,
    kinds: SourceKind[] = PULLED,
    only?: (tw: Decision['tripwires'][number]) => boolean,
  ): Promise<CheckOutcome> {
    return this.apply(id, (d) => this.observe(d, kinds, only));
  }

  /** Scheduled run over every live decision. One failure never stops the rest. */
  async runScheduled(): Promise<{ checked: number; tripped: number; failed: number }> {
    const all = await this.deps.store.all();
    let checked = 0;
    let tripped = 0;
    let failed = 0;
    for (const d of all) {
      if (d.status === 'RETIRED') continue;
      const pendingNotify =
        d.status === 'TRIPPED' && d.openTrip !== undefined && d.issueKeys.some((k) => !d.openTrip?.notified[k]);
      if (!pendingNotify && !d.tripwires.some((tw) => PULLED.includes(tw.source.kind))) continue;
      try {
        const r = await this.check(d.id);
        checked += 1;
        if (r.tripped) tripped += 1;
      } catch (e) {
        failed += 1;
        this.log(`scheduled check failed for ${d.id}`, errorText(e));
      }
    }
    return { checked, tripped, failed };
  }

  /** Metric push from the web trigger. Unknown metric keys are rejected, not stored. */
  async ingestMetric(
    sample: MetricSample,
  ): Promise<{ known: boolean; decisions: number; duplicates: number; tripped: string[]; failed: number }> {
    const ids = await this.deps.store.idsForMetric(sample.metric);
    if (ids.length === 0) return { known: false, decisions: 0, duplicates: 0, tripped: [], failed: 0 };
    let duplicates = 0;
    let failed = 0;
    const tripped: string[] = [];
    for (const id of ids) {
      try {
        const r = await this.apply(id, async (d) => {
          const out: Record<string, Observation> = {};
          for (const tw of d.tripwires) {
            if (tw.source.kind === 'METRIC' && tw.source.metricKey === sample.metric) {
              out[tw.id] = { value: sample.value, at: sample.at, sampleId: sample.id };
            }
          }
          return out;
        });
        duplicates += r.duplicates;
        if (r.tripped) tripped.push(id);
      } catch (e) {
        failed += 1;
        this.log(`metric ingest failed for ${id}`, errorText(e));
      }
    }
    // Callers must answer with a retryable error when failed > 0; retries are safe because the
    // producer id deduplicates decisions that already took the sample.
    return { known: true, decisions: ids.length, duplicates, tripped, failed };
  }

  /** Jira issue changed: re-check ISSUE_FIELD tripwires that read it. */
  async onIssueUpdated(issueKey: string, changedFieldIds: string[] | undefined): Promise<number> {
    const ids = await this.deps.store.idsForFieldIssue(issueKey);
    let n = 0;
    for (const id of ids) {
      const d = await this.deps.store.get(id);
      if (!d || d.status === 'RETIRED') continue;
      const matches = (tw: Decision['tripwires'][number]) =>
        tw.source.kind === 'ISSUE_FIELD' &&
        tw.source.issueKey === issueKey &&
        (!changedFieldIds || changedFieldIds.includes(tw.source.fieldId));
      if (!d.tripwires.some(matches)) continue;
      // Only the tripwires on the changed issue and field are sampled, so unrelated updates
      // never advance another tripwire's breach streak.
      await this.check(id, ['ISSUE_FIELD'], matches);
      n += 1;
    }
    return n;
  }

  /**
   * Posts one comment per linked issue for this trip. Idempotent: skips issues already recorded,
   * and adopts an existing marked comment if a previous attempt posted but failed to record it.
   * Caller holds the decision lock.
   */
  async notify(d: Decision, trip: Trip): Promise<Decision> {
    const notified: Record<string, string> = { ...trip.notified };
    for (const issueKey of d.issueKeys) {
      if (notified[issueKey]) continue;
      try {
        const existing = await this.deps.jira.findTripComment(issueKey, trip.tripId, trip.openedAt);
        notified[issueKey] = existing ?? (await this.deps.jira.addComment(issueKey, tripCommentAdf(d, trip, d.page.url)));
      } catch (e) {
        this.log(`comment on ${issueKey} failed`, errorText(e));
      }
    }
    if (!d.openTrip || d.openTrip.tripId !== trip.tripId) return d;
    const at = this.deps.clock.now().toISOString();
    const newly = Object.keys(notified).filter((k) => !trip.notified[k]);
    if (newly.length === 0) return d;
    const next: Decision = {
      ...d,
      openTrip: { ...d.openTrip, notified },
      history: [
        ...newly.map((issueKey) => ({ type: 'NOTIFIED' as const, at, issueKey, tripId: trip.tripId })),
        ...d.history,
      ].slice(0, 50),
    };
    await this.deps.store.put(next, d);
    return next;
  }
}

export function errorText(e: unknown): string {
  if (e instanceof Error) return e.message.slice(0, 300);
  return String(e).slice(0, 300);
}
