// Jira issue panel: the decisions this work relies on, and whether each still holds.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Button, Inline, Link, Select, SectionMessage, Spinner, Stack, Strong, Text } from '@forge/react';
import type { DecisionView } from '../core/view';
import { ActionError, call, ErrorBox, StatusLozenge, useTimeZone } from './shared';

interface PanelState {
  issueKey: string;
  canEdit: boolean;
  linked: DecisionView[];
  hiddenCount: number;
  candidates: Array<{ id: string; title: string }>;
}

function App() {
  const tz = useTimeZone();
  const [state, setState] = useState<PanelState>();
  const [pick, setPick] = useState<{ label: string; value: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError>();

  const load = () => call<PanelState>('getIssueState', { timeZone: tz }).then(setState, (e) => setError(e as ActionError));
  useEffect(() => {
    load();
  }, []);

  const act = async (name: 'linkIssue' | 'unlinkIssue', id: string) => {
    setBusy(true);
    setError(undefined);
    try {
      await call(name, { id });
      setPick(null);
      await load();
    } catch (e) {
      setError(e as ActionError);
    } finally {
      setBusy(false);
    }
  };

  if (!state) return error ? <ErrorBox error={error} /> : <Spinner label="Loading decisions" />;

  const broken = state.linked.filter((d) => d.status === 'TRIPPED' || d.status === 'IN_REVIEW');

  return (
    <Stack space="space.150">
      {broken.map((d) => (
        <SectionMessage key={d.id} appearance="error" title={`This work relies on a decision that has tripped: ${d.title}`}>
          <Text>{d.evidence}</Text>
          {d.pageUrl ? <Link href={d.pageUrl}>Open the decision record</Link> : null}
        </SectionMessage>
      ))}
      {state.linked.length === 0 ? <Text>This work item doesn't rely on any recorded decision yet.</Text> : null}
      {state.linked
        .filter((d) => !broken.includes(d))
        .map((d) => (
          <Inline key={d.id} space="space.100" alignBlock="center" spread="space-between">
            <Inline space="space.100" alignBlock="center">
              <StatusLozenge view={d} />
              {d.pageUrl ? <Link href={d.pageUrl}>{d.title}</Link> : <Strong>{d.title}</Strong>}
            </Inline>
            {state.canEdit ? (
              <Button appearance="subtle" spacing="compact" isDisabled={busy} onClick={() => act('unlinkIssue', d.id)}>
                Unlink
              </Button>
            ) : null}
          </Inline>
        ))}
      {state.hiddenCount > 0 ? (
        <Text size="small" color="color.text.subtle">
          {state.hiddenCount} more linked decision(s) are on pages you can't view.
        </Text>
      ) : null}
      {state.canEdit && state.candidates.length ? (
        <Inline space="space.100" alignBlock="center">
          <Select
            placeholder="Link a decision this work relies on"
            options={state.candidates.map((c) => ({ label: c.title, value: c.id }))}
            value={pick}
            onChange={(o: any) => setPick(o)}
          />
          <Button isDisabled={!pick || busy} onClick={() => pick && act('linkIssue', pick.value)}>
            Link
          </Button>
        </Inline>
      ) : null}
      <ErrorBox error={error} />
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
