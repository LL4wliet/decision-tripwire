// Confluence macro: record a decision with its tripwires, then show whether it still holds.
import React, { useEffect, useRef, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  DatePicker,
  Heading,
  HelperMessage,
  Inline,
  Label,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  User,
  UserPicker,
  xcss,
} from '@forge/react';
import type { DecisionView } from '../core/view';
import type { DecisionDraft, TripwireDraft } from '../core/validate';
import { startOfDayIn } from '../core/time';
import {
  ActionError,
  Affected,
  ago,
  call,
  ErrorBox,
  EvidenceBanner,
  History,
  Person,
  ReviewControls,
  StatusLozenge,
  Trend,
  TripwireTable,
  useTimeZone,
} from './shared';

type Issue = { key: string; summary: string; status: string; url?: string };
type ViewState = { mode: 'view'; view: DecisionView; canAct: boolean; issues: Issue[] };
type SetupState = { mode: 'setup'; canEdit: boolean; accountId: string };
type State = ViewState | SetupState;

const POLL_MS = 10_000;
const POLL_FOR_MS = 5 * 60_000;

// ---------- Setup form ----------

type Kind = 'METRIC' | 'JQL_COUNT' | 'ISSUE_FIELD' | 'DATE';

interface TwForm {
  uid: number; // stable row identity, so removing a row never shifts typed text between rows
  kind: Kind;
  label: string;
  metricKey: string;
  unit: string;
  jql: string;
  issueKey: string;
  fieldId: string;
  revisitBy: string;
  op: string;
  threshold: string;
}

const KIND_OPTIONS = [
  { label: 'Metric pushed from monitoring', value: 'METRIC' },
  { label: 'Count of Jira issues (JQL)', value: 'JQL_COUNT' },
  { label: 'Number field on a Jira issue', value: 'ISSUE_FIELD' },
  { label: 'Revisit by a date', value: 'DATE' },
];

const OP_OPTIONS = [
  { label: 'stays below (<)', value: 'lt' },
  { label: 'stays at or below (≤)', value: 'lte' },
  { label: 'stays above (>)', value: 'gt' },
  { label: 'stays at or above (≥)', value: 'gte' },
  { label: 'stays equal to (=)', value: 'eq' },
  { label: 'stays different from (≠)', value: 'neq' },
];

let nextUid = 1;
const emptyTw = (): TwForm => ({
  uid: nextUid++,
  kind: 'METRIC',
  label: '',
  metricKey: '',
  unit: '',
  jql: '',
  issueKey: '',
  fieldId: '',
  revisitBy: '',
  op: 'lt',
  threshold: '',
});

function toDraftTripwire(t: TwForm, timeZone: string): TripwireDraft {
  const threshold = t.threshold.trim() === '' ? NaN : Number(t.threshold);
  switch (t.kind) {
    case 'METRIC':
      return { label: t.label, source: { kind: 'METRIC', metricKey: t.metricKey.trim(), unit: t.unit }, op: t.op as any, threshold };
    case 'JQL_COUNT':
      return { label: t.label, source: { kind: 'JQL_COUNT', jql: t.jql }, op: t.op as any, threshold };
    case 'ISSUE_FIELD':
      return {
        label: t.label,
        source: { kind: 'ISSUE_FIELD', issueKey: t.issueKey.trim().toUpperCase(), fieldId: t.fieldId.trim(), unit: t.unit },
        op: t.op as any,
        threshold,
      };
    case 'DATE':
      // The chosen day starts at local midnight for the person setting it, stored as an instant.
      return { label: t.label || 'Revisit date', source: { kind: 'DATE', revisitBy: t.revisitBy ? startOfDayIn(t.revisitBy, timeZone) : '' } };
  }
}

const card = xcss({
  padding: 'space.200',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'radius.medium',
});

