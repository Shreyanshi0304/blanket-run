export const ACTIVE = ['claimed', 'picked_up'];

export function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

// "Blankets" -> "blankets" / "blanket"
export function itemWord(itemTypes, type, n) {
  const l = itemTypes?.[type]?.label;
  if (!l) return type;
  const lower = l.toLowerCase();
  return n === 1 ? lower.replace(/s$/, '') : lower;
}

export function itemTitle(itemTypes, type) {
  return itemTypes?.[type]?.label ?? type;
}

export function qtyText(itemTypes, byType) {
  return Object.entries(byType || {})
    .filter(([, q]) => q > 0)
    .map(([t, q]) => `${q} ${itemWord(itemTypes, t, q)}`)
    .join(', ');
}

export function sumByType(bundles) {
  const out = {};
  for (const b of bundles) out[b.itemType] = (out[b.itemType] || 0) + b.qty;
  return out;
}

export function shelterFits(shelter, byType) {
  return Object.entries(byType).every(([t, q]) => (shelter.needs.find((n) => n.itemType === t)?.open ?? 0) >= q);
}

// Pick bundles at one collection point that fill a shelter's open requests
// without going over, favouring shelters that get the most items for the
// shortest drive. Returns null when nothing here is needed anywhere.
export function planRun(data, pointId) {
  const point = data.points.find((p) => p.id === pointId);
  const available = data.bundles
    .filter((b) => b.pointId === pointId && b.status === 'available')
    .sort((a, b) => b.qty - a.qty);
  if (!point || !available.length) return null;
  let best = null;
  for (const s of data.shelters) {
    const dist = km(point, s);
    const picked = [];
    for (const n of s.needs) {
      let room = n.open;
      for (const b of available) {
        if (b.itemType !== n.itemType || room <= 0) continue;
        if (b.qty <= room) {
          picked.push(b);
          room -= b.qty;
        }
      }
    }
    const filled = picked.reduce((a, b) => a + b.qty, 0);
    if (!filled) continue;
    const score = filled - dist * 1.5;
    if (!best || score > best.score) {
      best = { score, shelterId: s.id, shelterName: s.name, bundleIds: picked.map((b) => b.id), byType: sumByType(picked), km: dist };
    }
  }
  return best;
}

export function holdMinutesLeft(claim, skew) {
  return Math.max(0, Math.round((Date.parse(claim.holdUntil) - (Date.now() + skew)) / 60000));
}
