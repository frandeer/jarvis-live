import { spawn } from 'node:child_process';
import readline from 'node:readline';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export function usageSnapshot(result) {
  const limit = result.rateLimitsByLimitId?.codex || result.rateLimits;
  const windows = [limit?.primary, limit?.secondary].filter(window => window && Number.isFinite(window.usedPercent) && Number.isFinite(window.windowDurationMins)).map(window => ({
    usedPercent: window.usedPercent, windowDurationMins: window.windowDurationMins, resetsAt: window.resetsAt,
  }));
  if (!windows.length) throw new Error('조회 가능한 Codex 계정 한도가 없습니다.');
  return { source: 'Codex account usage', queriedAt: new Date().toISOString(), automatic: true, intervalSeconds: 60, windows };
}

export function defaultCodex() {
  if (process.env.CODEX_BIN) return process.env.CODEX_BIN;
  const candidate = join(homedir(), '.bun/bin/codex');
  return existsSync(candidate) ? candidate : 'codex';
}
export function readUsage(executable = defaultCodex(), signal) {
  return new Promise((resolve, reject) => {
    const processHandle = spawn(executable, ['app-server', '--stdio'], { stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = readline.createInterface({ input: processHandle.stdout });
    let finished = false;
    let diagnostics = '';
    const timeout = setTimeout(() => finish(new Error('Codex 사용량 조회 시간이 초과됐습니다.')), 15000);
    function finish(error, value) {
      if (finished) return;
      finished = true; clearTimeout(timeout); signal?.removeEventListener('abort', cancel); lines.close(); processHandle.stdin.end(); processHandle.kill('SIGTERM');
      const killTimer = setTimeout(() => processHandle.kill('SIGKILL'), 1000); killTimer.unref();
      processHandle.once('close', () => clearTimeout(killTimer));
      if (error) reject(error); else resolve(value);
    }
    const send = (message) => processHandle.stdin.write(JSON.stringify(message) + '\n');
    const cancel = () => finish(new Error('사용량 조회가 종료됐습니다.'));
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) { cancel(); return; }
    processHandle.stdin.on('error', () => {});
    processHandle.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk.toString()).slice(-2000); });
    processHandle.on('error', () => finish(new Error('Codex CLI를 실행할 수 없습니다. 설치와 로그인 상태를 확인해 주세요.')));
    processHandle.on('close', () => {
      if (!finished) {
        if (process.env.AION_USAGE_DEBUG === '1') console.error(diagnostics);
        finish(new Error('Codex 사용량 조회 연결이 종료됐습니다.'));
      }
    });
    lines.on('line', line => {
      if (finished) return;
      try {
        const message = JSON.parse(line);
        if (message.error && message.id) { finish(new Error('Codex 계정 한도를 읽을 수 없습니다. CLI 로그인 상태를 확인해 주세요.')); return; }
        if (message.id === 1) {
          send({ method: 'initialized' });
          send({ id: 2, method: 'account/rateLimits/read', params: {} });
        } else if (message.id === 2) {
          finish(null, usageSnapshot(message.result));
        }
      } catch (error) { if (line.startsWith('{')) finish(error); }
    });
    send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'aion_usage', title: 'AION Usage', version: '0.1.0' }, capabilities: { experimentalApi: false } } });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(await readUsage())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
