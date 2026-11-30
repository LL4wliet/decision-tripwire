import { holds } from '../../src/core/compare';
import {
  applyObservation,
  displayStatus,
  evaluateDecision,
  freshness,
  observeDate,
} from '../../src/core/evaluate';
import { at, noCacheDecision, obs, tripIds } from '../fixtures';

describe('holds', () => {
  it.each([
    ['lt', 199, true],
    ['lt', 200, false],
    ['lte', 200, true],
    ['lte', 201, false],
    ['gt', 201, true],
    ['gt', 200, false],
    ['gte', 200, true],
    ['gte', 199, false],
    ['eq', 200, true],
    ['eq', 201, false],
    ['neq', 201, true],
    ['neq', 200, false],
  ] as const)('%s 200 with %d -> %s', (op, value, expected) => {
    expect(holds({ op, threshold: 200 }, value)).toBe(expected);
  });
});

describe('applyObservation', () => {
  const tw = () => noCacheDecision().tripwires[0];

  it('sets baseline once and keeps it', () => {
    const a = applyObservation(tw(), obs(120)).tripwire;
    const b = applyObservation(a, obs(150, 5)).tripwire;
    expect(b.baseline?.value).toBe(120);
    expect(b.lastSuccess?.value).toBe(150);
  });

  it('breaches when the assumption is violated', () => {
    const r = applyObservation(tw(), obs(248)).tripwire;
    expect(r.state).toBe('BREACHED');
    expect(r.breachStreak).toBe(1);
  });

  it('waits for sustain consecutive breaches', () => {
    let t = { ...tw(), sustain: 3 };
    t = applyObservation(t, obs(250, 1)).tripwire;
    t = applyObservation(t, obs(250, 2)).tripwire;
    expect(t.state).toBe('HOLDING');
    t = applyObservation(t, obs(250, 3)).tripwire;
    expect(t.state).toBe('BREACHED');
  });

  it('a healthy value resets the streak', () => {
    let t = { ...tw(), sustain: 2 };
    t = applyObservation(t, obs(250, 1)).tripwire;
    t = applyObservation(t, obs(150, 2)).tripwire;
    t = applyObservation(t, obs(250, 3)).tripwire;
    expect(t.state).toBe('HOLDING');
    expect(t.breachStreak).toBe(1);
  });

  it('a failed observation is UNKNOWN, keeps the streak and never breaches', () => {
    let t = { ...tw(), sustain: 2 };
    t = applyObservation(t, obs(250, 1)).tripwire;
    t = applyObservation(t, obs(null, 2, { error: 'JQL error' })).tripwire;
    expect(t.state).toBe('UNKNOWN');
    expect(t.breachStreak).toBe(1);
    expect(t.lastSuccess?.value).toBe(250);
    t = applyObservation(t, obs(250, 3)).tripwire;
    expect(t.state).toBe('BREACHED');
  });

  it('ignores a repeated producer sample id', () => {
    const a = applyObservation(tw(), obs(250, 1, { sampleId: 'evt-1' })).tripwire;
    const r = applyObservation(a, obs(250, 2, { sampleId: 'evt-1' }));
    expect(r.duplicate).toBe(true);
    expect(r.tripwire).toBe(a);
  });

  it('caps samples at 20', () => {
    let t = tw();
    for (let i = 0; i < 30; i++) t = applyObservation(t, obs(100 + i, i)).tripwire;
    expect(t.samples).toHaveLength(20);
    expect(t.samples[19].value).toBe(129);
  });
});

describe('freshness and displayStatus', () => {
  it('is AWAITING before any data, FRESH after, STALE after 24 h for metrics', () => {
    const d = noCacheDecision();
    expect(freshness(d.tripwires[0], at(0))).toBe('AWAITING');
    const t = applyObservation(d.tripwires[0], obs(120)).tripwire;
    expect(freshness(t, at(60))).toBe('FRESH');
    expect(freshness(t, at(24 * 60 + 1))).toBe('STALE');
  });

  it('never shows plain HOLDING while a tripwire awaits data', () => {
    const d = noCacheDecision();
    expect(displayStatus(d, at(0))).toBe('HOLDING_UNVERIFIED');
    const r = evaluateDecision(d, { tw1: obs(120), tw2: obs(2) }, at(0), tripIds);
    expect(displayStatus(r.decision, at(1))).toBe('HOLDING');
  });
});

describe('evaluateDecision', () => {
  it('opens exactly one trip with an immutable snapshot', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(120), tw2: obs(2) }, at(0), tripIds).decision;
    const r = evaluateDecision(d, { tw1: obs(248, 5) }, at(5), tripIds);
    expect(r.newTrip).toBeDefined();
    expect(r.decision.status).toBe('TRIPPED');
    expect(r.decision.openTrip).toMatchObject({ baseline: 120, observed: 248, threshold: 200, op: 'lt', unit: 'ms' });
    expect(r.decision.history[0].type).toBe('TRIPPED');

    const again = evaluateDecision(r.decision, { tw1: obs(260, 10) }, at(10), tripIds);
    expect(again.newTrip).toBeUndefined();
    expect(again.decision.openTrip?.observed).toBe(248);
  });

  it('keeps the trip open through recovery', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(248) }, at(0), tripIds).decision;
    d = evaluateDecision(d, { tw1: obs(120, 5) }, at(5), tripIds).decision;
    expect(d.status).toBe('TRIPPED');
    expect(d.openTrip).toBeDefined();
    expect(d.tripwires[0].state).toBe('HOLDING');
  });

  it('logs a second breached tripwire without a new trip', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(248) }, at(0), tripIds).decision;
    const r = evaluateDecision(d, { tw2: obs(9, 5) }, at(5), tripIds);
    expect(r.newTrip).toBeUndefined();
    expect(r.decision.history[0]).toMatchObject({ type: 'ALSO_BREACHED', tripwireId: 'tw2' });
  });

  it('records a SOURCE_ERROR event once when a source starts failing', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw2: obs(null, 0, { error: 'Bad JQL' }) }, at(0), tripIds).decision;
    d = evaluateDecision(d, { tw2: obs(null, 5, { error: 'Bad JQL' }) }, at(5), tripIds).decision;
    expect(d.history.filter((e) => e.type === 'SOURCE_ERROR')).toHaveLength(1);
    expect(d.status).toBe('HOLDING');
  });

  it('counts duplicates and reports no change', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(120, 0, { sampleId: 'a' }) }, at(0), tripIds).decision;
    const r = evaluateDecision(d, { tw1: obs(300, 1, { sampleId: 'a' }) }, at(1), tripIds);
    expect(r.duplicates).toBe(1);
    expect(r.changed).toBe(false);
    expect(r.decision.status).toBe('HOLDING');
  });

  it('trips a DATE tripwire at its instant', () => {
    let d = noCacheDecision({
      tripwires: [{ label: 'Revisit', source: { kind: 'DATE', revisitBy: at(60).toISOString() } }],
    });
    d = evaluateDecision(d, { tw1: observeDate(at(59)) }, at(59), tripIds).decision;
    expect(d.status).toBe('HOLDING');
    d = evaluateDecision(d, { tw1: observeDate(at(60)) }, at(60), tripIds).decision;
    expect(d.status).toBe('TRIPPED');
  });

  it('does not trip a retired decision', () => {
    const d = { ...noCacheDecision(), status: 'RETIRED' as const };
    const r = evaluateDecision(d, { tw1: obs(999) }, at(0), tripIds);
    expect(r.newTrip).toBeUndefined();
    expect(r.decision.status).toBe('RETIRED');
  });
});
