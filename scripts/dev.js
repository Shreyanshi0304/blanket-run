// npm run dev: starts the local API (port 3000) and the React app (Vite, port 5173) together.
// Works the same on Windows, macOS and Linux.
import './check-node.js';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const frontend = fileURLToPath(new URL('../frontend/', import.meta.url));
const vite = fileURLToPath(new URL('../frontend/node_modules/vite/bin/vite.js', import.meta.url));

if (!existsSync(vite)) {
  console.error('\nThe React app’s packages aren’t installed yet. Run this once, then try again:\n\n  npm run setup\n');
  process.exit(1);
}

process.env.API_ONLY = '1';
await import('../local/server.js');

const child = spawn(process.execPath, [vite], { cwd: frontend, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    child.kill(signal);
    process.exit(0);
  });
}
