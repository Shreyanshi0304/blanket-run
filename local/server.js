// Zero-dependency local API server. Runs the same Lambda handler as AWS, against
// an in-memory store that follows the same conditional-write rules as DynamoDB.
//
//   npm run dev     API here on :3000 + React app (Vite) on :5173   <- use this while building
//   npm start       API + the built React app (frontend/dist) on :3000
//
// LATENCY=150 adds random store delay so races are easy to provoke by hand.
import http from 'node:http';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.ALLOW_RESET = process.env.ALLOW_RESET || 'true';
const { createMemoryStore } = await import('../backend/src/store/memory.js');
const { createService } = await import('../backend/src/core.js');
const { seed } = await import('../backend/src/seed.js');
const { handler, useService } = await import('../backend/src/handler.js');

const store = createMemoryStore({ latencyMs: Number(process.env.LATENCY || 40) });
const service = createService(store);
useService(service, store);
await seed(store);
setInterval(() => service.sweepExpired().catch(console.error), 30_000).unref();

const port = Number(process.env.PORT || 3000);
const staticDir = resolve(process.env.STATIC_DIR || fileURLToPath(new URL('../frontend/dist/', import.meta.url)));
const hasUi = process.env.API_ONLY !== '1' && existsSync(join(staticDir, 'index.html'));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.png': 'image/png',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  if (url.pathname.startsWith('/api/')) {
    let body = '';
    for await (const chunk of req) body += chunk;
    const r = await handler({ rawPath: url.pathname, requestContext: { http: { method: req.method } }, body: body || null });
    res.writeHead(r.statusCode, r.headers);
    return res.end(r.body);
  }
  if (!hasUi) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(
      '<p style="font:16px system-ui;margin:2rem">This is the Blanket Run API. Open the React app at ' +
        '<a href="http://localhost:5173">http://localhost:5173</a> (started by <code>npm run dev</code>), ' +
        'or run <code>npm run build</code> and then <code>npm start</code> to serve the built app here.</p>'
    );
  }
  const file = normalize(join(staticDir, url.pathname === '/' ? 'index.html' : url.pathname));
  if (file !== staticDir && !file.startsWith(staticDir + sep)) return res.writeHead(403).end();
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    // Unknown path: hand back the app shell.
    const data = await readFile(join(staticDir, 'index.html'));
    res.writeHead(200, { 'content-type': types['.html'] });
    res.end(data);
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Close the other terminal that is running Blanket Run, then try again.`);
    process.exit(1);
  }
  throw err;
});

server.listen(port, () => {
  console.log(
    hasUi
      ? `Blanket Run is running at http://localhost:${port}`
      : `Blanket Run API is running at http://localhost:${port}/api (in-memory store with sample data)`
  );
});
