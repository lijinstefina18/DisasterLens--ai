import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import type { DetectionRecord, MissionRecord, PriorityZone } from '../src/types/disaster.ts';
import {
  computeExplainableRisk,
  runAssessmentPipeline,
  runEvaluationBenchmark,
} from './agents.ts';
import {
  cleanupTempFiles,
  getQueryParam,
  parseMultipartUpload,
  readJsonBody,
  sendJson,
  sendJsonError,
} from './apiUtils.ts';
import {
  ensureMissionStored,
  getLatestEvaluationRun,
  getMissionById,
  listMissions,
  saveMission,
  updateDetection,
  updateMissionAlertApproval,
  updateMissionPriorityZones,
} from './db.ts';
import { fetchGlobalDisasterFeed } from './externalApis.ts';
import { runGeminiResponsePlanner } from './gemini.ts';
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
} from './schemas.ts';
import { getModelSizeMb } from './yolo.ts';

type ApiRequest = IncomingMessage & {
  query?: Record<string, unknown>;
  params?: Record<string, string>;
  body?: unknown;
};

export function handleHealth(_req: ApiRequest, res: ServerResponse): void {
  const geminiConfigured =
    Boolean(process.env.GEMINI_API_KEY?.trim()) &&
    process.env.GEMINI_API_KEY?.trim() !== 'MY_GEMINI_API_KEY';

  sendJson(res, 200, {
    status: 'ok',
    yolo_model_ready: getModelSizeMb() > 0,
    yolo_model_size_mb: getModelSizeMb(),
    gemini_configured: geminiConfigured,
    google_maps_configured: Boolean(process.env.GOOGLE_MAPS_API_KEY?.trim()),
    nasa_firms_configured: Boolean(process.env.NASA_FIRMS_API_KEY?.trim()),
  });
}

export function handleListMissions(_req: ApiRequest, res: ServerResponse): void {
  try {
    sendJson(res, 200, { missions: listMissions() });
  } catch (err) {
    sendJsonError(res, 500, err instanceof Error ? err.message : 'Failed to list missions');
  }
}

export function handleGetMission(req: ApiRequest, res: ServerResponse): void {
  const rawId = getQueryParam(req, 'id');
  const parsedId = MissionIdSchema.safeParse(rawId);
  if (!parsedId.success) {
    return sendJsonError(res, 400, parsedId.error.issues[0]?.message ?? 'Invalid mission ID');
  }
  const mission = getMissionById(parsedId.data);
  if (!mission) {
    return sendJsonError(res, 404, 'Mission not found');
  }
  return sendJson(res, 200, { mission });
}

