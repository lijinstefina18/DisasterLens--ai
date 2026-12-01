import * as ort from 'onnxruntime-node';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export const MODEL_PATH = path.resolve(process.cwd(), 'models', 'yolov8n.onnx');

// Standard COCO 80-class labels matching Ultralytics YOLOv8n ONNX export
const COCO_CLASSES = [
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'traffic light', 'fire hydrant', 'stop sign', 'parking meter', 'bench', 'bird', 'cat',
  'dog', 'horse', 'sheep', 'cow', 'elephant', 'bear', 'zebra', 'giraffe', 'backpack',
  'umbrella', 'handbag', 'tie', 'suitcase', 'frisbee', 'skis', 'snowboard', 'sports ball',
  'kite', 'baseball bat', 'baseball glove', 'skateboard', 'surfboard', 'tennis racket',
  'bottle', 'wine glass', 'cup', 'fork', 'knife', 'spoon', 'bowl', 'banana', 'apple',
  'sandwich', 'orange', 'broccoli', 'carrot', 'hot dog', 'pizza', 'donut', 'cake', 'chair',
  'couch', 'potted plant', 'bed', 'dining table', 'toilet', 'tv', 'laptop', 'mouse',
  'remote', 'keyboard', 'cell phone', 'microwave', 'oven', 'toaster', 'sink', 'refrigerator',
  'book', 'clock', 'vase', 'scissors', 'teddy bear', 'hair drier', 'toothbrush',
];

// Disaster-relevant COCO classes (people, vehicles, vessels, emergency gear)
const RELEVANT_CLASSES = new Set([
  'person', 'bicycle', 'car', 'motorcycle', 'airplane', 'bus', 'train', 'truck', 'boat',
  'fire hydrant', 'backpack', 'suitcase', 'cow', 'dog', 'horse',
]);

export interface RawYoloDetection {
  object_class: string;
  confidence: number;
  bbox_px: [number, number, number, number]; // [x1, y1, x2, y2] in original image coordinates
  bbox_norm: [number, number, number, number]; // [x1, y1, x2, y2] in [0..1]
  track_id: number | null;
}

export interface YoloRunOutput {
  detections: RawYoloDetection[];
  image_width: number;
  image_height: number;
  latency_ms: number;
  fps: number;
  model_size_mb: number;
  model_name: string;
}

let cachedSession: ort.InferenceSession | null = null;

export function getModelSizeMb(): number {
  if (!fs.existsSync(MODEL_PATH)) return 0;
  const bytes = fs.statSync(MODEL_PATH).size;
  return Number((bytes / (1024 * 1024)).toFixed(2));
}

async function getSession(): Promise<ort.InferenceSession> {
  if (cachedSession) return cachedSession;
  if (!fs.existsSync(MODEL_PATH)) {
    throw new Error(`YOLO ONNX model not found at ${MODEL_PATH}`);
  }
  cachedSession = await ort.InferenceSession.create(MODEL_PATH);
  return cachedSession;
}

