// Jira global page: every decision you can see, tripped ones first, plus the metric endpoint setup.
import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Code,
  CodeBlock,
  DynamicTable,
  Heading,
  Inline,
  Link,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  User,
  xcss,
} from '@forge/react';
import type { DecisionView } from '../core/view';
import { ActionError, ago, call, ErrorBox, Person, StatusLozenge, useTimeZone } from './shared';

interface Endpoint {
  admin: boolean;
  url?: string;
  hasSecret?: boolean;
}

const pad = xcss({ padding: 'space.200' });

function DecisionsTable({ decisions }: { decisions: DecisionView[] }) {
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 's', content: 'Status' },
          { key: 't', content: 'Decision' },
          { key: 'e', content: 'Why' },
          { key: 'w', content: 'Relied on by' },
          { key: 'o', content: 'Owner' },
          { key: 'u', content: 'Updated' },
        ],
      }}
      rows={decisions.map((d) => ({
        key: d.id,
        isHighlighted: d.status === 'TRIPPED',
        cells: [
          { key: 's', content: <StatusLozenge view={d} /> },
          { key: 't', content: d.pageUrl ? <Link href={d.pageUrl}>{d.title}</Link> : d.title },
          {
            key: 'e',
            content:
              d.evidence ??
              (d.status === 'HOLDING_UNVERIFIED'
                ? 'Some assumptions have no fresh data.'
                : `${d.tripwires.length} assumption${d.tripwires.length === 1 ? '' : 's'} holding`),
          },
          { key: 'w', content: d.issueKeys.join(', ') || '—' },
          { key: 'o', content: <Person accountId={d.ownerAccountId} /> },
          { key: 'u', content: ago(d.updatedAt) },
        ],
      }))}
      emptyView={<Text>No decisions yet. Add the Decision Tripwire macro to a decision record in Confluence.</Text>}
    />
  );
}

function MetricSetup() {
  const [ep, setEp] = useState<Endpoint>();
  const [secret, setSecret] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError>();

  useEffect(() => {
    call<Endpoint>('getMetricEndpoint').then(setEp, (e) => setError(e as ActionError));
  }, []);

  if (!ep) return error ? <ErrorBox error={error} /> : <Spinner />;
  if (!ep.admin) return <Text>Ask a Jira admin to connect your monitoring tools.</Text>;

  const rotate = async () => {
    setBusy(true);
    try {
      const r = await call<{ secret: string; url: string }>('rotateMetricSecret');
      setSecret(r.secret);
      setEp({ ...ep, url: r.url, hasSecret: true });
    } catch (e) {
      setError(e as ActionError);
    } finally {
      setBusy(false);
    }
  };

  const example = `curl -X POST '${ep.url}' \\
  -H 'Authorization: Bearer ${secret ?? '<secret>'}' \\
  -H 'Content-Type: application/json' \\
  -d '{"metric":"checkout.p95_ms","value":248,"id":"deploy-4812"}'`;

  return (
    <Stack space="space.150">
      <Text>
        Push numbers from Datadog, Grafana, CI or a script. Any decision with a metric tripwire on that key is checked
        immediately. Unknown keys are rejected. Send an <Code>id</Code> so retried webhooks are counted once.
      </Text>
      {secret ? (
        <SectionMessage appearance="warning" title="Copy this secret now. It won't be shown again.">
          <CodeBlock text={secret} language="text" />
        </SectionMessage>
      ) : null}
      <Inline space="space.100" alignBlock="center">
        <Button appearance={ep.hasSecret ? 'default' : 'primary'} onClick={rotate} isDisabled={busy}>
          {ep.hasSecret ? 'Rotate secret' : 'Generate secret'}
        </Button>
        {ep.hasSecret && !secret ? <Text size="small">A secret is set. Rotating it breaks existing senders.</Text> : null}
      </Inline>
      <CodeBlock text={example} language="bash" />
      <ErrorBox error={error} />
    </Stack>
  );
}

function App() {
  const tz = useTimeZone();
  const [decisions, setDecisions] = useState<DecisionView[]>();
  const [error, setError] = useState<ActionError>();

  const load = () =>
    call<{ decisions: DecisionView[] }>('listDecisions', { timeZone: tz }).then((r) => setDecisions(r.decisions), (e) => setError(e as ActionError));
  useEffect(() => {
    load();
  }, []);

  const tripped = decisions?.filter((d) => d.status === 'TRIPPED' || d.status === 'IN_REVIEW') ?? [];

  return (
    <Box xcss={pad}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="large">Decision Register</Heading>
          <Button onClick={load}>Refresh</Button>
        </Inline>
        <Text>Engineering decisions and the assumptions they rest on. Tripped decisions need their owner's attention.</Text>
        <ErrorBox error={error} />
        {decisions && tripped.length ? (
          <SectionMessage appearance="error" title={`${tripped.length} decision${tripped.length === 1 ? ' has' : 's have'} tripped`}>
            <Text>{tripped[0].evidence}</Text>
          </SectionMessage>
        ) : null}
        <Tabs id="register-tabs">
          <TabList>
            <Tab>Decisions</Tab>
            <Tab>Connect monitoring</Tab>
          </TabList>
          <TabPanel>
            <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
              {decisions ? <DecisionsTable decisions={decisions} /> : <Spinner label="Loading" />}
            </Box>
          </TabPanel>
          <TabPanel>
            <Box xcss={xcss({ paddingTop: 'space.200', width: '100%' })}>
              <MetricSetup />
            </Box>
          </TabPanel>
        </Tabs>
      </Stack>
    </Box>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
