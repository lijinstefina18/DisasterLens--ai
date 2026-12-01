import test from 'node:test';
import assert from 'node:assert/strict';
import { computeExplainableRisk } from '../server/agents.ts';
import {
  buildMissionCsv,
  buildMissionGeoJson,
} from '../src/utils/clientExports.ts';
import {
  buildClientDemoMission,
  computeExplainableRiskClient,
} from '../src/utils/demoMissionClient.ts';
import { DEMO_FALLBACK_FACILITIES, DEMO_TELEMETRY, getDemoFallbackGemini } from '../server/demoData.ts';
import type { DetectionRecord, WeatherSnapshot } from '../src/types/disaster.ts';

const SAMPLE_WEATHER: WeatherSnapshot = {
  temperature_c: 29,
  precipitation_mm: 8.5,
  wind_kmh: 34,
  humidity_pct: 89,
  condition: 'Heavy rain showers',
  source: 'Test Weather',
  last_updated: '2026-12-01T00:00:00.000Z',
};

const SAMPLE_DETECTIONS: DetectionRecord[] = [
  {
    id: 'det_1',
    mission_id: 'msn_test',
    track_id: null,
    object_class: 'person',
    source: 'yolo-onnx',
    bbox_norm: [0.5, 0.4, 0.54, 0.49],
    bbox_px: [500, 400, 540, 490],
    confidence: 0.88,
    damage_scale: 'none',
    lat: 25.6121,
    lon: 85.1416,
    timestamp: '2026-12-01T00:00:00.000Z',
    source_frame: 'frame.jpg',
    georef_method: 'srt_gnss_pinhole',
    is_estimated: false,
    verification_status: 'ai-suggested',
  },
  {
    id: 'det_2',
    mission_id: 'msn_test',
    track_id: null,
    object_class: 'person',
    source: 'yolo-onnx',
    bbox_norm: [0.6, 0.4, 0.64, 0.49],
    bbox_px: [600, 400, 640, 490],
    confidence: 0.42,
    damage_scale: 'none',
    lat: 25.6122,
    lon: 85.1417,
    timestamp: '2026-12-01T00:00:00.000Z',
    source_frame: 'frame.jpg',
    georef_method: 'srt_gnss_pinhole',
    is_estimated: false,
    verification_status: 'rejected',
  },
];

test('computeExplainableRisk has 7 weights summing to 1.00 and excludes rejected detections', () => {
  const gemini = getDemoFallbackGemini(DEMO_TELEMETRY);
  const serverRisk = computeExplainableRisk({
    detections: SAMPLE_DETECTIONS,
    gemini,
    facilities: DEMO_FALLBACK_FACILITIES,
    weather: SAMPLE_WEATHER,
    telemetry: DEMO_TELEMETRY,
  });

  assert.equal(serverRisk.factors.length, 7);
  const weightSum = serverRisk.factors.reduce((s, f) => s + f.weight, 0);
  assert.ok(Math.abs(weightSum - 1.0) < 0.001, `weights summed to ${weightSum}`);

  const humanFactor = serverRisk.factors.find((f) => f.id === 'people_detected');
  assert.ok(humanFactor?.raw_value.includes('1 person(s)'), `got ${humanFactor?.raw_value}`);
  assert.equal(humanFactor?.normalized_score, 28);

  // Client risk engine matches server risk engine identically
  const clientRisk = computeExplainableRiskClient({
    detections: SAMPLE_DETECTIONS,
    gemini,
    facilities: DEMO_FALLBACK_FACILITIES,
    weather: SAMPLE_WEATHER,
    telemetry: DEMO_TELEMETRY,
  });
  assert.equal(clientRisk.total_score, serverRisk.total_score);
  assert.equal(clientRisk.overall_level, serverRisk.overall_level);
});

test('computeExplainableRisk raises uncertainty penalty when telemetry is manual/estimated', () => {
  const gemini = getDemoFallbackGemini(DEMO_TELEMETRY);
  const locked = computeExplainableRisk({
    detections: SAMPLE_DETECTIONS,
    gemini,
    facilities: DEMO_FALLBACK_FACILITIES,
    weather: SAMPLE_WEATHER,
    telemetry: { ...DEMO_TELEMETRY, is_estimated: false },
  });
  const estimated = computeExplainableRisk({
    detections: SAMPLE_DETECTIONS,
    gemini,
    facilities: DEMO_FALLBACK_FACILITIES,
    weather: SAMPLE_WEATHER,
    telemetry: { ...DEMO_TELEMETRY, is_estimated: true, source: 'manual' },
  });
  const lockConf = locked.factors.find((f) => f.id === 'data_confidence')!;
  const estConf = estimated.factors.find((f) => f.id === 'data_confidence')!;
  assert.ok(estConf.normalized_score > lockConf.normalized_score);
});

test('buildClientDemoMission runs purely in-memory without document/network and produces valid exports', async () => {
  const mission = await buildClientDemoMission();
  assert.equal(mission.is_demo, true);
  assert.ok(mission.name.startsWith('DEMO'));
  assert.equal(mission.agent_traces.length, 5);
  assert.ok(mission.detections.some((d) => d.object_class === 'person'));
  assert.equal(mission.alert_draft.approved_by_operator, false);

  const csv = buildMissionCsv(mission);
  const lines = csv.trim().split('\n');
  assert.equal(lines.length, mission.detections.length + 1);
  assert.ok(lines[0].includes('georef_method'));
  assert.ok(lines[0].includes('verification_status'));

  const geojson = JSON.parse(buildMissionGeoJson(mission)) as {
    type: string;
    features: Array<{ geometry: { type: string; coordinates: unknown } }>;
  };
  assert.equal(geojson.type, 'FeatureCollection');
  assert.ok(geojson.features.some((f) => f.geometry.type === 'Point'));
  const polyFeature = geojson.features.find((f) => f.geometry.type === 'Polygon');
  assert.ok(polyFeature, 'expected flood Polygon feature in GeoJSON');
});
