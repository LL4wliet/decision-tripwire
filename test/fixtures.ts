import { buildDecision, DecisionDraft } from '../src/core/validate';
import { Decision, Observation } from '../src/core/types';

export const T0 = new Date('2026-12-01T10:00:00.000Z');
export const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

export function noCacheDraft(overrides: Partial<DecisionDraft> = {}): DecisionDraft {
  return {
    title: 'No cache layer in front of checkout',
    statement: 'We will not add Redis in front of the checkout service.',
    rationale: 'p95 is 120 ms; a cache adds invalidation risk for little gain.',
    ownerAccountId: 'owner-1',
    issueKeys: ['SHOP-12'],
    tripwires: [
      {
        label: 'Checkout p95 latency',
        source: { kind: 'METRIC', metricKey: 'checkout.p95_ms', unit: 'ms' },
        op: 'lt',
        threshold: 200,
      },
      {
        label: 'Open checkout-perf bugs',
        source: { kind: 'JQL_COUNT', jql: 'project = SHOP AND labels = checkout-perf AND statusCategory != Done' },
        op: 'lte',
        threshold: 5,
      },
    ],
    ...overrides,
  };
}

export function noCacheDecision(overrides: Partial<DecisionDraft> = {}): Decision {
  return buildDecision(noCacheDraft(overrides), {
    id: 'd1',
    tripwireId: (i) => `tw${i + 1}`,
    actor: 'author-1',
    page: { contentId: '1001', localId: 'm1', title: 'ADR-7', url: 'https://x.atlassian.net/wiki/x/1001' },
    now: T0,
  });
}

export const obs = (value: number | null, minutes = 0, extra: Partial<Observation> = {}): Observation => ({
  value,
  at: at(minutes).toISOString(),
  ...extra,
});

let n = 0;
export const tripIds = () => `trip-${++n}`;
