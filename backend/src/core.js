// Blanket Run domain logic.
//
// Keeping stock honest comes down to two rules:
//  1. A bundle moves from "available" to "claimed" only inside a transaction
//     whose condition is `status = available`. If two volunteers tap the same
//     bundle, DynamoDB lets exactly one transaction through.
//  2. Every shelter need keeps `open = requested - received - pledged` as a
//     stored number, so a claim can be conditioned on `open >= qty`. Two runs
//     cannot both fill the last 15 blankets a shelter asked for.
//
// When a shelter lowers a request mid-route, `open` goes negative. The newest
// runs heading there are flagged, with a suggested set of bundles to divert and
// the nearest shelters that still need that item.
import { ConflictError } from './store/ops.js';

export const ITEM_TYPES = {
  blanket: { label: 'Blankets', unit: 'blanket' },
  'jacket-adult': { label: 'Adult jackets', unit: 'jacket' },
  'jacket-child': { label: 'Kids jackets', unit: 'jacket' },
};
export const HOLD_MINUTES = Number(process.env.HOLD_MINUTES || 30);
const ACTIVE = ['claimed', 'picked_up'];

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const now = () => new Date().toISOString();
const rid = (p) => `${p}${Math.random().toString(36).slice(2, 7).toUpperCase()}`;
const keys = {
  point: (id) => ({ pk: `POINT#${id}`, sk: 'META' }),
  shelter: (id) => ({ pk: `SHELTER#${id}`, sk: 'META' }),
  need: (shelterId, itemType) => ({ pk: `SHELTER#${shelterId}`, sk: `NEED#${itemType}` }),
  bundle: (id) => ({ pk: `BUNDLE#${id}`, sk: 'META' }),
  claim: (id) => ({ pk: `CLAIM#${id}`, sk: 'META' }),
};