export async function handleAssess(req: ApiRequest, res: ServerResponse): Promise<void> {
  let uploadedFiles: Awaited<ReturnType<typeof parseMultipartUpload>>['files'] | undefined;
  try {
    const { fields, files } = await parseMultipartUpload(req);
    uploadedFiles = files;

    const imageFile = files.image;
    const beforeFile = files.before_image;
    const videoFile = files.video;
    const srtFile = files.srt;

    if (!imageFile && !videoFile) {
      cleanupTempFiles(files);
      return sendJsonError(
        res,
        400,
        'Upload at least an image (JPG/PNG/WEBP/TIFF) or a drone video (MP4/MOV/WEBM).'
      );
    }

    const parsedFields = AssessFieldsSchema.safeParse(fields);
    if (!parsedFields.success) {
      cleanupTempFiles(files);
      const issue = parsedFields.error.issues[0];
      return sendJsonError(
        res,
        400,
        `Invalid assessment field (${issue?.path?.join('.') || 'fields'}): ${issue?.message ?? 'Invalid input'}`
      );
    }

    const valid = parsedFields.data;
    const missionId = `msn_${Date.now()}`;
    const missionName =
      valid.mission_name && valid.mission_name.length > 0
        ? valid.mission_name
        : `Assessment ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`;

    const mission = await runAssessmentPipeline({
      missionId,
      missionName,
      mode: valid.mode,
      isDemo: false,
      imagePath: imageFile ? imageFile.path : '',
      imageUrl: imageFile ? `/uploads/${path.basename(imageFile.path)}` : '',
      beforeImagePath: beforeFile?.path,
      beforeImageUrl: beforeFile ? `/uploads/${path.basename(beforeFile.path)}` : undefined,
      sarImagePath: valid.mode === 'sar' ? imageFile?.path : undefined,
      sarImageUrl:
        valid.mode === 'sar' && imageFile ? `/uploads/${path.basename(imageFile.path)}` : undefined,
      videoPath: videoFile?.path,
      videoUrl: videoFile ? `/uploads/${path.basename(videoFile.path)}` : undefined,
      srtPath: srtFile?.path,
      edgeMode: valid.edge_mode,
      telemetryOverrides: {
        lat: valid.lat,
        lon: valid.lon,
        altitude_m: valid.altitude_m,
        yaw_deg: valid.yaw_deg,
        pitch_deg: valid.pitch_deg,
        roll_deg: valid.roll_deg,
        focal_length_mm: valid.focal_length_mm,
      },
      availableResources: {
        teams: valid.teams,
        boats: valid.boats,
        ambulances: valid.ambulances,
      },
    });

    return sendJson(res, 200, { mission });
  } catch (err) {
    cleanupTempFiles(uploadedFiles);
    const msg = err instanceof Error ? err.message : 'Assessment failed';
    const status = msg.toLowerCase().includes('limit') ? 413 : 400;
    return sendJsonError(res, status, msg);
  }
}

export async function handlePatchDetection(req: ApiRequest, res: ServerResponse): Promise<void> {
  const missionIdParse = MissionIdSchema.safeParse(getQueryParam(req, 'id'));
  if (!missionIdParse.success) {
    return sendJsonError(res, 400, missionIdParse.error.issues[0]?.message ?? 'Invalid mission ID');
  }
  const detIdParse = DetectionIdSchema.safeParse(getQueryParam(req, 'detId'));
  if (!detIdParse.success) {
    return sendJsonError(res, 400, detIdParse.error.issues[0]?.message ?? 'Invalid detection ID');
  }

  const parsedBody = await readJsonBody(req, DetectionPatchSchema);
  if (!parsedBody.ok) {
    return sendJsonError(res, parsedBody.status, parsedBody.error);
  }

  const missionId = missionIdParse.data;
  const detId = detIdParse.data;
  const { mission_snapshot, ...patch } = parsedBody.data;

  ensureMissionStored(missionId, mission_snapshot as unknown as MissionRecord | undefined);
  const updated = updateDetection(missionId, detId, patch);
  if (!updated) {
    return sendJsonError(res, 404, 'Detection or mission not found');
  }

  const mission = getMissionById(missionId);
  if (mission) {
    mission.risk = computeExplainableRisk({
      detections: mission.detections,
      gemini: mission.gemini,
      facilities: mission.facilities,
      weather: mission.weather,
      telemetry: mission.telemetry,
    });
    saveMission(mission);
  }

  return sendJson(res, 200, { detection: updated, mission });
}

