// Sample data for a Delhi winter night. All names are illustrative.
import { keys } from './core.js';

const points = [
  { id: 'hauzkhas', name: 'Hauz Khas community hall', area: 'Hauz Khas', lat: 28.5494, lng: 77.2001, hours: '9 am – 9 pm' },
  { id: 'karolbagh', name: 'Karol Bagh library desk', area: 'Karol Bagh', lat: 28.6519, lng: 77.1909, hours: '10 am – 8 pm' },
  { id: 'mayurvihar', name: 'Mayur Vihar RWA office', area: 'Mayur Vihar Ph 1', lat: 28.6045, lng: 77.2946, hours: '8 am – 10 pm' },
];

const shelters = [
  { id: 'kashmeregate', name: 'Kashmere Gate night shelter', area: 'Kashmere Gate', lat: 28.6675, lng: 77.2285, contact: 'Night warden, desk 2' },
  { id: 'sarai', name: 'Sarai Kale Khan night shelter', area: 'Sarai Kale Khan', lat: 28.5893, lng: 77.2578, contact: 'Gate office' },
  { id: 'nizamuddin', name: 'Nizamuddin family shelter', area: 'Nizamuddin West', lat: 28.5916, lng: 77.2412, contact: 'Caretaker' },
  { id: 'jangpura', name: 'Jangpura women’s shelter', area: 'Jangpura', lat: 28.5826, lng: 77.2443, contact: 'Front desk' },
];

const needs = [
  ['kashmeregate', 'blanket', 60, 10],
  ['kashmeregate', 'jacket-adult', 25, 0],
  ['sarai', 'blanket', 40, 0],
  ['sarai', 'jacket-adult', 15, 5],
  ['nizamuddin', 'blanket', 30, 0],
  ['nizamuddin', 'jacket-child', 20, 0],
  ['jangpura', 'blanket', 20, 0],
  ['jangpura', 'jacket-child', 12, 0],
  ['jangpura', 'jacket-adult', 10, 0],
];

const bundles = [
  ['B-101', 'hauzkhas', 'blanket', 20, 'Heavy wool, tied in twos'],
  ['B-102', 'hauzkhas', 'blanket', 15, 'Fleece, new'],
  ['B-103', 'hauzkhas', 'jacket-adult', 10, 'Mixed sizes M–XL'],
  ['B-104', 'hauzkhas', 'jacket-child', 8, 'Ages 6–10'],
  ['B-105', 'hauzkhas', 'blanket', 10, 'Quilts'],
  ['B-201', 'karolbagh', 'blanket', 25, 'From a school drive'],
  ['B-202', 'karolbagh', 'jacket-adult', 12, 'Puffer jackets'],
  ['B-203', 'karolbagh', 'jacket-child', 10, 'Ages 3–6'],
  ['B-204', 'karolbagh', 'blanket', 10, 'Thermal'],
  ['B-301', 'mayurvihar', 'blanket', 20, 'Wool'],
  ['B-302', 'mayurvihar', 'jacket-adult', 8, 'Large sizes'],
  ['B-303', 'mayurvihar', 'jacket-child', 6, 'Ages 10–14'],
  ['B-304', 'mayurvihar', 'blanket', 15, 'Fleece'],
];

export async function seed(store) {
  await store.clear();
  const t = new Date().toISOString();
  for (const p of points) await store.put({ ...keys.point(p.id), type: 'point', ...p });
  for (const s of shelters) await store.put({ ...keys.shelter(s.id), type: 'shelter', ...s });
  for (const [shelterId, itemType, requested, received] of needs) {
    await store.put({
      ...keys.need(shelterId, itemType),
      type: 'need',
      shelterId,
      itemType,
      requested,
      received,
      pledged: 0,
      open: requested - received,
      version: 1,
      requestVersion: 1,
      updatedAt: t,
    });
  }
  for (const [id, pointId, itemType, qty, note] of bundles) {
    await store.put({ ...keys.bundle(id), type: 'bundle', id, pointId, itemType, qty, note, status: 'available', version: 1, createdAt: t });
  }
  await store.put({
    pk: 'EVENTS',
    sk: `${t}#seed`,
    type: 'event',
    kind: 'seed',
    message: 'Board reset with sample stock and shelter requests.',
    at: t,
  });
}