export function computeIoU(
  a: [number, number, number, number],
  b: [number, number, number, number]
): number {
  const xA = Math.max(a[0], b[0]);
  const yA = Math.max(a[1], b[1]);
  const xB = Math.min(a[2], b[2]);
  const yB = Math.min(a[3], b[3]);
  const inter = Math.max(0, xB - xA) * Math.max(0, yB - yA);
  if (inter <= 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

function applyNms(boxes: RawYoloDetection[], iouThreshold = 0.45): RawYoloDetection[] {
  const sorted = [...boxes].sort((a, b) => b.confidence - a.confidence);
  const kept: RawYoloDetection[] = [];
  for (const cand of sorted) {
    let suppressed = false;
    for (const prev of kept) {
      if (prev.object_class === cand.object_class && computeIoU(prev.bbox_px, cand.bbox_px) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) kept.push(cand);
  }
  return kept;
}

export async function runYoloOnImage(
  imagePath: string,
  options: { confThreshold?: number; edgeMode?: boolean } = {}
): Promise<YoloRunOutput> {
  const confThreshold = options.confThreshold ?? (options.edgeMode ? 0.30 : 0.25);
  const session = await getSession();
  const meta = await sharp(imagePath).metadata();
  const origW = meta.width ?? 1280;
  const origH = meta.height ?? 720;

  const targetSize = 640;
  const scale = Math.min(targetSize / origW, targetSize / origH);
  const resizedW = Math.round(origW * scale);
  const resizedH = Math.round(origH * scale);
  const padX = Math.floor((targetSize - resizedW) / 2);
  const padY = Math.floor((targetSize - resizedH) / 2);

  const rawBuffer = await sharp(imagePath)
    .resize(resizedW, resizedH, { fit: 'fill' })
    .extend({
      top: padY,
      bottom: targetSize - resizedH - padY,
      left: padX,
      right: targetSize - resizedW - padX,
      background: { r: 114, g: 114, b: 114 },
    })
    .removeAlpha()
    .raw()
    .toBuffer();

  const area = targetSize * targetSize;
  const floatData = new Float32Array(3 * area);
  for (let i = 0; i < area; i++) {
    floatData[i] = rawBuffer[i * 3] / 255.0;
    floatData[area + i] = rawBuffer[i * 3 + 1] / 255.0;
    floatData[2 * area + i] = rawBuffer[i * 3 + 2] / 255.0;
  }

  const inputTensor = new ort.Tensor('float32', floatData, [1, 3, targetSize, targetSize]);
  const t0 = performance.now();
  const results = await session.run({ [session.inputNames[0]]: inputTensor });
  const latencyMs = Number((performance.now() - t0).toFixed(2));

  const output = results[session.outputNames[0]];
  const data = output.data as Float32Array;
  const numBoxes = output.dims[2];

  const candidates: RawYoloDetection[] = [];
  for (let i = 0; i < numBoxes; i++) {
    let bestScore = 0;
    let bestClassIdx = -1;
    for (let c = 0; c < 80; c++) {
      const score = data[(4 + c) * numBoxes + i];
      if (score > bestScore) {
        bestScore = score;
        bestClassIdx = c;
      }
    }
    if (bestScore < confThreshold || bestClassIdx < 0) continue;
    const className = COCO_CLASSES[bestClassIdx] ?? `class_${bestClassIdx}`;
    if (!RELEVANT_CLASSES.has(className)) continue;

    const cx = data[i];
    const cy = data[numBoxes + i];
    const w = data[2 * numBoxes + i];
    const h = data[3 * numBoxes + i];

    const x1Letterbox = cx - w / 2;
    const y1Letterbox = cy - h / 2;
    const x2Letterbox = cx + w / 2;
    const y2Letterbox = cy + h / 2;

    const x1 = Math.max(0, Math.min(origW, (x1Letterbox - padX) / scale));
    const y1 = Math.max(0, Math.min(origH, (y1Letterbox - padY) / scale));
    const x2 = Math.max(0, Math.min(origW, (x2Letterbox - padX) / scale));
    const y2 = Math.max(0, Math.min(origH, (y2Letterbox - padY) / scale));

    if (x2 - x1 < 4 || y2 - y1 < 4) continue;

    candidates.push({
      object_class: className,
      confidence: Number(bestScore.toFixed(4)),
      bbox_px: [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)],
      bbox_norm: [
        Number((x1 / origW).toFixed(4)),
        Number((y1 / origH).toFixed(4)),
        Number((x2 / origW).toFixed(4)),
        Number((y2 / origH).toFixed(4)),
      ],
      track_id: null,
    });
  }

  const detections = applyNms(candidates, 0.45);
  return {
    detections,
    image_width: origW,
    image_height: origH,
    latency_ms: latencyMs,
    fps: latencyMs > 0 ? Number((1000 / latencyMs).toFixed(2)) : 0,
    model_size_mb: getModelSizeMb(),
    model_name: options.edgeMode ? 'YOLOv8n-ONNX (Edge Mode)' : 'YOLOv8n-ONNX',
  };
}

/**
 * Render bounding boxes & verification badges directly onto an output image via sharp SVG composite.
 */
export async function renderAnnotatedImage(
  sourcePath: string,
  destPath: string,
  detections: Array<{
    object_class: string;
    confidence: number;
    bbox_px: [number, number, number, number];
    track_id: number | null;
    verification_status?: string;
  }>,
  floodPolygonNorm?: [number, number][]
): Promise<void> {
  const meta = await sharp(sourcePath).metadata();
  const w = meta.width ?? 1280;
  const h = meta.height ?? 720;

  const rects = detections
    .filter((d) => d.verification_status !== 'rejected')
    .map((d) => {
      const [x1, y1, x2, y2] = d.bbox_px;
      const bw = Math.max(6, x2 - x1);
      const bh = Math.max(6, y2 - y1);
      const isPerson = d.object_class === 'person';
      const stroke = isPerson ? '#FF6B6B' : d.object_class === 'boat' ? '#FBBF24' : '#38BDF8';
      const textFill = '#050507';
      const trackTag = d.track_id !== null ? `#${d.track_id} ` : '';
      const label = `${trackTag}${d.object_class} ${(d.confidence * 100).toFixed(0)}%${isPerson ? ' [VERIFY]' : ''}`;
      const labelW = Math.min(w - x1, Math.max(96, label.length * 7.2 + 12));
      const labelY = Math.max(18, y1);
      return `
        <rect x="${x1}" y="${y1}" width="${bw}" height="${bh}" fill="none" stroke="${stroke}" stroke-width="2.5" />
        <rect x="${x1}" y="${labelY - 18}" width="${labelW}" height="18" fill="${stroke}" fill-opacity="0.95" />
        <text x="${x1 + 5}" y="${labelY - 5}" font-family="monospace" font-size="11" font-weight="bold" fill="${textFill}">${escapeXml(label)}</text>
      `;
    })
    .join('\n');

  let polySvg = '';
  if (floodPolygonNorm && floodPolygonNorm.length >= 3) {
    const pts = floodPolygonNorm
      .map(([nx, ny]) => `${Math.round(nx * w)},${Math.round(ny * h)}`)
      .join(' ');
    polySvg = `<polygon points="${pts}" fill="#38BDF8" fill-opacity="0.22" stroke="#BAE6FD" stroke-width="2" stroke-dasharray="6 4" />`;
  }

  const svg = Buffer.from(
    `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" xmlns="http://www.w3.org/2000/svg">${polySvg}${rects}</svg>`
  );

  await sharp(sourcePath)
    .composite([{ input: svg, top: 0, left: 0 }])
    .jpeg({ quality: 88 })
    .toFile(destPath);
}

function escapeXml(str: string): string {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

interface TrackState {
  id: number;
  object_class: string;
  bbox_norm: [number, number, number, number];
  hits: number;
  misses: number;
  best_conf: number;
}

/**
 * Simple ByteTrack-inspired two-stage IoU tracker so people and vehicles across frames are not double-counted.
 */
export class IoUTracker {
  private nextId = 1;
  private tracks: TrackState[] = [];
  private maxAge = 4;

  update(frameDets: RawYoloDetection[]): RawYoloDetection[] {
    const highDets = frameDets.filter((d) => d.confidence >= 0.35);
    const lowDets = frameDets.filter((d) => d.confidence < 0.35);
    const matchedTrackIds = new Set<number>();
    const assigned = new Map<RawYoloDetection, number>();

    // Stage 1: match high-confidence detections by IoU
    for (const det of highDets) {
      let bestIoU = 0.22;
      let bestTrack: TrackState | null = null;
      for (const tr of this.tracks) {
        if (matchedTrackIds.has(tr.id) || tr.object_class !== det.object_class) continue;
        const iou = computeIoU(tr.bbox_norm, det.bbox_norm);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestTrack = tr;
        }
      }
      if (bestTrack) {
        bestTrack.bbox_norm = det.bbox_norm;
        bestTrack.hits += 1;
        bestTrack.misses = 0;
        bestTrack.best_conf = Math.max(bestTrack.best_conf, det.confidence);
        matchedTrackIds.add(bestTrack.id);
        assigned.set(det, bestTrack.id);
      }
    }

    // Stage 2: match remaining low-confidence detections (ByteTrack second pass)
    for (const det of lowDets) {
      let bestIoU = 0.30;
      let bestTrack: TrackState | null = null;
      for (const tr of this.tracks) {
        if (matchedTrackIds.has(tr.id) || tr.object_class !== det.object_class) continue;
        const iou = computeIoU(tr.bbox_norm, det.bbox_norm);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestTrack = tr;
        }
      }
      if (bestTrack) {
        bestTrack.bbox_norm = det.bbox_norm;
        bestTrack.hits += 1;
        bestTrack.misses = 0;
        matchedTrackIds.add(bestTrack.id);
        assigned.set(det, bestTrack.id);
      }
    }

    // Create new tracks for unmatched high-confidence detections
    for (const det of highDets) {
      if (!assigned.has(det)) {
        const id = this.nextId++;
        this.tracks.push({
          id,
          object_class: det.object_class,
          bbox_norm: det.bbox_norm,
          hits: 1,
          misses: 0,
          best_conf: det.confidence,
        });
        matchedTrackIds.add(id);
        assigned.set(det, id);
      }
    }

    // Age unmatched tracks
    for (const tr of this.tracks) {
      if (!matchedTrackIds.has(tr.id)) tr.misses += 1;
    }
    this.tracks = this.tracks.filter((t) => t.misses <= this.maxAge);

    return frameDets.map((d) => ({
      ...d,
      track_id: assigned.get(d) ?? null,
    }));
  }
}

export async function processVideoWithYolo(
  videoPath: string,
  outDir: string,
  options: { edgeMode?: boolean; maxFrames?: number } = {}
): Promise<{
  annotatedVideoPath: string;
  representativeFramePath: string;
  representativeAnnotatedPath: string;
  trackedDetections: Array<RawYoloDetection & { frame_index: number }>;
  uniqueCountsByClass: Record<string, number>;
  totalFramesSampled: number;
  frameStride: number;
  rawFrameDetections: number;
  avgLatencyMs: number;
  avgFps: number;
  imageWidth: number;
  imageHeight: number;
}> {
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const framesDir = path.join(outDir, 'frames');
  const annotatedFramesDir = path.join(outDir, 'annotated');
  fs.mkdirSync(framesDir, { recursive: true });
  fs.mkdirSync(annotatedFramesDir, { recursive: true });

  const edgeMode = Boolean(options.edgeMode);
  const fpsExtract = edgeMode ? 2 : 3;
  const frameStride = edgeMode ? 3 : 1;
  const maxFrames = options.maxFrames ?? (edgeMode ? 6 : 8);

  try {
    await execFileAsync('ffmpeg', [
      '-y',
      '-i',
      videoPath,
      '-vf',
      `fps=${fpsExtract},scale=960:-2`,
      '-frames:v',
      String(maxFrames),
      path.join(framesDir, 'frame_%04d.jpg'),
    ]);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'ENOENT') {
      throw new Error(
        'Server-side video frame extraction (ffmpeg) is unavailable in this serverless environment. Please upload a single post-disaster image, SAR image, or before/after pair.'
      );
    }
    throw err;
  }

  const frameFiles = fs
    .readdirSync(framesDir)
    .filter((f) => f.endsWith('.jpg'))
    .sort();

  if (frameFiles.length === 0) {
    throw new Error('Could not extract frames from uploaded video.');
  }

  const tracker = new IoUTracker();
  const allTracked: Array<RawYoloDetection & { frame_index: number }> = [];
  const uniqueTracks = new Map<number, string>();
  let totalLatency = 0;
  let rawCount = 0;
  let width = 960;
  let height = 540;

  let bestFrameIdx = 0;
  let bestFrameScore = -1;

  for (let i = 0; i < frameFiles.length; i++) {
    const fPath = path.join(framesDir, frameFiles[i]);
    const outPath = path.join(annotatedFramesDir, frameFiles[i]);
    const yolo = await runYoloOnImage(fPath, { edgeMode });
    width = yolo.image_width;
    height = yolo.image_height;
    totalLatency += yolo.latency_ms;
    rawCount += yolo.detections.length;

    const tracked = tracker.update(yolo.detections);
    for (const d of tracked) {
      if (d.track_id !== null) {
        uniqueTracks.set(d.track_id, d.object_class);
      }
      allTracked.push({ ...d, frame_index: i + 1 });
    }

    const personHits = tracked.filter((d) => d.object_class === 'person').length * 3 + tracked.length;
    if (personHits > bestFrameScore) {
      bestFrameScore = personHits;
      bestFrameIdx = i;
    }

    await renderAnnotatedImage(fPath, outPath, tracked);
  }

  const uniqueCountsByClass: Record<string, number> = {};
  for (const cls of uniqueTracks.values()) {
    uniqueCountsByClass[cls] = (uniqueCountsByClass[cls] ?? 0) + 1;
  }

  const annotatedVideoPath = path.join(outDir, 'annotated_output.mp4');
  await execFileAsync('ffmpeg', [
    '-y',
    '-framerate',
    String(fpsExtract),
    '-i',
    path.join(annotatedFramesDir, 'frame_%04d.jpg'),
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    annotatedVideoPath,
  ]);

  const repName = frameFiles[bestFrameIdx] ?? frameFiles[0];
  const avgLatencyMs = Number((totalLatency / frameFiles.length).toFixed(2));
  const avgFps = avgLatencyMs > 0 ? Number((1000 / avgLatencyMs).toFixed(2)) : 0;

  return {
    annotatedVideoPath,
    representativeFramePath: path.join(framesDir, repName),
    representativeAnnotatedPath: path.join(annotatedFramesDir, repName),
    trackedDetections: allTracked,
    uniqueCountsByClass,
    totalFramesSampled: frameFiles.length,
    frameStride,
    rawFrameDetections: rawCount,
    avgLatencyMs,
    avgFps,
    imageWidth: width,
    imageHeight: height,
  };
}
