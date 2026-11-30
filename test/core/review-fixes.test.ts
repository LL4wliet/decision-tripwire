import { applyObservation, evaluateDecision } from '../../src/core/evaluate';
import { evidenceSentence } from '../../src/core/evidence';
import { startOfDayIn } from '../../src/core/time';
import { reaffirm } from '../../src/core/transitions';
import { DomainError } from '../../src/core/types';
import { at, noCacheDecision, obs, tripIds } from '../fixtures';

describe('review fixes', () => {
  it('ignores an observation older than the latest one (delayed webhook)', () => {
    const tw = noCacheDecision().tripwires[0];
    const a = applyObservation(tw, obs(250, 10)).tripwire;
    const r = applyObservation(a, obs(120, 5));
    expect(r.duplicate).toBe(true);
    expect(r.tripwire.lastSuccess?.value).toBe(250);
  });

  it('refuses reaffirm when the latest check failed even if an earlier one passed', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(120), tw2: obs(2) }, at(0), tripIds).decision;
    d = evaluateDecision(d, { tw1: obs(248, 1) }, at(1), tripIds).decision;
    d = evaluateDecision(d, { tw1: obs(150, 2), tw2: obs(null, 2, { error: 'JQL error' }) }, at(2), tripIds).decision;
    try {
      reaffirm(d, { actor: 'o', note: 'fine' }, at(3));
      fail('expected throw');
    } catch (e) {
      expect((e as DomainError).details).toEqual(['Open checkout-perf bugs: the latest check failed (JQL error)']);
    }
  });

  it('reaffirms a passed revisit date by moving it', () => {
    let d = noCacheDecision({ tripwires: [{ label: 'Revisit', source: { kind: 'DATE', revisitBy: at(10).toISOString() } }] });
    d = evaluateDecision(d, { tw1: { value: at(20).getTime(), at: at(20).toISOString() } }, at(20), tripIds).decision;
    expect(d.status).toBe('TRIPPED');
    const next = at(60 * 24 * 90).getTime();
    const r = reaffirm(d, { actor: 'o', note: 'Still right', thresholds: { tw1: next } }, at(21));
    expect(r.status).toBe('HOLDING');
    expect(r.tripwires[0].source).toEqual({ kind: 'DATE', revisitBy: new Date(next).toISOString() });
  });

  it('freezes the evidence sentence when the trip opens', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(120) }, at(0), tripIds).decision;
    d = evaluateDecision(d, { tw1: obs(248, 1) }, at(1), tripIds).decision;
    const frozen = evidenceSentence(d);
    d = { ...d, issueKeys: [...d.issueKeys, 'SHOP-99'] };
    expect(evidenceSentence(d)).toBe(frozen);
    expect(frozen).toMatch(/SHOP-12 relies on this decision\.$/);
  });

  it('startOfDayIn returns local midnight as an instant', () => {
    expect(startOfDayIn('2027-03-01', 'UTC')).toBe('2027-03-01T00:00:00.000Z');
    expect(startOfDayIn('2027-03-01', 'Asia/Kolkata')).toBe('2027-02-28T18:30:00.000Z');
    expect(startOfDayIn('2027-03-01', 'America/Los_Angeles')).toBe('2027-03-01T08:00:00.000Z');
    expect(startOfDayIn('2027-07-01', 'America/Los_Angeles')).toBe('2027-07-01T07:00:00.000Z');
  });
});
