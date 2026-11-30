// Domain types for Decision Tripwire. Pure data: no Forge imports anywhere in src/core.

export type Op = 'lt' | 'lte' | 'gt' | 'gte' | 'eq' | 'neq';

export type Source =
  | { kind: 'METRIC'; metricKey: string; unit?: string }
  | { kind: 'JQL_COUNT'; jql: string }
  | { kind: 'ISSUE_FIELD'; issueKey: string; fieldId: string; unit?: string }
  // DATE is stored as "now (epoch ms) holds while lt revisitBy (epoch ms)".
  | { kind: 'DATE'; revisitBy: string };

export type SourceKind = Source['kind'];

export interface Condition {
  op: Op;
  threshold: number;
}

export interface Observation {
  value: number | null;
  at: string; // ISO timestamp of when the value was true
  sampleId?: string; // producer event id, used to ignore retried pushes
  error?: string;
}

export type TripwireState = 'HOLDING' | 'BREACHED' | 'UNKNOWN';

export interface Tripwire {
  id: string;
  label: string;
  source: Source;
  holdsWhile: Condition;
  sustain: number; // consecutive breaching observations before BREACHED
  baseline?: Observation; // first successful observation, never overwritten
  last?: Observation; // latest observation, successful or not
  lastSuccess?: Observation; // latest observation with a value
  breachStreak: number;
  state: TripwireState;
  samples: Observation[]; // newest last, capped
  seenSampleIds: string[]; // capped
}

export type DecisionStatus = 'HOLDING' | 'TRIPPED' | 'IN_REVIEW' | 'RETIRED';

export interface Trip {
  tripId: string;
  openedAt: string;
  tripwireId: string;
  label: string;
  op: Op;
  threshold: number;
  sourceKind: SourceKind;
  unit?: string;
  baseline: number | null;
  observed: number | null;
  notified: Record<string, string>; // issueKey -> Jira comment id
  sentence?: string; // evidence sentence frozen when the trip opened (UTC dates)
  closedAt?: string;
  resolution?: 'REAFFIRMED' | 'REVISED';
}

export type DecisionEventType =
  | 'CREATED'
  | 'TRIPPED'
  | 'ALSO_BREACHED'
  | 'REVIEW_STARTED'
  | 'REAFFIRMED'
  | 'REVISED'
  | 'SOURCE_ERROR'
  | 'NOTIFIED'
  | 'LINKED'
  | 'UNLINKED';

export interface DecisionEvent {
  type: DecisionEventType;
  at: string;
  by?: string;
  tripwireId?: string;
  tripId?: string;
  note?: string;
  value?: number | null;
  issueKey?: string;
}

export interface PageRef {
  contentId: string;
  localId?: string;
  title?: string;
  url?: string;
  spaceKey?: string;
}

export interface Decision {
  id: string;
  title: string;
  statement: string;
  rationale?: string;
  ownerAccountId: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  status: DecisionStatus;
  page: PageRef;
  issueKeys: string[];
  tripwires: Tripwire[];
  openTrip?: Trip;
  trips: Trip[]; // closed trips, newest first, capped
  history: DecisionEvent[]; // newest first, capped
  supersededBy?: string;
}

export const LIMITS = {
  tripwires: 5,
  issues: 20,
  title: 200,
  statement: 2000,
  rationale: 2000,
  note: 1000,
  label: 120,
  jql: 1000,
  history: 50,
  samples: 20,
  seenSampleIds: 200,
  closedTrips: 10,
  jqlCountCap: 1000,
  payloadBytes: 4096,
} as const;

// How long an observation stays trustworthy, per source kind.
export const STALE_AFTER_MS: Record<SourceKind, number> = {
  METRIC: 24 * 60 * 60 * 1000,
  JQL_COUNT: 3 * 60 * 60 * 1000,
  ISSUE_FIELD: 3 * 60 * 60 * 1000,
  DATE: Number.POSITIVE_INFINITY,
};

export class DomainError extends Error {
  constructor(message: string, public readonly details: string[] = []) {
    super(message);
    this.name = 'DomainError';
  }
}
