import { mkdir, open, readFile, writeFile, rename, stat, unlink } from 'node:fs/promises';
import { unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validActivity } from '../activity.js';

const [status, keyword, detail = ''] = process.argv.slice(2);
const now = Date.now();
const payload = { schemaVersion: 1, id: randomUUID(), source: 'aion-local-task', status, keyword, detail, updatedAt: now, expiresAt: now + (status === 'complete' ? 20000 : 90000) };
if (!validActivity(payload)) {
  console.error('사용법: node scripts/activity.mjs working|review|waiting|complete|error "짧은 제목" "설명"');
  process.exit(1);
}
const folder = resolve(dirname(fileURLToPath(import.meta.url)), '../activity');
await mkdir(folder, { recursive: true });
const lockPath = resolve(folder, '.feed.lock');
const recoveryPath = resolve(folder, '.feed.recovery');
const staleLockAge = 30000;

async function lockOwnerIsGone() {
  try {
    const info = await stat(lockPath);
    if (Date.now() - info.mtimeMs < staleLockAge) return false;
    const owner = JSON.parse(await readFile(lockPath, 'utf8'));
    if (!Number.isSafeInteger(owner.pid) || owner.pid <= 0 || !Number.isFinite(owner.createdAt) || Date.now() - owner.createdAt < staleLockAge) return false;
    try { process.kill(owner.pid, 0); return false; }
    catch (error) { return error.code === 'ESRCH'; }
  } catch { return false; }
}

async function recoverStaleLock() {
  if (!await lockOwnerIsGone()) return;
  let recovery;
  try { recovery = await open(recoveryPath, 'wx'); }
  catch (error) { if (error.code === 'EEXIST') return; throw error; }
  try {
    // Recheck under the recovery guard so another writer's new lock is never removed.
    if (await lockOwnerIsGone()) await unlink(lockPath);
  } finally {
    await recovery.close();
    await unlink(recoveryPath);
  }
}

let lock;
try {
  const deadline = Date.now() + 5000;
  while (!lock) {
    try { lock = await open(lockPath, 'wx'); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      await recoverStaleLock();
      if (Date.now() >= deadline) throw new Error('다른 작업 기록 저장이 끝나지 않았습니다.');
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  let ownsLock = true;
  const releaseOnExit = () => { if (ownsLock) { ownsLock = false; try { unlinkSync(lockPath); } catch {} } };
  const onInterrupt = () => { releaseOnExit(); process.exit(130); };
  const onTerminate = () => { releaseOnExit(); process.exit(143); };
  process.once('exit', releaseOnExit);
  process.once('SIGINT', onInterrupt);
  process.once('SIGTERM', onTerminate);
  try {
    await lock.writeFile(JSON.stringify({ pid: process.pid, createdAt: Date.now() }));
    let feed = { events: [] };
    try { feed = JSON.parse(await readFile(resolve(folder, 'feed.json'), 'utf8')); }
    catch (error) { if (error.code !== 'ENOENT') throw new Error('기존 작업 기록을 읽을 수 없습니다.'); }
    if (!feed || typeof feed !== 'object' || !Array.isArray(feed.events)) throw new Error('기존 작업 기록의 형식이 올바르지 않습니다.');
    feed.events.push(payload);
    const temporaryFeed = resolve(folder, `${payload.id}-feed.tmp`);
    await writeFile(temporaryFeed, JSON.stringify(feed, null, 2));
    await rename(temporaryFeed, resolve(folder, 'feed.json'));
    const temporary = resolve(folder, `${payload.id}.tmp`);
    await writeFile(temporary, JSON.stringify(payload, null, 2));
    await rename(temporary, resolve(folder, 'current.json'));
  } finally {
    await lock.close();
    releaseOnExit();
    process.off('exit', releaseOnExit);
    process.off('SIGINT', onInterrupt);
    process.off('SIGTERM', onTerminate);
  }
  console.log('AION 작업 기록을 저장했습니다.');
} catch (error) {
  console.error(`작업 기록을 저장하지 못했습니다: ${error.message}`);
  process.exitCode = 1;
}
