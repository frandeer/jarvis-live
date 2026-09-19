import { mkdir, cp, writeFile, access } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'skills/jarvis');
let exists = false;
try { await access(target); exists = true; } catch {}
if (exists && !process.argv.includes('--update')) {
  console.error('A jarvis skill already exists. Review it before using --update.');
  process.exit(1);
}
await mkdir(target, { recursive: true });
await cp(resolve(root, 'skills/jarvis'), target, { recursive: true });
await writeFile(join(target, 'project.json'), JSON.stringify({ projectPath: root }, null, 2));
console.log('Jarvis skill installed. Reload skills in the app before invoking it.');
