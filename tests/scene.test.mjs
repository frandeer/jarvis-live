import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { effectivePixelRatio, isSoftwareRenderer, MSAA_PIXEL_BUDGET, supportedMsaaSamples } from '../render-quality.js';

// Minimal data-only Three adapters keep geometry tests independent of WebGL and browser APIs.
class BufferAttribute {
  constructor(array, itemSize) { this.array = array; this.itemSize = itemSize; this.count = array.length / itemSize; this.version = 0; }
  setUsage(usage) { this.usage = usage; return this; }
  setXYZ(index, x, y, z) { this.array.set([x, y, z], index * 3); }
  set needsUpdate(value) { if (value) this.version++; }
}
class BufferGeometry {
  constructor() { this.attributes = {}; this.groups = []; }
  setAttribute(name, attribute) { this.attributes[name] = attribute; }
  setIndex(index) { this.index = index; }
}
class Mesh {
  constructor(geometry, material) { this.geometry = geometry; this.material = material; this.visible = true; }
}
class Material {
  constructor(options) { Object.assign(this, { toneMapped: true, depthTest: true }, options); }
}
class Renderer {
  static rendererName = 'Intel UHD Graphics';
  static extension = true;
  static colorSamples = [4, 2];
  static depthSamples = [4, 2];
  constructor(options) {
    this.options = options; this.pixelRatio = 1; this.listeners = {}; this.renderCount = 0;
    this.domElement = { setAttribute() {}, addEventListener: (name, callback) => { this.listeners[name] = callback; } };
  }
  getContext() {
    return { RENDERBUFFER: 1, RGBA16F: 2, DEPTH_COMPONENT24: 3, SAMPLES: 4,
      getExtension: name => {
      if (name === 'EXT_color_buffer_float') return true;
      if (Renderer.extension === 'throw') throw new Error('Extension blocked');
      return Renderer.extension ? { UNMASKED_RENDERER_WEBGL: 123 } : null;
    }, getParameter: () => Renderer.rendererName,
    getInternalformatParameter: (_target, format) => format === 2 ? Renderer.colorSamples : Renderer.depthSamples };
  }
  setClearColor() {}
  setPixelRatio(ratio) { this.pixelRatio = ratio; }
  getPixelRatio() { return this.pixelRatio; }
  setSize(width, height, updateStyle) { this.size = [width, height, updateStyle]; }
  render() { this.renderCount++; }
}
class Composer {
  static count = 0;
  constructor(renderer) {
    Composer.count++; this.ratio = renderer.getPixelRatio(); this.passes = []; this.renderCount = 0;
    this.readBuffer = { samples: 0, disposals: 0, dispose() { this.disposals++; } };
    this.writeBuffer = { samples: 0 };
  }
  addPass(pass) { this.passes.push(pass); }
  setPixelRatio(ratio) { this.ratio = ratio; }
  setSize(width, height) { this.size = [width * this.ratio, height * this.ratio]; }
  render() { this.renderCount++; }
}
class Group {
  constructor() { this.position = {}; this.rotation = { set() {} }; }
  add() {}
}
const THREE = {
  BufferGeometry, BufferAttribute, Mesh, Line: Mesh, MeshBasicMaterial: Material, LineBasicMaterial: Material,
  DynamicDrawUsage: 'dynamic', DoubleSide: 'double', AdditiveBlending: 'additive',
  Sphere: class { constructor(center, radius) { this.center = center; this.radius = radius; } },
  Vector3: class {},
  Vector2: class {}, WebGLRenderer: Renderer, Scene: Group, Group,
  OrthographicCamera: class extends Group { updateProjectionMatrix() {} },
};
const source = await readFile(new URL('../scene.js', import.meta.url), 'utf8');
const VoiceScene = runInNewContext(source.replace(/^import .*;\n/gm, '').replace('export class VoiceScene', 'class VoiceScene') + '\nVoiceScene;', {
  THREE, Float32Array, Float64Array, Uint16Array, effectivePixelRatio, isSoftwareRenderer, MSAA_PIXEL_BUDGET, supportedMsaaSamples, devicePixelRatio: 2,
  EffectComposer: Composer, RenderPass: class {}, UnrealBloomPass: class {}, OutputPass: class {},
  ResizeObserver: class { constructor(callback) { this.callback = callback; } observe() {} },
});

