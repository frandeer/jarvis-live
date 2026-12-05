const QUALITY_TIERS = [
  // Prefer native Retina resolution, but cap extra pixels on large canvases.
  { ratio: 2, budget: 6000000, minRatio: 1 },
  { ratio: 1.5, budget: 4000000 },
  { ratio: 1, budget: 1920 * 1080 },
];

export const MSAA_PIXEL_BUDGET = 6000000;

export function isSoftwareRenderer(name) {
  return typeof name === 'string' && /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name);
}

export function effectivePixelRatio(tier, dpr, width, height) {
  const quality = QUALITY_TIERS[tier] || QUALITY_TIERS[0];
  const ratio = Math.min(dpr, quality.ratio);
  const budgetRatio = Math.max(quality.minRatio || 0, Math.sqrt(quality.budget / (width * height)));
  return width > 0 && height > 0 ? Math.min(ratio, budgetRatio) : ratio;
}

// The composer uses RGBA16F and DEPTH_COMPONENT24. Some GPUs expose different
// sample counts for these formats; incompatible attachments make the FBO invalid.
export function supportedMsaaSamples(context) {
  try {
    if (!context.getExtension('EXT_color_buffer_float')) return 0;
    const color = context.getInternalformatParameter(context.RENDERBUFFER, context.RGBA16F, context.SAMPLES);
    const depth = context.getInternalformatParameter(context.RENDERBUFFER, context.DEPTH_COMPONENT24, context.SAMPLES);
    return [2, 4].find(samples => color.includes(samples) && depth.includes(samples)) || 0;
  } catch {
    return 0;
  }
}
