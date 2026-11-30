// Interfaces the engine depends on. Real implementations live in src/adapters; tests use fakes.
import { Decision } from '../core/types';

export interface DecisionStore {
  get(id: string): Promise<Decision | undefined>;
  /** Saves a decision and keeps the reverse indexes in step with what changed. */
  put(next: Decision, prev?: Decision): Promise<void>;
  all(): Promise<Decision[]>;
  idsForMetric(metricKey: string): Promise<string[]>;
  idsForIssue(issueKey: string): Promise<string[]>;
  idsForFieldIssue(issueKey: string): Promise<string[]>;
  idForMacro(contentId: string, localId: string): Promise<string | undefined>;
  /** Runs fn while holding a short per-decision lock so concurrent writers cannot interleave. */
  withLock<T>(id: string, fn: () => Promise<T>): Promise<T>;
}

export interface JiraPort {
  /** Exact number of issues matching jql, capped. Throws with a readable message on failure. */
  countJql(jql: string): Promise<number>;
  readNumberField(issueKey: string, fieldId: string): Promise<number | null>;
  addComment(issueKey: string, adfBody: unknown): Promise<string>;
  /** Id of an existing comment carrying this trip's marker, if one was already posted. */
  findTripComment(issueKey: string, tripId: string, since?: string): Promise<string | undefined>;
}

export interface Clock {
  now(): Date;
}

export interface Ids {
  next(): string;
}
