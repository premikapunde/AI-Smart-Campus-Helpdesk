import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const processes = [];
const output = [];

function start(label, args, cwd) {
  const child = spawn(process.execPath, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (chunk) => output.push(`[${label}] ${chunk.toString().trim()}`));
  child.stderr.on('data', (chunk) => output.push(`[${label}] ${chunk.toString().trim()}`));
  processes.push(child);
  return child;
}

async function request(url) {
  return fetch(url, { signal: AbortSignal.timeout(1000) });
}

async function isHomepageAvailable() {
  try {
    const response = await request('http://127.0.0.1:5173/');
    return response.ok && (await response.text()).includes('CampusCare');
  } catch {
    return false;
  }
}

async function isApiAvailable() {
  try {
    const response = await request('http://127.0.0.1:4000/api/health');
    const health = await response.json();
    return response.ok && health.status === 'ok';
  } catch {
    return false;
  }
}

async function waitFor(url) {
  let lastError;
  for (let attempt = 0; attempt < 30; attempt += 1) {
    try {
      return await request(url);
    } catch (error) {
      lastError = error;
      await delay(200);
    }
  }
  throw lastError;
}

try {
  let server = null;
  let client = null;

  if (!(await isApiAvailable())) {
    server = start('api', ['--watch', 'index.js'], resolve(projectRoot, 'server'));
  }
  if (!(await isHomepageAvailable())) {
    client = start('web', ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--strictPort'], resolve(projectRoot, 'client'));
  }

  const [pageResponse, healthResponse] = await Promise.all([
    waitFor('http://127.0.0.1:5173/'),
    waitFor('http://127.0.0.1:4000/api/health'),
  ]);
  const page = await pageResponse.text();
  const health = await healthResponse.json();

  if (!pageResponse.ok || !page.includes('CampusCare')) {
    throw new Error(`Homepage check failed (HTTP ${pageResponse.status}).`);
  }
  console.log(`Homepage: HTTP ${pageResponse.status}; CampusCare page received.`);

  if (!healthResponse.ok || health.status !== 'ok') {
    throw new Error(`API check failed (HTTP ${healthResponse.status}).`);
  }
  console.log(`API health: HTTP ${healthResponse.status}; ${health.message}`);
  console.log('Both local servers passed their HTTP checks.');

  // Keep references until the checks are complete and expose early startup errors.
  if ((server && server.exitCode !== null) || (client && client.exitCode !== null)) {
    throw new Error('A development server exited before verification finished.');
  }
} catch (error) {
  console.error(`Verification failed: ${error.message}`);
  for (const line of output) console.error(line);
  process.exitCode = 1;
} finally {
  for (const child of processes) child.kill();
}
