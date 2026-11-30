import { evaluateDecision } from '../../src/core/evaluate';
import { reaffirm, revise, startReview } from '../../src/core/transitions';
import { Decision, DomainError } from '../../src/core/types';
import { at, noCacheDecision, obs, tripIds } from '../fixtures';

function tripped(): Decision {
  let d = noCacheDecision();
  d = evaluateDecision(d, { tw1: obs(120), tw2: obs(2) }, at(0), tripIds).decision;
  return evaluateDecision(d, { tw1: obs(248, 5) }, at(5), tripIds).decision;
}

describe('startReview', () => {
  it('moves TRIPPED to IN_REVIEW', () => {
    const d = startReview(tripped(), 'owner-1', at(6));
    expect(d.status).toBe('IN_REVIEW');
    expect(d.history[0]).toMatchObject({ type: 'REVIEW_STARTED', by: 'owner-1' });
  });

  it('rejects a holding decision', () => {
    expect(() => startReview(noCacheDecision(), 'owner-1', at(0))).toThrow(DomainError);
  });
});

describe('reaffirm', () => {
  it('requires a note', () => {
    expect(() => reaffirm(tripped(), { actor: 'owner-1', note: '  ' }, at(6))).toThrow(/note is required/);
  });

  it('refuses while the assumption is still broken and says which one', () => {
    try {
      reaffirm(tripped(), { actor: 'owner-1', note: 'still fine' }, at(6));
      fail('expected throw');
    } catch (e) {
      expect(e).toBeInstanceOf(DomainError);
      expect((e as DomainError).details).toEqual(['Checkout p95 latency < 200 ms is still false']);
    }
  });

  it('accepts a raised threshold that the latest value satisfies, and closes the trip', () => {
    const d = reaffirm(tripped(), { actor: 'owner-1', note: 'New SLO is 300 ms', thresholds: { tw1: 300 } }, at(6));
    expect(d.status).toBe('HOLDING');
    expect(d.openTrip).toBeUndefined();
    expect(d.trips[0]).toMatchObject({ resolution: 'REAFFIRMED', closedAt: at(6).toISOString() });
    expect(d.tripwires[0].holdsWhile.threshold).toBe(300);
    expect(d.tripwires[0].baseline?.value).toBe(120);
  });

  it('accepts once the value recovered', () => {
    const d = evaluateDecision(tripped(), { tw1: obs(150, 7) }, at(7), tripIds).decision;
    expect(reaffirm(d, { actor: 'owner-1', note: 'Spike was a deploy' }, at(8)).status).toBe('HOLDING');
  });

  it('refuses when a tripwire has never had data', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(248) }, at(0), tripIds).decision;
    expect(() => reaffirm(d, { actor: 'o', note: 'n', thresholds: { tw1: 300 } }, at(1))).toThrow(DomainError);
  });

  it('a reaffirmed decision can trip again with a new trip', () => {
    let d = reaffirm(tripped(), { actor: 'o', note: 'ok', thresholds: { tw1: 300 } }, at(6));
    const r = evaluateDecision(d, { tw1: obs(320, 9) }, at(9), tripIds);
    expect(r.newTrip).toBeDefined();
    expect(r.newTrip?.tripId).not.toBe(d.trips[0].tripId);
  });
});

describe('revise', () => {
  it('retires the decision and is terminal', () => {
    const d = revise(tripped(), { actor: 'owner-1', note: 'Adding a cache', supersededBy: 'https://x/wiki/2' }, at(6));
    expect(d.status).toBe('RETIRED');
    expect(d.trips[0].resolution).toBe('REVISED');
    expect(() => revise(d, { actor: 'owner-1', note: 'again' }, at(7))).toThrow(DomainError);
  });

  it('rejects a non-https superseding link', () => {
    expect(() => revise(tripped(), { actor: 'o', note: 'n', supersededBy: 'javascript:alert(1)' }, at(6))).toThrow(
      /https/,
    );
  });
});
