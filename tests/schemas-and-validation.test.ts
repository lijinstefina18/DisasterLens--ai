import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'path';
import {
  AlertApprovalSchema,
  AssessFieldsSchema,
  DetectionIdSchema,
  DetectionPatchSchema,
  ExportFormatSchema,
  GlobalEventsQuerySchema,
  MissionIdSchema,
  PriorityZonesPatchSchema,
  ReplanSchema,
} from '../server/schemas.ts';
import { UPLOAD_DIR, assertSafePath, verifyMagicBytesBuffer } from '../server/runtimePaths.ts';

test('Zod path parameter schemas reject traversal and malformed IDs', () => {
  assert.equal(MissionIdSchema.safeParse('msn_170000_ab1').success, true);
  assert.equal(MissionIdSchema.safeParse('../etc/passwd').success, false);
  assert.equal(MissionIdSchema.safeParse('msn/with/slash').success, false);
  assert.equal(DetectionIdSchema.safeParse('').success, false);
  assert.equal(ExportFormatSchema.safeParse('geojson').success, true);
  assert.equal(ExportFormatSchema.safeParse('xml').success, false);
});

test('AssessFieldsSchema validates numeric bounds and coerces string form fields', () => {
  const valid = AssessFieldsSchema.safeParse({
    mode: 'before_after',
    mission_name: 'Patna East',
    edge_mode: 'true',
    lat: '25.612',
    lon: '85.1415',
    altitude_m: '90',
    pitch_deg: '-70',
    teams: '5',
    boats: '3',
    ambulances: '2',
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.edge_mode, true);
    assert.equal(valid.data.lat, 25.612);
    assert.equal(valid.data.teams, 5);
  }

  const badLat = AssessFieldsSchema.safeParse({ lat: '125' });
  assert.equal(badLat.success, false);

  const badAlt = AssessFieldsSchema.safeParse({ altitude_m: '0.5' });
  assert.equal(badAlt.success, false);
});

test('DetectionPatchSchema, ReplanSchema, PriorityZonesPatchSchema, AlertApprovalSchema validate payloads', () => {
  assert.equal(
    DetectionPatchSchema.safeParse({
      verification_status: 'human-verified',
      damage_scale: 'major',
      lat: 25.61,
      lon: 85.14,
    }).success,
    true
  );
  assert.equal(DetectionPatchSchema.safeParse({ lat: -95 }).success, false);
  assert.equal(DetectionPatchSchema.safeParse({ object_class: '' }).success, false);

  assert.equal(ReplanSchema.safeParse({ teams: 4, boats: 2, ambulances: 1 }).success, true);
  assert.equal(ReplanSchema.safeParse({ teams: -1, boats: 2, ambulances: 1 }).success, false);

  assert.equal(
    AlertApprovalSchema.safeParse({ approved: true, english: 'Verified responder dispatch ready.' }).success,
    true
  );
  assert.equal(AlertApprovalSchema.safeParse({ approved: true, english: 'ok' }).success, false);

  assert.equal(
    PriorityZonesPatchSchema.safeParse({
      zones: [
        {
          id: 'pz_1',
          rank: 1,
          name: 'Sector Alpha',
          reason: 'Stranded civilians',
          evidence: ['YOLO person'],
          lat: 25.6,
          lon: 85.1,
          confidence: 0.9,
          uncertainty: 'Smoke',
          recommended_teams: 2,
          recommended_boats: 1,
          recommended_ambulances: 1,
          status: 'approved',
        },
      ],
    }).success,
    true
  );

  assert.equal(GlobalEventsQuerySchema.safeParse({ timeframe: '7d', category: 'flood' }).success, true);
  assert.equal(GlobalEventsQuerySchema.safeParse({ timeframe: 'decade', category: 'all' }).success, false);
});

test('verifyMagicBytesBuffer detects real media signatures and blocks spoofed files', () => {
  assert.equal(verifyMagicBytesBuffer(Buffer.from([0xff, 0xd8, 0xff, 0xe0]), 'image'), true);
  assert.equal(verifyMagicBytesBuffer(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image'), true);
  assert.equal(verifyMagicBytesBuffer(Buffer.from('RIFF1234WEBP'), 'image'), true);
  assert.equal(verifyMagicBytesBuffer(Buffer.from('<html>not an image</html>'), 'image'), false);
  assert.equal(verifyMagicBytesBuffer(Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'image'), false);

  const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);
  assert.equal(verifyMagicBytesBuffer(mp4, 'video'), true);
  assert.equal(verifyMagicBytesBuffer(Buffer.from('MZ executable'), 'video'), false);

  assert.equal(verifyMagicBytesBuffer(Buffer.from('1\n00:00:00 --> 00:00:01\n[latitude: 25.6]'), 'srt'), true);
  assert.equal(verifyMagicBytesBuffer(Buffer.from([0x31, 0x00, 0x00, 0x02]), 'srt'), false);
});

test('assertSafePath enforces directory boundaries against path traversal', () => {
  const safeFile = assertSafePath(path.join(UPLOAD_DIR, 'sample.jpg'), UPLOAD_DIR);
  assert.ok(safeFile.startsWith(UPLOAD_DIR));
  assert.throws(() => assertSafePath(path.join(UPLOAD_DIR, '..', 'secret.txt'), UPLOAD_DIR));
});
