// Zero-dependency local server: serves the frontend and runs the same Lambda
// handler against an in-memory store with the same conditional-write rules.
//   node local/server.js            -> http://localhost:3000
//   PORT=4000 LATENCY=80 node local/server.js   (LATENCY adds random store delay to make races easy to see)
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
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
setInterval(() => service.sweepExpired().catch(console.error), 30_000);

const root = fileURLToPath(new URL('../frontend/', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    if (url.pathname.startsWith('/api/')) {
      let body = '';
      for await (const chunk of req) body += chunk;
      const r = await handler({ rawPath: url.pathname, requestContext: { http: { method: req.method } }, body: body || null });
      res.writeHead(r.statusCode, r.headers);
      return res.end(r.body);
    }
    const file = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname));
    if (!file.startsWith(root)) return res.writeHead(403).end();
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'content-type': types[extname(file)] || 'application/octet-stream' });
      res.end(data);
    } catch {
      res.writeHead(404).end('Not found');
    }
  })
  .listen(Number(process.env.PORT || 3000), () => console.log(`Blanket Run running at http://localhost:${process.env.PORT || 3000}`));
