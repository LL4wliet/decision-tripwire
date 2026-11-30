// Shared UI Kit pieces used by the macro, issue panel and register page.
import React, { useEffect, useState } from 'react';
import {
  Box,
  Button,
  ButtonGroup,
  DatePicker,
  DynamicTable,
  Form,
  Heading,
  Inline,
  Label,
  LineChart,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Stack,
  Strong,
  Text,
  TextArea,
  Textfield,
  User,
  xcss,
  useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import type { DecisionView, TripwireView } from '../core/view';
import { startOfDayIn } from '../core/time';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string; details?: string[] };

export interface ActionError {
  error: string;
  details?: string[];
}

/** Calls a resolver and unwraps our { ok, data } envelope. */
export async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  const r = (await invoke(name, payload)) as Result<T>;
  if (!r || !r.ok) {
    const err: ActionError = { error: r?.error ?? 'Something went wrong.', details: r && !r.ok ? r.details : undefined };
    throw err;
  }
  return r.data;
}

export function useTimeZone(): string {
  const ctx = useProductContext() as { timezone?: string } | undefined;
  return ctx?.timezone ?? 'UTC';
}

const REMOVED_ACCOUNT = 'removed-account';

/** An Atlassian user, or "Former user" once their account was closed and erased. */
export function Person({ accountId }: { accountId?: string }) {
  if (!accountId) return null;
  if (accountId === REMOVED_ACCOUNT) {
    return (
      <Text size="small" color="color.text.subtle">
        Former user
      </Text>
    );
  }
  return <User accountId={accountId} />;
}

export function ErrorBox({ error }: { error?: ActionError }) {
  if (!error) return null;
  return (
    <SectionMessage appearance="error" title={error.error}>
      {error.details?.length ? (
        <Stack space="space.050">
          {error.details.map((d) => (
            <Text key={d}>• {d}</Text>
          ))}
        </Stack>
      ) : null}
    </SectionMessage>
  );
}

const STATUS_APPEARANCE: Record<string, 'success' | 'removed' | 'inprogress' | 'default' | 'moved'> = {
  HOLDING: 'success',
  HOLDING_UNVERIFIED: 'moved',
  TRIPPED: 'removed',
  IN_REVIEW: 'inprogress',
  RETIRED: 'default',
};

export function StatusLozenge({ view }: { view: Pick<DecisionView, 'status' | 'statusText'> }) {
  return (
    <Lozenge appearance={STATUS_APPEARANCE[view.status]} isBold>
      {view.statusText}
    </Lozenge>
  );
}

function tripwireStateLozenge(t: TripwireView) {
  if (t.state === 'BREACHED') return <Lozenge appearance="removed">Broken</Lozenge>;
  if (t.state === 'UNKNOWN') return <Lozenge appearance="moved">Can't read</Lozenge>;
  if (t.freshness === 'AWAITING') return <Lozenge appearance="moved">Awaiting data</Lozenge>;
  if (t.freshness === 'STALE') return <Lozenge appearance="moved">Stale</Lozenge>;
  return <Lozenge appearance="success">Holds</Lozenge>;
}

export function ago(iso: string | undefined): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

const KIND_TEXT: Record<string, string> = {
  METRIC: 'Metric',
  JQL_COUNT: 'Jira count',
  ISSUE_FIELD: 'Jira field',
  DATE: 'Date',
};

export function TripwireTable({ view }: { view: DecisionView }) {
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'a', content: 'Assumption' },
          { key: 'b', content: 'At decision time' },
          { key: 'n', content: 'Now' },
          { key: 's', content: 'State' },
          { key: 'c', content: 'Checked' },
        ],
      }}
      rows={view.tripwires.map((t) => ({
        key: t.id,
        isHighlighted: t.isTripCause,
        cells: [
          {
            key: 'a',
            content: (
              <Stack space="space.025">
                <Text>{t.isTripCause ? <Strong>{t.condition}</Strong> : t.condition}</Text>
                <Text size="small" color="color.text.subtle">
                  {KIND_TEXT[t.kind] ?? t.kind}
                  {t.error ? ` · ${t.error}` : ''}
                </Text>
              </Stack>
            ),
          },
          { key: 'b', content: t.baseline },
          { key: 'n', content: t.isTripCause ? <Strong>{t.current}</Strong> : t.current },
          { key: 's', content: tripwireStateLozenge(t) },
          { key: 'c', content: t.kind === 'DATE' ? '—' : ago(t.lastCheckedAt) },
        ],
      }))}
    />
  );
}