export function km(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function sumByType(bundles) {
  const out = {};
  for (const b of bundles) out[b.itemType] = (out[b.itemType] || 0) + b.qty;
  return out;
}

function needLabel(itemType) {
  return ITEM_TYPES[itemType]?.label.toLowerCase() ?? itemType;
}

export function createService(store, { clock = () => Date.now() } = {}) {
  async function logEvent(kind, message, extra = {}) {
    const at = now();
    await store.put({
      pk: 'EVENTS',
      sk: `${at}#${rid('')}`,
      type: 'event',
      kind,
      message,
      at,
      ...extra,
      ttl: Math.floor(Date.now() / 1000) + 3 * 24 * 3600,
    });
  }

  async function loadBundles(bundleIds) {
    const unique = [...new Set(bundleIds)];
    if (!unique.length) throw new AppError(400, 'no_bundles', 'Pick at least one bundle.');
    const bundles = await Promise.all(unique.map((id) => store.get(keys.bundle(id).pk, 'META')));
    const missing = unique.filter((id, i) => !bundles[i]);
    if (missing.length) throw new AppError(404, 'bundle_not_found', `Bundle ${missing.join(', ')} does not exist.`);
    return bundles;
  }

  async function getClaim(claimId) {
    const c = await store.get(keys.claim(claimId).pk, 'META');
    if (!c) throw new AppError(404, 'claim_not_found', `Run ${claimId} does not exist.`);
    return c;
  }

  async function getShelter(shelterId) {
    const s = await store.get(keys.shelter(shelterId).pk, 'META');
    if (!s) throw new AppError(404, 'shelter_not_found', `Shelter ${shelterId} does not exist.`);
    return s;
  }

  // Ops that move `qty` of each item type into (sign=+1) or out of (sign=-1)
  // a shelter's pledged column. Moving in requires enough open need.
  function pledgeOps(shelterId, qtyByType, sign) {
    return Object.entries(qtyByType).map(([itemType, qty]) => ({
      kind: 'update',
      key: keys.need(shelterId, itemType),
      cond: [{ attr: 'requested', op: 'exists' }, ...(sign > 0 ? [{ attr: 'open', op: 'gte', value: qty }] : [])],
      add: { pledged: sign * qty, open: -sign * qty, version: 1 },
      set: { updatedAt: now() },
      meta: { what: 'need', shelterId, itemType, qty },
    }));
  }

  // Turn a cancelled transaction into a message a volunteer can act on.
  async function explainConflict(err, ops, shelterName) {
    const problems = [];
    for (const i of err.failedIndexes()) {
      const m = ops[i].meta || {};
      if (err.reasons[i] === 'TransactionConflict') {
        problems.push({ kind: 'busy', message: 'Someone else was updating the same stock at that moment. Try again.' });
      } else if (m.what === 'bundle') {
        const b = await store.get(keys.bundle(m.id).pk, 'META');
        problems.push({
          kind: 'bundle_taken',
          bundleId: m.id,
          by: b?.claimedBy,
          message: b?.claimedBy
            ? `Bundle ${m.id} was just claimed by ${b.claimedBy}.`
            : `Bundle ${m.id} is no longer available.`,
        });
      } else if (m.what === 'need') {
        const n = await store.get(keys.need(m.shelterId, m.itemType).pk, keys.need(m.shelterId, m.itemType).sk);
        const open = n ? Math.max(0, n.open) : 0;
        problems.push({
          kind: 'need_filled',
          shelterId: m.shelterId,
          itemType: m.itemType,
          open,
          message: n
            ? `${shelterName ?? 'That shelter'} now needs only ${open} more ${needLabel(m.itemType)} (you picked ${m.qty}).`
            : `${shelterName ?? 'That shelter'} has not asked for ${needLabel(m.itemType)}.`,
        });
      } else if (m.what === 'claim') {
        problems.push({ kind: 'claim_changed', message: 'This run changed since you loaded it. Refresh and try again.' });
      }
    }
    return problems;
  }

  async function run(ops, { shelterName, conflictMessage, retries = 2 } = {}) {
    for (let attempt = 0; ; attempt++) {
      try {
        // meta is ours, not the store's
        await store.transact(ops.map(({ meta, ...op }) => op));
        return;
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err;
        if (err.retryable && attempt < retries) continue;
        const problems = await explainConflict(err, ops, shelterName);
        throw new AppError(409, 'conflict', problems[0]?.message || conflictMessage || 'Stock changed. Refresh and try again.', {
          problems,
        });
      }
    }
  }

  // ---------- Reads ----------

  async function getState() {
    const items = await store.scanAll({ excludeTypes: ['event'] });
    const points = items.filter((i) => i.type === 'point');
    const shelters = items.filter((i) => i.type === 'shelter');
    const needs = items.filter((i) => i.type === 'need');
    const bundles = items.filter((i) => i.type === 'bundle');
    const claims = items.filter((i) => i.type === 'claim');
    const events = await store.query('EVENTS', { desc: true, limit: 40 });

    for (const s of shelters) {
      s.needs = needs
        .filter((n) => n.shelterId === s.id)
        .sort((a, b) => Object.keys(ITEM_TYPES).indexOf(a.itemType) - Object.keys(ITEM_TYPES).indexOf(b.itemType));
    }
    const strip = ({ pk, sk, ...rest }) => rest;
    return {
      serverTime: now(),
      backend: { store: store.kind, region: process.env.AWS_REGION ?? null },
      holdMinutes: HOLD_MINUTES,
      itemTypes: ITEM_TYPES,
      points: points.map(strip).sort((a, b) => a.name.localeCompare(b.name)),
      shelters: shelters.map((s) => ({ ...strip(s), needs: s.needs.map(strip) })).sort((a, b) => a.name.localeCompare(b.name)),
      bundles: bundles.map(strip).sort((a, b) => a.id.localeCompare(b.id)),
      claims: claims.map(strip).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)),
      attention: computeAttention(shelters, needs, bundles, claims),
      events: events.map(strip),
    };
  }

  // A need is over-pledged when open < 0 (the shelter lowered its request
  // after runs were already on the way). First come keeps its delivery: the
  // newest runs are asked to divert just enough bundles to cover the excess.
  function computeAttention(shelters, needs, bundles, claims) {
    const out = [];
    const byId = Object.fromEntries(bundles.map((b) => [b.id, b]));
    for (const n of needs) {
      if (n.open >= 0) continue;
      let excess = -n.open;
      const shelter = shelters.find((s) => s.id === n.shelterId);
      const runs = claims
        .filter((c) => ACTIVE.includes(c.status) && c.shelterId === n.shelterId && c.qtyByType?.[n.itemType])
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      for (const c of runs) {
        if (excess <= 0) break;
        const candidates = c.bundleIds
          .map((id) => byId[id])
          .filter((b) => b && b.itemType === n.itemType)
          .sort((a, b) => b.qty - a.qty);
        // Smallest set of bundles that covers this run's share of the excess.
        const share = Math.min(excess, c.qtyByType[n.itemType]);
        const divert = [];
        let covered = 0;
        for (const b of [...candidates].reverse()) {
          if (covered >= share) break;
          divert.push(b.id);
          covered += b.qty;
        }
        const alternatives = needs
          .filter((m) => m.itemType === n.itemType && m.shelterId !== n.shelterId && m.open > 0)
          .map((m) => {
            const s = shelters.find((x) => x.id === m.shelterId);
            return { shelterId: m.shelterId, name: s?.name, open: m.open, km: shelter && s ? Math.round(km(shelter, s) * 10) / 10 : null };
          })
          .sort((a, b) => (a.km ?? 99) - (b.km ?? 99));
        out.push({
          claimId: c.id,
          volunteer: c.volunteer,
          shelterId: n.shelterId,
          shelterName: shelter?.name,
          itemType: n.itemType,
          excess: share,
          divertBundleIds: divert,
          divertQty: covered,
          alternatives,
        });
        excess -= share;
      }
    }
    return out;
  }

  // ---------- Writes ----------

  async function claimBundles({ volunteer, shelterId, bundleIds }) {
    volunteer = String(volunteer || '').trim();
    if (!volunteer) throw new AppError(400, 'no_volunteer', 'Enter your name before claiming.');
    const shelter = await getShelter(shelterId);
    const bundles = await loadBundles(bundleIds);
    const qtyByType = sumByType(bundles);
    const id = rid('R-');
    const t = clock();
    const claim = {
      ...keys.claim(id),
      type: 'claim',
      id,
      volunteer,
      shelterId,
      bundleIds: bundles.map((b) => b.id),
      pointIds: [...new Set(bundles.map((b) => b.pointId))],
      qtyByType,
      status: 'claimed',
      version: 1,
      createdAt: new Date(t).toISOString(),
      holdUntil: new Date(t + HOLD_MINUTES * 60000).toISOString(),
    };
    const ops = [
      ...bundles.map((b) => ({
        kind: 'update',
        key: keys.bundle(b.id),
        cond: [{ attr: 'status', op: 'eq', value: 'available' }],
        set: { status: 'claimed', claimId: id, claimedBy: volunteer, updatedAt: now() },
        add: { version: 1 },
        meta: { what: 'bundle', id: b.id },
      })),
      ...pledgeOps(shelterId, qtyByType, +1),
      { kind: 'put', item: claim, cond: [{ attr: 'pk', op: 'notExists' }], meta: { what: 'claim' } },
    ];
    try {
      await run(ops, { shelterName: shelter.name });
    } catch (e) {
      if (e.code === 'conflict') await logEvent('conflict', `${volunteer} lost a claim: ${e.message}`, { volunteer });
      throw e;
    }
    await logEvent('claim', `${volunteer} claimed ${describeQty(qtyByType)} for ${shelter.name}.`, { claimId: id, volunteer });
    const { pk, sk, ...rest } = claim;
    return rest;
  }

  async function pickUp({ claimId, volunteer }) {
    const c = await getClaim(claimId);
    assertOwner(c, volunteer);
    await run([
      {
        kind: 'update',
        key: keys.claim(claimId),
        cond: [{ attr: 'status', op: 'eq', value: 'claimed' }],
        set: { status: 'picked_up', pickedUpAt: now() },
        add: { version: 1 },
        meta: { what: 'claim' },
      },
    ], { conflictMessage: 'This run is no longer waiting for pickup (it may have expired).' });
    await logEvent('pickup', `${c.volunteer} picked up run ${claimId}.`, { claimId });
  }

  async function deliver({ claimId, volunteer, deliveredByType }) {
    const c = await getClaim(claimId);
    assertOwner(c, volunteer);
    if (c.status !== 'picked_up') throw new AppError(409, 'not_picked_up', 'Mark the run as picked up before delivering.');
    const shelter = await getShelter(c.shelterId);
    const delivered = {};
    for (const [t, carried] of Object.entries(c.qtyByType)) {
      const q = deliveredByType?.[t] ?? carried;
      if (!Number.isInteger(q) || q < 0 || q > carried)
        throw new AppError(400, 'bad_qty', `Delivered ${needLabel(t)} must be between 0 and ${carried}.`);
      delivered[t] = q;
    }
    const ops = [
      {
        kind: 'update',
        key: keys.claim(claimId),
        cond: [
          { attr: 'status', op: 'eq', value: 'picked_up' },
          { attr: 'version', op: 'eq', value: c.version },
        ],
        set: { status: 'delivered', deliveredAt: now(), deliveredByType: delivered },
        add: { version: 1 },
        meta: { what: 'claim' },
      },
      ...Object.entries(c.qtyByType).map(([itemType, carried]) => ({
        kind: 'update',
        key: keys.need(c.shelterId, itemType),
        cond: [{ attr: 'requested', op: 'exists' }],
        // received += delivered, pledged -= carried, open = R - received - pledged
        add: { received: delivered[itemType], pledged: -carried, open: carried - delivered[itemType], version: 1 },
        set: { updatedAt: now() },
        meta: { what: 'need', shelterId: c.shelterId, itemType, qty: carried },
      })),
      ...c.bundleIds.map((id) => ({
        kind: 'update',
        key: keys.bundle(id),
        cond: [{ attr: 'claimId', op: 'eq', value: claimId }],
        set: { status: 'delivered', updatedAt: now() },
        add: { version: 1 },
        meta: { what: 'bundle', id },
      })),
    ];
    await run(ops, { shelterName: shelter.name });
    await logEvent('deliver', `${c.volunteer} delivered ${describeQty(delivered)} to ${shelter.name}.`, { claimId });
  }

  function releaseOps(c, finalStatus) {
    return [
      {
        kind: 'update',
        key: keys.claim(c.id),
        cond: [
          { attr: 'status', op: 'in', value: finalStatus === 'expired' ? ['claimed'] : ACTIVE },
          { attr: 'version', op: 'eq', value: c.version },
        ],
        set: { status: finalStatus, releasedAt: now() },
        add: { version: 1 },
        meta: { what: 'claim' },
      },
      ...pledgeOps(c.shelterId, c.qtyByType, -1),
      ...c.bundleIds.map((id) => ({
        kind: 'update',
        key: keys.bundle(id),
        cond: [{ attr: 'claimId', op: 'eq', value: c.id }],
        set: { status: 'available', updatedAt: now() },
        remove: ['claimId', 'claimedBy'],
        add: { version: 1 },
        meta: { what: 'bundle', id },
      })),
    ];
  }

  async function release({ claimId, volunteer }) {
    const c = await getClaim(claimId);
    assertOwner(c, volunteer);
    await run(releaseOps(c, 'released'));
    await logEvent('release', `${c.volunteer} released run ${claimId}; ${describeQty(c.qtyByType)} back in stock.`, { claimId });
  }

  // Send some or all of a run's bundles to a different shelter.
  // Some bundles -> the run is split and a new run carries the diverted ones.
  async function reroute({ claimId, volunteer, shelterId, bundleIds }) {
    const c = await getClaim(claimId);
    assertOwner(c, volunteer);
    if (!ACTIVE.includes(c.status)) throw new AppError(409, 'not_active', 'Only an active run can be rerouted.');
    if (shelterId === c.shelterId) throw new AppError(400, 'same_shelter', 'Pick a different shelter.');
    const [from, to] = await Promise.all([getShelter(c.shelterId), getShelter(shelterId)]);
    const moving = bundleIds?.length ? [...new Set(bundleIds)] : c.bundleIds;
    if (moving.some((id) => !c.bundleIds.includes(id)))
      throw new AppError(400, 'not_in_run', 'You can only reroute bundles that are part of this run.');
    const moved = await loadBundles(moving);
    const movedQty = sumByType(moved);
    const claimCond = [
      { attr: 'version', op: 'eq', value: c.version },
      { attr: 'status', op: 'in', value: ACTIVE },
    ];
    const ops = [...pledgeOps(c.shelterId, movedQty, -1), ...pledgeOps(shelterId, movedQty, +1)];
    let newId = null;

    if (moving.length === c.bundleIds.length) {
      ops.unshift({
        kind: 'update',
        key: keys.claim(c.id),
        cond: claimCond,
        set: { shelterId, reroutedFrom: c.shelterId, updatedAt: now() },
        add: { version: 1 },
        meta: { what: 'claim' },
      });
    } else {
      newId = rid('R-');
      const remaining = c.bundleIds.filter((id) => !moving.includes(id));
      const remainingQty = { ...c.qtyByType };
      for (const [t, q] of Object.entries(movedQty)) {
        remainingQty[t] -= q;
        if (!remainingQty[t]) delete remainingQty[t];
      }
      ops.unshift(
        {
          kind: 'update',
          key: keys.claim(c.id),
          cond: claimCond,
          set: { bundleIds: remaining, qtyByType: remainingQty, updatedAt: now() },
          add: { version: 1 },
          meta: { what: 'claim' },
        },
        {
          kind: 'put',
          item: {
            ...c,
            ...keys.claim(newId),
            id: newId,
            shelterId,
            bundleIds: moving,
            pointIds: [...new Set(moved.map((b) => b.pointId))],
            qtyByType: movedQty,
            splitFrom: c.id,
            reroutedFrom: c.shelterId,
            version: 1,
            createdAt: c.createdAt,
          },
          cond: [{ attr: 'pk', op: 'notExists' }],
          meta: { what: 'claim' },
        },
        ...moving.map((id) => ({
          kind: 'update',
          key: keys.bundle(id),
          cond: [{ attr: 'claimId', op: 'eq', value: c.id }],
          set: { claimId: newId, updatedAt: now() },
          add: { version: 1 },
          meta: { what: 'bundle', id },
        }))
      );
    }
    await run(ops, { shelterName: to.name });
    await logEvent(
      'reroute',
      `${c.volunteer} rerouted ${describeQty(movedQty)} from ${from.name} to ${to.name}.`,
      { claimId: newId || c.id }
    );
    return { claimId: newId || c.id };
  }

  // A shelter coordinator changes how much they need.
  // `expectedRequestVersion` stops two coordinators overwriting each other;
  // the internal `version` loop absorbs claims landing at the same moment.
  async function setNeed({ shelterId, itemType, requested, expectedRequestVersion, actor = 'Shelter' }) {
    if (!ITEM_TYPES[itemType]) throw new AppError(400, 'bad_item', 'Unknown item type.');
    if (!Number.isInteger(requested) || requested < 0 || requested > 10000)
      throw new AppError(400, 'bad_qty', 'Requested amount must be a whole number from 0 to 10000.');
    const shelter = await getShelter(shelterId);
    const key = keys.need(shelterId, itemType);
    for (let attempt = 0; attempt < 5; attempt++) {
      const n = await store.get(key.pk, key.sk);
      if (n && expectedRequestVersion != null && n.requestVersion !== expectedRequestVersion) {
        throw new AppError(409, 'need_edited', `Someone else just changed this to ${n.requested}. Check the new number and save again.`, {
          current: n,
        });
      }
      try {
        if (!n) {
          await store.transact([
            {
              kind: 'put',
              item: {
                ...key,
                type: 'need',
                shelterId,
                itemType,
                requested,
                received: 0,
                pledged: 0,
                open: requested,
                version: 1,
                requestVersion: 1,
                updatedAt: now(),
              },
              cond: [{ attr: 'pk', op: 'notExists' }],
            },
          ]);
        } else {
          await store.transact([
            {
              kind: 'update',
              key,
              cond: [{ attr: 'version', op: 'eq', value: n.version }],
              set: { requested, open: requested - n.received - n.pledged, updatedAt: now() },
              add: { version: 1, requestVersion: 1 },
            },
          ]);
        }
        const open = requested - (n?.received || 0) - (n?.pledged || 0);
        const from = n ? `${n.requested} → ${requested}` : `${requested}`;
        await logEvent(
          'need',
          `${shelter.name} changed ${needLabel(itemType)} needed to ${from}.` +
            (open < 0 ? ` Runs on the way carry ${-open} more than needed; they've been asked to divert.` : ''),
          { shelterId, actor }
        );
        return { open };
      } catch (err) {
        if (err instanceof ConflictError) continue; // a claim landed between read and write; re-read
        throw err;
      }
    }
    throw new AppError(409, 'busy', 'Stock is changing fast right now. Try again in a moment.');
  }

  async function addBundle({ pointId, itemType, qty, note, actor = 'Volunteer' }) {
    if (!ITEM_TYPES[itemType]) throw new AppError(400, 'bad_item', 'Unknown item type.');
    if (!Number.isInteger(qty) || qty < 1 || qty > 500) throw new AppError(400, 'bad_qty', 'A bundle holds 1 to 500 items.');
    const point = await store.get(keys.point(pointId).pk, 'META');
    if (!point) throw new AppError(404, 'point_not_found', 'That collection point does not exist.');
    const id = rid('B-');
    const bundle = {
      ...keys.bundle(id),
      type: 'bundle',
      id,
      pointId,
      itemType,
      qty,
      note: String(note || '').slice(0, 80),
      status: 'available',
      version: 1,
      createdAt: now(),
    };
    await store.transact([{ kind: 'put', item: bundle, cond: [{ attr: 'pk', op: 'notExists' }] }]);
    await logEvent('donation', `${actor} logged ${qty} ${needLabel(itemType)} at ${point.name}.`);
    return { id };
  }

  // Runs not picked up within the hold window go back on the shelf.
  async function sweepExpired() {
    const items = await store.scanAll({ excludeTypes: ['event'] });
    const t = clock();
    let released = 0;
    for (const c of items.filter((i) => i.type === 'claim' && i.status === 'claimed')) {
      if (Date.parse(c.holdUntil) > t) continue;
      try {
        await store.transact(releaseOps(c, 'expired').map(({ meta, ...op }) => op));
        released++;
        await logEvent('expire', `Run ${c.id} by ${c.volunteer} wasn't picked up in ${HOLD_MINUTES} min; its bundles are back in stock.`);
      } catch (err) {
        if (!(err instanceof ConflictError)) throw err; // picked up at the same instant: pickup wins
      }
    }
    return { released };
  }

  return { getState, claimBundles, pickUp, deliver, release, reroute, setNeed, addBundle, sweepExpired, logEvent, computeAttention };
}

function assertOwner(c, volunteer) {
  if (volunteer && c.volunteer !== String(volunteer).trim())
    throw new AppError(403, 'not_your_run', `This run belongs to ${c.volunteer}.`);
}

export function describeQty(qtyByType) {
  return Object.entries(qtyByType)
    .filter(([, q]) => q > 0)
    .map(([t, q]) => `${q} ${needLabel(t)}`)
    .join(', ') || 'nothing';
}

export { keys };
