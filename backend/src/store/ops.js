// Store-neutral description of conditional writes.
// A condition: { attr, op: 'eq'|'gte'|'exists'|'notExists'|'in', value }
// An update:   { set: {attr: value}, add: {attr: number}, remove: [attr] }

export class ConflictError extends Error {
  constructor(reasons) {
    super('Transaction cancelled: a condition no longer holds');
    this.name = 'ConflictError';
    this.reasons = reasons; // one entry per op: 'None' | 'ConditionalCheckFailed' | 'TransactionConflict' | ...
  }
  failedIndexes() {
    return this.reasons.map((r, i) => (r === 'None' ? -1 : i)).filter((i) => i >= 0);
  }
  get retryable() {
    return this.reasons.some((r) => r === 'TransactionConflict');
  }
}

export function checkCondition(item, c) {
  const v = item ? item[c.attr] : undefined;
  switch (c.op) {
    case 'exists':
      return v !== undefined && v !== null;
    case 'notExists':
      return v === undefined || v === null;
    case 'eq':
      return v === c.value;
    case 'gte':
      return typeof v === 'number' && v >= c.value;
    case 'in':
      return c.value.includes(v);
    default:
      throw new Error(`Unknown condition op ${c.op}`);
  }
}

export function applyUpdate(item, { set = {}, add = {}, remove = [] }) {
  Object.assign(item, set);
  for (const [a, n] of Object.entries(add)) item[a] = (item[a] ?? 0) + n;
  for (const a of remove) delete item[a];
  return item;
}
