// Wires the real Forge adapters into the engine.
import { randomUUID } from 'crypto';
import { AppJira } from '../adapters/jira';
import { KvsDecisionStore } from '../adapters/store';
import { Engine } from '../services/engine';

export const store = new KvsDecisionStore();

export const clock = { now: () => new Date() };

export const ids = { next: () => randomUUID() };

export const engine = new Engine({
  store,
  jira: new AppJira(),
  clock,
  ids,
  log: (msg, extra) => console.warn(`[decision-tripwire] ${msg}`, extra ?? ''),
});
