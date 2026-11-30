import { OP_SYMBOL } from './compare';
import { Decision, Op, Trip, Tripwire } from './types';

export function fmtNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const rounded = Math.round(n * 100) / 100;
  return rounded.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function fmtDate(ms: number, timeZone = 'UTC'): string {
  return new Date(ms).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone,
  });
}

function withUnit(n: number, unit?: string): string {
  if (!unit) return fmtNumber(n);
  return unit === '%' ? `${fmtNumber(n)}%` : `${fmtNumber(n)} ${unit}`;
}

function unitOf(tw: Tripwire): string | undefined {
  return 'unit' in tw.source ? tw.source.unit : undefined;
}

/** "Checkout p95 latency < 200 ms" / "Revisit by 1 Mar 2027". */
export function conditionSentence(tw: Tripwire, timeZone = 'UTC'): string {
  if (tw.source.kind === 'DATE') return `Revisit by ${fmtDate(tw.holdsWhile.threshold, timeZone)}`;
  return `${tw.label} ${OP_SYMBOL[tw.holdsWhile.op]} ${withUnit(tw.holdsWhile.threshold, unitOf(tw))}`;
}

export function valueText(tw: Tripwire, value: number | null | undefined, timeZone = 'UTC'): string {
  if (value === null || value === undefined) return '—';
  if (tw.source.kind === 'DATE') return fmtDate(value, timeZone);
  return withUnit(value, unitOf(tw));
}

function breachPhrase(op: Op, observed: number, threshold: number, unit?: string): string {
  const gap = Math.abs(observed - threshold);
  switch (op) {
    case 'lt':
    case 'lte':
      return `${gap === 0 ? 'at' : `${withUnit(gap, unit)} past`} the agreed limit of ${OP_SYMBOL[op]} ${withUnit(threshold, unit)}`;
    case 'gt':
    case 'gte':
      return `${gap === 0 ? 'at' : `${withUnit(gap, unit)} below`} the agreed floor of ${OP_SYMBOL[op]} ${withUnit(threshold, unit)}`;
    default:
      return `outside the agreed condition (${OP_SYMBOL[op]} ${withUnit(threshold, unit)})`;
  }
}

function reliesOn(issueKeys: string[]): string {
  if (issueKeys.length === 0) return '';
  if (issueKeys.length === 1) return ` ${issueKeys[0]} relies on this decision.`;
  if (issueKeys.length <= 3) {
    return ` ${issueKeys.slice(0, -1).join(', ')} and ${issueKeys[issueKeys.length - 1]} rely on this decision.`;
  }
  return ` ${issueKeys.length} work items rely on this decision.`;
}

/**
 * The one sentence shown above review controls, in the Jira comment and returned to Rovo:
 * "Checkout p95 latency rose from 120 to 248 ms — 48 ms past the agreed limit of < 200 ms.
 *  PROJ-12 relies on this decision."
 */
export function tripSentence(trip: Trip, issueKeys: string[], timeZone = 'UTC'): string {
  const { label, op, threshold, unit, baseline, observed } = trip;
  let core: string;
  if (trip.sourceKind === 'DATE') {
    core = `The agreed revisit date (${fmtDate(threshold, timeZone)}) has passed.`;
  } else if (observed === null) {
    core = `${label} no longer meets ${OP_SYMBOL[op]} ${withUnit(threshold, unit)}.`;
  } else if (baseline === null || baseline === observed) {
    core = `${label} is now ${withUnit(observed, unit)} — ${breachPhrase(op, observed, threshold, unit)}.`;
  } else {
    const verb = observed > baseline ? 'rose' : 'fell';
    const from = unit && unit !== '%' ? fmtNumber(baseline) : withUnit(baseline, unit);
    core = `${label} ${verb} from ${from} to ${withUnit(observed, unit)} — ${breachPhrase(op, observed, threshold, unit)}.`;
  }
  return core + reliesOn(issueKeys);
}

export function evidenceSentence(d: Decision, timeZone = 'UTC'): string | undefined {
  if (!d.openTrip) return undefined;
  return d.openTrip.sentence ?? tripSentence(d.openTrip, d.issueKeys, timeZone);
}
