import { holds } from './compare';
import { pushEvent } from './evaluate';
import { conditionSentence } from './evidence';
import { Decision, DomainError, LIMITS, Trip } from './types';

function closeTrip(d: Decision, resolution: Trip['resolution'], at: string): Trip[] {
  if (!d.openTrip) return d.trips;
  return [{ ...d.openTrip, closedAt: at, resolution }, ...d.trips].slice(0, LIMITS.closedTrips);
}

function requireNote(note: string | undefined): string {
  const trimmed = (note ?? '').trim();
  if (!trimmed) throw new DomainError('A note is required so the team knows why.');
  if (trimmed.length > LIMITS.note) {
    throw new DomainError(`Note must be at most ${LIMITS.note} characters.`);
  }
  return trimmed;
}

export function startReview(d: Decision, actor: string, now: Date): Decision {
  if (d.status !== 'TRIPPED') {
    throw new DomainError('Only a tripped decision can be put in review.');
  }
  const at = now.toISOString();
  return {
    ...d,
    status: 'IN_REVIEW',
    updatedAt: at,
    history: pushEvent(d.history, { type: 'REVIEW_STARTED', at, by: actor, tripId: d.openTrip?.tripId }),
  };
}

export interface ReaffirmInput {
  actor: string;
  note: string;
  /** Optional new thresholds, keyed by tripwire id. DATE thresholds are epoch ms. */
  thresholds?: Record<string, number>;
}

/**
 * Keeps the decision. Allowed only when the latest successful value of every tripwire satisfies
 * the (possibly updated) condition, so a reaffirmed decision is green for a real reason.
 */
export function reaffirm(d: Decision, input: ReaffirmInput, now: Date): Decision {
  if (d.status !== 'TRIPPED' && d.status !== 'IN_REVIEW') {
    throw new DomainError('Only a tripped or in-review decision can be reaffirmed.');
  }
  const note = requireNote(input.note);
  const at = now.toISOString();
  const tripwires = d.tripwires.map((tw) => {
    const t = input.thresholds?.[tw.id];
    if (t === undefined) return tw;
    if (!Number.isFinite(t)) throw new DomainError(`Threshold for "${tw.label}" must be a number.`);
    if (tw.source.kind === 'DATE') {
      return { ...tw, source: { kind: 'DATE' as const, revisitBy: new Date(t).toISOString() }, holdsWhile: { ...tw.holdsWhile, threshold: t } };
    }
    return { ...tw, holdsWhile: { ...tw.holdsWhile, threshold: t } };
  });

  const failing: string[] = [];
  for (const tw of tripwires) {
    // The latest observation must hold: a good reading followed by a source error is not proof.
    if (tw.source.kind !== 'DATE' && tw.last && (tw.last.error !== undefined || tw.last.value === null)) {
      failing.push(`${tw.label}: the latest check failed (${tw.last.error ?? 'no value'})`);
      continue;
    }
    const value = tw.source.kind === 'DATE' ? now.getTime() : tw.last?.value;
    if (value === undefined || value === null) {
      failing.push(`${tw.label}: no data yet`);
    } else if (!holds(tw.holdsWhile, value)) {
      failing.push(`${conditionSentence(tw)} is still false`);
    }
  }
  if (failing.length) {
    throw new DomainError('The decision cannot be reaffirmed while an assumption is still broken.', failing);
  }

  return {
    ...d,
    status: 'HOLDING',
    updatedAt: at,
    tripwires: tripwires.map((tw) => ({ ...tw, state: 'HOLDING', breachStreak: 0 })),
    openTrip: undefined,
    trips: closeTrip(d, 'REAFFIRMED', at),
    history: pushEvent(d.history, {
      type: 'REAFFIRMED',
      at,
      by: input.actor,
      note,
      tripId: d.openTrip?.tripId,
    }),
  };
}

export interface ReviseInput {
  actor: string;
  note: string;
  supersededBy?: string; // URL of the superseding decision record
}

/** Retires the decision. Terminal. */
export function revise(d: Decision, input: ReviseInput, now: Date): Decision {
  if (d.status === 'RETIRED') throw new DomainError('This decision is already retired.');
  const note = requireNote(input.note);
  const supersededBy = input.supersededBy?.trim() || undefined;
  if (supersededBy && !/^https:\/\/\S+$/.test(supersededBy)) {
    throw new DomainError('The superseding link must be an https URL.');
  }
  const at = now.toISOString();
  return {
    ...d,
    status: 'RETIRED',
    updatedAt: at,
    supersededBy,
    openTrip: undefined,
    trips: closeTrip(d, 'REVISED', at),
    history: pushEvent(d.history, { type: 'REVISED', at, by: input.actor, note, tripId: d.openTrip?.tripId }),
  };
}