class ConstructorScene extends VoiceScene {
  buildRings() {}
  buildBars() {}
  buildCore() { this.coreMaterial = { uniforms: { pixelRatio: { value: this.renderer.getPixelRatio() } } }; }
  buildNetwork() {}
}

function constructScene(options, { width = 3840, height = 2160 } = {}) {
  return new ConstructorScene({ append() {}, getBoundingClientRect: () => ({ width, height }) }, options);
}

function makeScene() {
  const scene = Object.create(VoiceScene.prototype);
  const children = [];
  scene.root = { add: mesh => children.push(mesh) };
  scene.buildBars();
  for (const name of ['orbit', 'innerOrbit', 'network', 'core']) scene[name] = { rotation: {} };
  scene.coreMaterial = { uniforms: { time: {}, energy: {} } };
  scene.gauge = { geometry: { setDrawRange() {} } }; scene.gaugeSegments = 60;
  scene.bloom = {}; scene.composer = { render() {} };
  scene.angle = 0; scene.frame = 0; scene.glow = 1; scene.displayPixelRatio = 2;
  return { scene, children };
}

test('Bars use one ungrouped mesh: 144 quads, 576 vertices, 864 indices and one draw pass', () => {
  const { scene, children } = makeScene();
  const { geometry, material } = scene.bars;
  assert.equal(children.length, 2); // Bars plus the separate waveform line.
  assert.equal(children[0], scene.bars);
  assert.equal(geometry.attributes.position.count, 576);
  assert.equal(geometry.attributes.color.count, 576);
  assert.equal(geometry.attributes.color.itemSize, 4);
  assert.equal(geometry.index.count, 864);
  assert.equal(geometry.groups.length, 0);
  assert.equal(material.forceSinglePass, true);
  assert.equal(material.color, 0x43c4e2);
  assert.equal(material.opacity, 1);
  assert.equal(material.vertexColors, true);
  assert.equal(material.transparent, true);
  assert.equal(material.side, THREE.DoubleSide);
  assert.equal(material.blending, THREE.AdditiveBlending);
  assert.equal(material.depthWrite, false);
  assert.equal(material.depthTest, true);
  assert.equal(material.toneMapped, true);
  assert.equal(scene.bars.visible, true);
  assert.equal(geometry.attributes.position.usage, THREE.DynamicDrawUsage);
  assert.equal(geometry.attributes.color.usage, THREE.DynamicDrawUsage);
  for (let i = 0; i < 144; i++) {
    const vertex = i * 4;
    assert.deepEqual(Array.from(geometry.index.array.slice(i * 6, i * 6 + 6)), [vertex, vertex + 1, vertex + 2, vertex, vertex + 2, vertex + 3]);
  }
});

test('Every bar retains the original angle, mirrored spectrum, length and alpha math', () => {
  const { scene } = makeScene();
  const position = scene.bars.geometry.attributes.position, color = scene.bars.geometry.attributes.color;
  const positions = position.array, colors = color.array, wave = scene.wavePositions;
  for (const level of [0, 0.01, 0.5, 1]) {
    const bands = Float32Array.from({ length: 96 }, (_, i) => (i % 11) / 7);
    const oldPositionVersion = position.version, oldColorVersion = color.version;
    scene.render({ dt: 0.033, time: 1, level, bands, motion: true });
    assert.equal(position.array, positions);
    assert.equal(color.array, colors);
    assert.equal(scene.wavePositions, wave);
    assert.equal(position.version, oldPositionVersion + 1);
    assert.equal(color.version, oldColorVersion + 1);
    for (let i = 0; i < 144; i++) {
      const a = i / 144 * Math.PI * 2, b = a + Math.PI * 2 / 144 * 0.76;
      const band = bands[Math.floor((i < 72 ? i : 143 - i) / 72 * 96)] || 0;
      const amplitude = Math.min(1, band * 0.75 + level * 0.35);
      const inner = 2.38, outer = 2.49 + amplitude * 0.29;
      const expected = new Float32Array([
        Math.cos(a) * inner, Math.sin(a) * inner, 0, Math.cos(b) * inner, Math.sin(b) * inner, 0,
        Math.cos(b) * outer, Math.sin(b) * outer, 0, Math.cos(a) * outer, Math.sin(a) * outer, 0,
      ]);
      assert.deepEqual(positions.slice(i * 12, i * 12 + 12), expected);
      for (let j = 0; j < 4; j++) {
        const offset = (i * 4 + j) * 4;
        assert.deepEqual(Array.from(colors.slice(offset, offset + 4)), [1, 1, 1, Math.fround(0.15 + amplitude * 0.7)]);
        const point = (i * 4 + j) * 3;
        assert.ok(Math.hypot(positions[point], positions[point + 1]) < scene.bars.geometry.boundingSphere.radius);
      }
    }
    for (let i = 0; i <= 256; i++) {
      const a = i / 256 * Math.PI * 2, band = bands[Math.floor(i % 256 / 256 * 96)] || 0;
      const radius = 1.93 + band * 0.07;
      assert.deepEqual(wave.slice(i * 3, i * 3 + 3), new Float32Array([Math.cos(a) * radius, Math.sin(a) * radius, 0]));
    }
  }
});

