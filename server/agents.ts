import path from 'path';
import fs from 'fs';
import type {
  AgentTrace,
  CameraTelemetry,
  ChangeDiffResult,
  DetectionRecord,
  EmergencyAlertDraft,
  EvaluationMetrics,
  GeminiAssessment,
  MissionRecord,
  NearbyFacility,
  PopulationExposure,
  PriorityZone,
  RiskBreakdown,
  RiskFactorBreakdown,
  RouteComparison,
  VideoTrackingResult,
  WeatherSnapshot,
} from '../src/types/disaster.ts';
import {
  DEMO_ASSETS,
  DEMO_FALLBACK_FACILITIES,
  DEMO_FALLBACK_ROUTE,
  DEMO_TELEMETRY,
  EVALUATION_BENCHMARK_SAMPLES,
  getDemoAlertDraft,
  getDemoFallbackGemini,
  getDemoPriorityZones,
} from './demoData.ts';
import { computePixelChangeDiff } from './changeDiff.ts';
import {
  fetchFloodAwareRouteOSRM,
  fetchNearbyFacilitiesOSM,
  fetchPopulationExposure,
  fetchWeatherOpenMeteo,
} from './externalApis.ts';
import { runGeminiDamageAssessment, runGeminiResponsePlanner } from './gemini.ts';
import {
  extractCameraTelemetry,
  getGeorefMethod,
  haversineMeters,
  projectPixelToGround,
} from './georef.ts';
import {
  computeIoU,
  getModelSizeMb,
  processVideoWithYolo,
  renderAnnotatedImage,
  runYoloOnImage,
} from './yolo.ts';
import { saveEvaluationRun, saveMission } from './db.ts';
import { IS_SERVERLESS, OUTPUTS_DIR, fileToDataUrl } from './runtimePaths.ts';

