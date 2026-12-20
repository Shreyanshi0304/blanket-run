import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from '../backend/src/store/memory.js';
import { createService } from '../backend/src/core.js';
import { seed } from '../backend/src/seed.js';
import { toTransactItems } from '../backend/src/store/dynamo.js';

let store, svc, clockMs;
beforeEach(async () => {
  store = createMemoryStore({ latencyMs: 15 }); // random delays force interleaving
  clockMs = Date.now();
  svc = createService(store, { clock: () => clockMs });
  await seed(store);
});

// The books must balance after any sequence of operations.
async function assertInvariants() {
  const s = await svc.getState();
  const active = s.claims.filter((c) => ['claimed', 'picked_up'].includes(c.status));
  for (const sh of s.shelters) {
    for (const n of sh.needs) {
      assert.equal(n.open, n.requested - n.received - n.pledged, `open formula for ${sh.id}/${n.itemType}`);
      const pledged = active.filter((c) => c.shelterId === sh.id).reduce((a, c) => a + (c.qtyByType[n.itemType] || 0), 0);
      assert.equal(n.pledged, pledged, `pledged matches active runs for ${sh.id}/${n.itemType}`);
    }
  }
  for (const b of s.bundles) {
    const owners = active.filter((c) => c.bundleIds.includes(b.id));
    assert.ok(owners.length <= 1, `bundle ${b.id} in ${owners.length} active runs`);
    if (b.status === 'claimed') assert.equal(owners[0]?.id, b.claimId, `bundle ${b.id} claim pointer`);
    if (b.status === 'available') assert.equal(owners.length, 0);
  }
  return s;
}