test('Every resize leaves bloom at the composer device resolution', () => {
  const calls = [];
  const scene = Object.create(VoiceScene.prototype);
  let width = 800, height = 600;
  scene.container = { getBoundingClientRect: () => ({ width, height }) };
  scene.camera = { updateProjectionMatrix() {} };
  scene.qualityTier = 0;
  scene.coreMaterial = { uniforms: { pixelRatio: {} } };
  let ratio = 2;
  scene.renderer = { getPixelRatio: () => ratio, setPixelRatio: value => { ratio = value; calls.push(['rendererRatio', value]); }, setSize: (...args) => calls.push(['renderer', ...args]) };
  scene.bloom = { setSize: (...args) => calls.push(['bloom', ...args]) };
  let composerRatio = ratio;
  scene.composer = {
    readBuffer: { samples: 2, dispose: () => calls.push(['dispose']) },
    setPixelRatio: value => { composerRatio = value; calls.push(['composerRatio', value]); },
    setSize: (w, h) => { calls.push(['composer', w, h]); scene.bloom.setSize(w * composerRatio, h * composerRatio); },
  };
  scene.msaaSamples = 2;
  for (const size of [[800, 600], [320, 480]]) {
    [width, height] = size; calls.length = 0;
    scene.resize();
    assert.deepEqual(calls, [['renderer', width, height, false], ['composer', width, height], ['bloom', width * 2, height * 2]]);
    assert.equal(scene.coreMaterial.uniforms.pixelRatio.value, ratio);
  }
  // A very large canvas keeps native 1x resolution and drops MSAA to bound its cost.
  width = 3840; height = 2160; calls.length = 0; scene.resize();
  assert.deepEqual(calls, [['dispose'], ['rendererRatio', 1], ['composerRatio', 1], ['renderer', width, height, false], ['composer', width, height], ['bloom', width, height]]);
  assert.equal(scene.coreMaterial.uniforms.pixelRatio.value, 1);
  calls.length = 0; scene.setQualityTier(2);
  assert.equal(scene.qualityTier, 2);
  assert.equal(ratio, 0.5); assert.equal(composerRatio, 0.5);
  assert.equal(scene.coreMaterial.uniforms.pixelRatio.value, 0.5);
  assert.deepEqual(calls.at(-1), ['bloom', 1920, 1080]);
  width = 0; calls.length = 0; scene.resize();
  assert.equal(calls.length, 0);
});

test('Dashboard constructor detects software, locks lowest tier and bloom but retains user glow', () => {
  Renderer.rendererName = 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device))';
  const scene = constructScene();
  assert.equal(scene.renderer.options.antialias, false);
  assert.equal(scene.renderer.options.powerPreference, 'high-performance');
  assert.equal(scene.lowPower, true); assert.equal(scene.qualityTier, 2);
  assert.equal(scene.renderer.getPixelRatio(), 0.5);
  assert.deepEqual(scene.composer.size, [1920, 1080]);
  assert.equal(scene.bloom.enabled, false);
  scene.setGlow(2); assert.equal(scene.glow, 2); assert.equal(scene.bloom.enabled, false);
  scene.setQualityTier(0); assert.equal(scene.qualityTier, 2);
  scene.listeners = scene.renderer.listeners;
  let prevented = false;
  scene.listeners.webglcontextlost({ preventDefault() { prevented = true; } });
  assert.equal(prevented, true); assert.equal(scene.lost, true);
  scene.listeners.webglcontextrestored();
  assert.equal(scene.lost, false); assert.equal(scene.bloom.enabled, false);
  Renderer.rendererName = 'Intel UHD Graphics';
});

