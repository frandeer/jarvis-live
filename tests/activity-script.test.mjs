import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile, utimes, unlink } from 'node:fs/promises';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const execute = promisify(execFile);

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'aion-activity-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'scripts'));
  await mkdir(join(root, 'activity'));
  await copyFile(new URL('../scripts/activity.mjs', import.meta.url), join(root, 'scripts/activity.mjs'));
  await copyFile(new URL('../activity.js', import.meta.url), join(root, 'activity.js'));
  await writeFile(join(root, 'package.json'), '{"type":"module"}');
  const run = keyword => execute(process.execPath, [join(root, 'scripts/activity.mjs'), 'working', keyword, '작업 확인']);
  return { root, run, feed: join(root, 'activity/feed.json') };
}

test('Activity writes preserve all prior records and feed metadata beyond twenty entries', async t => {
  const { root, run, feed } = await fixture(t);
  const records = Array.from({ length: 25 }, (_, index) => ({ id: `이전-${index}`, status: 'complete' }));
  records.push({ id: '과거 형식', detail: '이전 기록을 보존합니다.' });
  await writeFile(feed, JSON.stringify({ events: records, note: '기존 정보' }));
  await run('새 작업');
  const stored = JSON.parse(await readFile(feed, 'utf8'));
  assert.deepEqual(stored.events.slice(0, -1), records);
  assert.equal(stored.events.at(-1).keyword, '새 작업');
  assert.equal(stored.note, '기존 정보');
  assert.equal(JSON.parse(await readFile(join(root, 'activity/current.json'), 'utf8')).id, stored.events.at(-1).id);
});

test('Activity writes leave malformed existing feeds untouched', async t => {
  const { root, run, feed } = await fixture(t);
  for (const existing of ['{잘못된 JSON', JSON.stringify({ events: '목록 아님' })]) {
    await writeFile(feed, existing);
    await assert.rejects(run('새 작업'), /기존 작업 기록/);
    assert.equal(await readFile(feed, 'utf8'), existing);
    await assert.rejects(readFile(join(root, 'activity/.feed.lock')), { code: 'ENOENT' });
  }
});

test('Concurrent activity writes retain every event', async t => {
  const { root, run, feed } = await fixture(t);
  const previous = [{ id: '기존 기록' }];
  await writeFile(feed, JSON.stringify({ events: previous }));
  const lockPath = join(root, 'activity/.feed.lock');
  const ownerScript = `const fs = require('node:fs');
    const old = new Date(Date.now() - 60000);
    fs.writeFileSync(process.argv[1], JSON.stringify({ pid: process.pid, createdAt: old.getTime() }));
    fs.utimesSync(process.argv[1], old, old);
    process.stdout.write('준비');
    setInterval(() => {}, 1000);`;
  const owner = spawn(process.execPath, ['-e', ownerScript, lockPath], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { if (owner.exitCode === null && owner.signalCode === null) owner.kill('SIGKILL'); });
  await once(owner.stdout, 'data');
  const names = Array.from({ length: 12 }, (_, index) => `동시 작업 ${index}`);
  const writers = Promise.all(names.map(run));
  await delay(200);
  assert.deepEqual(JSON.parse(await readFile(feed, 'utf8')).events, previous);
  const exited = once(owner, 'exit');
  owner.kill('SIGKILL');
  await exited;
  await writers;
  const stored = JSON.parse(await readFile(feed, 'utf8'));
  assert.deepEqual(stored.events[0], previous[0]);
  assert.equal(stored.events.length, names.length + 1);
  assert.deepEqual(new Set(stored.events.slice(1).map(event => event.keyword)), new Set(names));
  await assert.rejects(readFile(join(root, 'activity/.feed.lock')), { code: 'ENOENT' });
});

test('An incomplete lock is never assumed to belong to a dead process', async t => {
  const { root, run, feed } = await fixture(t);
  const lockPath = join(root, 'activity/.feed.lock');
  const old = new Date(Date.now() - 60000);
  await writeFile(feed, JSON.stringify({ events: [{ id: '기존 기록' }] }));
  await writeFile(lockPath, '');
  await utimes(lockPath, old, old);
  const writer = run('새 작업');
  await delay(150);
  assert.equal(await readFile(lockPath, 'utf8'), '');
  assert.equal(JSON.parse(await readFile(feed, 'utf8')).events.length, 1);
  await unlink(lockPath);
  await writer;
  assert.equal(JSON.parse(await readFile(feed, 'utf8')).events.length, 2);
});