test('two volunteers tapping the same bundle: exactly one wins', async () => {
  for (const id of ['B-101', 'B-102', 'B-105']) { // 45 of the 50 open
    const results = await Promise.allSettled([
      svc.claimBundles({ volunteer: 'Asha', shelterId: 'kashmeregate', bundleIds: [id] }),
      svc.claimBundles({ volunteer: 'Ravi', shelterId: 'kashmeregate', bundleIds: [id] }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const lost = results.filter((r) => r.status === 'rejected');
    assert.equal(ok.length, 1);
    assert.equal(lost[0].reason.status, 409);
    assert.match(lost[0].reason.message, /was just claimed by (Asha|Ravi)/);
  }
  await assertInvariants();
});

test('ten volunteers racing for overlapping bundles never double-book', async () => {
  const pool = ['B-101', 'B-102', 'B-105', 'B-201', 'B-204', 'B-301', 'B-304'];
  const attempts = Array.from({ length: 10 }, (_, i) => {
    const pick = [pool[i % pool.length], pool[(i * 3 + 1) % pool.length]];
    return svc.claimBundles({ volunteer: `V${i}`, shelterId: 'kashmeregate', bundleIds: pick }).catch((e) => e);
  });
  await Promise.all(attempts);
  await assertInvariants();
});

test('a claim cannot exceed what the shelter still needs', async () => {
  // Jangpura needs 20 blankets. B-101 (20) and B-102 (15) can't both go.
  const [a, b] = await Promise.allSettled([
    svc.claimBundles({ volunteer: 'Asha', shelterId: 'jangpura', bundleIds: ['B-101'] }),
    svc.claimBundles({ volunteer: 'Ravi', shelterId: 'jangpura', bundleIds: ['B-102'] }),
  ]);
  const wins = [a, b].filter((r) => r.status === 'fulfilled').length;
  assert.equal(wins, 1);
  const loser = [a, b].find((r) => r.status === 'rejected').reason;
  assert.equal(loser.details.problems[0].kind, 'need_filled');
  const s = await assertInvariants();
  // the losing bundle is still available
  assert.equal(s.bundles.filter((x) => ['B-101', 'B-102'].includes(x.id) && x.status === 'available').length, 1);
});

test('failed multi-bundle claim leaves nothing half-claimed', async () => {
  await svc.claimBundles({ volunteer: 'Asha', shelterId: 'kashmeregate', bundleIds: ['B-102'] });
  await assert.rejects(svc.claimBundles({ volunteer: 'Ravi', shelterId: 'kashmeregate', bundleIds: ['B-101', 'B-102'] }));
  const s = await assertInvariants();
  assert.equal(s.bundles.find((b) => b.id === 'B-101').status, 'available');
});

test('shelter lowers its need mid-route: newest run is flagged, diverts part of its load', async () => {
  // Kashmere Gate: 60 requested, 10 received -> 50 open blankets.
  const a = await svc.claimBundles({ volunteer: 'Asha', shelterId: 'kashmeregate', bundleIds: ['B-101'] }); // 20
  clockMs += 1000;
  const r = await svc.claimBundles({ volunteer: 'Ravi', shelterId: 'kashmeregate', bundleIds: ['B-105', 'B-204'] }); // 10 + 10
  await svc.pickUp({ claimId: r.id, volunteer: 'Ravi' });
  // A direct donation arrived at the shelter; it now wants 45 in total.
  let s = await svc.getState();
  const need = s.shelters.find((x) => x.id === 'kashmeregate').needs.find((n) => n.itemType === 'blanket');
  const res = await svc.setNeed({ shelterId: 'kashmeregate', itemType: 'blanket', requested: 45, expectedRequestVersion: need.requestVersion });
  assert.equal(res.open, 45 - 10 - 40); // -5
  s = await assertInvariants();
  assert.equal(s.attention.length, 1);
  const flag = s.attention[0];
  assert.equal(flag.claimId, r.id, 'newest run absorbs the excess');
  assert.equal(flag.excess, 5);
  assert.equal(flag.divertBundleIds.length, 1, 'divert one bundle, not the whole run');
  assert.ok(!s.attention.some((f) => f.claimId === a.id), 'first claimer keeps their delivery');

  const target = flag.alternatives.find((x) => x.open >= flag.divertQty);
  const out = await svc.reroute({ claimId: r.id, volunteer: 'Ravi', shelterId: target.shelterId, bundleIds: flag.divertBundleIds });
  s = await assertInvariants();
  assert.equal(s.attention.length, 0);
  const split = s.claims.find((c) => c.id === out.claimId);
  assert.notEqual(split.id, r.id);
  assert.equal(split.status, 'picked_up');
  assert.equal(split.shelterId, target.shelterId);
  const kg = s.shelters.find((x) => x.id === 'kashmeregate').needs.find((n) => n.itemType === 'blanket');
  assert.equal(kg.open, 5);
});

test('stale coordinator edit is rejected, not silently overwritten', async () => {
  const s = await svc.getState();
  const n = s.shelters.find((x) => x.id === 'sarai').needs.find((x) => x.itemType === 'blanket');
  await svc.setNeed({ shelterId: 'sarai', itemType: 'blanket', requested: 50, expectedRequestVersion: n.requestVersion });
  await assert.rejects(
    svc.setNeed({ shelterId: 'sarai', itemType: 'blanket', requested: 30, expectedRequestVersion: n.requestVersion }),
    /Someone else just changed this to 50/
  );
});

test('coordinator edit survives claims landing at the same moment', async () => {
  const s = await svc.getState();
  const n = s.shelters.find((x) => x.id === 'kashmeregate').needs.find((x) => x.itemType === 'blanket');
  await Promise.allSettled([
    svc.setNeed({ shelterId: 'kashmeregate', itemType: 'blanket', requested: 80, expectedRequestVersion: n.requestVersion }),
    svc.claimBundles({ volunteer: 'A', shelterId: 'kashmeregate', bundleIds: ['B-101'] }),
    svc.claimBundles({ volunteer: 'B', shelterId: 'kashmeregate', bundleIds: ['B-201'] }),
  ]);
  await assertInvariants();
});

test('delivery updates received; partial delivery reopens the gap', async () => {
  const r = await svc.claimBundles({ volunteer: 'Asha', shelterId: 'sarai', bundleIds: ['B-301', 'B-302'] });
  await svc.pickUp({ claimId: r.id, volunteer: 'Asha' });
  await svc.deliver({ claimId: r.id, volunteer: 'Asha', deliveredByType: { blanket: 18 } });
  const s = await assertInvariants();
  const need = s.shelters.find((x) => x.id === 'sarai').needs.find((x) => x.itemType === 'blanket');
  assert.equal(need.received, 18);
  assert.equal(need.open, 22);
  assert.equal(s.bundles.find((b) => b.id === 'B-301').status, 'delivered');
});

test('unpicked runs expire; pickup and expiry racing never both win', async () => {
  const r1 = await svc.claimBundles({ volunteer: 'Asha', shelterId: 'sarai', bundleIds: ['B-301'] });
  const r2 = await svc.claimBundles({ volunteer: 'Ravi', shelterId: 'sarai', bundleIds: ['B-304'] });
  clockMs += 31 * 60000;
  const [, pick] = await Promise.allSettled([svc.sweepExpired(), svc.pickUp({ claimId: r2.id, volunteer: 'Ravi' })]);
  const s = await assertInvariants();
  assert.equal(s.claims.find((c) => c.id === r1.id).status, 'expired');
  const c2 = s.claims.find((c) => c.id === r2.id);
  assert.equal(pick.status === 'fulfilled', c2.status === 'picked_up');
  assert.equal(s.bundles.find((b) => b.id === 'B-301').status, 'available');
});

test('only the run owner can change it', async () => {
  const r = await svc.claimBundles({ volunteer: 'Asha', shelterId: 'sarai', bundleIds: ['B-301'] });
  await assert.rejects(svc.release({ claimId: r.id, volunteer: 'Ravi' }), /belongs to Asha/);
});

test('DynamoDB translation produces conditional transact items', () => {
  const items = toTransactItems('T', [
    {
      kind: 'update',
      key: { pk: 'BUNDLE#B-1', sk: 'META' },
      cond: [{ attr: 'status', op: 'eq', value: 'available' }],
      set: { status: 'claimed' },
      add: { version: 1 },
      remove: ['x'],
    },
    { kind: 'update', key: { pk: 'SHELTER#s', sk: 'NEED#blanket' }, cond: [{ attr: 'open', op: 'gte', value: 15 }], add: { open: -15, pledged: 15 } },
    { kind: 'put', item: { pk: 'CLAIM#1', sk: 'META' }, cond: [{ attr: 'pk', op: 'notExists' }] },
    { kind: 'update', key: { pk: 'CLAIM#1', sk: 'META' }, cond: [{ attr: 'status', op: 'in', value: ['claimed', 'picked_up'] }], set: { s: 1 } },
  ]);
  assert.equal(items[0].Update.ConditionExpression, '#o0c0 = :o0c0');
  assert.equal(items[0].Update.UpdateExpression, 'SET #o0s0 = :o0s0 ADD #o0a0 :o0a0 REMOVE #o0r0');
  assert.equal(items[0].Update.ExpressionAttributeNames['#o0c0'], 'status');
  assert.equal(items[1].Update.ConditionExpression, '#o1c0 >= :o1c0');
  assert.equal(items[2].Put.ConditionExpression, 'attribute_not_exists(#o2c0)');
  assert.equal(items[2].Put.ExpressionAttributeValues, undefined);
  assert.equal(items[3].Update.ConditionExpression, '#o3c0 IN (:o3c0_0, :o3c0_1)');
});
