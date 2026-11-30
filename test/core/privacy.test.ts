import { eraseAccount, mentionsAccount, REMOVED_ACCOUNT, storedAccounts } from '../../src/core/privacy';
import { reaffirm } from '../../src/core/transitions';
import { evaluateDecision } from '../../src/core/evaluate';
import { at, noCacheDecision, obs, tripIds } from '../fixtures';

function withHistory() {
  let d = noCacheDecision();
  d = evaluateDecision(d, { tw1: obs(120), tw2: obs(2) }, at(0), tripIds).decision;
  d = evaluateDecision(d, { tw1: obs(248, 1) }, at(1), tripIds).decision;
  d = evaluateDecision(d, { tw1: obs(150, 2) }, at(2), tripIds).decision;
  return reaffirm(d, { actor: 'editor-9', note: 'ok' }, at(3));
}

describe('privacy', () => {
  it('lists every stored account once with its latest write', () => {
    const accounts = storedAccounts([withHistory()]);
    expect(accounts.map((a) => a.accountId).sort()).toEqual(['author-1', 'editor-9', 'owner-1']);
    expect(accounts.find((a) => a.accountId === 'editor-9')?.updatedAt).toBe(at(3).toISOString());
  });

  it('erases a closed account everywhere and nothing else', () => {
    const d = eraseAccount(withHistory(), 'editor-9');
    expect(mentionsAccount(d, 'editor-9')).toBe(false);
    expect(d.history[0].by).toBe(REMOVED_ACCOUNT);
    expect(d.ownerAccountId).toBe('owner-1');
    const owner = eraseAccount(d, 'owner-1');
    expect(owner.ownerAccountId).toBe(REMOVED_ACCOUNT);
    expect(storedAccounts([owner]).map((a) => a.accountId)).toEqual(['author-1']);
  });
});
