import sharp from 'sharp';
import path from 'path';
import fs from 'fs';
import type { ChangeDiffResult } from '../src/types/disaster.ts';

/**
 * Real pixel-level change detection comparing aligned before/after RGB buffers.
 * Kept strictly separate from Gemini AI semantic interpretation.
 */
export async function computePixelChangeDiff(
  beforePath: string,
  afterPath: string,
  outDir: string,
  beforeUrl: string,
  afterUrl: string,
  heatmapPublicUrl: string
): Promise<ChangeDiffResult> {
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });

  const w = 320;
  const h = 180;
  const beforeBuf = await sharp(beforePath).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();
  const afterBuf = await sharp(afterPath).resize(w, h, { fit: 'fill' }).removeAlpha().raw().toBuffer();

  const rgbaOut = Buffer.alloc(w * h * 4);
  let changedPixels = 0;
  let totalLumaDelta = 0;

  // Divide into 8x6 grid for hotspot reporting
  const cols = 8;
  const rows = 6;
  const cellSums = Array.from({ length: rows }, () => Array(cols).fill(0));
  const cellCounts = Array.from({ length: rows }, () => Array(cols).fill(0));

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 3;
      const dr = Math.abs(afterBuf[idx] - beforeBuf[idx]);
      const dg = Math.abs(afterBuf[idx + 1] - beforeBuf[idx + 1]);
      const db = Math.abs(afterBuf[idx + 2] - beforeBuf[idx + 2]);
      const delta = (dr + dg + db) / 3;
      totalLumaDelta += delta;

      const outIdx = (y * w + x) * 4;
      if (delta > 34) {
        changedPixels++;
        const intensity = Math.min(255, Math.round((delta - 34) * 2.4));
        rgbaOut[outIdx] = 239; // Crimson/amber heat overlay
        rgbaOut[outIdx + 1] = Math.max(40, 200 - intensity);
        rgbaOut[outIdx + 2] = 40;
        rgbaOut[outIdx + 3] = Math.min(210, 80 + intensity);
      } else {
        rgbaOut[outIdx] = 0;
        rgbaOut[outIdx + 1] = 0;
        rgbaOut[outIdx + 2] = 0;
        rgbaOut[outIdx + 3] = 0;
      }

      const gr = Math.min(rows - 1, Math.floor((y / h) * rows));
      const gc = Math.min(cols - 1, Math.floor((x / w) * cols));
      cellSums[gr][gc] += delta;
      cellCounts[gr][gc] += 1;
    }
  }

  const heatmapFile = path.join(outDir, 'change_heatmap.png');
  await sharp(rgbaOut, { raw: { width: w, height: h, channels: 4 } })
    .resize(960, 540, { kernel: 'nearest' })
    .png()
    .toFile(heatmapFile);

  const hotspots: Array<{ x_norm: number; y_norm: number; intensity: number }> = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const avg = cellSums[r][c] / Math.max(1, cellCounts[r][c]);
      if (avg > 42) {
        hotspots.push({
          x_norm: Number(((c + 0.5) / cols).toFixed(3)),
          y_norm: Number(((r + 0.5) / rows).toFixed(3)),
          intensity: Number(Math.min(1, avg / 120).toFixed(2)),
        });
      }
    }
  }
  hotspots.sort((a, b) => b.intensity - a.intensity);

  return {
    before_image_url: beforeUrl,
    after_image_url: afterUrl,
    diff_heatmap_url: heatmapPublicUrl,
    changed_pixel_pct: Number(((changedPixels / (w * h)) * 100).toFixed(1)),
    mean_luminance_delta: Number((totalLumaDelta / (w * h)).toFixed(2)),
    hotspots: hotspots.slice(0, 6),
    pixel_method_note:
      'Computed via aligned 320x180 RGB pixel-wise Euclidean luminance difference (threshold > 34/255). Independent of Gemini semantic interpretation.',
  };
}
