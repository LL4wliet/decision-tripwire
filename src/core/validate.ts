import { isOp } from './compare';
import { Condition, Decision, LIMITS, Op, PageRef, Source, Tripwire } from './types';

export const METRIC_KEY_RE = /^[a-z0-9._-]{1,64}$/;
export const ISSUE_KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/;
const FIELD_ID_RE = /^(customfield_\d{1,10}|[a-zA-Z]{1,40})$/;

// JQL whose result depends on who runs it. Scheduled checks run as the app, so these would
// silently mean something different from what the author saw.
const CALLER_RELATIVE_JQL = [
  /currentuser\s*\(/i,
  /currentlogin\s*\(/i,
  /lastlogin\s*\(/i,
  /issuehistory\s*\(/i,
  /watchedissues\s*\(/i,
  /votedissues\s*\(/i,
  /myapproval\s*\(/i,
  /mypending\s*\(/i,
  /\bwatcher\s*=/i,
];

export interface TripwireDraft {
  label: string;
  source: Source;
  op?: Op;
  threshold?: number;
  sustain?: number;
}

export interface DecisionDraft {
  title: string;
  statement: string;
  rationale?: string;
  ownerAccountId: string;
  issueKeys: string[];
  tripwires: TripwireDraft[];
}

export function jqlProblem(jql: string): string | undefined {
  const trimmed = jql.trim();
  if (!trimmed) return 'JQL is required.';
  if (trimmed.length > LIMITS.jql) return `JQL must be at most ${LIMITS.jql} characters.`;
  if (CALLER_RELATIVE_JQL.some((re) => re.test(trimmed))) {
    return 'JQL must not depend on who runs it (for example currentUser()); checks run on a schedule.';
  }
  return undefined;
}

function textProblem(name: string, value: unknown, max: number, required: boolean): string | undefined {
  if (value === undefined || value === null || value === '') {
    return required ? `${name} is required.` : undefined;
  }
  if (typeof value !== 'string') return `${name} must be text.`;
  if (required && !value.trim()) return `${name} is required.`;
  if (value.length > max) return `${name} must be at most ${max} characters.`;
  return undefined;
}

function tripwireProblems(t: TripwireDraft, n: number): string[] {
  const p: string[] = [];
  const where = `Tripwire ${n}`;
  const labelProblem = textProblem(`${where} label`, t.label, LIMITS.label, true);
  if (labelProblem) p.push(labelProblem);
  const s = t.source as Source | undefined;
  if (!s || typeof s !== 'object') return [...p, `${where}: source is required.`];
  switch (s.kind) {
    case 'METRIC':
      if (!METRIC_KEY_RE.test(s.metricKey ?? '')) {
        p.push(`${where}: metric key must match ${METRIC_KEY_RE.source}.`);
      }
      break;
    case 'JQL_COUNT': {
      const j = jqlProblem(s.jql ?? '');
      if (j) p.push(`${where}: ${j}`);
      break;
    }
    case 'ISSUE_FIELD':
      if (!ISSUE_KEY_RE.test(s.issueKey ?? '')) p.push(`${where}: issue key is not valid.`);
      if (!FIELD_ID_RE.test(s.fieldId ?? '')) p.push(`${where}: field id is not valid.`);
      break;
    case 'DATE':
      // An instant with an explicit offset, so the deadline means the same moment for everyone.
      if (!/(Z|[+-]\d{2}:?\d{2})$/.test(s.revisitBy ?? '') || !Number.isFinite(Date.parse(s.revisitBy ?? ''))) {
        p.push(`${where}: revisit date must be an ISO instant with a time zone offset.`);
      }
      break;
    default:
      p.push(`${where}: unknown source.`);
  }
  if (s.kind !== 'DATE') {
    if (!isOp(t.op)) p.push(`${where}: comparison is required.`);
    if (typeof t.threshold !== 'number' || !Number.isFinite(t.threshold)) {
      p.push(`${where}: threshold must be a number.`);
    }
  }
  if (t.sustain !== undefined && (!Number.isInteger(t.sustain) || t.sustain < 1 || t.sustain > 10)) {
    p.push(`${where}: sustain must be a whole number from 1 to 10.`);
  }
  return p;
}

export function validateDraft(draft: DecisionDraft): string[] {
  const p: string[] = [];
  const add = (x: string | undefined) => x && p.push(x);
  add(textProblem('Title', draft.title, LIMITS.title, true));
  add(textProblem('Decision', draft.statement, LIMITS.statement, true));
  add(textProblem('Rationale', draft.rationale, LIMITS.rationale, false));
  add(textProblem('Owner', draft.ownerAccountId, 128, true));
  const issues = Array.isArray(draft.issueKeys) ? draft.issueKeys : [];
  if (issues.length > LIMITS.issues) p.push(`At most ${LIMITS.issues} linked work items.`);
  for (const k of issues) if (!ISSUE_KEY_RE.test(k)) p.push(`"${k}" is not a Jira issue key.`);
  const tws = Array.isArray(draft.tripwires) ? draft.tripwires : [];
  if (tws.length === 0) p.push('Add at least one tripwire: what would make you change your mind?');
  if (tws.length > LIMITS.tripwires) p.push(`At most ${LIMITS.tripwires} tripwires.`);
  tws.slice(0, LIMITS.tripwires).forEach((t, i) => p.push(...tripwireProblems(t, i + 1)));
  return p;
}

function conditionFor(t: TripwireDraft): Condition {
  if (t.source.kind === 'DATE') return { op: 'lt', threshold: Date.parse(t.source.revisitBy) };
  return { op: t.op as Op, threshold: t.threshold as number };
}

/** Builds a new decision from a draft that already passed validateDraft. */
export function buildDecision(
  draft: DecisionDraft,
  opts: { id: string; tripwireId: (i: number) => string; actor: string; page: PageRef; now: Date },
): Decision {
  const at = opts.now.toISOString();
  const tripwires: Tripwire[] = draft.tripwires.map((t, i) => ({
    id: opts.tripwireId(i),
    label: t.label.trim(),
    source: normaliseSource(t.source),
    holdsWhile: conditionFor(t),
    sustain: t.sustain ?? 1,
    breachStreak: 0,
    state: 'HOLDING',
    samples: [],
    seenSampleIds: [],
  }));
  return {
    id: opts.id,
    title: draft.title.trim(),
    statement: draft.statement.trim(),
    rationale: draft.rationale?.trim() || undefined,
    ownerAccountId: draft.ownerAccountId,
    createdBy: opts.actor,
    createdAt: at,
    updatedAt: at,
    status: 'HOLDING',
    page: opts.page,
    issueKeys: [...new Set(draft.issueKeys)],
    tripwires,
    trips: [],
    history: [{ type: 'CREATED', at, by: opts.actor }],
  };
}

function normaliseSource(s: Source): Source {
  switch (s.kind) {
    case 'METRIC':
      return { kind: 'METRIC', metricKey: s.metricKey, unit: s.unit?.trim() || undefined };
    case 'JQL_COUNT':
      return { kind: 'JQL_COUNT', jql: s.jql.trim() };
    case 'ISSUE_FIELD':
      return { kind: 'ISSUE_FIELD', issueKey: s.issueKey, fieldId: s.fieldId, unit: s.unit?.trim() || undefined };
    case 'DATE':
      return { kind: 'DATE', revisitBy: new Date(Date.parse(s.revisitBy)).toISOString() };
  }
}
