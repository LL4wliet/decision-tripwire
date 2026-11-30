// Read models shared by every surface (macro, issue panel, register, Rovo, MCP) so they all
// say exactly the same thing about a decision.
import { displayStatus, DisplayStatus, freshness, Freshness } from './evaluate';
import { conditionSentence, evidenceSentence, valueText } from './evidence';
import { Decision, DecisionEvent, Trip, TripwireState } from './types';

export interface TripwireView {
  id: string;
  label: string;
  kind: string;
  condition: string;
  baseline: string;
  current: string;
  state: TripwireState;
  freshness: Freshness;
  lastCheckedAt?: string;
  error?: string;
  samples: number[];
  threshold: number;
  op: string;
  isTripCause: boolean;
}

export interface DecisionView {
  id: string;
  title: string;
  statement: string;
  rationale?: string;
  ownerAccountId: string;
  status: DisplayStatus;
  statusText: string;
  evidence?: string;
  pageUrl?: string;
  pageTitle?: string;
  issueKeys: string[];
  tripwires: TripwireView[];
  openTrip?: Trip;
  history: DecisionEvent[];
  supersededBy?: string;
  createdAt: string;
  updatedAt: string;
}

export const STATUS_TEXT: Record<DisplayStatus, string> = {
  HOLDING: 'Holding',
  HOLDING_UNVERIFIED: 'Holding (unverified)',
  TRIPPED: 'Tripped',
  IN_REVIEW: 'In review',
  RETIRED: 'Retired',
};

export function toView(d: Decision, now: Date, timeZone = 'UTC'): DecisionView {
  const status = displayStatus(d, now);
  return {
    id: d.id,
    title: d.title,
    statement: d.statement,
    rationale: d.rationale,
    ownerAccountId: d.ownerAccountId,
    status,
    statusText: STATUS_TEXT[status],
    evidence: evidenceSentence(d, timeZone),
    pageUrl: d.page.url,
    pageTitle: d.page.title,
    issueKeys: d.issueKeys,
    tripwires: d.tripwires.map((tw) => ({
      id: tw.id,
      label: tw.label,
      kind: tw.source.kind,
      condition: conditionSentence(tw, timeZone),
      baseline: valueText(tw, tw.baseline?.value, timeZone),
      current:
        tw.source.kind === 'DATE'
          ? valueText(tw, now.getTime(), timeZone)
          : valueText(tw, tw.lastSuccess?.value, timeZone),
      state: tw.state,
      freshness: freshness(tw, now),
      lastCheckedAt: tw.last?.at,
      error: tw.state === 'UNKNOWN' ? tw.last?.error : undefined,
      samples: tw.samples.map((s) => s.value).filter((v): v is number => typeof v === 'number'),
      threshold: tw.holdsWhile.threshold,
      op: tw.holdsWhile.op,
      isTripCause: d.openTrip?.tripwireId === tw.id,
    })),
    openTrip: d.openTrip,
    history: d.history.slice(0, 15),
    supersededBy: d.supersededBy,
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
  };
}

/** Compact shape for Rovo / MCP: plain sentences an agent can quote. */
export function toAgentSummary(d: Decision, now: Date, visibleIssueKeys: string[] = d.issueKeys) {
  const v = toView(d, now);
  return {
    id: v.id,
    title: v.title,
    status: v.statusText,
    decision: v.statement,
    whyItWasDecided: v.rationale,
    evidence: v.evidence,
    assumptions: v.tripwires.map((t) => ({
      assumption: t.condition,
      atDecisionTime: t.baseline,
      now: t.current,
      holds: t.state === 'HOLDING' && t.freshness === 'FRESH',
      dataStatus: t.state === 'UNKNOWN' ? `error: ${t.error ?? 'unknown'}` : t.freshness.toLowerCase(),
      brokeThisDecision: t.isTripCause,
    })),
    reliedOnBy: v.issueKeys.filter((k) => visibleIssueKeys.includes(k)),
    decisionRecord: v.pageUrl,
    supersededBy: v.supersededBy,
    lastChanged: v.updatedAt,
  };
}
