import test from 'node:test';
import assert from 'node:assert/strict';
import { effectivePixelRatio, isSoftwareRenderer } from '../render-quality.js';

test('Software classifier recognizes fallback renderers, including ANGLE SwiftShader', () => {
  for (const name of ['SwiftShader', 'llvmpipe (LLVM 15.0.7, 256 bits)', 'softpipe', 'Software Rasterizer', 'Microsoft Basic Render Driver', 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)']) {
    assert.equal(isSoftwareRenderer(name), true, name);
  }
  for (const name of [null, undefined, '', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)', 'NVIDIA GeForce GTX 1660', 'AMD Radeon Graphics', 'Apple M1', 'Mesa Intel(R) UHD Graphics 620']) {
    assert.equal(isSoftwareRenderer(name), false, String(name));
  }
});

test('Tier zero retains normal DPR; lower tiers respect their pixel budgets at 4K and above', () => {
  assert.equal(effectivePixelRatio(0, 2, 1920, 1080), 1.5);
  assert.equal(effectivePixelRatio(0, 1, 3840, 2160), 1);
  assert.equal(effectivePixelRatio(0, 1.25, 1920, 1080), 1.25);
  assert.equal(effectivePixelRatio(1, 2, 1920, 1080), 1.25);
  assert.equal(effectivePixelRatio(2, 2, 1920, 1080), 1);
  // Tier 0 matches the pre-tier min(dpr, 1.5) even on 5K/6K panels.
  assert.equal(effectivePixelRatio(0, 1, 5120, 2880), 1);
  assert.equal(effectivePixelRatio(0, 2, 6016, 3384), 1.5);
  for (const [tier, budget] of [[1, 4000000], [2, 1920 * 1080]]) {
    for (const [width, height] of [[3840, 2160], [7680, 4320]]) {
      const ratio = effectivePixelRatio(tier, 2, width, height);
      assert.ok(Math.abs(width * height * ratio ** 2 - budget) < 0.000001);
    }
  }
  assert.equal(effectivePixelRatio(2, 0.8, 1920, 1080), 0.8);
  assert.equal(effectivePixelRatio(0, 2, 0, 0), 1.5);
});
