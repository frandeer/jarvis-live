import { readFile, access } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
const here = dirname(fileURLToPath(import.meta.url));
let configured;
try { configured = JSON.parse(await readFile(resolve(here, '../project.json'), 'utf8')).projectPath; } catch {}
const root = resolve(process.env.JARVIS_PROJECT || configured || resolve(here, '../../..'));
try {
  const manifest = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
  if (!['jarvis-live', 'aion-live'].includes(manifest.name)) throw new Error();
  const script = resolve(root, 'scripts/activity.mjs');
  await access(script);
  const result = spawnSync(process.execPath, [script, ...process.argv.slice(2)], { stdio: 'inherit' });
  process.exitCode = result.status ?? 1;
} catch {
  console.error('JARVIS project not found. Install the skill from its repository or set JARVIS_PROJECT.');
  process.exitCode = 1;
}
