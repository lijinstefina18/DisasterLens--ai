import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractCameraTelemetry,
  getGeorefMethod,
  haversineMeters,
  parseDjiSrt,
  projectPixelToGround,
  projectPolygonToGeo,
} from '../server/georef.ts';
import type { CameraTelemetry } from '../src/types/disaster.ts';
import { DEMO_ASSETS } from '../server/demoData.ts';

const NADIR_TELEMETRY: CameraTelemetry = {
  lat: 25.612,
  lon: 85.1415,
  altitude_m: 100,
  yaw_deg: 0,
  pitch_deg: -90,
  roll_deg: 0,
  focal_length_mm: 24,
  sensor_width_mm: 36,
  sensor_height_mm: 24,
  image_width: 1200,
  image_height: 800,
  source: 'exif',
  is_estimated: false,
};

test('projectPixelToGround projects nadir center ray directly to camera GNSS coordinates', () => {
  const res = projectPixelToGround(0.5, 0.5, NADIR_TELEMETRY);
  assert.ok(Math.abs(res.east_m) < 0.01);
  assert.ok(Math.abs(res.north_m) < 0.01);
  assert.equal(res.lat, NADIR_TELEMETRY.lat);
  assert.equal(res.lon, NADIR_TELEMETRY.lon);
});

test('projectPixelToGround projects top-of-frame pixel northward at yaw=0 and eastward at yaw=90', () => {
  const northRes = projectPixelToGround(0.5, 0.25, NADIR_TELEMETRY);
  assert.ok(northRes.north_m > 20, `expected positive north_m, got ${northRes.north_m}`);
  assert.ok(Math.abs(northRes.east_m) < 0.01);
  assert.ok(northRes.lat > NADIR_TELEMETRY.lat);

  const eastRes = projectPixelToGround(0.5, 0.25, { ...NADIR_TELEMETRY, yaw_deg: 90 });
  assert.ok(eastRes.east_m > 20, `expected positive east_m, got ${eastRes.east_m}`);
  assert.ok(Math.abs(eastRes.north_m) < 0.01);
  assert.ok(eastRes.lon > NADIR_TELEMETRY.lon);
});

test('projectPixelToGround shifts forward distance accurately for oblique pitch', () => {
  const oblique = projectPixelToGround(0.5, 0.5, {
    ...NADIR_TELEMETRY,
    pitch_deg: -45,
    yaw_deg: 0,
  });
  // At 100m altitude and -45 deg pitch, optical center hits ~100m North
  assert.ok(oblique.north_m > 95 && oblique.north_m < 105, `got ${oblique.north_m}`);
});

test('projectPolygonToGeo preserves vertex count and [lon, lat] GeoJSON coordinate ordering', () => {
  const poly = projectPolygonToGeo(
    [
      [0.1, 0.2],
      [0.8, 0.2],
      [0.8, 0.8],
    ],
    NADIR_TELEMETRY
  );
  assert.equal(poly.length, 3);
  for (const [lon, lat] of poly) {
    assert.ok(lon > 80 && lon < 90);
    assert.ok(lat > 20 && lat < 30);
  }
});

test('haversineMeters provides sub-meter precision instead of 10m rounding buckets', () => {
  // ~1.11m difference along latitude (~0.00001 deg)
  const d = haversineMeters(25.612, 85.1415, 25.61201, 85.1415);
  assert.ok(d > 1.0 && d < 1.3, `expected ~1.11m, got ${d}`);

  const zero = haversineMeters(25.612, 85.1415, 25.612, 85.1415);
  assert.equal(zero, 0);
});

test('parseDjiSrt extracts DJI latitude, longitude, altitude, focal length, and gimbal angles', () => {
  const sampleSrt = `1
00:00:00,000 --> 00:00:01,000
<font size="28">[iso : 100] [focal_len : 28.0] [latitude: 26.84671] [longitude: 80.94616] [rel_alt: 92.4 abs_alt: 215.2] [gb_yaw: 45.0] [gb_pitch: -68.5] [gb_roll: 1.2]</font>
`;
  const parsed = parseDjiSrt(sampleSrt);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].lat, 26.84671);
  assert.equal(parsed[0].lon, 80.94616);
  assert.equal(parsed[0].altitude_m, 92.4);
  assert.equal(parsed[0].focal_length_mm, 28);
  assert.equal(parsed[0].yaw_deg, 45);
  assert.equal(parsed[0].pitch_deg, -68.5);
  assert.equal(parsed[0].roll_deg, 1.2);
});

test('extractCameraTelemetry marks manual coordinates as estimated when EXIF/SRT GNSS are absent', async () => {
  const tmpSrt = path.join(os.tmpdir(), `test_tel_${Date.now()}.srt`);
  fs.writeFileSync(
    tmpSrt,
    '1\n00:00:00,000 --> 00:00:01,000\n[latitude: 22.5726] [longitude: 88.3639] [rel_alt: 75]\n'
  );
  try {
    const withSrt = await extractCameraTelemetry(DEMO_ASSETS.beforePath, {}, tmpSrt);
    assert.equal(withSrt.source, 'srt');
    assert.equal(withSrt.is_estimated, false);
    assert.equal(withSrt.lat, 22.5726);
    assert.equal(getGeorefMethod(withSrt), 'srt_gnss_pinhole');

    const manualOnly = await extractCameraTelemetry(DEMO_ASSETS.beforePath, {
      lat: 28.6139,
      lon: 77.209,
    });
    assert.equal(manualOnly.source, 'manual');
    assert.equal(manualOnly.is_estimated, true);
    assert.equal(manualOnly.lat, 28.6139);
    assert.equal(getGeorefMethod(manualOnly), 'manual_location_estimated');
  } finally {
    if (fs.existsSync(tmpSrt)) fs.unlinkSync(tmpSrt);
  }
});
