// API Gateway (HTTP API, payload v2) -> Lambda entry point.
import { createService, AppError } from './core.js';
import { seed } from './seed.js';

let servicePromise;
let storeRef;
async function getService() {
  if (!servicePromise) {
    servicePromise = (async () => {
      if (process.env.STORE === 'memory') {
        const { createMemoryStore } = await import('./store/memory.js');
        storeRef = createMemoryStore();
      } else {
        const { createDynamoStore } = await import('./store/dynamo.js');
        storeRef = await createDynamoStore();
      }
      return createService(storeRef);
    })();
  }
  return servicePromise;
}

// Allows the local server to inject its own store.
export function useService(service, store) {
  servicePromise = Promise.resolve(service);
  storeRef = store;
}

const routes = [
  ['GET', /^\/state$/, (s) => s.getState()],
  ['POST', /^\/claims$/, (s, b) => s.claimBundles(b)],
  ['POST', /^\/claims\/([\w-]+)\/pickup$/, (s, b, [id]) => s.pickUp({ ...b, claimId: id })],
  ['POST', /^\/claims\/([\w-]+)\/deliver$/, (s, b, [id]) => s.deliver({ ...b, claimId: id })],
  ['POST', /^\/claims\/([\w-]+)\/release$/, (s, b, [id]) => s.release({ ...b, claimId: id })],
  ['POST', /^\/claims\/([\w-]+)\/reroute$/, (s, b, [id]) => s.reroute({ ...b, claimId: id })],
  ['PUT', /^\/shelters\/([\w-]+)\/needs\/([\w-]+)$/, (s, b, [sid, t]) => s.setNeed({ ...b, shelterId: sid, itemType: t })],
  ['POST', /^\/bundles$/, (s, b) => s.addBundle(b)],
  [
    'POST',
    /^\/reset$/,
    async () => {
      if (process.env.ALLOW_RESET !== 'true') throw new AppError(403, 'reset_disabled', 'Reset is turned off on this deployment.');
      await seed(storeRef);
      return { ok: true };
    },
  ],
];

const headers = {
  'content-type': 'application/json',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type',
  'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
};

export async function handler(event) {
  const method = event.requestContext?.http?.method || event.httpMethod || 'GET';
  const path = (event.rawPath || event.path || '/').replace(/^\/api(?=\/)/, '').replace(/\/$/, '') || '/';
  if (method === 'OPTIONS') return { statusCode: 204, headers, body: '' };
  try {
    const service = await getService();
    let body = {};
    if (event.body) body = JSON.parse(event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString() : event.body);
    for (const [m, re, fn] of routes) {
      const match = m === method && path.match(re);
      if (match) {
        const result = await fn(service, body, match.slice(1));
        return { statusCode: 200, headers, body: JSON.stringify(result ?? { ok: true }) };
      }
    }
    return { statusCode: 404, headers, body: JSON.stringify({ error: 'not_found', message: `No route for ${method} ${path}` }) };
  } catch (err) {
    if (err instanceof AppError) {
      return { statusCode: err.status, headers, body: JSON.stringify({ error: err.code, message: err.message, ...err.details }) };
    }
    if (err instanceof SyntaxError) {
      return { statusCode: 400, headers, body: JSON.stringify({ error: 'bad_json', message: 'Request body is not valid JSON.' }) };
    }
    console.error(err);
    return { statusCode: 500, headers, body: JSON.stringify({ error: 'server_error', message: 'Something went wrong on the server.' }) };
  }
}

// EventBridge schedule -> release runs whose pickup hold ran out.
export async function sweeper() {
  const service = await getService();
  const r = await service.sweepExpired();
  console.log(JSON.stringify(r));
  return r;
}

// One-off seeding (invoke manually after deploy: sam remote invoke SeedFunction).
export async function seeder() {
  await getService();
  await seed(storeRef);
  return { ok: true };
}
