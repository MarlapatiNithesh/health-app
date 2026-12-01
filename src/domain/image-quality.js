import sharp from 'sharp';

// Thresholds are deliberately conservative: they reject only photos that no model could read.
// They apply to a greyscale copy that is at most ANALYSIS_WIDTH pixels wide, so they do not depend on camera resolution.
export const QUALITY_LIMITS = Object.freeze({
  minShortSidePx: 480,
  minMeanBrightness: 45,
  maxMeanBrightness: 215,
  maxBlownShare: 0.35,
  maxCenterBlownShare: 0.45,
  minSharpness: 40,
  minContrast: 14,
  minCenterSharpness: 12,
  minCenterContrast: 10,
});
const ANALYSIS_WIDTH = 480;

const TIPS = {
  too_small: 'The photo is too small. Move closer or use the rear camera at full resolution.',
  too_dark: 'It is too dark. Move to better light or turn on the flash.',
  overexposed: 'It is too bright or has glare. Tilt the plate away from direct light.',
  blurry: 'It is blurry. Hold the phone steady and tap to focus on the plate.',
  low_contrast: 'There is not enough detail. Make sure the plate fills the frame and the lens is clean.',
  poorly_framed: 'The food is not clearly centered or in focus. Place the plate clearly inside the center guide and tap to focus.',
  unreadable: 'The image could not be opened. Try taking the photo again.',
};

/** Variance of the Laplacian over a pixel bounding box: high for crisp edges, low for blur. */
function laplacianVariance(
  pixels,
  width,
  height,
  xStart = 1,
  xEnd = width - 1,
  yStart = 1,
  yEnd = height - 1,
) {
  const minX = Math.max(1, xStart);
  const maxX = Math.min(width - 1, xEnd);
  const minY = Math.max(1, yStart);
  const maxY = Math.min(height - 1, yEnd);
  let sum = 0; let sumSq = 0; let n = 0;
  for (let y = minY; y < maxY; y += 1) {
    for (let x = minX; x < maxX; x += 1) {
      const i = y * width + x;
      const lap = 4 * pixels[i] - pixels[i - 1] - pixels[i + 1] - pixels[i - width] - pixels[i + width];
      sum += lap; sumSq += lap * lap; n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sumSq / n - mean * mean;
}

/** Computes luminance mean, standard-deviation contrast, and blown-highlight share for an ROI. */
function regionLuminanceStats(pixels, width, height, xStart, xEnd, yStart, yEnd) {
  let total = 0; let totalSq = 0; let blown = 0; let count = 0;
  const minX = Math.max(0, xStart);
  const maxX = Math.min(width, xEnd);
  const minY = Math.max(0, yStart);
  const maxY = Math.min(height, yEnd);
  for (let y = minY; y < maxY; y += 1) {
    const rowOffset = y * width;
    for (let x = minX; x < maxX; x += 1) {
      const v = pixels[rowOffset + x];
      total += v; totalSq += v * v;
      if (v >= 245) blown += 1;
      count += 1;
    }
  }
  if (count === 0) return { mean: 0, contrast: 0, blownShare: 0 };
  const mean = total / count;
  const contrast = Math.sqrt(Math.max(0, totalSq / count - mean * mean));
  return { mean, contrast, blownShare: blown / count };
}

/**
 * Judges whether a photo is sharp, properly exposed, and framed around food before sending to Vision AI.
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
  const { mean, contrast, blownShare } = regionLuminanceStats(data, info.width, info.height, 0, info.width, 0, info.height);
  const sharpness = laplacianVariance(data, info.width, info.height);

  // Center framing ROI (middle 60% width & height) catches off-center or blank-center photos before LLM calls.
  const cx0 = Math.floor(info.width * 0.2);
  const cx1 = Math.ceil(info.width * 0.8);
  const cy0 = Math.floor(info.height * 0.2);
  const cy1 = Math.ceil(info.height * 0.8);
  const centerStats = regionLuminanceStats(data, info.width, info.height, cx0, cx1, cy0, cy1);
  const centerSharpness = laplacianVariance(data, info.width, info.height, cx0, cx1, cy0, cy1);

  const metrics = {
    width: meta.width, height: meta.height,
    brightness: Math.round(mean), contrast: Math.round(contrast * 10) / 10,
    sharpness: Math.round(sharpness * 10) / 10, blownHighlightShare: Math.round(blownShare * 1000) / 1000,
    centerContrast: Math.round(centerStats.contrast * 10) / 10,
    centerSharpness: Math.round(centerSharpness * 10) / 10,
  };
  const issues = [];
  if (Math.min(meta.width, meta.height) < QUALITY_LIMITS.minShortSidePx) issues.push('too_small');
  if (mean < QUALITY_LIMITS.minMeanBrightness) issues.push('too_dark');
  if (
    mean > QUALITY_LIMITS.maxMeanBrightness
    || blownShare > QUALITY_LIMITS.maxBlownShare
    || centerStats.blownShare > QUALITY_LIMITS.maxCenterBlownShare
  ) issues.push('overexposed');
  const exposureProblem = issues.includes('too_dark') || issues.includes('overexposed');
  if (contrast < QUALITY_LIMITS.minContrast && !exposureProblem) issues.push('low_contrast');
  // A dark, bright or flat photo has no edges or contrast either; report the root cause only.
  if (sharpness < QUALITY_LIMITS.minSharpness && !exposureProblem && !issues.includes('low_contrast')) issues.push('blurry');
  if (
    !exposureProblem
    && !issues.includes('low_contrast')
    && !issues.includes('blurry')
    && (centerStats.contrast < QUALITY_LIMITS.minCenterContrast || centerSharpness < QUALITY_LIMITS.minCenterSharpness)
  ) {
    issues.push('poorly_framed');
  }

  return { ok: issues.length === 0, issues, tips: issues.map((issue) => TIPS[issue]), metrics };
}
