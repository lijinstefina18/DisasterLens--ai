import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PassThrough } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  handleAssess,
  handleExportMission,
  handleGetMission,
  handleGlobalEvents,
  handleHealth,
  handlePatchAlertApproval,
  handlePatchDetection,
  handlePatchPriorityZones,
  handleReplanMission,
} from '../server/handlers.ts';
import { DEMO_ASSETS } from '../server/demoData.ts';
import { buildClientDemoMission } from '../src/utils/demoMissionClient.ts';

function createMockRes() {
  const headers: Record<string, string> = {};
  let bodyText = '';
  const res = {
    statusCode: 200,
    setHeader(k: string, v: string) {
      headers[k.toLowerCase()] = String(v);
    },
    getHeader(k: string) {
      return headers[k.toLowerCase()];
    },
    end(chunk?: string | Buffer) {
      if (chunk !== undefined) {
        bodyText += Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk);
      }
    },
  };
  return {
    res: res as unknown as ServerResponse,
    getStatus: () => res.statusCode,
    getHeaders: () => headers,
    getBody: () => bodyText,
    getJson: <T = Record<string, unknown>>() => JSON.parse(bodyText) as T,
  };
}

function createJsonReq(
  method: string,
  bodyObj: unknown,
  params: Record<string, string> = {},
  query: Record<string, string> = {}
) {
  const req = new PassThrough() as unknown as IncomingMessage & {
    params?: Record<string, string>;
    query?: Record<string, unknown>;
    body?: unknown;
  };
  req.method = method;
  req.headers = { 'content-type': 'application/json' };
  req.params = params;
  req.query = query;
  req.body = bodyObj;
  return req;
}