export async function handleReplanMission(req: ApiRequest, res: ServerResponse): Promise<void> {
  const missionIdParse = MissionIdSchema.safeParse(getQueryParam(req, 'id'));
  if (!missionIdParse.success) {
    return sendJsonError(res, 400, missionIdParse.error.issues[0]?.message ?? 'Invalid mission ID');
  }

  const parsedBody = await readJsonBody(req, ReplanSchema);
  if (!parsedBody.ok) {
    return sendJsonError(res, parsedBody.status, parsedBody.error);
  }

  const missionId = missionIdParse.data;
  const { teams, boats, ambulances, mission_snapshot } = parsedBody.data;
  const mission = ensureMissionStored(missionId, mission_snapshot as unknown as MissionRecord | undefined);
  if (!mission) {
    return sendJsonError(res, 404, 'Mission not found');
  }

  const aiPlan = await runGeminiResponsePlanner({
    detections: mission.detections,
    gemini: mission.gemini,
    risk: mission.risk,
    telemetry: mission.telemetry,
    availableResources: { teams, boats, ambulances },
  });

  if (aiPlan) {
    mission.priority_zones = aiPlan.priority_zones;
    mission.alert_draft = aiPlan.alert_draft;
  } else {
    let remTeams = teams;
    let remBoats = boats;
    let remAmbs = ambulances;
    const zoneCount = Math.max(1, mission.priority_zones.length);
    mission.priority_zones = mission.priority_zones.map((zItem) => {
      const t = Math.min(remTeams, Math.max(1, Math.ceil(teams / zoneCount)));
      const b = Math.min(remBoats, Math.ceil(boats / zoneCount));
      const a = Math.min(remAmbs, Math.ceil(ambulances / zoneCount));
      remTeams -= t;
      remBoats -= b;
      remAmbs -= a;
      return {
        ...zItem,
        recommended_teams: t,
        recommended_boats: b,
        recommended_ambulances: a,
        status: 'ai-suggested',
      };
    });
  }

  saveMission(mission);
  return sendJson(res, 200, { mission });
}

export async function handlePatchPriorityZones(req: ApiRequest, res: ServerResponse): Promise<void> {
  const missionIdParse = MissionIdSchema.safeParse(getQueryParam(req, 'id'));
  if (!missionIdParse.success) {
    return sendJsonError(res, 400, missionIdParse.error.issues[0]?.message ?? 'Invalid mission ID');
  }

  const parsedBody = await readJsonBody(req, PriorityZonesPatchSchema);
  if (!parsedBody.ok) {
    return sendJsonError(res, parsedBody.status, parsedBody.error);
  }

  const missionId = missionIdParse.data;
  ensureMissionStored(missionId, parsedBody.data.mission_snapshot as unknown as MissionRecord | undefined);
  const mission = updateMissionPriorityZones(missionId, parsedBody.data.zones as PriorityZone[]);
  if (!mission) {
    return sendJsonError(res, 404, 'Mission not found');
  }
  return sendJson(res, 200, { mission });
}

export async function handlePatchAlertApproval(req: ApiRequest, res: ServerResponse): Promise<void> {
  const missionIdParse = MissionIdSchema.safeParse(getQueryParam(req, 'id'));
  if (!missionIdParse.success) {
    return sendJsonError(res, 400, missionIdParse.error.issues[0]?.message ?? 'Invalid mission ID');
  }

  const parsedBody = await readJsonBody(req, AlertApprovalSchema);
  if (!parsedBody.ok) {
    return sendJsonError(res, parsedBody.status, parsedBody.error);
  }

  const missionId = missionIdParse.data;
  ensureMissionStored(missionId, parsedBody.data.mission_snapshot as unknown as MissionRecord | undefined);
  const mission = updateMissionAlertApproval(
    missionId,
    parsedBody.data.approved,
    parsedBody.data.english,
    parsedBody.data.hindi
  );
  if (!mission) {
    return sendJsonError(res, 404, 'Mission not found');
  }
  return sendJson(res, 200, { mission });
}