/** Line of recent values for the tripwire that caused the trip (or the first metric). */
export function Trend({ view }: { view: DecisionView }) {
  const t = view.tripwires.find((x) => x.isTripCause) ?? view.tripwires.find((x) => x.kind === 'METRIC');
  if (!t || t.samples.length < 2) return null;
  const data = t.samples.flatMap((v, i) => [
    [i + 1, v, t.label],
    [i + 1, t.threshold, 'Agreed limit'],
  ]);
  return <LineChart data={data} xAccessor={0} yAccessor={1} colorAccessor={2} height={220} title={`${t.label}: recent values`} />;
}

const EVENT_TEXT: Record<string, string> = {
  CREATED: 'Decision recorded',
  TRIPPED: 'Tripped',
  ALSO_BREACHED: 'Another assumption broke',
  REVIEW_STARTED: 'Review started',
  REAFFIRMED: 'Reaffirmed',
  REVISED: 'Revised and retired',
  SOURCE_ERROR: 'Could not read a source',
  NOTIFIED: 'Told dependent work',
  LINKED: 'Work linked',
  UNLINKED: 'Work unlinked',
};

export function History({ view }: { view: DecisionView }) {
  if (view.history.length === 0) return null;
  return (
    <Stack space="space.075">
      <Heading size="xsmall">History</Heading>
      {view.history.slice(0, 8).map((e, i) => (
        <Inline key={`${e.at}-${i}`} space="space.100" alignBlock="center">
          <Text size="small" color="color.text.subtle">
            {ago(e.at)}
          </Text>
          <Text size="small">
            {EVENT_TEXT[e.type] ?? e.type}
            {e.issueKey ? ` · ${e.issueKey}` : ''}
            {e.note ? ` · “${e.note}”` : ''}
          </Text>
          <Person accountId={e.by} />
        </Inline>
      ))}
    </Stack>
  );
}

const evidenceBox = xcss({ paddingBlock: 'space.050' });

export function EvidenceBanner({ view }: { view: DecisionView }) {
  if (view.status === 'TRIPPED' || view.status === 'IN_REVIEW') {
    return (
      <SectionMessage
        appearance="error"
        title={view.status === 'IN_REVIEW' ? 'Tripped: review in progress' : 'This decision has tripped'}
      >
        <Box xcss={evidenceBox}>
          <Text>{view.evidence}</Text>
        </Box>
      </SectionMessage>
    );
  }
  if (view.status === 'HOLDING_UNVERIFIED') {
    const t = view.tripwires.find((x) => x.state === 'UNKNOWN' || x.freshness !== 'FRESH');
    return (
      <SectionMessage appearance="warning" title="Holding, but not every assumption is verified">
        <Text>
          {t
            ? `${t.condition}: ${t.state === 'UNKNOWN' ? `can't read the source${t.error ? ` (${t.error})` : ''}` : t.freshness === 'AWAITING' ? 'no data received yet' : 'data is stale'}.`
            : 'Some data is missing.'}
        </Text>
      </SectionMessage>
    );
  }
  if (view.status === 'RETIRED') {
    return (
      <SectionMessage appearance="information" title="Retired">
        <Text>
          This decision was revised.{' '}
          {view.supersededBy ? <Link href={view.supersededBy}>See the decision that replaced it.</Link> : null}
        </Text>
      </SectionMessage>
    );
  }
  return null;
}

