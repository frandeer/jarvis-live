import test from 'node:test';
import assert from 'node:assert/strict';
import { mountEarth } from '../dawn/earth.js';

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type, fn) { if (listeners.get(type) === fn) listeners.delete(type); },
    dispatch(type, event = {}) { listeners.get(type)?.(event); },
    listeners,
  };
}

const cleanupRegistered = new WeakSet();
function fixture(t, { available = true, failShader = false, width = 1280, height = 800, dpr = 1 } = {}) {
  if (!cleanupRegistered.has(t)) {
    const previousWindow = globalThis.window, previousDocument = globalThis.document;
    t.after(() => { globalThis.window = previousWindow; globalThis.document = previousDocument; });
    cleanupRegistered.add(t);
  }
  const document = Object.assign(eventTarget(), { visibilityState: 'visible' });
  const preference = Object.assign(eventTarget(), { matches: false });
  const frames = new Map();
  const images = [];
  let nextId = 1;
  class Image {
    constructor() { this.naturalWidth = 1586; this.naturalHeight = 992; images.push(this); }
  }
  const window = {
    Image, devicePixelRatio: dpr,
    matchMedia: () => preference,
    requestAnimationFrame(fn) { const id = nextId++; frames.set(id, fn); return id; },
    cancelAnimationFrame(id) { frames.delete(id); },
  };
  const gl = {
    VERTEX_SHADER: 1, FRAGMENT_SHADER: 2, COMPILE_STATUS: 3, LINK_STATUS: 4,
    ARRAY_BUFFER: 5, STATIC_DRAW: 6, FLOAT: 7, TEXTURE0: 8, TEXTURE_2D: 9,
    UNPACK_FLIP_Y_WEBGL: 10, TEXTURE_MIN_FILTER: 11, TEXTURE_MAG_FILTER: 12,
    TEXTURE_WRAP_S: 13, TEXTURE_WRAP_T: 14, LINEAR: 15, CLAMP_TO_EDGE: 16,
    RGBA: 17, UNSIGNED_BYTE: 18, TRIANGLE_STRIP: 19,
    draws: 0, times: [], deleted: [], failDraw: false,
    createShader: () => ({}), shaderSource() {}, compileShader() {},
    getShaderParameter: () => !failShader, deleteShader() {},
    createProgram: () => ({}), attachShader() {}, linkProgram() {}, getProgramParameter: () => true,
    useProgram() {}, createBuffer: () => ({}), createTexture: () => ({}), bindBuffer() {}, bufferData() {},
    getAttribLocation: () => 0, enableVertexAttribArray() {}, vertexAttribPointer() {},
    activeTexture() {}, bindTexture() {}, pixelStorei() {}, texParameteri() {}, texImage2D() {},
    getUniformLocation: (_program, name) => name, uniform1i() {}, uniform2f() {},
    uniform1f(_name, time) { this.times.push(time); },
    viewport() {},
    drawArrays() { if (this.failDraw) throw new Error('lost'); this.draws++; },
    deleteTexture() { this.deleted.push('texture'); },
    deleteBuffer() { this.deleted.push('buffer'); },
    deleteProgram() { this.deleted.push('program'); },
  };
  const canvas = Object.assign(eventTarget(), {
    style: {}, width: 300, height: 150,
    getContext: () => available ? gl : null,
    getBoundingClientRect: () => ({ width, height }),
  });
  globalThis.window = window;
  globalThis.document = document;
  function step(time) {
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback(time);
  }
  return { canvas, document, preference, images, gl, frames, step };
}

test('Waits for the image and renders at most 24 frames per second within the pixel budget', t => {
  const f = fixture(t, { width: 3840, height: 2160, dpr: 3 });
  const earth = mountEarth(f.canvas, '/dawn/dawn.webp');
  assert.equal(f.canvas.style.visibility, 'hidden');
  assert.equal(f.frames.size, 0);
  assert.equal(f.images[0].src, '/dawn/dawn.webp');
  f.images[0].onload();
  assert.equal(f.frames.size, 1);
  for (let frame = 0; frame <= 60; frame++) f.step(frame * 1000 / 60);
  assert.ok(f.gl.draws >= 23 && f.gl.draws <= 25, `draws: ${f.gl.draws}`);
  assert.ok(f.canvas.width * f.canvas.height <= 1_600_000);
  assert.equal(f.canvas.style.visibility, 'visible');
  assert.ok(f.gl.times.at(-1) > 0.9 && f.gl.times.at(-1) <= 1.01);
  earth.destroy();
});

