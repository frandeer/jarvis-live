import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';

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
const THREE = {
  BufferGeometry, BufferAttribute, Mesh, Line: Mesh, MeshBasicMaterial: Material, LineBasicMaterial: Material,
  DynamicDrawUsage: 'dynamic', DoubleSide: 'double', AdditiveBlending: 'additive',
  Sphere: class { constructor(center, radius) { this.center = center; this.radius = radius; } },
  Vector3: class {},
};
const source = await readFile(new URL('../scene.js', import.meta.url), 'utf8');
const VoiceScene = runInNewContext(source.replace(/^import .*;\n/gm, '').replace('export class VoiceScene', 'class VoiceScene') + '\nVoiceScene;', { THREE, Float32Array, Float64Array, Uint16Array });

function makeScene() {
  const scene = Object.create(VoiceScene.prototype);
  const children = [];
  scene.root = { add: mesh => children.push(mesh) };
  scene.buildBars();
  for (const name of ['orbit', 'innerOrbit', 'network', 'core']) scene[name] = { rotation: {} };
  scene.coreMaterial = { uniforms: { time: {}, energy: {} } };
  scene.gauge = { geometry: { setDrawRange() {} } }; scene.gaugeSegments = 60;
  scene.bloom = {}; scene.composer = { render() {} };
  scene.angle = 0; scene.frame = 0; scene.glow = 1;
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
  scene.renderer = { setSize: (...args) => calls.push(['renderer', ...args]) };
  scene.bloom = { setSize: (...args) => calls.push(['bloom', ...args]) };
  scene.composer = { setSize: (w, h) => { calls.push(['composer', w, h]); scene.bloom.setSize(w * 1.5, h * 1.5); } };
  for (const size of [[800, 600], [320, 480]]) {
    [width, height] = size; calls.length = 0;
    scene.resize();
    assert.deepEqual(calls, [['renderer', width, height, false], ['composer', width, height], ['bloom', width * 1.5, height * 1.5]]);
  }
  width = 0; calls.length = 0; scene.resize();
  assert.equal(calls.length, 0);
});