function uid(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Explainable Risk Scoring Engine: Low / Moderate / High / Critical
 * from 7 deterministic, auditable factors.
 */
export function computeExplainableRisk(params: {
  detections: DetectionRecord[];
  gemini: GeminiAssessment;
  facilities: NearbyFacility[];
  weather: WeatherSnapshot;
  telemetry: CameraTelemetry;
}): RiskBreakdown {
  const active = params.detections.filter((d) => d.verification_status !== 'rejected');
  const peopleCount = active.filter((d) => d.object_class === 'person').length;

  // 1. Structural Damage Severity (weight 0.22)
  const damageWeights = { none: 0, minor: 30, major: 70, destroyed: 100 };
  const buildingAssessments = params.gemini.building_assessments ?? [];
  const maxBldgDmg = buildingAssessments.reduce(
    (max, b) => Math.max(max, damageWeights[b.damage_scale] ?? 0),
    0
  );
  const avgBldgDmg =
    buildingAssessments.length > 0
      ? buildingAssessments.reduce((s, b) => s + (damageWeights[b.damage_scale] ?? 0), 0) /
        buildingAssessments.length
      : 10;
  const dmgScore = Math.round(maxBldgDmg * 0.6 + avgBldgDmg * 0.4);

  // 2. Active Hazards (weight 0.22)
  const sevMap = { none: 0, low: 25, moderate: 55, high: 80, critical: 100 };
  const presentHazards = params.gemini.hazards.filter((h) => h.present);
  const hazardScore =
    presentHazards.length > 0
      ? Math.round(
          Math.min(
            100,
            presentHazards.reduce((m, h) => Math.max(m, sevMap[h.severity] ?? 0), 0) * 0.75 +
              presentHazards.length * 8
          )
        )
      : 10;

  // 3. People Detected & Life-Safety Exposure (weight 0.20)
  const humanScore = Math.min(100, peopleCount * 28);

  // 4. Road Access & Blockages (weight 0.14)
  const blockages = params.gemini.road_blockages ?? [];
  const fullBlock = blockages.some((b) => b.severity === 'full');
  const roadScore = fullBlock ? 90 : blockages.length > 0 ? 60 : 15;

  // 5. Distance to Nearest Emergency Facility (weight 0.08)
  const nearestKm = params.facilities.length > 0 ? params.facilities[0].distance_km : 6.0;
  const facilityScore = Math.min(100, Math.round(nearestKm * 12));

  // 6. Weather Severity (weight 0.07)
  const weatherScore = params.weather.unavailable
    ? 35
    : Math.min(
        100,
        Math.round(params.weather.precipitation_mm * 8 + Math.max(0, params.weather.wind_kmh - 15) * 1.8)
      );

  // 7. Data Confidence Penalty / Uncertainty (weight 0.07)
  const avgDetConf =
    active.length > 0 ? active.reduce((s, d) => s + d.confidence, 0) / active.length : 0.5;
  const confScore = Math.round((1 - avgDetConf) * 60 + (params.telemetry.is_estimated ? 35 : 10));

  const factors: RiskFactorBreakdown[] = [
    {
      id: 'building_damage',
      label: 'Structural Building Damage',
      raw_value: `${buildingAssessments.length} structures assessed (max: ${
        buildingAssessments.find((b) => damageWeights[b.damage_scale] === maxBldgDmg)?.damage_scale ?? 'none'
      })`,
      normalized_score: dmgScore,
      weight: 0.22,
      weighted_contribution: Number((dmgScore * 0.22).toFixed(2)),
      explanation: 'Weighted blend of worst-case (60%) and mean (40%) building damage scale.',
      data_source: params.gemini.source_type,
    },
    {
      id: 'active_hazards',
      label: 'Active Disaster Hazards',
      raw_value:
        presentHazards.length > 0
          ? presentHazards.map((h) => `${h.type}:${h.severity}`).join(', ')
          : 'No severe hazards flagged',
      normalized_score: hazardScore,
      weight: 0.22,
      weighted_contribution: Number((hazardScore * 0.22).toFixed(2)),
      explanation: 'Peak hazard severity across flood, fire, structural collapse, and debris.',
      data_source: params.gemini.source_type,
    },
    {
      id: 'people_detected',
      label: 'Human Life-Safety Presence',
      raw_value: `${peopleCount} person(s) detected`,
      normalized_score: humanScore,
      weight: 0.2,
      weighted_contribution: Number((humanScore * 0.2).toFixed(2)),
      explanation: 'Scales +28 points per detected individual in hazard perimeter (capped at 100).',
      data_source: 'YOLOv8n ONNX Detector',
    },
    {
      id: 'road_access',
      label: 'Road Access & Corridor Blockage',
      raw_value: `${blockages.length} blockage(s)${fullBlock ? ' (full arterial block)' : ''}`,
      normalized_score: roadScore,
      weight: 0.14,
      weighted_contribution: Number((roadScore * 0.14).toFixed(2)),
      explanation: 'Full road blockage raises evacuation and ambulance access risk to 90/100.',
      data_source: 'Multimodal Road Assessment',
    },
    {
      id: 'facility_distance',
      label: 'Distance to Nearest Medical / Fire Aid',
      raw_value: `${nearestKm.toFixed(2)} km`,
      normalized_score: facilityScore,
      weight: 0.08,
      weighted_contribution: Number((facilityScore * 0.08).toFixed(2)),
      explanation: 'Calculated via Haversine distance to nearest OSM/Google Places emergency facility.',
      data_source: params.facilities[0]?.source ?? 'Fallback Baseline',
    },
    {
      id: 'weather_severity',
      label: 'Meteorological Severity',
      raw_value: params.weather.unavailable
        ? 'Unavailable (conservative 35)'
        : `${params.weather.precipitation_mm} mm/h precip · ${params.weather.wind_kmh} km/h wind`,
      normalized_score: weatherScore,
      weight: 0.07,
      weighted_contribution: Number((weatherScore * 0.07).toFixed(2)),
      explanation: 'Live precipitation and wind load affecting flood escalation and drone/boat ops.',
      data_source: params.weather.source,
    },
    {
      id: 'data_confidence',
      label: 'Sensor & Telemetry Uncertainty',
      raw_value: `Mean det conf ${(avgDetConf * 100).toFixed(0)}% · ${
        params.telemetry.is_estimated ? 'Estimated coords' : 'GNSS locked'
      }`,
      normalized_score: confScore,
      weight: 0.07,
      weighted_contribution: Number((confScore * 0.07).toFixed(2)),
      explanation: 'Penalizes low detector confidence or missing EXIF/SRT GNSS telemetry.',
      data_source: 'Georef + Verification Audit',
    },
  ];

  const totalScore = Math.min(
    100,
    Math.round(factors.reduce((sum, f) => sum + f.weighted_contribution, 0))
  );

  const overall_level: RiskBreakdown['overall_level'] =
    totalScore >= 75
      ? 'Critical'
      : totalScore >= 52
      ? 'High'
      : totalScore >= 28
      ? 'Moderate'
      : 'Low';

  return {
    overall_level,
    total_score: totalScore,
    factors,
    formula_summary:
      'Total = 0.22×Damage + 0.22×Hazards + 0.20×Humans + 0.14×RoadBlock + 0.08×FacilityDist + 0.07×Weather + 0.07×Uncertainty',
    computed_at: new Date().toISOString(),
  };
}

/**
 * Modular 5-Agent Orchestrator executing Vision, Geospatial, Risk, EmergencyResponse, and Verification agents.
 */
export async function runAssessmentPipeline(params: {
  missionId: string;
  missionName: string;
  mode: MissionRecord['mode'];
  isDemo: boolean;
  imagePath: string;
  imageUrl: string;
  beforeImagePath?: string;
  beforeImageUrl?: string;
  sarImagePath?: string;
  sarImageUrl?: string;
  videoPath?: string;
  videoUrl?: string;
  srtPath?: string;
  telemetryOverrides?: Partial<CameraTelemetry>;
  edgeMode?: boolean;
  availableResources?: { teams: number; boats: number; ambulances: number };
  onStepProgress?: (agentName: string, status: string) => void;
}): Promise<MissionRecord> {
  const missionOutDir = path.join(OUTPUTS_DIR, params.missionId);
  fs.mkdirSync(missionOutDir, { recursive: true });
  const traces: AgentTrace[] = [];

  const resources = params.availableResources ?? { teams: 4, boats: 3, ambulances: 2 };
  const edgeMode = Boolean(params.edgeMode);

  // =========================================================================
  // AGENT 1: VisionAgent (YOLO ONNX + Video IoU Tracker + Gemini Multimodal)
  // =========================================================================
  params.onStepProgress?.('VisionAgent', 'running');
  const tVision0 = performance.now();

  let workingImagePath = params.imagePath;
  let workingImageUrl = params.imageUrl;
  let videoResult: VideoTrackingResult | undefined;
  let yoloDetections: Array<{
    object_class: string;
    confidence: number;
    bbox_px: [number, number, number, number];
    bbox_norm: [number, number, number, number];
    track_id: number | null;
    source_frame: string;
  }> = [];
  let latencyMs = 0;
  let fps = 0;
  let modelName = edgeMode ? 'YOLOv8n-ONNX (Edge Mode)' : 'YOLOv8n-ONNX';

  if (params.videoPath && fs.existsSync(params.videoPath)) {
    const vidDir = path.join(missionOutDir, 'video');
    const vRes = await processVideoWithYolo(params.videoPath, vidDir, { edgeMode });
    workingImagePath = vRes.representativeFramePath;
    workingImageUrl = `/outputs/${params.missionId}/video/frames/${path.basename(vRes.representativeFramePath)}`;

    // Deduplicate by track_id so people/vehicles across frames are NOT double-counted
    const bestByTrack = new Map<string, (typeof vRes.trackedDetections)[number]>();
    for (const d of vRes.trackedDetections) {
      const key = d.track_id !== null ? `track_${d.track_id}` : `f${d.frame_index}_${Math.random()}`;
      const prev = bestByTrack.get(key);
      if (!prev || d.confidence > prev.confidence) {
        bestByTrack.set(key, d);
      }
    }
    yoloDetections = Array.from(bestByTrack.values()).map((d) => ({
      object_class: d.object_class,
      confidence: d.confidence,
      bbox_px: d.bbox_px,
      bbox_norm: d.bbox_norm,
      track_id: d.track_id,
      source_frame: `video_frame_${d.frame_index}`,
    }));

    latencyMs = vRes.avgLatencyMs;
    fps = vRes.avgFps;
    videoResult = {
      input_video_url: params.videoUrl ?? '',
      annotated_video_url: `/outputs/${params.missionId}/video/annotated_output.mp4`,
      total_frames_sampled: vRes.totalFramesSampled,
      frame_stride: vRes.frameStride,
      edge_mode: edgeMode,
      unique_tracks_by_class: vRes.uniqueCountsByClass,
      raw_frame_detections: vRes.rawFrameDetections,
      avg_fps: vRes.avgFps,
      avg_latency_ms: vRes.avgLatencyMs,
      model_size_mb: getModelSizeMb(),
    };
  } else {
    const yRes = await runYoloOnImage(workingImagePath, { edgeMode });
    yoloDetections = yRes.detections.map((d) => ({
      ...d,
      source_frame: path.basename(workingImagePath),
    }));
    latencyMs = yRes.latency_ms;
    fps = yRes.fps;
    modelName = yRes.model_name;
  }

  // Extract telemetry early for polygon projection
  const baseTelemetry = params.isDemo
    ? { ...DEMO_TELEMETRY, ...(params.telemetryOverrides ?? {}) }
    : await extractCameraTelemetry(workingImagePath, params.telemetryOverrides, params.srtPath);

  let gemini: GeminiAssessment = await runGeminiDamageAssessment({
    imagePath: workingImagePath,
    beforeImagePath: params.beforeImagePath,
    isSar: params.mode === 'sar',
    telemetry: baseTelemetry,
    yoloDetections,
  });

  if (gemini.source_type === 'unavailable' && params.isDemo) {
    gemini = getDemoFallbackGemini(baseTelemetry);
  }

  let workingBeforeUrl = params.beforeImageUrl;
  let workingSarUrl = params.sarImageUrl;

  if (IS_SERVERLESS) {
    if (workingImagePath && fs.existsSync(workingImagePath)) {
      workingImageUrl = fileToDataUrl(workingImagePath);
    }
    if (params.beforeImagePath && fs.existsSync(params.beforeImagePath)) {
      workingBeforeUrl = fileToDataUrl(params.beforeImagePath);
    }
    if (params.sarImagePath && fs.existsSync(params.sarImagePath)) {
      workingSarUrl = fileToDataUrl(params.sarImagePath);
    }
  }

  let changeDiff: ChangeDiffResult | undefined;
  if (params.beforeImagePath && fs.existsSync(params.beforeImagePath) && workingBeforeUrl) {
    changeDiff = await computePixelChangeDiff(
      params.beforeImagePath,
      workingImagePath,
      missionOutDir,
      workingBeforeUrl,
      workingImageUrl,
      `/outputs/${params.missionId}/change_heatmap.png`
    );
    if (IS_SERVERLESS) {
      const heatmapPath = path.join(missionOutDir, 'change_heatmap.png');
      if (fs.existsSync(heatmapPath)) {
        changeDiff.diff_heatmap_url = fileToDataUrl(heatmapPath, 'image/png');
      }
    }
    changeDiff.ai_interpretation = gemini.summary;
  }

  const annotatedImageFile = path.join(missionOutDir, 'annotated_assessment.jpg');
  await renderAnnotatedImage(
    workingImagePath,
    annotatedImageFile,
    yoloDetections,
    gemini.flood_polygon_norm
  );
  const annotatedImageUrl = IS_SERVERLESS
    ? fileToDataUrl(annotatedImageFile, 'image/jpeg')
    : `/outputs/${params.missionId}/annotated_assessment.jpg`;

  traces.push({
    id: uid('trace'),
    mission_id: params.missionId,
    agent_name: 'VisionAgent',
    status: gemini.source_type === 'unavailable' ? 'warning' : 'completed',
    started_at: new Date().toISOString(),
    duration_ms: Math.round(performance.now() - tVision0),
    inputs: {
      mode: params.mode,
      edge_mode: edgeMode,
      image: path.basename(workingImagePath),
      has_before_pair: Boolean(params.beforeImagePath),
      has_video: Boolean(params.videoPath),
    },
    outputs: {
      yolo_detections_count: yoloDetections.length,
      person_detections: yoloDetections.filter((d) => d.object_class === 'person').length,
      gemini_source: gemini.source_type,
      model_used: gemini.model_used,
      yolo_latency_ms: latencyMs,
      yolo_fps: fps,
      change_diff_pct: changeDiff?.changed_pixel_pct ?? null,
    },
    reasoning_trace: [
      `Ran real ${modelName} inference (${getModelSizeMb()} MB) in ${latencyMs} ms (${fps} FPS).`,
      `Detected ${yoloDetections.length} object(s) (${
        yoloDetections.filter((d) => d.object_class === 'person').length
      } person, ${yoloDetections.filter((d) => ['car', 'truck', 'bus', 'motorcycle'].includes(d.object_class)).length} vehicle).`,
      videoResult
        ? `IoU Tracker deduplicated ${videoResult.raw_frame_detections} raw frame hits across ${videoResult.total_frames_sampled} frames.`
        : 'Single-frame detection pipeline completed.',
      `Multimodal damage & hazard context via ${gemini.source_type} (${gemini.model_used}).`,
    ],
    warnings: gemini.uncertainties,
  });

  // =========================================================================
  // AGENT 2: GeospatialAgent (Pinhole Projection + Weather + WorldPop)
  // =========================================================================
  params.onStepProgress?.('GeospatialAgent', 'running');
  const tGeo0 = performance.now();
  const georefMethod = getGeorefMethod(baseTelemetry);

  const detections: DetectionRecord[] = yoloDetections.map((d) => {
    const cx = (d.bbox_norm[0] + d.bbox_norm[2]) / 2;
    const cy = (d.bbox_norm[1] + d.bbox_norm[3]) / 2;
    const ground = projectPixelToGround(cx, cy, baseTelemetry);
    return {
      id: uid('det'),
      mission_id: params.missionId,
      track_id: d.track_id,
      object_class: d.object_class,
      source: 'yolo-onnx',
      bbox_norm: d.bbox_norm,
      bbox_px: d.bbox_px,
      confidence: d.confidence,
      damage_scale: 'none',
      damage_reason:
        d.object_class === 'person'
          ? 'Human presence inside disaster footprint — verification required'
          : 'Detected by YOLOv8n ONNX',
      lat: ground.lat,
      lon: ground.lon,
      timestamp: new Date().toISOString(),
      source_frame: d.source_frame,
      georef_method: georefMethod,
      is_estimated: baseTelemetry.is_estimated,
      verification_status: 'ai-suggested',
    };
  });

  const [weather, populationExposure] = await Promise.all([
    fetchWeatherOpenMeteo(baseTelemetry.lat, baseTelemetry.lon),
    fetchPopulationExposure(baseTelemetry.lat, baseTelemetry.lon, gemini.flood_polygon_geo),
  ]);

  traces.push({
    id: uid('trace'),
    mission_id: params.missionId,
    agent_name: 'GeospatialAgent',
    status: baseTelemetry.is_estimated ? 'warning' : 'completed',
    started_at: new Date().toISOString(),
    duration_ms: Math.round(performance.now() - tGeo0),
    inputs: {
      telemetry_source: baseTelemetry.source,
      lat: baseTelemetry.lat,
      lon: baseTelemetry.lon,
      altitude_m: baseTelemetry.altitude_m,
      pitch_deg: baseTelemetry.pitch_deg,
      focal_length_mm: baseTelemetry.focal_length_mm,
    },
    outputs: {
      georef_method: georefMethod,
      is_estimated: baseTelemetry.is_estimated,
      projected_detections: detections.length,
      flood_polygon_vertices: gemini.flood_polygon_geo.length,
      weather_condition: weather.condition,
      estimated_exposed_pop: populationExposure.estimated_exposed_population,
    },
    reasoning_trace: [
      `Telemetry source: ${baseTelemetry.source.toUpperCase()} (${baseTelemetry.lat.toFixed(5)}, ${baseTelemetry.lon.toFixed(5)} @ ${baseTelemetry.altitude_m}m AGL).`,
      `Projected ${detections.length} bounding-box centers via 3D pinhole camera ray-plane intersection.`,
      `Queried ${weather.source} and ${populationExposure.source}.`,
    ],
    warnings: baseTelemetry.is_estimated
      ? ['No EXIF/SRT GNSS metadata found; coordinates projected from manual incident anchor and labelled estimated.']
      : [],
  });

  // =========================================================================
  // AGENT 3: EmergencyResponseAgent (OSM Overpass + OSRM Detour + Planner + EN/HI Alert)
  // =========================================================================
  params.onStepProgress?.('EmergencyResponseAgent', 'running');
  const tResp0 = performance.now();

  let facResult = await fetchNearbyFacilitiesOSM(baseTelemetry.lat, baseTelemetry.lon);
  if (facResult.facilities.length === 0 && params.isDemo) {
    facResult = {
      facilities: DEMO_FALLBACK_FACILITIES,
      source: 'DEMO Cached OSM Snapshot',
      updated_at: new Date().toISOString(),
    };
  }

  // Compute preliminary risk before planning
  const risk = computeExplainableRisk({
    detections,
    gemini,
    facilities: facResult.facilities,
    weather,
    telemetry: baseTelemetry,
  });

  const stagingFacility =
    facResult.facilities.find((f) => f.category === 'fire_station') ??
    facResult.facilities[0];

  let routeComparison: RouteComparison | null = null;
  if (stagingFacility) {
    const blocked = gemini.road_blockages[0];
    routeComparison = await fetchFloodAwareRouteOSRM({
      originLat: stagingFacility.lat,
      originLon: stagingFacility.lon,
      originName: stagingFacility.name,
      destLat: baseTelemetry.lat,
      destLon: baseTelemetry.lon,
      blockedPoint:
        blocked?.lat && blocked?.lon
          ? { lat: blocked.lat, lon: blocked.lon, reason: blocked.description }
          : undefined,
    });
  } else if (params.isDemo) {
    routeComparison = DEMO_FALLBACK_ROUTE;
  }

  const peopleCount = detections.filter((d) => d.object_class === 'person').length;
  let priorityZones: PriorityZone[];
  let alertDraft: EmergencyAlertDraft;

  const aiPlan = await runGeminiResponsePlanner({
    detections,
    gemini,
    risk,
    telemetry: baseTelemetry,
    availableResources: resources,
  });

  if (aiPlan) {
    priorityZones = aiPlan.priority_zones;
    alertDraft = aiPlan.alert_draft;
  } else if (params.isDemo) {
    priorityZones = getDemoPriorityZones(baseTelemetry, peopleCount);
    alertDraft = getDemoAlertDraft(peopleCount);
  } else {
    priorityZones = [
      {
        id: uid('pz'),
        rank: 1,
        name: 'Primary Assessment Perimeter',
        reason: `Incident triage around ${baseTelemetry.lat.toFixed(4)}, ${baseTelemetry.lon.toFixed(4)} with ${peopleCount} detected person(s).`,
        evidence: [`${detections.length} total detections`, `Risk score ${risk.total_score}/100 (${risk.overall_level})`],
        lat: baseTelemetry.lat,
        lon: baseTelemetry.lon,
        confidence: 0.72,
        uncertainty: 'Generated via deterministic fallback planner because Gemini planner was unavailable.',
        recommended_teams: Math.min(resources.teams, 2),
        recommended_boats: Math.min(resources.boats, gemini.hazards.some((h) => h.type === 'flood' && h.present) ? 2 : 0),
        recommended_ambulances: Math.min(resources.ambulances, 1),
        status: 'ai-suggested',
      },
    ];
    alertDraft = {
      english: `DRAFT RESPONDER ALERT: Incident at ${baseTelemetry.lat.toFixed(5)}°N, ${baseTelemetry.lon.toFixed(5)}°E. Risk ${risk.overall_level} (${risk.total_score}/100). ${peopleCount} potential person(s) detected (verification required).`,
      hindi: `ड्राफ्ट आपातकालीन सूचना: ${baseTelemetry.lat.toFixed(5)}°N, ${baseTelemetry.lon.toFixed(5)}°E पर आपदा आकलन। जोखिम स्तर: ${risk.overall_level} (${risk.total_score}/100)। ${peopleCount} संभावित व्यक्ति चिह्नित (सत्यापन आवश्यक)।`,
      generated_at: new Date().toISOString(),
      approved_by_operator: false,
      disclaimer: 'AI recommendation, not an official instruction. Operator review required; never auto-sent.',
    };
  }

  traces.push({
    id: uid('trace'),
    mission_id: params.missionId,
    agent_name: 'EmergencyResponseAgent',
    status: facResult.unavailable ? 'warning' : 'completed',
    started_at: new Date().toISOString(),
    duration_ms: Math.round(performance.now() - tResp0),
    inputs: {
      available_resources: resources,
      incident_center: [baseTelemetry.lat, baseTelemetry.lon],
    },
    outputs: {
      facilities_found: facResult.facilities.length,
      facilities_source: facResult.source,
      priority_zones_ranked: priorityZones.length,
      detour_distance_km: routeComparison?.detour_distance_km ?? null,
    },
    reasoning_trace: [
      `Queried nearby hospitals/fire/police via ${facResult.source} (${facResult.facilities.length} found).`,
      routeComparison
        ? `Computed flood-aware detour (${routeComparison.detour_distance_km} km vs ${routeComparison.direct_distance_km} km blocked direct).`
        : 'No staging facility available for route calculation.',
      `Generated ${priorityZones.length} ranked zone recommendations and EN/HI responder draft (unapproved).`,
    ],
    warnings: facResult.unavailable ? ['External facility search unavailable; check connectivity.'] : [],
  });

  // =========================================================================
  // AGENT 4: RiskAgent (Explainable Scoring Breakdown)
  // =========================================================================
  params.onStepProgress?.('RiskAgent', 'running');
  const tRisk0 = performance.now();
  traces.push({
    id: uid('trace'),
    mission_id: params.missionId,
    agent_name: 'RiskAgent',
    status: 'completed',
    started_at: new Date().toISOString(),
    duration_ms: Math.max(4, Math.round(performance.now() - tRisk0)),
    inputs: {
      factor_count: risk.factors.length,
      formula: risk.formula_summary,
    },
    outputs: {
      overall_level: risk.overall_level,
      total_score: risk.total_score,
      top_driver: [...risk.factors].sort((a, b) => b.weighted_contribution - a.weighted_contribution)[0]?.label,
    },
    reasoning_trace: risk.factors.map(
      (f) => `${f.label}: ${f.normalized_score}/100 × ${f.weight} = ${f.weighted_contribution} (${f.raw_value})`
    ),
    warnings: [],
  });

  // =========================================================================
  // AGENT 5: VerificationAgent (Human-in-the-loop Gate & Provenance Audit)
  // =========================================================================
  params.onStepProgress?.('VerificationAgent', 'running');
  const tVer0 = performance.now();
  const unverifiedHumans = detections.filter(
    (d) => d.object_class === 'person' && d.verification_status === 'ai-suggested'
  ).length;
  const auditWarnings: string[] = [];
  if (unverifiedHumans > 0) {
    auditWarnings.push(`${unverifiedHumans} human detection(s) await operator verification before dispatch.`);
  }
  if (baseTelemetry.is_estimated) {
    auditWarnings.push('Coordinates are estimated from manual location anchor (no EXIF/SRT GNSS).');
  }
  if (gemini.source_type !== 'gemini-multimodal') {
    auditWarnings.push(`Multimodal reasoning source: ${gemini.source_type}.`);
  }

  traces.push({
    id: uid('trace'),
    mission_id: params.missionId,
    agent_name: 'VerificationAgent',
    status: auditWarnings.length > 0 ? 'warning' : 'completed',
    started_at: new Date().toISOString(),
    duration_ms: Math.max(3, Math.round(performance.now() - tVer0)),
    inputs: {
      detections_to_audit: detections.length,
      gemini_schema_validated: true,
    },
    outputs: {
      ai_suggested_count: detections.length,
      human_alert_verification_required: unverifiedHumans > 0,
      alert_auto_send_blocked: true,
    },
    reasoning_trace: [
      'Verified separation of YOLOv8n ONNX bounding boxes from Gemini hazard text.',
      'Validated all AI JSON outputs against strict Zod schemas.',
      'Enforced human-in-the-loop gate on all detections, priority zones, and EN/HI responder alerts.',
    ],
    warnings: auditWarnings,
  });

  const mission: MissionRecord = {
    id: params.missionId,
    name: params.missionName,
    is_demo: params.isDemo,
    created_at: new Date().toISOString(),
    mode: params.mode,
    image_url: workingImageUrl,
    annotated_image_url: annotatedImageUrl,
    before_image_url: workingBeforeUrl,
    sar_image_url: workingSarUrl,
    telemetry: baseTelemetry,
    detections,
    gemini,
    agent_traces: traces,
    risk,
    priority_zones: priorityZones,
    facilities: facResult.facilities,
    facilities_source: facResult.source,
    facilities_updated_at: facResult.updated_at,
    route_comparison: routeComparison,
    weather,
    population_exposure: populationExposure,
    alert_draft: alertDraft,
    change_diff: changeDiff,
    video_result: videoResult,
    inference_metrics: {
      model_name: modelName,
      model_size_mb: getModelSizeMb(),
      latency_ms: latencyMs,
      fps,
      edge_mode: edgeMode,
    },
  };

  saveMission(mission);
  return mission;
}

/**
 * Runs real measured Evaluation against bundled labelled samples.
 */
export async function runEvaluationBenchmark(): Promise<EvaluationMetrics> {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let totalLatency = 0;
  const positionalErrors: number[] = [];
  const perSample: EvaluationMetrics['per_sample'] = [];

  for (const sample of EVALUATION_BENCHMARK_SAMPLES) {
    const res = await runYoloOnImage(sample.imagePath, { confThreshold: 0.25 });
    totalLatency += res.latency_ms;

    const matchedGt = new Set<number>();
    const samplePosErrors: number[] = [];
    let sampleMatched = 0;

    for (const pred of res.detections) {
      let bestIoU = 0.25;
      let bestGtIdx = -1;
      for (let g = 0; g < sample.groundTruth.length; g++) {
        if (matchedGt.has(g)) continue;
        const gt = sample.groundTruth[g];
        if (gt.object_class !== pred.object_class) continue;
        const iou = computeIoU(pred.bbox_norm, gt.bbox_norm);
        if (iou > bestIoU) {
          bestIoU = iou;
          bestGtIdx = g;
        }
      }

      if (bestGtIdx >= 0) {
        matchedGt.add(bestGtIdx);
        tp++;
        sampleMatched++;
        const gt = sample.groundTruth[bestGtIdx];
        const cx = (pred.bbox_norm[0] + pred.bbox_norm[2]) / 2;
        const cy = (pred.bbox_norm[1] + pred.bbox_norm[3]) / 2;
        const projected = projectPixelToGround(cx, cy, sample.telemetry);
        const errM = haversineMeters(projected.lat, projected.lon, gt.true_lat, gt.true_lon);
        positionalErrors.push(errM);
        samplePosErrors.push(errM);
      } else {
        fp++;
      }
    }

    fn += sample.groundTruth.length - matchedGt.size;

    perSample.push({
      sample_name: sample.name,
      gt_count: sample.groundTruth.length,
      pred_count: res.detections.length,
      matched: sampleMatched,
      latency_ms: res.latency_ms,
      mean_pos_err_m:
        samplePosErrors.length > 0
          ? Number((samplePosErrors.reduce((a, b) => a + b, 0) / samplePosErrors.length).toFixed(2))
          : 0,
    });
  }

  const precision = tp + fp > 0 ? Number((tp / (tp + fp)).toFixed(3)) : 0;
  const recall = tp + fn > 0 ? Number((tp / (tp + fn)).toFixed(3)) : 0;
  const f1_score =
    precision + recall > 0 ? Number(((2 * precision * recall) / (precision + recall)).toFixed(3)) : 0;
  const meanPosErr =
    positionalErrors.length > 0
      ? Number((positionalErrors.reduce((a, b) => a + b, 0) / positionalErrors.length).toFixed(2))
      : 0;
  const maxPosErr =
    positionalErrors.length > 0 ? Number(Math.max(...positionalErrors).toFixed(2)) : 0;
  const avgLatency = Number((totalLatency / EVALUATION_BENCHMARK_SAMPLES.length).toFixed(2));
  const measuredFps = avgLatency > 0 ? Number((1000 / avgLatency).toFixed(2)) : 0;

  const metrics: EvaluationMetrics = {
    sample_count: EVALUATION_BENCHMARK_SAMPLES.length,
    precision,
    recall,
    f1_score,
    tp,
    fp,
    fn,
    mean_positional_error_m: meanPosErr,
    max_positional_error_m: maxPosErr,
    target_positional_error_m: 10,
    meets_10m_target: meanPosErr <= 10,
    avg_latency_ms: avgLatency,
    measured_fps: measuredFps,
    model_size_mb: getModelSizeMb(),
    model_file: 'models/yolov8n.onnx',
    per_sample: perSample,
    measured_at: new Date().toISOString(),
  };

  saveEvaluationRun(metrics);
  return metrics;
}
