// UI Kit resolvers for the Confluence macro, Jira issue panel and Decision Register page.
// Every read filters by what the viewer may see; every write is authorised here, server-side.
import Resolver from '@forge/resolver';
import api, { route, webTrigger } from '@forge/api';
import { randomBytes } from 'crypto';
import { pageAsUser, pageBodyAsUser, userCanEditPage, visibleToUser } from '../adapters/confluence';
import { countJqlAsUser, issueSummariesAsUser, readNumberFieldAsUser, userCanEditIssue } from '../adapters/jira';
import { getMetricSecret, setMetricSecret } from '../adapters/store';
import { relatedWork } from '../adapters/graph';
import { reaffirm, revise, startReview } from '../core/transitions';
import { Decision, DomainError, LIMITS } from '../core/types';
import { buildDecision, DecisionDraft, ISSUE_KEY_RE, validateDraft } from '../core/validate';
import { toView } from '../core/view';
import { clock, engine, ids, store } from './deps';

const resolver = new Resolver();

interface Ctx {
  accountId?: string;
  cloudId?: string;
  localId?: string;
  extension?: {
    type?: string;
    content?: { id?: string | number; type?: string };
    issue?: { key?: string; id?: string };
    macro?: { localId?: string };
  };
}

type Result<T> = { ok: true; data: T } | { ok: false; error: string; details?: string[] };

function safeTimeZone(tz: unknown): string {
  if (typeof tz !== 'string') return 'UTC';
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: tz });
    return tz;
  } catch {
    return 'UTC';
  }
}

/** Wraps a resolver so domain errors become readable results instead of opaque failures. */
function define<P, T>(name: string, fn: (payload: P, ctx: Ctx) => Promise<T>) {
  resolver.define(name, async (req) => {
    try {
      const data = await fn((req.payload ?? {}) as P, req.context as Ctx);
      return { ok: true, data } as Result<T>;
    } catch (e) {
      if (e instanceof DomainError) return { ok: false, error: e.message, details: e.details } as Result<T>;
      console.error(`[decision-tripwire] ${name} failed`, e);
      return { ok: false, error: e instanceof Error ? e.message : 'Something went wrong.' } as Result<T>;
    }
  });
}

function actorOf(ctx: Ctx): string {
  if (!ctx.accountId) throw new DomainError('You need to be logged in.');
  return ctx.accountId;
}

function macroIds(ctx: Ctx): { contentId: string; localId: string } {
  const contentId = ctx.extension?.content?.id;
  const localId = ctx.localId ?? ctx.extension?.macro?.localId;
  if (!contentId || !localId) throw new DomainError('Open this macro on a published page.');
  return { contentId: String(contentId), localId };
}

async function loadVisible(id: string): Promise<Decision> {
  const d = await store.get(id);
  if (!d || !(await pageAsUser(d.page.contentId))) throw new DomainError('Decision not found.');
  return d;
}

/** Owner or an editor of the decision page. `accountId` is always the invoking user. */
async function canAct(d: Decision, accountId: string): Promise<boolean> {
  return d.ownerAccountId === accountId || userCanEditPage(d.page.contentId);
}

async function requireActor(d: Decision, accountId: string) {
  if (!(await canAct(d, accountId))) {
    throw new DomainError('Only the decision owner or an editor of the decision page can do this.');
  }
}

function siteFromPageUrl(url?: string): string | undefined {
  return url?.replace(/\/wiki\/.*$/, '');
}

async function viewFor(d: Decision, accountId: string, tz: string) {
  return {
    view: toView(d, clock.now(), tz),
    canAct: await canAct(d, accountId),
    issues: await issueSummariesAsUser(d.issueKeys, siteFromPageUrl(d.page.url)),
  };
}

// ---------- Confluence macro ----------

/**
 * Some page types (for example live docs) give a macro a new local id after edits. If this page
 * has a decision whose original macro instance is no longer in the page body, this macro is that
 * decision's new home: re-point it instead of showing an empty setup form. A second macro added
 * on purpose still gets its own decision, because the original instance is still in the body.
 */
async function adoptOrphan(contentId: string, localId: string): Promise<string | undefined> {
  const onPage = (await store.all()).filter((d) => d.page.contentId === contentId && d.status !== 'RETIRED');
  if (onPage.length === 0) return undefined;
  const body = await pageBodyAsUser(contentId);
  if (!body) return undefined;
  const orphans = onPage.filter((d) => !d.page.localId || !body.includes(d.page.localId));
  if (orphans.length !== 1) return undefined;
  const d = orphans[0];
  await store.withLock(d.id, async () => {
    const prev = await store.get(d.id);
    if (!prev) return;
    await store.put({ ...prev, page: { ...prev.page, localId } }, prev);
  });
  await store.remapMacro(contentId, localId, d.id);
  return d.id;
}