test('Motion off, hidden tabs, and reduced motion stop work and resume without a jump', t => {
  const f = fixture(t);
  const earth = mountEarth(f.canvas, '/image.webp');
  earth.setMotion(false);
  f.images[0].onload();
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas.style.visibility, 'hidden');
  earth.setMotion(true);
  f.step(0); f.step(50);
  const beforePause = f.gl.times.at(-1);
  f.document.visibilityState = 'hidden';
  f.document.dispatch('visibilitychange');
  assert.equal(f.frames.size, 0);
  f.document.visibilityState = 'visible';
  f.document.dispatch('visibilitychange');
  f.step(30000);
  assert.equal(f.gl.times.at(-1), beforePause);
  f.preference.matches = true;
  f.preference.dispatch('change');
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas.style.visibility, 'hidden');
  f.preference.matches = false;
  f.preference.dispatch('change');
  f.step(31000);
  assert.equal(f.canvas.style.visibility, 'visible');
  earth.setMotion(false);
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas.style.visibility, 'hidden');
  earth.destroy();
});

test('Context loss hides the canvas and restoration rebuilds the renderer', t => {
  const f = fixture(t);
  const earth = mountEarth(f.canvas, '/image.webp');
  f.images[0].onload(); f.step(0);
  let prevented = false;
  f.canvas.dispatch('webglcontextlost', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(f.canvas.style.visibility, 'hidden');
  assert.equal(f.frames.size, 0);
  f.canvas.dispatch('webglcontextrestored');
  assert.equal(f.frames.size, 1);
  f.step(500);
  assert.equal(f.canvas.style.visibility, 'visible');
  earth.destroy();
  assert.deepEqual(f.gl.deleted.sort(), ['buffer', 'program', 'texture']);
  assert.equal(f.canvas.listeners.size, 0);
  assert.equal(f.document.listeners.size, 0);
  assert.equal(f.preference.listeners.size, 0);
});

test('Image, WebGL and draw failures leave the original background visible', t => {
  const noWebGL = fixture(t, { available: false });
  const first = mountEarth(noWebGL.canvas, '/image.webp');
  noWebGL.images[0].onload();
  assert.equal(noWebGL.canvas.style.visibility, 'hidden');
  assert.equal(noWebGL.frames.size, 0);
  first.destroy();

  const badShader = fixture(t, { failShader: true });
  const second = mountEarth(badShader.canvas, '/image.webp');
  badShader.images[0].onload();
  assert.equal(badShader.canvas.style.visibility, 'hidden');
  assert.equal(badShader.frames.size, 0);
  second.destroy();

  const badImage = fixture(t);
  const third = mountEarth(badImage.canvas, '/image.webp');
  badImage.images[0].onerror();
  assert.equal(badImage.canvas.style.visibility, 'hidden');
  assert.equal(badImage.frames.size, 0);
  third.destroy();

  const badDraw = fixture(t);
  const fourth = mountEarth(badDraw.canvas, '/image.webp');
  badDraw.images[0].onload();
  badDraw.gl.failDraw = true;
  badDraw.step(0);
  assert.equal(badDraw.canvas.style.visibility, 'hidden');
  assert.equal(badDraw.frames.size, 0);
  fourth.destroy();
});

test('Sustained slow frames reduce rendering resolution and destroy is idempotent', t => {
  const f = fixture(t, { dpr: 1.25 });
  const earth = mountEarth(f.canvas, '/image.webp');
  f.images[0].onload(); f.step(0);
  const initialPixels = f.canvas.width * f.canvas.height;
  for (let index = 1; index <= 13; index++) f.step(index * 150);
  assert.ok(f.canvas.width * f.canvas.height < initialPixels);
  earth.destroy(); earth.destroy();
  assert.equal(f.frames.size, 0);
  assert.equal(f.canvas.style.visibility, 'hidden');
  assert.equal(f.images[0].onload, null);
});
