const QUALITY_TIERS = [
  // Tier 0 keeps the original min(dpr, 1.5) on every display; slow large screens step down adaptively.
  { ratio: 1.5, budget: Infinity },
  { ratio: 1.25, budget: 4000000 },
  { ratio: 1, budget: 1920 * 1080 },
];

export function isSoftwareRenderer(name) {
  return typeof name === 'string' && /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name);
}

export function effectivePixelRatio(tier, dpr, width, height) {
  const quality = QUALITY_TIERS[tier] || QUALITY_TIERS[0];
  const ratio = Math.min(dpr, quality.ratio);
  return width > 0 && height > 0 ? Math.min(ratio, Math.sqrt(quality.budget / (width * height))) : ratio;
}
