import { adfHasTripMarker, tripCommentAdf } from '../../src/core/adf';
import { evaluateDecision } from '../../src/core/evaluate';
import { conditionSentence, tripSentence } from '../../src/core/evidence';
import { bearerMatches, headerValue, parseMetricPayload } from '../../src/core/metricPayload';
import { Trip } from '../../src/core/types';
import { jqlProblem, validateDraft } from '../../src/core/validate';
import { at, noCacheDecision, noCacheDraft, obs, T0, tripIds } from '../fixtures';

const trip = (over: Partial<Trip> = {}): Trip => ({
  tripId: 't1',
  openedAt: T0.toISOString(),
  tripwireId: 'tw1',
  label: 'Checkout p95 latency',
  op: 'lt',
  threshold: 200,
  sourceKind: 'METRIC',
  unit: 'ms',
  baseline: 120,
  observed: 248,
  notified: {},
  ...over,
});

describe('evidence sentences', () => {
  it('matches the agreed wording', () => {
    expect(tripSentence(trip(), ['SHOP-12'])).toBe(
      'Checkout p95 latency rose from 120 to 248 ms — 48 ms past the agreed limit of < 200 ms. SHOP-12 relies on this decision.',
    );
  });

  it('handles floors, counts and several issues', () => {
    expect(
      tripSentence(trip({ label: 'Test coverage', op: 'gte', threshold: 80, unit: '%', baseline: 86, observed: 74 }), [
        'A-1',
        'A-2',
      ]),
    ).toBe('Test coverage fell from 86% to 74% — 6% below the agreed floor of ≥ 80%. A-1 and A-2 rely on this decision.');
    expect(tripSentence(trip({ label: 'Open perf bugs', op: 'lte', threshold: 5, unit: undefined, baseline: 2, observed: 9 }), [])).toBe(
      'Open perf bugs rose from 2 to 9 — 4 past the agreed limit of ≤ 5.',
    );
    expect(tripSentence(trip(), ['A-1', 'A-2', 'A-3', 'A-4'])).toMatch(/4 work items rely on this decision\.$/);
  });

  it('describes a passed revisit date', () => {
    expect(
      tripSentence(trip({ sourceKind: 'DATE', threshold: Date.parse('2027-03-01T00:00:00Z'), unit: undefined }), []),
    ).toBe('The agreed revisit date (1 Mar 2027) has passed.');
  });

  it('condition sentence', () => {
    expect(conditionSentence(noCacheDecision().tripwires[0])).toBe('Checkout p95 latency < 200 ms');
    expect(conditionSentence(noCacheDecision().tripwires[1])).toBe('Open checkout-perf bugs ≤ 5');
  });
});

describe('validateDraft', () => {
  it('accepts the sample draft', () => {
    expect(validateDraft(noCacheDraft())).toEqual([]);
  });

  it('reports every problem', () => {
    const p = validateDraft({
      title: '',
      statement: 'x'.repeat(2001),
      ownerAccountId: 'o',
      issueKeys: ['not-a-key'],
      tripwires: [
        { label: 'm', source: { kind: 'METRIC', metricKey: 'Bad Key' }, op: 'lt', threshold: 1 },
        { label: 'j', source: { kind: 'JQL_COUNT', jql: 'assignee = currentUser()' }, op: 'gt', threshold: 1 },
        { label: 'n', source: { kind: 'METRIC', metricKey: 'ok' }, op: 'lt', threshold: NaN },
      ],
    });
    expect(p).toEqual(
      expect.arrayContaining([
        'Title is required.',
        'Decision must be at most 2000 characters.',
        '"not-a-key" is not a Jira issue key.',
        'Tripwire 1: metric key must match ^[a-z0-9._-]{1,64}$.',
        expect.stringMatching(/^Tripwire 2: JQL must not depend on who runs it/),
        'Tripwire 3: threshold must be a number.',
      ]),
    );
  });

  it('requires at least one and at most five tripwires', () => {
    expect(validateDraft(noCacheDraft({ tripwires: [] }))).toContain(
      'Add at least one tripwire: what would make you change your mind?',
    );
    const six = Array.from({ length: 6 }, () => noCacheDraft().tripwires[0]);
    expect(validateDraft(noCacheDraft({ tripwires: six }))).toContain('At most 5 tripwires.');
  });

  it('jqlProblem allows normal JQL', () => {
    expect(jqlProblem('project = SHOP AND labels = perf')).toBeUndefined();
    expect(jqlProblem('watcher = foo')).toBeDefined();
  });
});

describe('parseMetricPayload', () => {
  const now = T0;
  it('parses a valid body', () => {
    const r = parseMetricPayload('{"metric":"checkout.p95_ms","value":248,"id":"evt-1"}', now);
    expect(r).toEqual({ ok: true, sample: { metric: 'checkout.p95_ms', value: 248, id: 'evt-1', at: now.toISOString() } });
  });

  it.each([
    [undefined, 400],
    ['nope', 400],
    ['[]', 400],
    ['{"metric":"Bad","value":1}', 400],
    ['{"metric":"ok","value":"1"}', 400],
    ['{"metric":"ok","value":1,"at":"2099-01-01T00:00:00Z"}', 400],
    [JSON.stringify({ metric: 'ok', value: 1, pad: 'x'.repeat(5000) }), 413],
  ])('rejects %s with %d', (body, status) => {
    const r = parseMetricPayload(body as string | undefined, now);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.status).toBe(status);
  });

  it('bearer check', () => {
    expect(bearerMatches('Bearer s3cret', 's3cret')).toBe(true);
    expect(bearerMatches('bearer s3cret', 's3cret')).toBe(true);
    expect(bearerMatches('Bearer wrong', 's3cret')).toBe(false);
    expect(bearerMatches(undefined, 's3cret')).toBe(false);
    expect(bearerMatches('Bearer s3cret', '')).toBe(false);
  });

  it('headerValue reads Forge header arrays case-insensitively', () => {
    expect(headerValue({ authorization: ['Bearer x'] }, 'Authorization')).toBe('Bearer x');
  });
});

describe('tripCommentAdf', () => {
  it('contains the evidence, a mention and the trip marker', () => {
    let d = noCacheDecision();
    d = evaluateDecision(d, { tw1: obs(120) }, at(0), tripIds).decision;
    d = evaluateDecision(d, { tw1: obs(248, 1) }, at(1), tripIds).decision;
    const adf = tripCommentAdf(d, d.openTrip!, d.page.url);
    const s = JSON.stringify(adf);
    expect(s).toContain('rose from 120 to 248 ms');
    expect(s).toContain('"type":"mention"');
    expect(adfHasTripMarker(adf, d.openTrip!.tripId)).toBe(true);
    expect(adfHasTripMarker(adf, 'other')).toBe(false);
    expect(s).not.toContain('invalidation risk');
  });
});