function TripwireFields({ t, n, onChange, onRemove }: { t: TwForm; n: number; onChange: (t: TwForm) => void; onRemove?: () => void }) {
  const set = (patch: Partial<TwForm>) => onChange({ ...t, ...patch });
  const val = (e: any) => e.target.value as string;
  return (
    <Box xcss={card}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="xxsmall">Tripwire {n}</Heading>
          {onRemove ? (
            <Button appearance="subtle" onClick={onRemove}>
              Remove
            </Button>
          ) : null}
        </Inline>
        <Label labelFor={`kind-${n}`}>Watch</Label>
        <Select
          inputId={`kind-${n}`}
          options={KIND_OPTIONS}
          value={KIND_OPTIONS.find((o) => o.value === t.kind)}
          onChange={(o: any) => set({ kind: o.value })}
        />
        {t.kind !== 'DATE' ? (
          <>
            <Label labelFor={`label-${n}`}>Name of the assumption</Label>
            <Textfield id={`label-${n}`} placeholder="Checkout p95 latency" defaultValue={t.label} onChange={(e) => set({ label: val(e) })} />
          </>
        ) : null}
        {t.kind === 'METRIC' ? (
          <Inline space="space.100">
            <Stack space="space.050" grow="fill">
              <Label labelFor={`mk-${n}`}>Metric key</Label>
              <Textfield id={`mk-${n}`} placeholder="checkout.p95_ms" defaultValue={t.metricKey} onChange={(e) => set({ metricKey: val(e) })} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor={`unit-${n}`}>Unit</Label>
              <Textfield id={`unit-${n}`} placeholder="ms" defaultValue={t.unit} onChange={(e) => set({ unit: val(e) })} />
            </Stack>
          </Inline>
        ) : null}
        {t.kind === 'JQL_COUNT' ? (
          <>
            <Label labelFor={`jql-${n}`}>JQL</Label>
            <TextArea
              id={`jql-${n}`}
              isMonospaced
              placeholder="project = SHOP AND labels = checkout-perf AND statusCategory != Done"
              defaultValue={t.jql}
              onChange={(e: any) => set({ jql: val(e) })}
            />
            <HelperMessage>Counted every hour. Avoid currentUser(): checks don't run as you.</HelperMessage>
          </>
        ) : null}
        {t.kind === 'ISSUE_FIELD' ? (
          <Inline space="space.100">
            <Stack space="space.050" grow="fill">
              <Label labelFor={`ik-${n}`}>Issue key</Label>
              <Textfield id={`ik-${n}`} placeholder="SHOP-1" defaultValue={t.issueKey} onChange={(e) => set({ issueKey: val(e) })} />
            </Stack>
            <Stack space="space.050" grow="fill">
              <Label labelFor={`fid-${n}`}>Field id</Label>
              <Textfield id={`fid-${n}`} placeholder="customfield_10016" defaultValue={t.fieldId} onChange={(e) => set({ fieldId: val(e) })} />
            </Stack>
          </Inline>
        ) : null}
        {t.kind === 'DATE' ? (
          <>
            <Label labelFor={`date-${n}`}>Revisit by</Label>
            <DatePicker id={`date-${n}`} placeholder="Pick a date" value={t.revisitBy} onChange={(v) => set({ revisitBy: v })} />
          </>
        ) : (
          <Inline space="space.100">
            <Stack space="space.050" grow="fill">
              <Label labelFor={`op-${n}`}>The decision holds while it</Label>
              <Select inputId={`op-${n}`} options={OP_OPTIONS} value={OP_OPTIONS.find((o) => o.value === t.op)} onChange={(o: any) => set({ op: o.value })} />
            </Stack>
            <Stack space="space.050">
              <Label labelFor={`th-${n}`}>Limit</Label>
              <Textfield id={`th-${n}`} type="number" placeholder="200" defaultValue={t.threshold} onChange={(e) => set({ threshold: val(e) })} />
            </Stack>
          </Inline>
        )}
      </Stack>
    </Box>
  );
}

