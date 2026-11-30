import { Condition, Op } from './types';

export const OPS: Op[] = ['lt', 'lte', 'gt', 'gte', 'eq', 'neq'];

export const OP_SYMBOL: Record<Op, string> = {
  lt: '<',
  lte: '≤',
  gt: '>',
  gte: '≥',
  eq: '=',
  neq: '≠',
};

/** True while `value` satisfies the condition, i.e. the assumption still holds. */
export function holds(condition: Condition, value: number): boolean {
  const { op, threshold } = condition;
  switch (op) {
    case 'lt':
      return value < threshold;
    case 'lte':
      return value <= threshold;
    case 'gt':
      return value > threshold;
    case 'gte':
      return value >= threshold;
    case 'eq':
      return value === threshold;
    case 'neq':
      return value !== threshold;
  }
}

export function isOp(value: unknown): value is Op {
  return typeof value === 'string' && (OPS as string[]).includes(value);
}
