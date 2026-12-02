import sharp from 'sharp';

const DEPTH_WIDTH = 256;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * Pseudo-color topographic ramp for 3D heightfield visualization:
 * 0.0 (table/flat) -> deep slate; 0.35 (rim/low) -> cyan/teal;
 * 0.65 (mid mound) -> lime/yellow; 1.0 (peak height) -> bright warm white.
 */
function colorForElevation(h) {
  const t = clamp01(h);
  if (t < 0.35) {
    const k = t / 0.35;
    return [Math.round(15 + k * 20), Math.round(23 + k * 120), Math.round(42 + k * 125)];
  }
  if (t < 0.7) {
    const k = (t - 0.35) / 0.35;
    return [Math.round(35 + k * 145), Math.round(143 + k * 90), Math.round(167 - k * 105)];
  }
  const k = (t - 0.7) / 0.3;
  return [Math.round(180 + k * 75), Math.round(233 + k * 20), Math.round(62 + k * 175)];
}

/**
 * Reconstructs a normalized 2.5D/3D topographic depth-relief map and geometric volume cues
 * from a single RGB meal photo so Gemini Vision can reason about height, bowl depth, and footprint.
 */
export async function reconstructMeal3DDepth(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return null;

  try {
    const base = sharp(buffer, { failOn: 'none' }).rotate();
    const normalizedBuffer = await base
      .clone()
      .resize({ width: 960, height: 960, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 84 })
      .toBuffer();

    const meta = await sharp(normalizedBuffer).metadata();
    const width = meta.width || 640;
    const height = meta.height || 480;

    const { data: grey, info } = await base
      .clone()
      .resize({ width: DEPTH_WIDTH, fit: 'inside', withoutEnlargement: true })
      .blur(1.2)
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const w = info.width;
    const h = info.height;
    const rawHeight = new Float32Array(w * h);

    const cx = w / 2;
    const cy = h / 2;
    const maxR = Math.hypot(cx, cy) || 1;

    // 1. Estimate heightfield invariant to dark vs bright foods using border luminance contrast,
    //    local surface texture relief, and radial bowl/plate focus.
    let borderLumSum = 0;
    let borderLumCount = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        if (x < w * 0.12 || x > w * 0.88 || y < h * 0.12 || y > h * 0.88) {
          borderLumSum += grey[y * w + x] / 255;
          borderLumCount += 1;
        }
      }
    }
    const borderLum = borderLumCount > 0 ? borderLumSum / borderLumCount : 0.5;

    let borderSum = 0;
    let borderCount = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        const lum = grey[idx] / 255;
        const lumContrast = Math.min(1, Math.abs(lum - borderLum) * 2.2);
        const gx = x > 0 && x < w - 1 ? Math.abs(grey[idx + 1] - grey[idx - 1]) / 255 : 0;
        const gy = y > 0 && y < h - 1 ? Math.abs(grey[idx + w] - grey[idx - w]) / 255 : 0;
        const relief = Math.min(1, (gx + gy) * 1.9);
        const rNorm = Math.hypot(x - cx, y - cy) / maxR;
        const radialEnvelope = Math.max(0, 1 - rNorm * 0.85);
        const val = clamp01(lumContrast * 0.36 + relief * 0.40 + radialEnvelope * 0.36);
        rawHeight[idx] = val;

        if (x < w * 0.12 || x > w * 0.88 || y < h * 0.12 || y > h * 0.88) {
          borderSum += val;
          borderCount += 1;
        }
      }
    }

    const borderBaseline = borderCount > 0 ? borderSum / borderCount : 0.25;
    let elevatedPixels = 0;
    let centerPixels = 0;
    let centerSum = 0;
    let elevatedSum = 0;
    let minEx = w;
    let maxEx = 0;
    let minEy = h;
    let maxEy = 0;
    const elevHistogram = new Uint32Array(101);

    // 2. Render 3D topographic depth-relief map with directional normal shading & elevation contours
    const rgb = Buffer.alloc(w * h * 3);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const idx = y * w + x;
        const elev = clamp01((rawHeight[idx] - borderBaseline * 0.45) / Math.max(0.25, 1 - borderBaseline * 0.45));

        const inCenter = x >= w * 0.2 && x <= w * 0.8 && y >= h * 0.2 && y <= h * 0.8;
        if (inCenter) {
          centerPixels += 1;
          centerSum += elev;
        }
        if (elev >= 0.42) {
          elevatedPixels += 1;
          elevatedSum += elev;
          elevHistogram[Math.min(100, Math.round(elev * 100))] += 1;
          if (x < minEx) minEx = x;
          if (x > maxEx) maxEx = x;
          if (y < minEy) minEy = y;
          if (y > maxEy) maxEy = y;
        }

        const dzdx = x > 0 && x < w - 1 ? (rawHeight[idx + 1] - rawHeight[idx - 1]) * 3.0 : 0;
        const dzdy = y > 0 && y < h - 1 ? (rawHeight[idx + w] - rawHeight[idx - w]) * 3.0 : 0;
        const shade = clamp01(0.78 + (-dzdx * 0.45 - dzdy * 0.45));

        const isContour = Math.floor(elev * 8) !== Math.floor((x > 0 ? clamp01((rawHeight[idx - 1] - borderBaseline * 0.45) / Math.max(0.25, 1 - borderBaseline * 0.45)) : elev) * 8);
        const [cr, cg, cb] = colorForElevation(elev);

        const out = idx * 3;
        rgb[out] = isContour ? 255 : Math.round(cr * shade);
        rgb[out + 1] = isContour ? 255 : Math.round(cg * shade);
        rgb[out + 2] = isContour ? 255 : Math.round(cb * shade);
      }
    }

    const depthBuffer = await sharp(rgb, { raw: { width: w, height: h, channels: 3 } })
      .resize({ width: Math.min(640, width), fit: 'inside' })
      .png()
      .toBuffer();

    const elevatedAreaShare = Math.round((elevatedPixels / Math.max(1, w * h)) * 100) / 100;
    const meanCenterElevation = centerPixels > 0 ? centerSum / centerPixels : 0;
    const centerPeakRatio = Math.round((meanCenterElevation / Math.max(0.15, borderBaseline)) * 100) / 100;
    const volumeIndex = Math.round(elevatedAreaShare * centerPeakRatio * 100) / 100;
    const estimatedProfile = centerPeakRatio >= 1.65 && elevatedAreaShare >= 0.25
      ? 'heaped_bowl'
      : centerPeakRatio >= 1.25
        ? 'medium_mound'
        : 'flat_plate';

    // 3. Vessel ellipse bounds & 3D physical height/volume calibration priors (standard ~26 cm plate reference)
    let p90Bin = 45;
    if (elevatedPixels > 0) {
      let cumulative = 0;
      const target = Math.ceil(elevatedPixels * 0.9);
      for (let b = 0; b <= 100; b += 1) {
        cumulative += elevHistogram[b];
        if (cumulative >= target) {
          p90Bin = b;
          break;
        }
      }
    }
    const peakElev = p90Bin / 100;
    const meanElevated = elevatedPixels > 0 ? elevatedSum / elevatedPixels : 0.4;
    const spanW = maxEx >= minEx ? (maxEx - minEx + 1) / w : 0;
    const spanH = maxEy >= minEy ? (maxEy - minEy + 1) / h : 0;
    const foreshorteningRatio = spanW > 0.05 ? Math.round((spanH / spanW) * 100) / 100 : 1;
    const cameraAngleHint = foreshorteningRatio < 0.72 ? 'angled_side_view' : 'overhead_view';
    const estimatedFootprintCm2 = Math.round(530 * Math.min(0.95, Math.max(0.08, elevatedAreaShare * 1.15)));
    const tiltFactor = cameraAngleHint === 'angled_side_view' ? 1.15 : 0.95;
    const peakHeightCm = Math.round((0.6 + peakElev * 4.8 * tiltFactor) * 10) / 10;
    const meanHeightCm = Math.round((0.4 + meanElevated * 3.1 * tiltFactor) * 10) / 10;
    const estimatedVolumeCm3 = Math.round(estimatedFootprintCm2 * meanHeightCm * 0.68);

    return {
      normalizedBuffer,
      mimeType: 'image/jpeg',
      depthBuffer,
      depthMimeType: 'image/png',
      geometry3d: {
        is2DEstimate: true,
        measurementBasis: '2d_visual_estimate',
        resolution: { width, height },
        aspectRatio: Math.round((width / Math.max(1, height)) * 100) / 100,
        plateCoveragePercent: Math.round(elevatedAreaShare * 100),
        vesselSpanPercent: { width: Math.round(spanW * 100), height: Math.round(spanH * 100) },
        foreshorteningRatio,
        cameraAngleHint,
        centerPeakRatio,
        volumeIndex,
        estimatedProfile,
        estimatedFootprintCm2,
        meanHeightCm,
        peakHeightCm,
        estimatedVolumeCm3,
      },
    };
  } catch {
    return null;
  }
}