test('Unavailable debug extension is hardware; hardware glow and quality stay configurable', () => {
  for (const extension of [false, 'throw', true]) {
    Renderer.extension = extension;
    const scene = constructScene();
    assert.equal(scene.lowPower, false); assert.equal(scene.qualityTier, 0);
    assert.equal(scene.renderer.getPixelRatio(), 1);
    assert.equal(scene.bloom.enabled, true);
    scene.setGlow(0); assert.equal(scene.bloom.enabled, false);
    scene.setGlow(1); assert.equal(scene.bloom.enabled, true);
    scene.setQualityTier(1); assert.equal(scene.qualityTier, 1);
    assert.equal(scene.coreMaterial.uniforms.pixelRatio.value, scene.renderer.getPixelRatio());
  }
});

test('Scene MSAA is enabled only for the stable read buffer and recreated on tier or size changes', () => {
  const scene = constructScene(undefined, { width: 1000, height: 800 });
  const target = scene.composer.readBuffer;
  assert.equal(scene.renderer.getPixelRatio(), 2);
  assert.equal(target.samples, 2);
  assert.equal(scene.composer.writeBuffer.samples, 0);
  assert.equal(scene.composer.passes.at(-1).needsSwap, false);
  assert.equal(target.disposals, 1);
  scene.resize();
  assert.equal(target.disposals, 1);
  scene.setQualityTier(1);
  assert.equal(target.samples, 0);
  assert.equal(target.disposals, 2);
  assert.equal(scene.renderer.getPixelRatio(), 1.5);
  scene.setQualityTier(0);
  assert.equal(target.samples, 2);
  assert.equal(target.disposals, 3);
  scene.container.getBoundingClientRect = () => ({ width: 3840, height: 2160 });
  scene.resize();
  assert.equal(target.samples, 0);
  assert.equal(target.disposals, 4);
  scene.container.getBoundingClientRect = () => ({ width: 1000, height: 800 });
  scene.resize();
  assert.equal(target.samples, 2);
  assert.equal(target.disposals, 5);
});

test('A DPR change resizes on the next frame even if the CSS size is unchanged', () => {
  for (const transparent of [false, true]) {
    const { scene } = makeScene();
    scene.transparent = transparent;
    if (transparent) scene.renderer = { render() {} };
    scene.displayPixelRatio = 1;
    let resizes = 0;
    scene.resize = () => { resizes++; scene.displayPixelRatio = 2; };
    const frame = { dt: 0.03, time: 1, level: 0, bands: [], motion: false };
    scene.render(frame); scene.render(frame);
    assert.equal(resizes, 1);
  }
});

test('A canvas at the calculated pixel budget keeps MSAA despite floating-point rounding', () => {
  const scene = constructScene(undefined, { width: 1580, height: 1080 });
  assert.ok(scene.renderer.getPixelRatio() < 2);
  assert.equal(scene.composer.readBuffer.samples, 2);
});

test('Transparent mini stays tier zero, keeps antialias and never constructs composer/bloom', () => {
  Renderer.rendererName = 'SwiftShader';
  const count = Composer.count, scene = constructScene({ transparent: true });
  assert.equal(scene.lowPower, true); assert.equal(scene.qualityTier, 0);
  assert.equal(scene.renderer.options.antialias, true); assert.equal(scene.renderer.options.alpha, true);
  assert.equal(Composer.count, count);
  assert.equal(scene.composer, undefined); assert.equal(scene.bloom, undefined);
  scene.setGlow(2); scene.setQualityTier(2); scene.resize();
  assert.equal(scene.glow, 2); assert.equal(scene.qualityTier, 0);
  const { scene: rendering } = makeScene();
  rendering.transparent = true; rendering.renderer = scene.renderer;
  delete rendering.composer; delete rendering.bloom;
  rendering.render({ dt: 0.03, time: 1, level: 0, bands: [], motion: false });
  assert.equal(scene.renderer.renderCount, 1);
  Renderer.rendererName = 'Intel UHD Graphics';
});