const EXAMPLE = {
  title: 'No cache layer in front of checkout',
  statement: 'We will not add Redis (or any cache) in front of the checkout service. Reads go straight to Postgres.',
  rationale: 'p95 checkout latency is ~120 ms, well inside our 200 ms SLO. A cache adds invalidation bugs on prices and stock for little gain.',
  tripwires: () => [
    { ...emptyTw(), kind: 'METRIC' as Kind, label: 'Checkout p95 latency', metricKey: 'checkout.p95_ms', unit: 'ms', op: 'lt', threshold: '200' },
    {
      ...emptyTw(),
      kind: 'JQL_COUNT' as Kind,
      label: 'Open checkout performance bugs',
      jql: 'labels = checkout-perf AND statusCategory != Done',
      op: 'lte',
      threshold: '5',
    },
    { ...emptyTw(), kind: 'DATE' as Kind, revisitBy: `${new Date().getFullYear() + 1}-03-01` },
  ],
};

function Setup({ state, onCreated }: { state: SetupState; onCreated: (s: State) => void }) {
  const tz = useTimeZone();
  const [title, setTitle] = useState('');
  const [statement, setStatement] = useState('');
  const [rationale, setRationale] = useState('');
  const [owner, setOwner] = useState(state.accountId);
  const [issues, setIssues] = useState('');
  const [tws, setTws] = useState<TwForm[]>([emptyTw()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError>();
  // Text inputs are uncontrolled (typing must not round-trip through the UI Kit bridge, which
  // drops fast keystrokes). Bumping formKey remounts them so "Fill with example" shows its values.
  const [formKey, setFormKey] = useState(0);

  if (!state.canEdit) {
    return <Text>No decision has been recorded in this macro yet. Someone who can edit the page can set it up.</Text>;
  }

  const useExample = () => {
    setTitle(EXAMPLE.title);
    setStatement(EXAMPLE.statement);
    setRationale(EXAMPLE.rationale);
    setTws(EXAMPLE.tripwires());
    setFormKey((k) => k + 1);
  };

  const save = async () => {
    setBusy(true);
    setError(undefined);
    const draft: DecisionDraft = {
      title,
      statement,
      rationale,
      ownerAccountId: owner,
      issueKeys: issues.split(/[\s,]+/).filter(Boolean),
      tripwires: tws.map((t) => toDraftTripwire(t, tz)),
    };
    try {
      onCreated(await call<State>('createDecision', { draft, timeZone: tz }));
    } catch (e) {
      setError(e as ActionError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="small">Record a decision, and what would change your mind</Heading>
        <Button appearance="subtle" onClick={useExample}>
          Fill with example
        </Button>
      </Inline>
      <Stack space="space.050">
        <Label labelFor="title">Title</Label>
        <Textfield key={`title-${formKey}`} id="title" placeholder="No cache layer in front of checkout" defaultValue={title} onChange={(e: any) => setTitle(e.target.value)} />
        <Label labelFor="statement">We decided</Label>
        <TextArea key={`statement-${formKey}`} id="statement" defaultValue={statement} onChange={(e: any) => setStatement(e.target.value)} />
        <Label labelFor="rationale">Because (optional)</Label>
        <TextArea key={`rationale-${formKey}`} id="rationale" defaultValue={rationale} onChange={(e: any) => setRationale(e.target.value)} />
        <UserPicker label="Owner" name="owner" defaultValue={state.accountId} onChange={(u: any) => u?.id && setOwner(u.id)} />
        <Label labelFor="issues">Work that relies on this decision (Jira keys, optional)</Label>
        <Textfield id="issues" placeholder="SHOP-12, SHOP-14" defaultValue={issues} onChange={(e: any) => setIssues(e.target.value)} />
      </Stack>
      <Heading size="xsmall">Tripwires: the decision should be reviewed when one of these breaks</Heading>
      {tws.map((t, i) => (
        <TripwireFields
          key={t.uid}
          t={t}
          n={i + 1}
          onChange={(next) => setTws(tws.map((x, j) => (j === i ? next : x)))}
          onRemove={tws.length > 1 ? () => setTws(tws.filter((_, j) => j !== i)) : undefined}
        />
      ))}
      <ErrorBox error={error} />
      <ButtonGroup>
        {tws.length < 5 ? (
          <Button onClick={() => setTws([...tws, emptyTw()])}>Add tripwire</Button>
        ) : null}
        <Button appearance="primary" onClick={save} isDisabled={busy}>
          {busy ? 'Saving…' : 'Save decision'}
        </Button>
      </ButtonGroup>
    </Stack>
  );
}

// ---------- Decision card ----------

function DecisionCard({ state, onChange }: { state: ViewState; onChange: (s: ViewState) => void }) {
  const tz = useTimeZone();
  const { view, canAct, issues } = state;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError>();

  const refresh = async (action: 'getDecision' | 'checkNow') => {
    setBusy(true);
    setError(undefined);
    try {
      const r = await call<Omit<ViewState, 'mode'>>(action, { id: view.id, timeZone: tz });
      onChange({ mode: 'view', ...r });
    } catch (e) {
      setError(e as ActionError);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.200">
      <Inline spread="space-between" alignBlock="center">
        <Inline space="space.100" alignBlock="center">
          <StatusLozenge view={view} />
          <Heading size="small">{view.title}</Heading>
        </Inline>
        <Inline space="space.100" alignBlock="center">
          <Text size="small" color="color.text.subtle">
            Owner
          </Text>
          <Person accountId={view.ownerAccountId} />
        </Inline>
      </Inline>
      <EvidenceBanner view={view} />
      <Text>{view.statement}</Text>
      {view.rationale ? (
        <Text size="small" color="color.text.subtle">
          Because: {view.rationale}
        </Text>
      ) : null}
      <TripwireTable view={view} />
      <Trend view={view} />
      <ReviewControls view={view} canAct={canAct} onChange={(r) => onChange({ mode: 'view', ...r })} />
      <Affected id={view.id} issues={issues} />
      <History view={view} />
      <ErrorBox error={error} />
      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" onClick={() => refresh('getDecision')} isDisabled={busy}>
          Refresh
        </Button>
        {canAct ? (
          <Button appearance="subtle" onClick={() => refresh('checkNow')} isDisabled={busy}>
            {busy ? 'Checking…' : 'Check sources now'}
          </Button>
        ) : null}
        <Text size="small" color="color.text.subtle">
          Updated {ago(view.updatedAt)}
        </Text>
      </Inline>
    </Stack>
  );
}

function App() {
  const tz = useTimeZone();
  const [state, setState] = useState<State>();
  const [error, setError] = useState<ActionError>();
  const started = useRef(Date.now());

  const load = () =>
    call<State>('getMacroState', { timeZone: tz }).then(
      (s) => {
        setState(s);
        setError(undefined);
      },
      (e) => setError(e as ActionError),
    );

  useEffect(() => {
    load();
  }, []);

  // While the page is open, refresh so a metric pushed from a terminal shows up without reload.
  useEffect(() => {
    if (state?.mode !== 'view') return;
    const timer = setInterval(() => {
      if (Date.now() - started.current > POLL_FOR_MS) {
        clearInterval(timer);
        return;
      }
      call<Omit<ViewState, 'mode'>>('getDecision', { id: state.view.id, timeZone: tz }).then(
        (r) => setState({ mode: 'view', ...r }),
        () => undefined,
      );
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [state?.mode, state?.mode === 'view' ? state.view.id : undefined]);

  if (error && !state) return <ErrorBox error={error} />;
  if (!state) return <Spinner label="Loading decision" />;
  if (state.mode === 'setup') return <Setup state={state} onCreated={setState} />;
  return <DecisionCard state={state} onChange={setState} />;
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
