import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readUsage } from './scripts/read-usage.mjs';

export function startUsageRefresh(root, isActive = () => true) {
  let stopped = false, timer, controller;
  const folder = resolve(root, 'account');
  async function save(snapshot) {
    if (stopped) return;
    await mkdir(folder, { recursive: true });
    await writeFile(resolve(folder, 'usage.tmp'), JSON.stringify(snapshot, null, 2));
    await rename(resolve(folder, 'usage.tmp'), resolve(folder, 'usage.json'));
  }
  async function tick() {
    if (stopped) return;
    try {
      if (isActive()) {
        controller = new AbortController();
        await save(await readUsage(undefined, controller.signal));
      }
    } catch {
      if (!stopped) {
        let snapshot = { source: 'Codex account usage', windows: [] };
        try { snapshot = JSON.parse(await readFile(resolve(folder, 'usage.json'), 'utf8')); } catch {}
        snapshot.refreshError = 'Codex CLI 계정 조회 실패';
        snapshot.lastAttemptAt = new Date().toISOString();
        try { await save(snapshot); } catch {}
      }
    } finally {
      if (!stopped) { timer = setTimeout(tick, 60000); timer.unref(); }
    }
  }
  tick().catch(() => {});
  return () => { stopped = true; clearTimeout(timer); controller?.abort(); };
}