/** Start review / Reaffirm / Revise controls, shown to the owner and page editors. */
export function ReviewControls({
  view,
  canAct,
  onChange,
}: {
  view: DecisionView;
  canAct: boolean;
  onChange: (next: any) => void;
}) {
  const tz = useTimeZone();
  const [modal, setModal] = useState<'reaffirm' | 'revise' | undefined>();
  const [note, setNote] = useState('');
  const [link, setLink] = useState('');
  const [thresholds, setThresholds] = useState<Record<string, string>>({});
  const [dates, setDates] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError>();

  if (!canAct || view.status === 'RETIRED') return null;
  const open = view.status === 'TRIPPED' || view.status === 'IN_REVIEW';

  const run = async (name: string, payload: Record<string, unknown>) => {
    setBusy(true);
    setError(undefined);
    try {
      onChange(await call(name, { id: view.id, timeZone: tz, ...payload }));
      setModal(undefined);
      setNote('');
    } catch (e) {
      setError(e as ActionError);
    } finally {
      setBusy(false);
    }
  };

  const numericThresholds = () => {
    const out: Record<string, number> = {};
    for (const [id, v] of Object.entries(thresholds)) if (v.trim() !== '') out[id] = Number(v);
    for (const [id, v] of Object.entries(dates)) if (v) out[id] = Date.parse(startOfDayIn(v, tz));
    return out;
  };

  return (
    <Stack space="space.100">
      {!modal ? <ErrorBox error={error} /> : null}
      <ButtonGroup>
        {view.status === 'TRIPPED' ? (
          <Button appearance="primary" isDisabled={busy} onClick={() => run('startReview', {})}>
            Start review
          </Button>
        ) : null}
        {open ? (
          <Button appearance={view.status === 'IN_REVIEW' ? 'primary' : 'default'} onClick={() => setModal('reaffirm')}>
            Reaffirm…
          </Button>
        ) : null}
        <Button appearance={open ? 'warning' : 'subtle'} onClick={() => setModal('revise')}>
          Revise and retire…
        </Button>
      </ButtonGroup>
      <ModalTransition>
        {modal === 'reaffirm' ? (
          <Modal onClose={() => setModal(undefined)}>
            <Form onSubmit={() => run('reaffirm', { note, thresholds: numericThresholds() })}>
              <ModalHeader>
                <ModalTitle>Reaffirm this decision</ModalTitle>
              </ModalHeader>
              <ModalBody>
                <Stack space="space.150">
                  <Text>
                    Keep the decision. Every assumption must hold today, so if a limit changed, set the new limit here.
                  </Text>
                  {view.tripwires
                    .filter((t) => t.kind === 'DATE')
                    .map((t) => (
                      <Stack key={t.id} space="space.050">
                        <Label labelFor={`date-${t.id}`}>New revisit date (optional, currently {t.condition.replace(/^Revisit by /, '')})</Label>
                        <DatePicker
                          id={`date-${t.id}`}
                          placeholder="Keep the current date"
                          value={dates[t.id] ?? ''}
                          onChange={(v: string) => setDates({ ...dates, [t.id]: v })}
                        />
                      </Stack>
                    ))}
                  {view.tripwires
                    .filter((t) => t.kind !== 'DATE')
                    .map((t) => (
                      <Stack key={t.id} space="space.050">
                        <Label labelFor={`th-${t.id}`}>
                          {t.condition} (now {t.current})
                        </Label>
                        <Textfield
                          id={`th-${t.id}`}
                          type="number"
                          placeholder={`Keep ${t.threshold}`}
                          defaultValue={thresholds[t.id] ?? ''}
                          onChange={(e: any) => setThresholds({ ...thresholds, [t.id]: e.target.value })}
                        />
                      </Stack>
                    ))}
                  <Label labelFor="reaffirm-note">Why does the decision still stand?</Label>
                  <TextArea id="reaffirm-note" defaultValue={note} onChange={(e: any) => setNote(e.target.value)} />
                  <ErrorBox error={error} />
                </Stack>
              </ModalBody>
              <ModalFooter>
                <Button appearance="subtle" onClick={() => setModal(undefined)}>
                  Cancel
                </Button>
                <Button appearance="primary" type="submit" isDisabled={busy}>
                  Reaffirm
                </Button>
              </ModalFooter>
            </Form>
          </Modal>
        ) : null}
        {modal === 'revise' ? (
          <Modal onClose={() => setModal(undefined)}>
            <Form onSubmit={() => run('revise', { note, supersededBy: link })}>
              <ModalHeader>
                <ModalTitle>Revise and retire this decision</ModalTitle>
              </ModalHeader>
              <ModalBody>
                <Stack space="space.150">
                  <Text>The decision stops being watched. Link the record that replaces it, if there is one.</Text>
                  <Label labelFor="revise-note">What changed?</Label>
                  <TextArea id="revise-note" defaultValue={note} onChange={(e: any) => setNote(e.target.value)} />
                  <Label labelFor="revise-link">Replacing decision (https link, optional)</Label>
                  <Textfield id="revise-link" defaultValue={link} onChange={(e: any) => setLink(e.target.value)} />
                  <ErrorBox error={error} />
                </Stack>
              </ModalBody>
              <ModalFooter>
                <Button appearance="subtle" onClick={() => setModal(undefined)}>
                  Cancel
                </Button>
                <Button appearance="warning" type="submit" isDisabled={busy}>
                  Revise and retire
                </Button>
              </ModalFooter>
            </Form>
          </Modal>
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

export interface RelatedWorkData {
  source: string;
  goals: Array<{ name: string; url?: string; viaIssue: string }>;
  people: Array<{ accountId: string; name: string }>;
  relatedIssues: Array<{ key: string; summary: string; relation: string; viaIssue: string }>;
  warnings: string[];
}

/** Goals, people and work affected, loaded as the viewer (Teamwork Graph with Jira fallback). */
export function Affected({ id, issues }: { id: string; issues: Array<{ key: string; summary: string; status: string; url?: string }> }) {
  const [data, setData] = useState<RelatedWorkData>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    call<RelatedWorkData>('getRelatedWork', { id }).then(setData, () => setFailed(true));
  }, [id]);

  return (
    <Stack space="space.100">
      <Heading size="xsmall">Who and what relies on this</Heading>
      {issues.length === 0 ? <Text>No work items are linked yet. Link one from the Jira issue panel.</Text> : null}
      {issues.map((i) => (
        <Inline key={i.key} space="space.100" alignBlock="center">
          {i.url ? <Link href={i.url}>{i.key}</Link> : <Strong>{i.key}</Strong>}
          <Text>{i.summary}</Text>
          <Lozenge>{i.status}</Lozenge>
        </Inline>
      ))}
      {data ? (
        <Stack space="space.075">
          {data.goals.length ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text>
                <Strong>Goals at risk:</Strong>
              </Text>
              {data.goals.map((g) => (g.url ? <Link key={g.name} href={g.url}>{g.name}</Link> : <Text key={g.name}>{g.name}</Text>))}
            </Inline>
          ) : null}
          {data.people.length ? (
            <Inline space="space.100" alignBlock="center" shouldWrap>
              <Text>
                <Strong>People who shaped this decision:</Strong>
              </Text>
              {data.people.slice(0, 6).map((p) => (
                <User key={p.accountId} accountId={p.accountId} />
              ))}
            </Inline>
          ) : null}
          {data.relatedIssues.slice(0, 6).map((r) => (
            <Text key={`${r.viaIssue}-${r.key}`} size="small">
              {r.viaIssue} {r.relation} {r.key} {r.summary}
            </Text>
          ))}
          <Text size="small" color="color.text.subtle">
            Visible related work · source: {data.source}
          </Text>
        </Stack>
      ) : failed ? (
        <Text size="small" color="color.text.subtle">
          Related work could not be loaded.
        </Text>
      ) : null}
    </Stack>
  );
}
