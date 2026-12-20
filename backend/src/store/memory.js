// In-memory store with the same semantics as the DynamoDB adapter:
// every transact() call is all-or-nothing and every condition is checked
// against the latest state at commit time. Used for local dev and tests.
import { ConflictError, checkCondition, applyUpdate } from './ops.js';

export function createMemoryStore({ latencyMs = 0 } = {}) {
  const items = new Map(); // key "pk|sk" -> item
  const k = (pk, sk) => `${pk}|${sk}`;
  const clone = (v) => (v == null ? v : structuredClone(v));
  const wait = () =>
    latencyMs ? new Promise((r) => setTimeout(r, Math.random() * latencyMs)) : Promise.resolve();

  return {
    kind: 'memory',
    async get(pk, sk) {
      await wait();
      return clone(items.get(k(pk, sk)) ?? null);
    },
    async query(pk, { skPrefix = '', desc = false, limit } = {}) {
      await wait();
      let out = [...items.values()].filter((i) => i.pk === pk && i.sk.startsWith(skPrefix));
      out.sort((a, b) => (a.sk < b.sk ? -1 : a.sk > b.sk ? 1 : 0));
      if (desc) out.reverse();
      if (limit) out = out.slice(0, limit);
      return out.map(clone);
    },
    async scanAll({ excludeTypes = [] } = {}) {
      await wait();
      return [...items.values()].filter((i) => !excludeTypes.includes(i.type)).map(clone);
    },
    async put(item) {
      await wait();
      items.set(k(item.pk, item.sk), clone(item));
    },
    async clear() {
      items.clear();
    },
    // ops: [{ kind:'put', item, cond }, { kind:'update', key, cond, set, add, remove }, { kind:'check', key, cond }]
    async transact(ops) {
      await wait();
      // Synchronous from here on: nothing can interleave between check and apply.
      const keys = new Set();
      ops.forEach((op) => {
        const key = op.kind === 'put' ? k(op.item.pk, op.item.sk) : k(op.key.pk, op.key.sk);
        if (keys.has(key)) throw new Error(`Transaction touches ${key} twice`);
        keys.add(key);
      });
      const reasons = ops.map((op) => {
        const key = op.kind === 'put' ? k(op.item.pk, op.item.sk) : k(op.key.pk, op.key.sk);
        const current = items.get(key) ?? null;
        return (op.cond || []).every((c) => checkCondition(current, c)) ? 'None' : 'ConditionalCheckFailed';
      });
      if (reasons.some((r) => r !== 'None')) throw new ConflictError(reasons);
      for (const op of ops) {
        if (op.kind === 'put') items.set(k(op.item.pk, op.item.sk), clone(op.item));
        else if (op.kind === 'update') {
          const key = k(op.key.pk, op.key.sk);
          const base = items.get(key) ?? { ...op.key };
          items.set(key, applyUpdate(clone(base), op));
        }
      }
    },
  };
}
