import sharp from 'sharp';

// Thresholds are deliberately conservative: they reject only photos that no model could read.
// They apply to a greyscale copy that is at most ANALYSIS_WIDTH pixels wide, so they do not depend on camera resolution.
export const QUALITY_LIMITS = Object.freeze({
  minShortSidePx: 480,
  minMeanBrightness: 45,
  maxMeanBrightness: 215,
  maxBlownShare: 0.35,
  minSharpness: 40,
  minContrast: 14,
});
const ANALYSIS_WIDTH = 480;

const TIPS = {
  too_small: 'The photo is too small. Move closer or use the rear camera at full resolution.',
  too_dark: 'It is too dark. Move to better light or turn on the flash.',
  overexposed: 'It is too bright or has glare. Tilt the plate away from direct light.',
  blurry: 'It is blurry. Hold the phone steady and tap to focus on the plate.',
  low_contrast: 'There is not enough detail. Make sure the plate fills the frame and the lens is clean.',
  unreadable: 'The image could not be opened. Try taking the photo again.',
};

/** Variance of the Laplacian: high for crisp edges, low for blur. */
function laplacianVariance(pixels, width, height) {
  let sum = 0; let sumSq = 0; let n = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const lap = 4 * pixels[i] - pixels[i - 1] - pixels[i + 1] - pixels[i - width] - pixels[i + width];
      sum += lap; sumSq += lap * lap; n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/**
 * Judges whether a photo is good enough to analyse, from the pixels alone.
 * @returns {Promise<{ok: boolean, issues: string[], tips: string[], metrics: object}>}
 */
export async function assessImageQuality(buffer) {
  let meta; let raw;
  try {
    const image = sharp(buffer, { failOn: 'none' }).rotate();
    meta = await image.metadata();
    const oriented = meta.orientation && meta.orientation >= 5 ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
    meta = { ...meta, ...oriented };
    raw = await image.clone().resize({ width: ANALYSIS_WIDTH, withoutEnlargement: true }).greyscale().raw().toBuffer({ resolveWithObject: true });
  } catch {
    return { ok: false, issues: ['unreadable'], tips: [TIPS.unreadable], metrics: {} };
  }

  const { data, info } = raw;
  let total = 0; let totalSq = 0; let blown = 0;
  for (let i = 0; i < data.length; i += 1) {
    total += data[i]; totalSq += data[i] * data[i];
    if (data[i] >= 245) blown += 1;
  }
  const mean = total / data.length;
  const contrast = Math.sqrt(Math.max(0, totalSq / data.length - mean * mean));
  const sharpness = laplacianVariance(data, info.width, info.height);
  const blownShare = blown / data.length;

  const metrics = {
    width: meta.width, height: meta.height,
    brightness: Math.round(mean), contrast: Math.round(contrast * 10) / 10,
    sharpness: Math.round(sharpness * 10) / 10, blownHighlightShare: Math.round(blownShare * 1000) / 1000,
  };
  const issues = [];
  if (Math.min(meta.width, meta.height) < QUALITY_LIMITS.minShortSidePx) issues.push('too_small');
  if (mean < QUALITY_LIMITS.minMeanBrightness) issues.push('too_dark');
  if (mean > QUALITY_LIMITS.maxMeanBrightness || blownShare > QUALITY_LIMITS.maxBlownShare) issues.push('overexposed');
  const exposureProblem = issues.includes('too_dark') || issues.includes('overexposed');
  if (contrast < QUALITY_LIMITS.minContrast && !exposureProblem) issues.push('low_contrast');
  // A dark, bright or flat photo has no edges or contrast either; report the root cause only.
  if (sharpness < QUALITY_LIMITS.minSharpness && !exposureProblem && !issues.includes('low_contrast')) issues.push('blurry');

  return { ok: issues.length === 0, issues, tips: issues.map((issue) => TIPS[issue]), metrics };
}
