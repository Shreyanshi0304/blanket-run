// Calls the Lambda entry point with API Gateway HTTP API (payload v2) events,
// the same shape AWS sends, using the in-memory store.
import { test } from 'node:test';
import assert from 'node:assert/strict';

process.env.STORE = 'memory';
process.env.ALLOW_RESET = 'true';
const { handler } = await import('../backend/src/handler.js');

const call = async (method, path, body) => {
  const r = await handler({
    rawPath: path,
    requestContext: { http: { method } },
    body: body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body),
  });
  return { status: r.statusCode, json: r.body ? JSON.parse(r.body) : null, headers: r.headers };
};

test('Lambda handler: reset, read state, claim, conflict, errors', async () => {
  assert.equal((await call('POST', '/reset')).status, 200);

  const state = await call('GET', '/state');
  assert.equal(state.status, 200);
  assert.equal(state.json.backend.store, 'memory');
  assert.equal(state.headers['access-control-allow-origin'], '*');
  assert.ok(state.json.points.length && state.json.shelters.length && state.json.bundles.length);

  const ok = await call('POST', '/claims', { volunteer: 'Asha', shelterId: 'sarai', bundleIds: ['B-301'] });
  assert.equal(ok.status, 200);
  const again = await call('POST', '/claims', { volunteer: 'Ravi', shelterId: 'sarai', bundleIds: ['B-301'] });
  assert.equal(again.status, 409);
  assert.match(again.json.message, /claimed by Asha/);

  // The /api prefix used by the local server and Vite proxy is accepted too.
  assert.equal((await call('GET', '/api/state')).status, 200);
  assert.equal((await call('POST', '/claims', '{not json')).status, 400);
  assert.equal((await call('GET', '/nope')).status, 404);
  assert.equal((await call('OPTIONS', '/claims')).status, 204);
});