define<{ timeZone?: string }, unknown>('getMacroState', async (p, ctx) => {
  const actor = actorOf(ctx);
  const { contentId, localId } = macroIds(ctx);
  const id = (await store.idForMacro(contentId, localId)) ?? (await adoptOrphan(contentId, localId));
  if (!id) {
    return { mode: 'setup', canEdit: await userCanEditPage(contentId), accountId: actor };
  }
  const d = await loadVisible(id);
  return { mode: 'view', ...(await viewFor(d, actor, safeTimeZone(p.timeZone))) };
});

define<{ draft: DecisionDraft; timeZone?: string }, unknown>('createDecision', async (p, ctx) => {
  const actor = actorOf(ctx);
  const { contentId, localId } = macroIds(ctx);
  if (!(await userCanEditPage(contentId))) throw new DomainError('You need edit access to this page.');
  if (await store.idForMacro(contentId, localId)) throw new DomainError('This macro already holds a decision.');

  const draft: DecisionDraft = { ...p.draft, issueKeys: (p.draft?.issueKeys ?? []).map((k) => k.trim().toUpperCase()).filter(Boolean) };
  const problems = validateDraft(draft);
  if (problems.length === 0) {
    // Everything the app will later read or write as itself is first checked as the author, so a
    // page editor cannot use the app to reach Jira data or issues they could not reach themselves.
    for (const [i, t] of draft.tripwires.entries()) {
      try {
        if (t.source.kind === 'JQL_COUNT') await countJqlAsUser(t.source.jql);
        if (t.source.kind === 'ISSUE_FIELD') await readNumberFieldAsUser(t.source.issueKey, t.source.fieldId);
      } catch (e) {
        problems.push(`Tripwire ${i + 1}: ${e instanceof Error ? e.message : 'could not read the source'}`);
      }
    }
    for (const key of draft.issueKeys) {
      if (!(await userCanEditIssue(key))) problems.push(`You need edit access to ${key} to link it.`);
    }
  }
  if (problems.length) throw new DomainError('Please fix these before saving.', problems);

  const page = await pageAsUser(contentId);
  const decision = buildDecision(draft, {
    id: ids.next(),
    tripwireId: (i) => `tw${i + 1}`,
    actor,
    page: { contentId, localId, title: page?.title, url: page?.url, spaceKey: page?.spaceId },
    now: clock.now(),
  });
  if (!(await store.claimMacro(contentId, localId, decision.id))) {
    throw new DomainError('This macro already holds a decision. Reload the page.');
  }
  try {
    await store.put(decision);
  } catch (e) {
    await store.releaseMacro(contentId, localId, decision.id).catch(() => undefined);
    throw e;
  }
  // Take the baseline for pull-based tripwires right away.
  const checked = await engine.check(decision.id).catch(() => ({ decision }));
  return { mode: 'view', ...(await viewFor(checked.decision, actor, safeTimeZone(p.timeZone))) };
});

// ---------- Shared actions ----------

define<{ id: string; timeZone?: string }, unknown>('checkNow', async (p, ctx) => {
  const actor = actorOf(ctx);
  // Checking writes observations and can notify Jira, so it is an authorised action.
  await requireActor(await loadVisible(p.id), actor);
  const r = await engine.check(p.id);
  return viewFor(r.decision, actor, safeTimeZone(p.timeZone));
});

define<{ id: string; timeZone?: string }, unknown>('getDecision', async (p, ctx) => {
  const actor = actorOf(ctx);
  return viewFor(await loadVisible(p.id), actor, safeTimeZone(p.timeZone));
});

async function transition(
  id: string,
  actor: string,
  tz: string,
  fn: (d: Decision) => Decision,
) {
  const d0 = await loadVisible(id);
  await requireActor(d0, actor);
  const d = await store.withLock(id, async () => {
    const prev = await store.get(id);
    if (!prev) throw new DomainError('Decision not found.');
    const next = fn(prev);
    await store.put(next, prev);
    return next;
  });
  return viewFor(d, actor, tz);
}

define<{ id: string; timeZone?: string }, unknown>('startReview', async (p, ctx) => {
  const actor = actorOf(ctx);
  return transition(p.id, actor, safeTimeZone(p.timeZone), (d) => startReview(d, actor, clock.now()));
});

define<{ id: string; note: string; thresholds?: Record<string, number>; timeZone?: string }, unknown>(
  'reaffirm',
  async (p, ctx) => {
    const actor = actorOf(ctx);
    return transition(p.id, actor, safeTimeZone(p.timeZone), (d) =>
      reaffirm(d, { actor, note: p.note, thresholds: p.thresholds }, clock.now()),
    );
  },
);

define<{ id: string; note: string; supersededBy?: string; timeZone?: string }, unknown>('revise', async (p, ctx) => {
  const actor = actorOf(ctx);
  return transition(p.id, actor, safeTimeZone(p.timeZone), (d) =>
    revise(d, { actor, note: p.note, supersededBy: p.supersededBy }, clock.now()),
  );
});

