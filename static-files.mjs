import { readFile, realpath } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';

const assets = new Set([
  '/index.html', '/mini.html', '/style.css',
  '/studio.css', '/launcher.js', '/launcher.css', '/pearl.js',
  '/dawn/index.html', '/dawn/tab.css', '/dawn/tab.js', '/dawn/dawn.webp', '/dawn/earth.js', '/dawn/icon.svg',
  '/dawn/mac-client.js', '/dawn/mac-panel.js', '/dawn/mac-widget.js', '/dawn/mac-widget.css',
  '/dawn/icons.js', '/dawn/imports.js', '/dawn/weather.js', '/dawn/store.js',
  '/designs.css', '/sculptures.js', '/design-switcher.js',
  '/assistant.css', '/assistant.js', '/telemetry.js', '/horizon.js', '/commands.js',
  '/app.js', '/mini.js', '/audio.js', '/scene.js', '/app-audio.js',
  '/activity.js', '/resume-state.js', '/presentation.js', '/usage.js',
  '/render-timing.js', '/render-quality.js',
  '/account/usage.json', '/activity/feed.json', '/activity/current.json',
  '/node_modules/lucide/dist/umd/lucide.js',
  '/node_modules/three/build/three.module.js',
  '/node_modules/three/build/three.core.js',
  '/node_modules/three/examples/jsm/postprocessing/EffectComposer.js',
  '/node_modules/three/examples/jsm/postprocessing/RenderPass.js',
  '/node_modules/three/examples/jsm/postprocessing/UnrealBloomPass.js',
  '/node_modules/three/examples/jsm/postprocessing/OutputPass.js',
  '/node_modules/three/examples/jsm/postprocessing/Pass.js',
  '/node_modules/three/examples/jsm/postprocessing/ShaderPass.js',
  '/node_modules/three/examples/jsm/postprocessing/MaskPass.js',
  '/node_modules/three/examples/jsm/shaders/CopyShader.js',
  '/node_modules/three/examples/jsm/shaders/LuminosityHighPassShader.js',
  '/node_modules/three/examples/jsm/shaders/OutputShader.js',
]);

const types = { '.svg': 'image/svg+xml', '.webp': 'image/webp', '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

export async function serveStatic(req, res, url, root) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  try {
    const base = resolve(root);
    const pathname = decodeURIComponent(['/', '/dawn/'].includes(url.pathname) ? url.pathname + 'index.html' : url.pathname);
    const path = resolve(base, '.' + pathname);
    if (!path.startsWith(base + sep)) { res.writeHead(403).end(); return; }
    if (!assets.has(pathname)) { res.writeHead(404).end('Not found'); return; }
    const canonicalRoot = await realpath(base);
    const canonicalPath = await realpath(path);
    if (canonicalPath !== resolve(canonicalRoot, '.' + pathname)) { res.writeHead(404).end('Not found'); return; }
    const data = await readFile(canonicalPath);
    res.writeHead(200, { 'Content-Type': types[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Permissions-Policy': 'microphone=(self)' });
    res.end(req.method === 'HEAD' ? undefined : data);
  } catch { res.writeHead(404).end('Not found'); }
}
