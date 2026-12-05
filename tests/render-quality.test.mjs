import test from 'node:test';
import assert from 'node:assert/strict';
import { effectivePixelRatio, isSoftwareRenderer, supportedMsaaSamples } from '../render-quality.js';

test('Software classifier recognizes fallback renderers, including ANGLE SwiftShader', () => {
  for (const name of ['SwiftShader', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'softpipe', 'Software Rasterizer', 'Microsoft Basic Render Driver', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)']) {
    assert.equal(isSoftwareRenderer(name), true, name);
  }
  for (const name of [null, undefined, '', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce GTX 1660', 'AMD Radeon Graphics', 'Apple M1', 'Mesa Intel(R) UHD Graphics 620']) {
    assert.equal(isSoftwareRenderer(name), false, String(name));
  }
});

test('Retina tier prefers DPR 2 within budget; lower tiers step down for large displays', () => {
  assert.equal(effectivePixelRatio(0, 2, 1280, 800), 2);
  assert.equal(effectivePixelRatio(0, 3, 1280, 800), 2);
  assert.ok(Math.abs(1920 * 1080 * effectivePixelRatio(0, 2, 1920, 1080) ** 2 - 6000000) < 0.000001);
  assert.equal(effectivePixelRatio(0, 1, 3840, 2160), 1);
  assert.equal(effectivePixelRatio(0, 1.25, 1920, 1080), 1.25);
  assert.equal(effectivePixelRatio(1, 2, 1280, 800), 1.5);
  assert.equal(effectivePixelRatio(2, 2, 1920, 1080), 1);
  // Never downsample a native 1x display in the default tier, even above the extra-pixel budget.
  assert.equal(effectivePixelRatio(0, 1, 5120, 2880), 1);
  assert.equal(effectivePixelRatio(0, 2, 6016, 3384), 1);
  for (const [tier, budget] of [[1, 4000000], [2, 1920 * 1080]]) {
    for (const [width, height] of [[3840, 2160], [7680, 4320]]) {
      const ratio = effectivePixelRatio(tier, 2, width, height);
      assert.ok(Math.abs(width * height * ratio ** 2 - budget) < 0.000001);
    }
  }
  assert.equal(effectivePixelRatio(2, 0.8, 1920, 1080), 0.8);
  assert.equal(effectivePixelRatio(0, 2, 0, 0), 2);
});

test('MSAA uses a common supported half-float and depth sample count or safely falls back', () => {
  function context(color, depth, extension = true) {
    return {
      RENDERBUFFER: 1, RGBA16F: 2, DEPTH_COMPONENT24: 3, SAMPLES: 4,
      getExtension: () => extension,
      getInternalformatParameter: (_target, format) => format === 2 ? color : depth,
    };
  }
  assert.equal(supportedMsaaSamples(context(new Int32Array([4, 2]), new Int32Array([4, 2]))), 2);
  assert.equal(supportedMsaaSamples(context([4], [4, 2])), 4);
  assert.equal(supportedMsaaSamples(context([2], [4])), 0);
  assert.equal(supportedMsaaSamples(context([8], [8])), 0);
  assert.equal(supportedMsaaSamples(context([2], [2], false)), 0);
  assert.equal(supportedMsaaSamples({ getExtension() { throw new Error('unavailable'); } }), 0);
  assert.equal(supportedMsaaSamples(context(null, null)), 0);
});