define<{ id: string }, unknown>('getRelatedWork', async (p, ctx) => {
  const d = await loadVisible(p.id);
  return relatedWork(d, ctx.cloudId);
});

// ---------- Jira issue panel ----------

function issueKeyOf(ctx: Ctx): string {
  const key = ctx.extension?.issue?.key;
  if (!key || !ISSUE_KEY_RE.test(key)) throw new DomainError('Open this panel on a Jira issue.');
  return key;
}

define<{ timeZone?: string }, unknown>('getIssueState', async (p, ctx) => {
  const actor = actorOf(ctx);
  const issueKey = issueKeyOf(ctx);
  const tz = safeTimeZone(p.timeZone);
  const now = clock.now();
  const linkedIds = await store.idsForIssue(issueKey);
  const linked = (await Promise.all(linkedIds.map((id) => store.get(id)))).filter((d): d is Decision => Boolean(d));
  const visibleLinked = await visibleToUser(linked, (d) => d.page.contentId);
  const all = (await store.all()).filter((d) => d.status !== 'RETIRED' && !d.issueKeys.includes(issueKey));
  const candidates = (await visibleToUser(all, (d) => d.page.contentId)).slice(0, 50);
  return {
    issueKey,
    canEdit: await userCanEditIssue(issueKey),
    linked: visibleLinked.map((d) => toView(d, now, tz)),
    candidates: candidates.map((d) => ({ id: d.id, title: d.title })),
    accountId: actor,
  };
});

async function changeLink(id: string, issueKey: string, link: boolean, actor: string) {
  if (!ISSUE_KEY_RE.test(issueKey)) throw new DomainError('Not a Jira issue key.');
  await loadVisible(id);
  if (!(await userCanEditIssue(issueKey))) throw new DomainError('You need edit access to this issue.');
  await store.withLock(id, async () => {
    const prev = await store.get(id);
    if (!prev) throw new DomainError('Decision not found.');
    const has = prev.issueKeys.includes(issueKey);
    if (link === has) return;
    if (link && prev.issueKeys.length >= LIMITS.issues) {
      throw new DomainError(`A decision can be linked to at most ${LIMITS.issues} work items.`);
    }
    const at = clock.now().toISOString();
    const next: Decision = {
      ...prev,
      issueKeys: link ? [...prev.issueKeys, issueKey] : prev.issueKeys.filter((k) => k !== issueKey),
      updatedAt: at,
      history: [{ type: link ? ('LINKED' as const) : ('UNLINKED' as const), at, by: actor, issueKey }, ...prev.history].slice(
        0,
        LIMITS.history,
      ),
    };
    await store.put(next, prev);
  });
}

define<{ id: string }, unknown>('linkIssue', async (p, ctx) => {
  await changeLink(p.id, issueKeyOf(ctx), true, actorOf(ctx));
  return { linked: true };
});

define<{ id: string }, unknown>('unlinkIssue', async (p, ctx) => {
  await changeLink(p.id, issueKeyOf(ctx), false, actorOf(ctx));
  return { linked: false };
});

// ---------- Decision Register (Jira global page) ----------

async function isJiraAdmin(): Promise<boolean> {
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`, {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) return false;
  const data: any = await res.json();
  return Boolean(data.permissions?.ADMINISTER?.havePermission);
}

define<{ timeZone?: string }, unknown>('listDecisions', async (p) => {
  const tz = safeTimeZone(p.timeZone);
  const now = clock.now();
  const visible = await visibleToUser(await store.all(), (d) => d.page.contentId);
  const order = { TRIPPED: 0, IN_REVIEW: 1, HOLDING_UNVERIFIED: 2, HOLDING: 3, RETIRED: 4 } as const;
  const views = visible.map((d) => toView(d, now, tz)).sort((a, b) => order[a.status] - order[b.status] || b.updatedAt.localeCompare(a.updatedAt));
  return { decisions: views };
});

define<Record<string, never>, unknown>('getMetricEndpoint', async () => {
  const admin = await isJiraAdmin();
  if (!admin) return { admin: false };
  return {
    admin: true,
    url: await webTrigger.getUrl('metric-endpoint'),
    hasSecret: Boolean(await getMetricSecret()),
  };
});

define<Record<string, never>, unknown>('rotateMetricSecret', async () => {
  if (!(await isJiraAdmin())) throw new DomainError('Only Jira admins can change the metric secret.');
  const secret = randomBytes(32).toString('base64url');
  await setMetricSecret(secret);
  // Returned once so the admin can copy it into their monitoring tool. Never shown again.
  return { secret, url: await webTrigger.getUrl('metric-endpoint') };
});

export const handler = resolver.getDefinitions();
