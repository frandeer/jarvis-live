import test from 'node:test';
import assert from 'node:assert/strict';
import { rms, smoothValue, spectrumBands } from '../audio.js';

test('RMS silence, DC and sinusoidal energy', () => {
  assert.equal(rms(new Float32Array(1024)), 0);
  assert.equal(rms([0.5, -0.5]), 0.5);
  assert.ok(Math.abs(rms(Float32Array.from({ length: 1024 }, (_, i) => Math.sin(i * Math.PI * 2 / 1024))) - Math.SQRT1_2) < 1e-6);
});
test('Envelope is time-based and bounded', () => {
  let value = 0;
  for (let i = 0; i < 60; i++) value = smoothValue(value, 1, 1 / 60);
  assert.ok(value > 0.99 && value <= 1);
  const oneStep = smoothValue(1, 0, 1);
  let many = 1;
  for (let i = 0; i < 60; i++) many = smoothValue(many, 0, 1 / 60);
  assert.ok(Math.abs(oneStep - many) < 1e-10);
  assert.equal(smoothValue(0.4, 1, 0), 0.4);
});
test('FFT maps audio frequency peaks and handles silence', () => {
  const data = new Uint8Array(1024);
  assert.ok(spectrumBands(data, 48000, 2048).every(value => value === 0));
  data[Math.round(1000 * 2048 / 48000)] = 255;
  const values = spectrumBands(data, 48000, 2048);
  assert.equal(values.length, 96);
  assert.ok(values.some(value => value === 1));
  assert.ok(values.every(value => value >= 0 && value <= 1));
});
