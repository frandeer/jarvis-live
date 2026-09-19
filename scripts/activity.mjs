import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validActivity } from '../activity.js';

const [status, keyword, detail = ''] = process.argv.slice(2);
const now = Date.now();
const payload = { schemaVersion: 1, id: randomUUID(), source: 'aion-local-task', status, keyword, detail, updatedAt: now, expiresAt: now + (status === 'complete' ? 20000 : 90000) };
if (!validActivity(payload)) {
  console.error('Usage: node scripts/activity.mjs working|review|waiting|complete|error "short keyword" "detail"');
  process.exit(1);
}
const folder = resolve(dirname(fileURLToPath(import.meta.url)), '../activity');
await mkdir(folder, { recursive: true });
let events = [];
try { events = JSON.parse(await readFile(resolve(folder, 'feed.json'), 'utf8')).events || []; } catch {}
events = events.filter(event => validActivity(event, event.updatedAt)).slice(-19);
events.push(payload);
const temporaryFeed = resolve(folder, `${payload.id}-feed.tmp`);
await writeFile(temporaryFeed, JSON.stringify({ events }, null, 2));
await rename(temporaryFeed, resolve(folder, 'feed.json'));
const temporary = resolve(folder, `${payload.id}.tmp`);
await writeFile(temporary, JSON.stringify(payload, null, 2));
await rename(temporary, resolve(folder, 'current.json'));
console.log('AION activity updated.');