export function handleExportMission(req: ApiRequest, res: ServerResponse): void {
  const missionIdParse = MissionIdSchema.safeParse(getQueryParam(req, 'id'));
  if (!missionIdParse.success) {
    return sendJsonError(res, 400, missionIdParse.error.issues[0]?.message ?? 'Invalid mission ID');
  }

  const fmtParse = ExportFormatSchema.safeParse(getQueryParam(req, 'format').toLowerCase());
  if (!fmtParse.success) {
    return sendJsonError(res, 400, 'Unsupported export format. Use csv, geojson, or json.');
  }

  const mission = getMissionById(missionIdParse.data);
  if (!mission) {
    return sendJsonError(res, 404, 'Mission not found');
  }

  const fmt = fmtParse.data;
  const safeId = mission.id.replace(/[^a-zA-Z0-9_-]/g, '');

  if (fmt === 'csv') {
    const headers = [
      'id',
      'track_id',
      'object_class',
      'bbox',
      'lat',
      'lon',
      'timestamp',
      'confidence',
      'source_frame',
      'georef_method',
      'is_estimated',
      'damage_scale',
      'verification_status',
    ];
    const csvEscape = (val: unknown) => `"${String(val ?? '').replace(/"/g, '""')}"`;
    const rows = mission.detections.map((d: DetectionRecord) =>
      [
        d.id,
        d.track_id ?? '',
        d.object_class,
        `[${d.bbox_norm.join(',')}]`,
        d.lat,
        d.lon,
        d.timestamp,
        d.confidence,
        d.source_frame,
        d.georef_method,
        d.is_estimated,
        d.damage_scale,
        d.verification_status,
      ]
        .map(csvEscape)
        .join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${safeId}.csv"`);
    res.end(csv);
    return;
  }

  if (fmt === 'geojson') {
    const features: Array<Record<string, unknown>> = mission.detections.map((d) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [d.lon, d.lat] },
      properties: {
        id: d.id,
        track_id: d.track_id,
        object_class: d.object_class,
        bbox: d.bbox_norm,
        lat: d.lat,
        lon: d.lon,
        timestamp: d.timestamp,
        confidence: d.confidence,
        source_frame: d.source_frame,
        georef_method: d.georef_method,
        is_estimated: d.is_estimated,
        verification_status: d.verification_status,
        damage_scale: d.damage_scale,
      },
    }));

    if (mission.gemini.flood_polygon_geo.length >= 3) {
      const ring = [...mission.gemini.flood_polygon_geo, mission.gemini.flood_polygon_geo[0]];
      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [ring] },
        properties: {
          feature_type: 'flood_extent',
          source: mission.gemini.source_type,
          model: mission.gemini.model_used,
        },
      });
    }

    for (const pz of mission.priority_zones) {
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [pz.lon, pz.lat] },
        properties: {
          feature_type: 'priority_zone',
          rank: pz.rank,
          name: pz.name,
          status: pz.status,
          confidence: pz.confidence,
        },
      });
    }

    const geojson = {
      type: 'FeatureCollection',
      metadata: {
        mission_id: mission.id,
        mission_name: mission.name,
        is_demo: mission.is_demo,
        exported_at: new Date().toISOString(),
      },
      features,
    };
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/geo+json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${safeId}.geojson"`);
    res.end(JSON.stringify(geojson, null, 2));
    return;
  }

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="disasterlens_${safeId}.json"`);
  res.end(JSON.stringify(mission, null, 2));
}

export async function handleGetEvaluation(_req: ApiRequest, res: ServerResponse): Promise<void> {
  try {
    const existing = getLatestEvaluationRun();
    if (existing) {
      return sendJson(res, 200, { evaluation: existing });
    }
    const fresh = await runEvaluationBenchmark();
    return sendJson(res, 200, { evaluation: fresh });
  } catch (err) {
    return sendJsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Evaluation failed'
    );
  }
}

export async function handleRunEvaluation(_req: ApiRequest, res: ServerResponse): Promise<void> {
  try {
    const metrics = await runEvaluationBenchmark();
    return sendJson(res, 200, { evaluation: metrics });
  } catch (err) {
    return sendJsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Evaluation run failed'
    );
  }
}

export async function handleGlobalEvents(req: ApiRequest, res: ServerResponse): Promise<void> {
  try {
    const timeframeRaw = getQueryParam(req, 'timeframe') || '7d';
    const categoryRaw = getQueryParam(req, 'category') || 'all';
    const parsed = GlobalEventsQuerySchema.safeParse({
      timeframe: timeframeRaw,
      category: categoryRaw,
    });
    if (!parsed.success) {
      return sendJsonError(
        res,
        400,
        `Invalid query parameter: ${parsed.error.issues[0]?.message ?? 'Invalid timeframe or category'}`
      );
    }
    const result = await fetchGlobalDisasterFeed(parsed.data);
    return sendJson(res, 200, result);
  } catch (err) {
    return sendJsonError(
      res,
      500,
      err instanceof Error ? err.message : 'Failed to fetch global disaster feed'
    );
  }
}
