import * as THREE from 'three';
import { createPearl } from './pearl.js';
import { createSilk } from './sculptures.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { effectivePixelRatio, isSoftwareRenderer, MSAA_PIXEL_BUDGET, supportedMsaaSamples } from './render-quality.js';

const TAU = Math.PI * 2;
const ice = 0x93e9f4, cyan = 0x43c4e2, silver = 0xc4dce3, gold = 0xe0cb76;

function random(seed) {
  return () => { seed |= 0; seed = seed + 0x6d2b79f5 | 0; let n = Math.imul(seed ^ seed >>> 15, 1 | seed); n ^= n + Math.imul(n ^ n >>> 7, 61 | n); return ((n ^ n >>> 14) >>> 0) / 4294967296; };
}

export class VoiceScene {
  constructor(container, { transparent = false } = {}) {
    this.container = container;
    this.transparent = transparent;
    this.glow = 1;
    this.renderer = new THREE.WebGLRenderer({ antialias: transparent, alpha: transparent, powerPreference: 'high-performance' });
    this.lowPower = false;
    this.msaaSamples = 0;
    try {
      const context = this.renderer.getContext();
      const info = context.getExtension('WEBGL_debug_renderer_info');
      this.lowPower = !!info && isSoftwareRenderer(context.getParameter(info.UNMASKED_RENDERER_WEBGL));
    } catch {}
    if (!this.lowPower && !transparent) this.msaaSamples = supportedMsaaSamples(this.renderer.getContext());
    this.qualityTier = this.lowPower && !transparent ? 2 : 0;
    this.renderer.setClearColor(0x000000, transparent ? 0 : 1);
    const { width, height } = container.getBoundingClientRect();
    this.renderer.setPixelRatio(effectivePixelRatio(this.qualityTier, devicePixelRatio, width, height));
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.domElement.setAttribute('aria-hidden', 'true');
    container.append(this.renderer.domElement);
    this.scene = new THREE.Scene();
    this.camera = new THREE.OrthographicCamera(-5, 5, 5, -5, 0.1, 100);
    this.camera.position.z = 15;
    this.root = new THREE.Group();
    // One fixed coordinate system: no camera shake, per-frame centering or sprite swapping.
    this.root.rotation.set(-0.09, 0.11, 0);
    this.scene.add(this.root);
    this.orbit = new THREE.Group();
    this.root.add(this.orbit);
    this.buildRings();
    this.buildBars();
    this.buildCore();
    this.buildNetwork();
    if (!transparent) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.64, 0.45, 0.65);
      this.composer.addPass(this.bloom);
      const output = new OutputPass();
      // RenderPass and Bloom do not swap buffers, and OutputPass goes to screen.
      // Keeping the read buffer stable lets only that scene buffer carry MSAA.
      output.needsSwap = false;
      this.composer.addPass(output);
      this.setGlow(this.glow);
    }
    if (!transparent && container.closest) {
      const app = container.closest('#app');
      if (app) {
        app.addEventListener('designchange', () => this.setDesign(app.dataset.design));
        this.setDesign(app.dataset.design);
      }
    }
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.angle = 0;
    this.frame = 0;
    this.lost = false;
    this.renderer.domElement.addEventListener('webglcontextlost', event => { event.preventDefault(); this.lost = true; });
    this.renderer.domElement.addEventListener('webglcontextrestored', () => { this.lost = false; this.resize(); });
  }

  arc(radius, thickness, start, length, color, opacity = 1, parent = this.root) {
    const geometry = new THREE.RingGeometry(radius - thickness / 2, radius + thickness / 2, Math.max(8, Math.ceil(length * 65)), 1, start, length);
    const material = new THREE.MeshBasicMaterial({ color, opacity, transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(geometry, material);
    parent.add(mesh);
    return mesh;
  }

  lines(vertices, color, opacity, parent = this.root) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
    const mesh = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
    parent.add(mesh);
    return mesh;
  }

  buildRings() {
    this.arc(3.34, 0.009, 0, TAU, cyan, 0.2);
    this.arc(3.22, 0.028, 0, TAU, ice, 0.38);
    this.arc(3.12, 0.011, 0, TAU, cyan, 0.4);
    for (let i = 0; i < 3; i++) {
      this.arc(3.24, 0.038, i * TAU / 3 + 0.13, 1.63, ice, 1.45, this.orbit);
      this.arc(3.20, 0.105, i * TAU / 3 + 0.18, 0.31, cyan, 0.63, this.orbit);
      this.arc(3.29, 0.065, i * TAU / 3 + 0.43, 0.17, ice, 0.9, this.orbit);
      this.arc(3.19, 0.03, i * TAU / 3 + 1.62, 0.12, ice, 1.5, this.orbit);
    }
    const ticks = [];
    for (let i = 0; i < 120; i++) {
      const a = i / 120 * TAU;
      const r1 = i % 5 === 0 ? 2.87 : 2.98;
      ticks.push(Math.cos(a) * r1, Math.sin(a) * r1, 0, Math.cos(a) * 3.07, Math.sin(a) * 3.07, 0);
    }
    this.lines(ticks, ice, 0.48);
    this.arc(2.81, 0.014, 0, TAU, cyan, 0.3);
    this.arc(2.33, 0.018, 0, TAU, ice, 0.35);
    this.innerOrbit = new THREE.Group();
    this.root.add(this.innerOrbit);
    for (let i = 0; i < 4; i++) {
      this.arc(2.15, 0.045, i * TAU / 4 + 0.06, 1.27, ice, 1.15, this.innerOrbit);
      this.arc(2.19, 0.016, i * TAU / 4 + 0.17, 0.73, cyan, 0.6, this.innerOrbit);
      this.arc(2.13, 0.09, i * TAU / 4 + 1.23, 0.1, ice, 1.2, this.innerOrbit);
    }
    this.arc(2.02, 0.008, 0, TAU, cyan, 0.3);
    this.arc(2.25, 0.018, 1.8, 1.65, gold, 0.18);
    this.gauge = this.arc(2.25, 0.031, 1.8, 1.65, gold, 1.15);
    this.gaugeSegments = this.gauge.geometry.index.count;
    if (!this.transparent) {
      // Two circular scales. Each is a single draw even on large displays.
      const vernier = [], markers = [];
      for (let i = 0; i < 360; i++) {
        const theta = TAU * i / 360, x = Math.cos(theta), y = Math.sin(theta);
        const major = i % 30 === 0, length = major ? .13 : i % 5 ? .035 : .075;
        vernier.push(x * 3.5, y * 3.5, 0, x * (3.5 + length), y * (3.5 + length), 0);
        if (i % 90 >= 57 && i % 90 < 64) markers.push(x * 2.88, y * 2.88, 0, x * 2.98, y * 2.98, 0);
      }
      this.lines(vernier, 0x428eff, .66, this.innerOrbit);
      this.lines(markers, 0xffbc59, .95, this.orbit);
    }
    const dots = [];
    for (let i = 0; i < 6; i++) { const a = 0.77 + i * 0.105; dots.push(Math.cos(a) * 2.4, Math.sin(a) * 2.4, 0); }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
    this.root.add(new THREE.Points(geometry, new THREE.PointsMaterial({ color: gold, size: 0.031, transparent: true, opacity: 0.8, depthWrite: false })));
  }

  buildBars() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(144 * 4 * 3), 3).setUsage(THREE.DynamicDrawUsage));
    const colors = new Float32Array(144 * 4 * 4);
    const indices = new Uint16Array(144 * 6);
    this.barAngles = new Float64Array(144 * 2);
    for (let i = 0; i < 144; i++) {
      const a = i / 144 * TAU;
      const b = a + TAU / 144 * 0.76;
      this.barAngles[i * 2] = a; this.barAngles[i * 2 + 1] = b;
      const vertex = i * 4, index = i * 6;
      indices[index] = vertex; indices[index + 1] = vertex + 1; indices[index + 2] = vertex + 2;
      indices[index + 3] = vertex; indices[index + 4] = vertex + 2; indices[index + 5] = vertex + 3;
      for (let j = 0; j < 4; j++) {
        const offset = (vertex + j) * 4;
        colors[offset] = colors[offset + 1] = colors[offset + 2] = 1;
        colors[offset + 3] = 0.35;
      }
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4).setUsage(THREE.DynamicDrawUsage));
    // Fixed maximum radius avoids stale bounds as the bars expand after the first frame.
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 2.79);
    // Coplanar quads need no separate back/front passes; keep both faces visible in one draw.
    this.bars = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: cyan, opacity: 1, vertexColors: true, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.root.add(this.bars);
    const geo = new THREE.BufferGeometry();
    this.wavePositions = new Float32Array(257 * 3);
    geo.setAttribute('position', new THREE.BufferAttribute(this.wavePositions, 3));
    this.wave = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: ice, opacity: 0.32, transparent: true, depthWrite: false }));
    this.root.add(this.wave);
  }

  buildCore() {
    const count = this.transparent ? 6400 : 11800, positions = [], weights = [];
    const rng = random(714);
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 2;
      const radius = Math.sqrt(1 - y * y);
      const theta = Math.PI * (3 - Math.sqrt(5)) * i;
      const shell = i % 5 === 0 ? 0.68 + rng() * 0.22 : 1;
      positions.push(Math.cos(theta) * radius * 1.73 * shell, y * 1.73 * shell, Math.sin(theta) * radius * 1.73 * shell);
      weights.push(0.45 + rng() * 0.55);
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('weight', new THREE.Float32BufferAttribute(weights, 1));
    this.coreMaterial = new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 }, energy: { value: 0 }, pixelRatio: { value: this.renderer.getPixelRatio() }, color: { value: new THREE.Color(silver) } },
      vertexShader: `attribute float weight; uniform float time; uniform float energy; uniform float pixelRatio; varying float alpha;
        void main(){ vec3 p=position; float ripple=sin(p.y*7.0+time*1.6+p.x*3.0)*energy*0.045; p*=1.0+ripple; vec4 view=modelViewMatrix*vec4(p,1.0); gl_Position=projectionMatrix*view; float front=clamp((p.z+1.8)/3.6,0.0,1.0); gl_PointSize=(0.8+weight*0.85+energy*0.5)*pixelRatio; alpha=(0.15+front*0.55)*weight; }`,
      fragmentShader: `uniform vec3 color; varying float alpha; void main(){float d=length(gl_PointCoord-0.5); if(d>0.5)discard; float a=1.0-smoothstep(0.18,0.5,d); gl_FragColor=vec4(color,alpha*a);}`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    if (!this.transparent) {
      this.coreMaterial.vertexShader = `
        attribute float weight;
        uniform float time, energy, pixelRatio;
        varying float alpha;
        varying vec3 tint;
        void main() {
          vec3 p = position;
          float t = time * .46;
          float curl = sin(3.1*p.x + t + sin(p.z*4.0)) + cos(4.0*p.z - t);
          float stream = sin(6.5*p.y + curl + sin(t+p.z) + t);
          float plume = pow(.5 + .5*stream, 5.0);
          p *= 1.0 + (.038 + energy*.048) * stream;
          vec4 view = modelViewMatrix * vec4(p, 1.0);
          gl_Position = projectionMatrix * view;
          float edge = smoothstep(1.0, 1.75, length(view.xy));
          alpha = (.045 + .40*edge + plume*.62) * weight;
          tint = mix(vec3(.035,.19,1.),vec3(.11,.91,1.),plume);
          gl_PointSize = (1.25 + weight*.85 + plume*.52 + energy*.5) * pixelRatio;
        }`;
      this.coreMaterial.fragmentShader = `
        varying float alpha;
        varying vec3 tint;
        void main() {
          float fade = 1.0 - smoothstep(.08, .5, length(gl_PointCoord-.5));
          gl_FragColor = vec4(tint, alpha * fade);
        }`;
    }
    this.core = new THREE.Points(geometry, this.coreMaterial);
    this.root.add(this.core);
  }

  buildNetwork() {
    const rng = random(120), positions = [], links = [], nodes = [];
    for (let i = 0; i < 260; i++) {
      const a = rng() * TAU;
      const radius = 3.46 + rng() * 0.74;
      const p = new THREE.Vector3(Math.cos(a) * radius, Math.sin(a) * radius, (rng() - 0.5) * 0.7);
      nodes.push(p); positions.push(...p.toArray());
    }
    for (let i = 0; i < nodes.length; i++) {
      let count = 0;
      for (let j = i + 1; j < nodes.length && count < 3; j++) {
        if (nodes[i].distanceTo(nodes[j]) < 0.32) { links.push(...nodes[i].toArray(), ...nodes[j].toArray()); count++; }
      }
    }
    this.network = new THREE.Group();
    this.root.add(this.network);
    this.lines(links, this.transparent ? silver : 0x419cff, 0.1, this.network);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    this.network.add(new THREE.Points(geo, new THREE.PointsMaterial({ color: silver, size: 0.018, transparent: true, opacity: 0.47, depthWrite: false, blending: THREE.AdditiveBlending })));
  }

  resize() {
    const { width, height } = this.container.getBoundingClientRect();
    if (!width || !height) return;
    this.displayPixelRatio = devicePixelRatio;
    const aspect = width / height;
    const h = (this.transparent ? 8.9 : 8.05) / Math.min(1, aspect);
    this.camera.left = -h * aspect / 2; this.camera.right = h * aspect / 2;
    this.camera.top = h / 2; this.camera.bottom = -h / 2;
    this.camera.updateProjectionMatrix();
    const ratio = effectivePixelRatio(this.qualityTier, devicePixelRatio, width, height);
    if (this.composer) {
      const target = this.composer.readBuffer;
      const pixels = Math.floor(width * ratio) * Math.floor(height * ratio);
      const samples = this.qualityTier === 0 && pixels <= MSAA_PIXEL_BUDGET ? this.msaaSamples : 0;
      if (target.samples !== samples) {
        target.samples = samples;
        // A sample-count change must release the old framebuffer even if size is unchanged.
        target.dispose();
      }
    }
    if (ratio !== this.renderer.getPixelRatio()) {
      this.renderer.setPixelRatio(ratio);
      this.composer?.setPixelRatio(ratio);
    }
    this.coreMaterial.uniforms.pixelRatio.value = ratio;
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
  }

  setDesign(design) {
    this.design = design;
    this.root.visible = design === 'orbit';
    if (design === 'glass' && !this.silk) {
      this.silk = createSilk(this.coreMaterial.uniforms);
      this.scene.add(this.silk);
    }
    if (design === 'pearl' && !this.pearl) {
      this.pearl = createPearl(this.coreMaterial.uniforms);
      this.scene.add(this.pearl);
    }
    if (this.pearl) this.pearl.visible = design === 'pearl';
    if (this.silk) this.silk.visible = design === 'glass';
    this.renderer.setClearColor(design === 'pearl' ? 0xffffff : 0x000000, 1);
  }

  setQualityTier(value) {
    const tier = this.transparent ? 0 : this.lowPower ? 2 : Number.isFinite(value) ? Math.max(0, Math.min(2, Math.floor(value))) : this.qualityTier;
    if (tier === this.qualityTier) return;
    this.qualityTier = tier;
    this.resize();
  }

  setGlow(value) {
    this.glow = Number.isFinite(value) ? Math.max(0, Math.min(2, value)) : 1;
    if (this.bloom) this.bloom.enabled = !this.lowPower && this.glow > 0;
  }

  render({ dt, time, level, bands, motion }) {
    if (this.lost) return;
    // A window can move between displays without changing its CSS dimensions.
    if (this.displayPixelRatio !== devicePixelRatio) this.resize();
    if (motion) this.angle += dt;
    this.orbit.rotation.z = this.angle * 0.022;
    this.innerOrbit.rotation.z = -this.angle * 0.032;
    this.network.rotation.z = -this.angle * 0.008;
    this.core.rotation.y = this.angle * 0.055;
    this.core.rotation.z = this.angle * 0.011;
    this.coreMaterial.uniforms.time.value = motion ? time : 0;
    this.coreMaterial.uniforms.energy.value = level;
    if (this.design === 'dawn') {
      this.container.style.setProperty('--voice', level.toFixed(3));
      this.frame++;
      return;
    }
    if (this.pearl?.visible) {
      this.pearl.rotation.set(.18*Math.sin(this.angle*.44), .28*Math.cos(this.angle*.3), .17*Math.sin(this.angle*.34));
      this.pearl.position.y = Math.sin(this.angle*.75)*.075;
      this.pearl.scale.setScalar(.96 + .045*level);
      this.renderer.render(this.scene, this.camera);
      this.frame++;
      return;
    }
    this.gauge.geometry.setDrawRange(0, Math.max(6, Math.floor((0.08 + level * 0.92) * this.gaugeSegments / 6) * 6));
    const vertices = this.bars.geometry.attributes.position;
    const colors = this.bars.geometry.attributes.color;
    for (let i = 0; i < 144; i++) {
      // Mirrored frequency distribution keeps the circular envelope visually balanced.
      const band = bands[Math.floor((i < 72 ? i : 143 - i) / 72 * 96)] || 0;
      const amplitude = Math.min(1, band * 0.75 + level * 0.35);
      const a = this.barAngles[i * 2], b = this.barAngles[i * 2 + 1];
      const inner = 2.38, outer = 2.49 + amplitude * 0.29;
      const vertex = i * 4;
      vertices.setXYZ(vertex, Math.cos(a) * inner, Math.sin(a) * inner, 0);
      vertices.setXYZ(vertex + 1, Math.cos(b) * inner, Math.sin(b) * inner, 0);
      vertices.setXYZ(vertex + 2, Math.cos(b) * outer, Math.sin(b) * outer, 0);
      vertices.setXYZ(vertex + 3, Math.cos(a) * outer, Math.sin(a) * outer, 0);
      const opacity = 0.15 + amplitude * 0.7;
      for (let j = 0; j < 4; j++) colors.array[(vertex + j) * 4 + 3] = opacity;
    }
    vertices.needsUpdate = true;
    colors.needsUpdate = true;
    for (let i = 0; i <= 256; i++) {
      const a = i / 256 * TAU;
      const band = bands[Math.floor(i % 256 / 256 * 96)] || 0;
      const radius = 1.93 + band * 0.07;
      const offset = i * 3;
      this.wavePositions[offset] = Math.cos(a) * radius;
      this.wavePositions[offset + 1] = Math.sin(a) * radius;
      this.wavePositions[offset + 2] = 0;
    }
    this.wave.geometry.attributes.position.needsUpdate = true;
    if (this.bloom) this.bloom.strength = (0.36 + level * 0.25) * this.glow;
    if (this.transparent) this.renderer.render(this.scene, this.camera);
    else this.composer.render();
    this.frame++;
  }
}