function createMultipartReq(parts: Array<{ name: string; value?: string; filename?: string; contentType?: string; buffer?: Buffer }>) {
  const boundary = '----DisasterLensTestBoundary12345';
  const chunks: Buffer[] = [];
  for (const p of parts) {
    if (p.buffer !== undefined) {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename ?? 'file.bin'}"\r\nContent-Type: ${p.contentType ?? 'application/octet-stream'}\r\n\r\n`
        ),
        p.buffer,
        Buffer.from('\r\n')
      );
    } else {
      chunks.push(
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="${p.name}"\r\n\r\n${p.value ?? ''}\r\n`
        )
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  const payload = Buffer.concat(chunks);

  const stream = new PassThrough() as unknown as IncomingMessage;
  stream.method = 'POST';
  stream.headers = {
    'content-type': `multipart/form-data; boundary=${boundary}`,
    'content-length': String(payload.length),
  };
  process.nextTick(() => {
    (stream as unknown as PassThrough).end(payload);
  });
  return stream;
}

test('handleHealth returns structured JSON without ever exposing GEMINI_API_KEY', () => {
  const mock = createMockRes();
  handleHealth(createJsonReq('GET', undefined), mock.res);
  assert.equal(mock.getStatus(), 200);
  assert.ok(mock.getHeaders()['content-type']?.includes('application/json'));
  const json = mock.getJson<Record<string, unknown>>();
  assert.equal(json.status, 'ok');
  assert.equal(typeof json.gemini_configured, 'boolean');
  assert.ok(!JSON.stringify(json).includes('AIza'));
  assert.equal('gemini_api_key' in json, false);
});

test('handleGetMission returns JSON 400 for invalid IDs and JSON 404 for unknown missions', () => {
  const bad = createMockRes();
  handleGetMission(createJsonReq('GET', undefined, { id: '../bad' }), bad.res);
  assert.equal(bad.getStatus(), 400);
  assert.ok(bad.getHeaders()['content-type']?.includes('application/json'));
  assert.ok(bad.getJson<{ error: string }>().error);

  const missing = createMockRes();
  handleGetMission(createJsonReq('GET', undefined, { id: 'nonexistent_999' }), missing.res);
  assert.equal(missing.getStatus(), 404);
  assert.ok(missing.getHeaders()['content-type']?.includes('application/json'));
  assert.equal(missing.getJson<{ error: string }>().error, 'Mission not found');
});

test('handleAssess rejects non-multipart, empty uploads, and forged JPEG signatures with JSON 400', async () => {
  const nonMulti = createMockRes();
  await handleAssess(createJsonReq('POST', {}), nonMulti.res);
  assert.equal(nonMulti.getStatus(), 400);
  assert.ok(nonMulti.getHeaders()['content-type']?.includes('application/json'));
  assert.ok(nonMulti.getJson<{ error: string }>().error.includes('multipart/form-data'));

  const emptyMulti = createMockRes();
  await handleAssess(createMultipartReq([{ name: 'mode', value: 'image' }]), emptyMulti.res);
  assert.equal(emptyMulti.getStatus(), 400);
  assert.ok(emptyMulti.getJson<{ error: string }>().error.includes('Upload at least'));

  const spoofed = createMockRes();
  await handleAssess(
    createMultipartReq([
      { name: 'mode', value: 'image' },
      {
        name: 'image',
        filename: 'spoof.jpg',
        contentType: 'image/jpeg',
        buffer: Buffer.from('<html>not really a jpeg</html>'),
      },
    ]),
    spoofed.res
  );
  assert.equal(spoofed.getStatus(), 400);
  assert.ok(spoofed.getJson<{ error: string }>().error.includes('Invalid image file signature'));
});

test('handleAssess processes a valid uploaded JPEG through YOLO + agents and supports patch, zone approval, alert approval, replan, and export', async () => {
  const imgBuf = fs.readFileSync(DEMO_ASSETS.droneFramePath);
  const assessMock = createMockRes();
  await handleAssess(
    createMultipartReq([
      { name: 'mode', value: 'image' },
      { name: 'mission_name', value: 'Integration Test Mission' },
      { name: 'lat', value: '25.612' },
      { name: 'lon', value: '85.1415' },
      { name: 'image', filename: 'test_uav.jpg', contentType: 'image/jpeg', buffer: imgBuf },
    ]),
    assessMock.res
  );

  assert.equal(assessMock.getStatus(), 200, assessMock.getBody());
  const assessData = assessMock.getJson<{ mission: Awaited<ReturnType<typeof buildClientDemoMission>> }>();
  const mission = assessData.mission;
  assert.ok(mission.id.startsWith('msn_'));
  assert.ok(mission.detections.length >= 1);

  // Patch first detection via stateless mission_snapshot + DB lookup
  const firstDet = mission.detections[0];
  const patchMock = createMockRes();
  await handlePatchDetection(
    createJsonReq(
      'PATCH',
      {
        verification_status: 'human-verified',
        damage_scale: 'major',
        mission_snapshot: mission,
      },
      { id: mission.id, detId: firstDet.id }
    ),
    patchMock.res
  );
  assert.equal(patchMock.getStatus(), 200);
  assert.equal(
    patchMock.getJson<{ detection: { verification_status: string } }>().detection.verification_status,
    'human-verified'
  );

  // Approve priority zones
  const zoneMock = createMockRes();
  const updatedZones = mission.priority_zones.map((z) => ({ ...z, status: 'approved' as const }));
  await handlePatchPriorityZones(
    createJsonReq('PATCH', { zones: updatedZones }, { id: mission.id }),
    zoneMock.res
  );
  assert.equal(zoneMock.getStatus(), 200);
  assert.equal(zoneMock.getJson<{ mission: typeof mission }>().mission.priority_zones[0].status, 'approved');

  // Replan resources
  const replanMock = createMockRes();
  await handleReplanMission(
    createJsonReq('POST', { teams: 6, boats: 3, ambulances: 2 }, { id: mission.id }),
    replanMock.res
  );
  assert.equal(replanMock.getStatus(), 200);

  // Approve alert draft
  const alertMock = createMockRes();
  await handlePatchAlertApproval(
    createJsonReq(
      'PATCH',
      { approved: true, english: 'Confirmed emergency dispatch test message.' },
      { id: mission.id }
    ),
    alertMock.res
  );
  assert.equal(alertMock.getStatus(), 200);
  assert.equal(
    alertMock.getJson<{ mission: typeof mission }>().mission.alert_draft.approved_by_operator,
    true
  );

  // Export CSV + GeoJSON + invalid format JSON 400
  const csvMock = createMockRes();
  handleExportMission(createJsonReq('GET', undefined, { id: mission.id, format: 'csv' }), csvMock.res);
  assert.equal(csvMock.getStatus(), 200);
  assert.ok(csvMock.getHeaders()['content-type']?.includes('text/csv'));

  const badFmt = createMockRes();
  handleExportMission(createJsonReq('GET', undefined, { id: mission.id, format: 'yaml' }), badFmt.res);
  assert.equal(badFmt.getStatus(), 400);
  assert.ok(badFmt.getHeaders()['content-type']?.includes('application/json'));
});

test('handleGlobalEvents validates timeframe and category query params with JSON error on bad input', async () => {
  const bad = createMockRes();
  await handleGlobalEvents(
    createJsonReq('GET', undefined, {}, { timeframe: 'invalid', category: 'all' }),
    bad.res
  );
  assert.equal(bad.getStatus(), 400);
  assert.ok(bad.getHeaders()['content-type']?.includes('application/json'));
});
