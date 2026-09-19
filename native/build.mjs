import { mkdir, copyFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const requestedArch = process.argv.find(argument => argument.startsWith('--arch='))?.split('=')[1];
const architecture = requestedArch || (process.arch === 'arm64' ? 'arm64' : 'x86_64');
if (!['arm64', 'x86_64'].includes(architecture)) throw new Error('Supported architectures: arm64, x86_64');
const target = `${architecture}-apple-macosx14.0`;
const cache = resolve(here, '../.cache/swift');
const bundle = resolve(here, '../native-build/AION Audio Bridge.app/Contents');
await mkdir(resolve(bundle, 'MacOS'), { recursive: true });
await mkdir(cache, { recursive: true });
await copyFile(resolve(here, 'Info.plist'), resolve(bundle, 'Info.plist'));
for (const [command, args] of [
  ['swiftc', ['-swift-version', '5', '-target', target, '-O', '-module-cache-path', cache, '-framework', 'AppKit', '-framework', 'ScreenCaptureKit', '-framework', 'Accelerate', resolve(here, 'AudioBridge.swift'), '-o', resolve(bundle, 'MacOS/AIONAudioBridge')]],
  ['codesign', ['--force', '--sign', '-', resolve(bundle, '..')]],
]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('Built AION Audio Bridge.app');
const mini = resolve(here, '../native-build/AION Mini.app/Contents');
await mkdir(resolve(mini, 'MacOS'), { recursive: true });
await copyFile(resolve(here, 'MiniInfo.plist'), resolve(mini, 'Info.plist'));
for (const [command, args] of [
  ['swiftc', ['-swift-version', '5', '-target', target, '-O', '-module-cache-path', cache, '-framework', 'AppKit', '-framework', 'WebKit', resolve(here, 'MiniWindow.swift'), '-o', resolve(mini, 'MacOS/AIONMini')]],
  ['codesign', ['--force', '--sign', '-', resolve(mini, '..')]],
]) {
  const result = spawnSync(command, args, { stdio: 'inherit' });
  if (result.status !== 0) process.exit(result.status || 1);
}
console.log('Built AION Mini.app');
