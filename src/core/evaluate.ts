import { holds } from './compare';
import { tripSentence } from './evidence';
import {
  Decision,
  DecisionEvent,
  LIMITS,
  Observation,
  STALE_AFTER_MS,
  Trip,
  Tripwire,
} from './types';

export type Freshness = 'FRESH' | 'AWAITING' | 'STALE';

export interface ApplyResult {
  tripwire: Tripwire;
  duplicate: boolean;
}

/**
 * Folds one observation into a tripwire. Pure: returns a new tripwire.
 * - A repeated producer sample id is ignored (retried webhook).
 * - A failed observation marks the tripwire UNKNOWN, keeps the streak and never trips.
 * - A successful observation updates the streak; BREACHED once streak >= sustain.
 */
export function applyObservation(tw: Tripwire, obs: Observation): ApplyResult {
  if (obs.sampleId && tw.seenSampleIds.includes(obs.sampleId)) {
    return { tripwire: tw, duplicate: true };
  }
  // An observation older than the latest one we hold (a delayed webhook) must not replace
  // current evidence or move the live streak.
  if (tw.last && Date.parse(obs.at) < Date.parse(tw.last.at)) {
    return { tripwire: tw, duplicate: true };
  }
  const seenSampleIds = obs.sampleId
    ? [...tw.seenSampleIds, obs.sampleId].slice(-LIMITS.seenSampleIds)
    : tw.seenSampleIds;

  if (obs.error !== undefined || obs.value === null || !Number.isFinite(obs.value)) {
    return {
      duplicate: false,
      tripwire: { ...tw, last: { ...obs, value: null }, state: 'UNKNOWN', seenSampleIds },
    };
  }

  const breaching = !holds(tw.holdsWhile, obs.value);
  const breachStreak = breaching ? tw.breachStreak + 1 : 0;
  return {
    duplicate: false,
    tripwire: {
      ...tw,
      baseline: tw.baseline ?? obs,
      last: obs,
      lastSuccess: obs,
      breachStreak,
      state: breaching && breachStreak >= tw.sustain ? 'BREACHED' : 'HOLDING',
      samples: [...tw.samples, obs].slice(-LIMITS.samples),
      seenSampleIds,
    },
  };
}

export function freshness(tw: Tripwire, now: Date): Freshness {
  if (tw.source.kind === 'DATE') return 'FRESH';
  if (!tw.lastSuccess) return 'AWAITING';
  const age = now.getTime() - Date.parse(tw.lastSuccess.at);
  return age > STALE_AFTER_MS[tw.source.kind] ? 'STALE' : 'FRESH';
}

export type DisplayStatus =
  | 'HOLDING'
  | 'HOLDING_UNVERIFIED'
  | 'TRIPPED'
  | 'IN_REVIEW'
  | 'RETIRED';

/** Workflow status plus evidence quality: never show plain green on missing or old data. */
export function displayStatus(d: Decision, now: Date): DisplayStatus {
  if (d.status !== 'HOLDING') return d.status;
  const unverified = d.tripwires.some(
    (tw) => tw.state === 'UNKNOWN' || freshness(tw, now) !== 'FRESH',
  );
  return unverified ? 'HOLDING_UNVERIFIED' : 'HOLDING';
}

export function pushEvent(history: DecisionEvent[], event: DecisionEvent): DecisionEvent[] {
  return [event, ...history].slice(0, LIMITS.history);
}

export interface EvaluateResult {
  decision: Decision;
  newTrip?: Trip; // set only when this evaluation opened a trip -> notify
  duplicates: number;
  changed: boolean;
}

/**
 * Applies observations (keyed by tripwire id) to a decision and runs the trip rules:
 * - Retired decisions only record observations.
 * - A HOLDING decision with a BREACHED tripwire opens exactly one trip and becomes TRIPPED.
 * - While a trip is open (TRIPPED / IN_REVIEW) further breaches are logged, never re-notified,
 *   and recovery does not close the trip: only the owner can (reaffirm / revise).
 */
export function evaluateDecision(
  d: Decision,
  observations: Record<string, Observation>,
  now: Date,
  newTripId: () => string,
): EvaluateResult {
  let duplicates = 0;
  let changed = false;
  let history = d.history;
  const nowIso = now.toISOString();

  const tripwires = d.tripwires.map((tw) => {
    const obs = observations[tw.id];
    if (!obs) return tw;
    const { tripwire, duplicate } = applyObservation(tw, obs);
    if (duplicate) {
      duplicates += 1;
      return tw;
    }
    changed = true;
    if (tripwire.state === 'UNKNOWN' && tw.state !== 'UNKNOWN') {
      history = pushEvent(history, {
        type: 'SOURCE_ERROR',
        at: nowIso,
        tripwireId: tw.id,
        note: obs.error ?? 'No value',
      });
    }
    return tripwire;
  });

  let next: Decision = { ...d, tripwires, history, updatedAt: changed ? nowIso : d.updatedAt };
  let newTrip: Trip | undefined;

  if (next.status !== 'RETIRED') {
    const newlyBreached = tripwires.filter(
      (tw, i) => tw.state === 'BREACHED' && d.tripwires[i].state !== 'BREACHED',
    );
    if (next.status === 'HOLDING' && !next.openTrip) {
      const first = tripwires.find((tw) => tw.state === 'BREACHED');
      if (first) {
        newTrip = openTrip(first, newTripId(), nowIso);
        newTrip = { ...newTrip, sentence: tripSentence(newTrip, next.issueKeys) };
        next = {
          ...next,
          status: 'TRIPPED',
          openTrip: newTrip,
          history: pushEvent(next.history, {
            type: 'TRIPPED',
            at: nowIso,
            tripwireId: first.id,
            tripId: newTrip.tripId,
            value: newTrip.observed,
          }),
        };
        changed = true;
      }
    } else if (next.openTrip) {
      const open = next.openTrip;
      for (const tw of newlyBreached) {
        if (tw.id === open.tripwireId) continue;
        next = {
          ...next,
          history: pushEvent(next.history, {
            type: 'ALSO_BREACHED',
            at: nowIso,
            tripwireId: tw.id,
            tripId: open.tripId,
            value: tw.lastSuccess?.value ?? null,
          }),
        };
      }
    }
  }

  return { decision: next, newTrip, duplicates, changed };
}

function openTrip(tw: Tripwire, tripId: string, at: string): Trip {
  const unit = 'unit' in tw.source ? tw.source.unit : undefined;
  return {
    tripId,
    openedAt: at,
    tripwireId: tw.id,
    label: tw.label,
    op: tw.holdsWhile.op,
    threshold: tw.holdsWhile.threshold,
    sourceKind: tw.source.kind,
    unit,
    baseline: tw.baseline?.value ?? null,
    observed: tw.lastSuccess?.value ?? null,
    notified: {},
  };
}

/** Observation for a DATE tripwire at `now`. */
export function observeDate(now: Date): Observation {
  return { value: now.getTime(), at: now.toISOString() };
}
