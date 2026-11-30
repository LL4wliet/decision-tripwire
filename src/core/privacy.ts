// Personal data handling. The only personal data the app stores is Atlassian account ids
// (decision owner, creator, and who acted in the history). When Atlassian reports an account as
// closed, every occurrence is replaced by REMOVED_ACCOUNT.
import { Decision } from './types';

export const REMOVED_ACCOUNT = 'removed-account';

/** Every account id stored in the decisions, with the latest time it was written. */
export function storedAccounts(decisions: Decision[]): Array<{ accountId: string; updatedAt: string }> {
  const latest = new Map<string, string>();
  const note = (id: string | undefined, at: string) => {
    if (!id || id === REMOVED_ACCOUNT) return;
    const prev = latest.get(id);
    if (!prev || prev < at) latest.set(id, at);
  };
  for (const d of decisions) {
    note(d.ownerAccountId, d.updatedAt);
    note(d.createdBy, d.createdAt);
    for (const e of d.history) note(e.by, e.at);
  }
  return [...latest].map(([accountId, updatedAt]) => ({ accountId, updatedAt }));
}

export function mentionsAccount(d: Decision, accountId: string): boolean {
  return d.ownerAccountId === accountId || d.createdBy === accountId || d.history.some((e) => e.by === accountId);
}

/** Removes a closed account from a decision. Pure. */
export function eraseAccount(d: Decision, accountId: string): Decision {
  const swap = (id: string) => (id === accountId ? REMOVED_ACCOUNT : id);
  return {
    ...d,
    ownerAccountId: swap(d.ownerAccountId),
    createdBy: swap(d.createdBy),
    history: d.history.map((e) => (e.by === accountId ? { ...e, by: REMOVED_ACCOUNT } : e)),
  };
}
