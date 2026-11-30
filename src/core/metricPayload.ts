import { createHash, timingSafeEqual } from 'crypto';
import { LIMITS } from './types';
import { METRIC_KEY_RE } from './validate';

export interface MetricSample {
  metric: string;
  value: number;
  id?: string;
  at: string;
}

export type ParseResult =
  | { ok: true; sample: MetricSample }
  | { ok: false; status: number; error: string };

const FUTURE_SKEW_MS = 5 * 60 * 1000;

/** Parses `{"metric":"checkout.p95_ms","value":248,"id":"evt-1","at":"2026-..."}`. */
export function parseMetricPayload(body: string | undefined, now: Date): ParseResult {
  if (!body) return { ok: false, status: 400, error: 'Body is required.' };
  if (Buffer.byteLength(body, 'utf8') > LIMITS.payloadBytes) {
    return { ok: false, status: 413, error: `Body must be at most ${LIMITS.payloadBytes} bytes.` };
  }
  let data: unknown;
  try {
    data = JSON.parse(body);
  } catch {
    return { ok: false, status: 400, error: 'Body must be JSON.' };
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, status: 400, error: 'Body must be a JSON object.' };
  }
  const { metric, value, id, at } = data as Record<string, unknown>;
  if (typeof metric !== 'string' || !METRIC_KEY_RE.test(metric)) {
    return { ok: false, status: 400, error: `"metric" must match ${METRIC_KEY_RE.source}.` };
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { ok: false, status: 400, error: '"value" must be a finite number.' };
  }
  if (id !== undefined && (typeof id !== 'string' || id.length < 1 || id.length > 128)) {
    return { ok: false, status: 400, error: '"id" must be a string of 1-128 characters.' };
  }
  let when = now.toISOString();
  if (at !== undefined) {
    const t = typeof at === 'string' ? Date.parse(at) : NaN;
    if (!Number.isFinite(t)) return { ok: false, status: 400, error: '"at" must be an ISO timestamp.' };
    if (t > now.getTime() + FUTURE_SKEW_MS) {
      return { ok: false, status: 400, error: '"at" must not be in the future.' };
    }
    when = new Date(t).toISOString();
  }
  return { ok: true, sample: { metric, value, id: id as string | undefined, at: when } };
}

/** Constant-time check of an `Authorization: Bearer <secret>` header value. */
export function bearerMatches(header: string | undefined, secret: string): boolean {
  if (!header || !secret) return false;
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) return false;
  // Hash both sides so lengths match and timingSafeEqual never throws.
  const a = createHash('sha256').update(m[1]).digest();
  const b = createHash('sha256').update(secret).digest();
  return timingSafeEqual(a, b);
}

/** Forge passes headers as `Record<string, string[]>` with lower-cased names. */
export function headerValue(headers: Record<string, string[] | string | undefined> | undefined, name: string): string | undefined {
  if (!headers) return undefined;
  const key = Object.keys(headers).find((k) => k.toLowerCase() === name.toLowerCase());
  if (!key) return undefined;
  const v = headers[key];
  return Array.isArray(v) ? v[0] : v;
}
