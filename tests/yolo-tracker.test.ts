import test from 'node:test';
import assert from 'node:assert/strict';
import { computeIoU, getModelSizeMb, IoUTracker, runYoloOnImage, type RawYoloDetection } from '../server/yolo.ts';
import { DEMO_ASSETS } from '../server/demoData.ts';

function det(
  object_class: string,
  confidence: number,
  bbox_norm: [number, number, number, number]
): RawYoloDetection {
  return {
    object_class,
    confidence,
    bbox_norm,
    bbox_px: [
      Math.round(bbox_norm[0] * 1000),
      Math.round(bbox_norm[1] * 1000),
      Math.round(bbox_norm[2] * 1000),
      Math.round(bbox_norm[3] * 1000),
    ],
    track_id: null,
  };
}

test('computeIoU handles identical, disjoint, and overlapping boxes accurately', () => {
  assert.equal(computeIoU([0.1, 0.1, 0.5, 0.5], [0.1, 0.1, 0.5, 0.5]), 1);
  assert.equal(computeIoU([0.0, 0.0, 0.2, 0.2], [0.5, 0.5, 0.7, 0.7]), 0);
  const partial = computeIoU([0, 0, 0.2, 0.2], [0.1, 0, 0.3, 0.2]);
  // Intersection = 0.1 * 0.2 = 0.02, Union = 0.04 + 0.04 - 0.02 = 0.06 -> 1/3
  assert.ok(Math.abs(partial - 1 / 3) < 0.001, `expected ~0.333, got ${partial}`);
});

test('IoUTracker keeps consistent track IDs across frames without double counting and recovers low-conf boxes', () => {
  const tracker = new IoUTracker();

  const frame1 = tracker.update([
    det('person', 0.85, [0.2, 0.3, 0.3, 0.5]),
    det('car', 0.78, [0.6, 0.6, 0.8, 0.8]),
  ]);
  assert.equal(frame1[0].track_id, 1);
  assert.equal(frame1[1].track_id, 2);

  // Frame 2: slightly shifted + temporary dip in person confidence (ByteTrack second stage)
  const frame2 = tracker.update([
    det('person', 0.28, [0.21, 0.31, 0.31, 0.51]),
    det('car', 0.81, [0.61, 0.6, 0.81, 0.8]),
  ]);
  assert.equal(frame2[0].track_id, 1);
  assert.equal(frame2[1].track_id, 2);

  // Different class in same location should receive a fresh track ID
  const frame3 = tracker.update([det('boat', 0.82, [0.21, 0.31, 0.31, 0.51])]);
  assert.equal(frame3[0].track_id, 3);
});

test('IoUTracker expires missed tracks after maxAge frames', () => {
  const tracker = new IoUTracker();
  const f1 = tracker.update([det('person', 0.9, [0.1, 0.1, 0.2, 0.3])]);
  assert.equal(f1[0].track_id, 1);

  for (let i = 0; i < 6; i++) {
    tracker.update([]);
  }

  const reappeared = tracker.update([det('person', 0.9, [0.1, 0.1, 0.2, 0.3])]);
  assert.equal(reappeared[0].track_id, 2);
});

test('runYoloOnImage executes real ONNX inference on bundled drone rescue image', async () => {
  assert.ok(getModelSizeMb() > 1, 'yolov8n.onnx model file must be present');
  const output = await runYoloOnImage(DEMO_ASSETS.droneFramePath, { confThreshold: 0.25 });

  assert.ok(output.detections.length >= 1, 'expected at least 1 real YOLO detection');
  assert.ok(output.latency_ms > 0);
  assert.ok(output.fps > 0);

  for (const d of output.detections) {
    assert.ok(d.confidence >= 0.25 && d.confidence <= 1);
    assert.ok(d.bbox_norm[0] >= 0 && d.bbox_norm[2] <= 1);
    assert.ok(d.bbox_norm[1] >= 0 && d.bbox_norm[3] <= 1);
    assert.ok(d.bbox_px[2] > d.bbox_px[0]);
    assert.ok(d.bbox_px[3] > d.bbox_px[1]);
  }
});
