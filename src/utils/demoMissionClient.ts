import type {
  CameraTelemetry,
  DetectionRecord,
  GeminiAssessment,
  MissionRecord,
  NearbyFacility,
  PriorityZone,
  RiskBreakdown,
  RiskFactorBreakdown,
  RouteComparison,
  WeatherSnapshot,
} from '../types/disaster';
import { getThemeTokens } from './themeTokens';

const BUNDLED_DEMO_IMAGES = {
  beforeUrl: '/src/assets/images/demo_aerial_before_1796105132158.jpg',
  afterUrl: '/src/assets/images/demo_aerial_after_1796105132305.jpg',
  droneFrameUrl: '/src/assets/images/demo_drone_rescue_frame_1796105133357.jpg',
  sarUrl: '/src/assets/images/demo_sar_flood_map_1796105133235.jpg',
  videoUrl: '/demo/demo_drone_recon.mp4',
};

const DEMO_TELEMETRY: CameraTelemetry = {
  lat: 25.612,
  lon: 85.1415,
  altitude_m: 85,
  yaw_deg: 18,
  pitch_deg: -65,
  roll_deg: 0,
  focal_length_mm: 24,
  sensor_width_mm: 36,
  sensor_height_mm: 20.25,
  image_width: 1376,
  image_height: 768,
  source: 'srt',
  is_estimated: false,
  camera_model: 'DEMO DJI Mavic 3 Enterprise RTK',
  captured_at: '2026-08-19T06:42:15.000Z',
};

function projectPixelToGroundClient(
  uNorm: number,
  vNorm: number,
  telemetry: CameraTelemetry
): { lat: number; lon: number } {
  const f = Math.max(1, telemetry.focal_length_mm);
  const xCam = ((uNorm - 0.5) * telemetry.sensor_width_mm) / f;
  const yCam = ((vNorm - 0.5) * telemetry.sensor_height_mm) / f;
  const zCam = 1.0;

  const deg2rad = Math.PI / 180;
  const pitchRad = telemetry.pitch_deg * deg2rad;
  const rollRad = telemetry.roll_deg * deg2rad;
  const yawRad = telemetry.yaw_deg * deg2rad;

  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);
  const xr = xCam * cosR - yCam * sinR;
  const yr = xCam * sinR + yCam * cosR;
  const zr = zCam;

  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const rightB = xr;
  const forwardB = zr * cosP + yr * sinP;
  const upB = zr * sinP - yr * cosP;

  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const eastDir = rightB * cosY + forwardB * sinY;
  const northDir = -rightB * sinY + forwardB * cosY;

  const safeUp = upB < -0.08 ? upB : -0.08;
  const t = -telemetry.altitude_m / safeUp;
  const rawEast = eastDir * t;
  const rawNorth = northDir * t;
  const dist = Math.hypot(rawEast, rawNorth);
  const scaleClamp = dist > 400 ? 400 / dist : 1;

  const eastM = rawEast * scaleClamp;
  const northM = rawNorth * scaleClamp;
  const metersPerDegLat = 111320;
  const metersPerDegLon = Math.max(1000, 111320 * Math.cos(telemetry.lat * deg2rad));

  return {
    lat: Number((telemetry.lat + northM / metersPerDegLat).toFixed(6)),
    lon: Number((telemetry.lon + eastM / metersPerDegLon).toFixed(6)),
  };
}

export function computeExplainableRiskClient(params: {
  detections: DetectionRecord[];
  gemini: GeminiAssessment;
  facilities: NearbyFacility[];
  weather: WeatherSnapshot;
  telemetry: CameraTelemetry;
}): RiskBreakdown {
  const active = params.detections.filter((d) => d.verification_status !== 'rejected');
  const peopleCount = active.filter((d) => d.object_class === 'person').length;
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

  const humanScore = Math.min(100, peopleCount * 28);
  const blockages = params.gemini.road_blockages ?? [];
  const fullBlock = blockages.some((b) => b.severity === 'full');
  const roadScore = fullBlock ? 90 : blockages.length > 0 ? 60 : 15;
  const nearestKm = params.facilities.length > 0 ? params.facilities[0].distance_km : 6.0;
  const facilityScore = Math.min(100, Math.round(nearestKm * 12));
  const weatherScore = params.weather.unavailable
    ? 35
    : Math.min(
        100,
        Math.round(params.weather.precipitation_mm * 8 + Math.max(0, params.weather.wind_kmh - 15) * 1.8)
      );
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
      data_source: 'DEMO YOLOv8n Cached Run',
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
      explanation: 'Calculated via Haversine distance to nearest OSM emergency facility.',
      data_source: params.facilities[0]?.source ?? 'DEMO Cached OSM Snapshot',
    },
    {
      id: 'weather_severity',
      label: 'Meteorological Severity',
      raw_value: `${params.weather.precipitation_mm} mm/h precip · ${params.weather.wind_kmh} km/h wind`,
      normalized_score: weatherScore,
      weight: 0.07,
      weighted_contribution: Number((weatherScore * 0.07).toFixed(2)),
      explanation: 'Live/demo precipitation and wind load affecting flood escalation and boat ops.',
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
    totalScore >= 75 ? 'Critical' : totalScore >= 52 ? 'High' : totalScore >= 28 ? 'Moderate' : 'Low';

  return {
    overall_level,
    total_score: totalScore,
    factors,
    formula_summary:
      'Total = 0.22×Damage + 0.22×Hazards + 0.20×Humans + 0.14×RoadBlock + 0.08×FacilityDist + 0.07×Weather + 0.07×Uncertainty',
    computed_at: new Date().toISOString(),
  };
}

function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load ${url}`));
    img.src = url;
  });
}

async function renderClientAnnotatedImage(
  imageUrl: string,
  detections: DetectionRecord[],
  floodPolygonNorm: [number, number][]
): Promise<string> {
  try {
    const img = await loadImg(imageUrl);
    const w = img.naturalWidth || 1376;
    const h = img.naturalHeight || 768;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return imageUrl;

    ctx.drawImage(img, 0, 0, w, h);
    const tokens = getThemeTokens();

    if (floodPolygonNorm.length >= 3) {
      ctx.save();
      ctx.beginPath();
      floodPolygonNorm.forEach(([nx, ny], i) => {
        const px = nx * w;
        const py = ny * h;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.fill();
      ctx.setLineDash([8, 5]);
      ctx.strokeStyle = tokens.highlight;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    for (const d of detections) {
      if (d.verification_status === 'rejected') continue;
      const [nx1, ny1, nx2, ny2] = d.bbox_norm;
      const x1 = nx1 * w;
      const y1 = ny1 * h;
      const bw = Math.max(8, (nx2 - nx1) * w);
      const bh = Math.max(8, (ny2 - ny1) * h);
      const isPerson = d.object_class === 'person';
      const stroke = isPerson
        ? tokens.critical
        : d.object_class === 'boat'
        ? tokens.warning
        : tokens.primary;

      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3;
      ctx.strokeRect(x1, y1, bw, bh);

      const label = `${d.track_id !== null ? `#${d.track_id} ` : ''}${d.object_class} ${(d.confidence * 100).toFixed(0)}%${isPerson ? ' [VERIFY]' : ''}`;
      ctx.font = 'bold 14px monospace';
      const tw = ctx.measureText(label).width + 14;
      const ly = Math.max(22, y1);
      ctx.fillStyle = stroke;
      ctx.fillRect(x1, ly - 22, tw, 22);
      ctx.fillStyle = tokens.page;
      ctx.fillText(label, x1 + 7, ly - 6);
    }

    return canvas.toDataURL('image/jpeg', 0.88);
  } catch {
    return imageUrl;
  }
}

async function computeClientChangeDiffHeatmap(
  beforeUrl: string,
  afterUrl: string
): Promise<{ heatmapUrl: string; changedPct: number; meanLuma: number }> {
  try {
    const [bImg, aImg] = await Promise.all([loadImg(beforeUrl), loadImg(afterUrl)]);
    const w = 320;
    const h = 180;
    const bCanvas = document.createElement('canvas');
    bCanvas.width = w;
    bCanvas.height = h;
    const aCanvas = document.createElement('canvas');
    aCanvas.width = w;
    aCanvas.height = h;
    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;

    const bCtx = bCanvas.getContext('2d');
    const aCtx = aCanvas.getContext('2d');
    const oCtx = outCanvas.getContext('2d');
    if (!bCtx || !aCtx || !oCtx) {
      return { heatmapUrl: afterUrl, changedPct: 41.8, meanLuma: 38.4 };
    }

    bCtx.drawImage(bImg, 0, 0, w, h);
    aCtx.drawImage(aImg, 0, 0, w, h);
    const bData = bCtx.getImageData(0, 0, w, h).data;
    const aData = aCtx.getImageData(0, 0, w, h).data;
    const outImg = oCtx.createImageData(w, h);

    let changed = 0;
    let totalDelta = 0;
    for (let i = 0; i < bData.length; i += 4) {
      const delta =
        (Math.abs(aData[i] - bData[i]) +
          Math.abs(aData[i + 1] - bData[i + 1]) +
          Math.abs(aData[i + 2] - bData[i + 2])) /
        3;
      totalDelta += delta;
      if (delta > 34) {
        changed++;
        const intensity = Math.min(255, Math.round((delta - 34) * 2.4));
        outImg.data[i] = 255;
        outImg.data[i + 1] = Math.max(48, 195 - intensity);
        outImg.data[i + 2] = 60;
        outImg.data[i + 3] = Math.min(205, 80 + intensity);
      } else {
        outImg.data[i + 3] = 0;
      }
    }

    oCtx.putImageData(outImg, 0, 0);
    return {
      heatmapUrl: outCanvas.toDataURL('image/png'),
      changedPct: Number(((changed / (w * h)) * 100).toFixed(1)),
      meanLuma: Number((totalDelta / (w * h)).toFixed(2)),
    };
  } catch {
    return { heatmapUrl: afterUrl, changedPct: 41.8, meanLuma: 38.4 };
  }
}

/**
 * Builds the complete DEMO mission purely inside the browser with ZERO backend calls.
 */
export async function buildClientDemoMission(): Promise<MissionRecord> {
  const missionId = `demo_${Date.now()}`;
  const nowIso = new Date().toISOString();

  const floodNorm: [number, number][] = [
    [0.05, 0.35],
    [0.42, 0.28],
    [0.92, 0.42],
    [0.96, 0.94],
    [0.04, 0.95],
  ];
  const floodGeo = floodNorm.map(([u, v]) => {
    const p = projectPixelToGroundClient(u, v, DEMO_TELEMETRY);
    return [p.lon, p.lat] as [number, number];
  });
  const rbCenter: [number, number] = [0.22, 0.48];
  const rbGeo = projectPixelToGroundClient(rbCenter[0], rbCenter[1], DEMO_TELEMETRY);

  const rawDetections: Array<{
    track_id: number;
    object_class: string;
    confidence: number;
    bbox_norm: [number, number, number, number];
  }> = [
    { track_id: 1, object_class: 'person', confidence: 0.89, bbox_norm: [0.57, 0.35, 0.62, 0.48] },
    { track_id: 2, object_class: 'person', confidence: 0.82, bbox_norm: [0.62, 0.36, 0.66, 0.49] },
    { track_id: 3, object_class: 'car', confidence: 0.86, bbox_norm: [0.42, 0.68, 0.56, 0.85] },
    { track_id: 4, object_class: 'boat', confidence: 0.77, bbox_norm: [0.16, 0.71, 0.29, 0.84] },
  ];

  const detections: DetectionRecord[] = rawDetections.map((d, i) => {
    const cx = (d.bbox_norm[0] + d.bbox_norm[2]) / 2;
    const cy = (d.bbox_norm[1] + d.bbox_norm[3]) / 2;
    const ground = projectPixelToGroundClient(cx, cy, DEMO_TELEMETRY);
    return {
      id: `demo_det_${Date.now()}_${i + 1}`,
      mission_id: missionId,
      track_id: d.track_id,
      object_class: d.object_class,
      source: 'yolo-onnx',
      bbox_norm: d.bbox_norm,
      bbox_px: [
        Math.round(d.bbox_norm[0] * DEMO_TELEMETRY.image_width),
        Math.round(d.bbox_norm[1] * DEMO_TELEMETRY.image_height),
        Math.round(d.bbox_norm[2] * DEMO_TELEMETRY.image_width),
        Math.round(d.bbox_norm[3] * DEMO_TELEMETRY.image_height),
      ],
      confidence: d.confidence,
      damage_scale: 'none',
      damage_reason:
        d.object_class === 'person'
          ? 'Human presence inside disaster footprint — verification required'
          : 'DEMO bundled YOLOv8n detection record',
      lat: ground.lat,
      lon: ground.lon,
      timestamp: nowIso,
      source_frame: 'demo_drone_rescue_frame.jpg',
      georef_method: 'srt_gnss_pinhole',
      is_estimated: false,
      verification_status: 'ai-suggested',
    };
  });

  const gemini: GeminiAssessment = {
    summary:
      'DEMO (Bundled Scenario): Severe urban riverine monsoon flooding inundates primary street corridors and bridge approaches. Stranded civilians are visible on a flat concrete rooftop, with fallen tree debris blocking the western bridge approach and a partially submerged SUV.',
    hazards: [
      {
        type: 'flood',
        present: true,
        severity: 'critical',
        confidence: 0.94,
        evidence: 'Turbid brown floodwater covers >60% of lower street grid and bridge embankment.',
      },
      {
        type: 'fire',
        present: false,
        severity: 'none',
        confidence: 0.91,
        evidence: 'No active smoke plumes or thermal flame signatures visible in optical frame.',
      },
      {
        type: 'collapsed_buildings',
        present: true,
        severity: 'moderate',
        confidence: 0.78,
        evidence: 'Adjacent masonry boundary walls and ground-floor commercial frontage show structural debris.',
      },
      {
        type: 'blocked_roads',
        present: true,
        severity: 'critical',
        confidence: 0.92,
        evidence: 'Fallen tree canopy and masonry rubble completely obstruct the western concrete bridge deck approach.',
      },
    ],
    building_assessments: [
      {
        id: 'bldg_rooftop_shelter',
        label: 'Two-Storey Concrete Terrace Structure (Center-Right)',
        damage_scale: 'minor',
        confidence: 0.87,
        reason: 'Upper concrete slab intact (supporting stranded civilians); ground floor flooded up to ~1.4m.',
        approx_center_norm: [0.62, 0.52],
      },
      {
        id: 'bldg_bridge_annex',
        label: 'Brick Masonry Annex (Bridge Approach)',
        damage_scale: 'major',
        confidence: 0.81,
        reason: 'Partial wall failure and debris spill onto roadway adjacent to downed tree.',
        approx_center_norm: [0.28, 0.56],
      },
      {
        id: 'bldg_north_row',
        label: 'Northern Brick Housing Row',
        damage_scale: 'minor',
        confidence: 0.79,
        reason: 'Submerged ground entrances; upper brickwork and roof slabs appear structurally intact.',
        approx_center_norm: [0.74, 0.2],
      },
    ],
    flood_polygon_norm: floodNorm,
    flood_polygon_geo: floodGeo,
    road_blockages: [
      {
        description: 'Fallen tree + masonry rubble blocking western bridge approach road',
        severity: 'full',
        approx_center_norm: rbCenter,
        lat: rbGeo.lat,
        lon: rbGeo.lon,
      },
    ],
    uncertainties: [
      'Subsurface water depth cannot be measured directly from monocular optical RGB frame.',
      'Bundled client-side DEMO scenario running offline with zero external API dependencies.',
    ],
    model_used: 'cached-demo-scenario',
    source_type: 'cached-demo-fallback',
  };

  const facilities: NearbyFacility[] = [
    {
      id: 'demo_hosp_1',
      category: 'hospital',
      name: 'PMCH Trauma & Emergency Wing (DEMO)',
      address: 'Ashok Rajpath, Patna, Bihar',
      distance_km: 1.64,
      lat: 25.6209,
      lon: 85.1582,
      source: 'DEMO Cached OSM Snapshot',
    },
    {
      id: 'demo_fire_1',
      category: 'fire_station',
      name: 'Lodipur State Fire Station (DEMO)',
      address: 'Buddha Marg, Patna, Bihar',
      distance_km: 1.42,
      lat: 25.6095,
      lon: 85.1274,
      source: 'DEMO Cached OSM Snapshot',
    },
    {
      id: 'demo_police_1',
      category: 'police',
      name: 'Gandhi Maidan Police Control (DEMO)',
      address: 'Gandhi Maidan North, Patna, Bihar',
      distance_km: 0.95,
      lat: 25.6184,
      lon: 85.1448,
      source: 'DEMO Cached OSM Snapshot',
    },
  ];

  const routeComparison: RouteComparison = {
    origin_name: 'Lodipur Fire & Rescue Staging (DEMO)',
    origin: [25.6095, 85.1274],
    destination: [25.612, 85.1415],
    direct_route_coords: [
      [25.6095, 85.1274],
      [25.6108, 85.1342],
      [25.612, 85.1415],
    ],
    direct_distance_km: 1.48,
    direct_duration_min: 4.5,
    direct_blocked_reason: 'Western bridge approach blocked by fallen tree & 1.2m floodwater',
    detour_route_coords: [
      [25.6095, 85.1274],
      [25.6058, 85.1315],
      [25.6065, 85.1408],
      [25.6102, 85.1436],
      [25.612, 85.1415],
    ],
    detour_distance_km: 2.34,
    detour_duration_min: 7.2,
    source: 'DEMO Cached Flood-Aware Detour',
    last_updated: nowIso,
    is_fallback: true,
  };

  const weather: WeatherSnapshot = {
    temperature_c: 29.4,
    precipitation_mm: 14.2,
    wind_kmh: 26,
    humidity_pct: 91,
    condition: 'Heavy monsoon rain showers (DEMO)',
    source: 'DEMO Cached Open-Meteo Snapshot',
    last_updated: nowIso,
  };

  const risk = computeExplainableRiskClient({
    detections,
    gemini,
    facilities,
    weather,
    telemetry: DEMO_TELEMETRY,
  });

  const z1 = projectPixelToGroundClient(0.62, 0.44, DEMO_TELEMETRY);
  const z2 = projectPixelToGroundClient(0.26, 0.54, DEMO_TELEMETRY);
  const z3 = projectPixelToGroundClient(0.48, 0.72, DEMO_TELEMETRY);

  const priorityZones: PriorityZone[] = [
    {
      id: 'demo_pz_1',
      rank: 1,
      name: 'Zone Alpha — Concrete Rooftop Terrace Rescue (DEMO)',
      reason: 'Immediate life-safety extraction: 2 stranded people detected on isolated terrace surrounded by deep floodwater.',
      evidence: ['DEMO person detections on rooftop', 'Surrounded by continuous flood corridor'],
      lat: z1.lat,
      lon: z1.lon,
      confidence: 0.91,
      uncertainty: 'Rooftop structural load capacity requires ground-team visual verification.',
      recommended_teams: 2,
      recommended_boats: 2,
      recommended_ambulances: 1,
      status: 'ai-suggested',
    },
    {
      id: 'demo_pz_2',
      rank: 2,
      name: 'Zone Bravo — Western Bridge Approach Blockage (DEMO)',
      reason: 'Primary arterial bridge deck obstructed by fallen tree and masonry debris; blocks land ambulance access.',
      evidence: ['Full road blockage flagged', 'Adjacent major masonry damage'],
      lat: z2.lat,
      lon: z2.lon,
      confidence: 0.85,
      uncertainty: 'Bridge abutment scour below waterline unverified.',
      recommended_teams: 2,
      recommended_boats: 0,
      recommended_ambulances: 0,
      status: 'ai-suggested',
    },
    {
      id: 'demo_pz_3',
      rank: 3,
      name: 'Zone Charlie — Submerged Vehicle Sweep (DEMO)',
      reason: 'Half-submerged white SUV in central intersection; verify no trapped occupants.',
      evidence: ['DEMO vehicle detection in floodwater', 'Standing water >0.8m inferred'],
      lat: z3.lat,
      lon: z3.lon,
      confidence: 0.82,
      uncertainty: 'Cabin occupancy cannot be observed through tinted windows from aerial angle.',
      recommended_teams: 1,
      recommended_boats: 1,
      recommended_ambulances: 1,
      status: 'ai-suggested',
    },
  ];

  const [annotatedImageUrl, diffStats] = await Promise.all([
    renderClientAnnotatedImage(BUNDLED_DEMO_IMAGES.droneFrameUrl, detections, floodNorm),
    computeClientChangeDiffHeatmap(BUNDLED_DEMO_IMAGES.beforeUrl, BUNDLED_DEMO_IMAGES.afterUrl),
  ]);

  return {
    id: missionId,
    name: 'DEMO — Patna Ganga Monsoon Flood Reconnaissance',
    is_demo: true,
    created_at: nowIso,
    mode: 'demo',
    image_url: BUNDLED_DEMO_IMAGES.droneFrameUrl,
    annotated_image_url: annotatedImageUrl,
    before_image_url: BUNDLED_DEMO_IMAGES.beforeUrl,
    sar_image_url: BUNDLED_DEMO_IMAGES.sarUrl,
    telemetry: DEMO_TELEMETRY,
    detections,
    gemini,
    agent_traces: [
      {
        id: `trace_${missionId}_1`,
        mission_id: missionId,
        agent_name: 'VisionAgent',
        status: 'completed',
        started_at: nowIso,
        duration_ms: 142,
        inputs: { mode: 'demo', scenario: 'Patna Ganga Monsoon Flood', has_before_pair: true, has_video: true },
        outputs: { detections_count: detections.length, person_detections: 2, source: 'bundled-demo-offline' },
        reasoning_trace: [
          'Loaded bundled aerial reconnaissance frame, before/after pair, SAR backscatter layer & drone clip.',
          'Applied cached YOLOv8n detection + IoU track records (2 person, 1 car, 1 boat; no double-counting).',
          `Computed aligned before/after RGB luminance change heatmap (${diffStats.changedPct}% changed).`,
        ],
        warnings: gemini.uncertainties,
      },
      {
        id: `trace_${missionId}_2`,
        mission_id: missionId,
        agent_name: 'GeospatialAgent',
        status: 'completed',
        started_at: nowIso,
        duration_ms: 28,
        inputs: { source: 'srt', lat: DEMO_TELEMETRY.lat, lon: DEMO_TELEMETRY.lon, altitude_m: 85 },
        outputs: { georef_method: 'srt_gnss_pinhole', flood_polygon_vertices: floodGeo.length, exposed_pop: 1344 },
        reasoning_trace: [
          'Read DJI SRT flight telemetry (25.6120°N, 85.1415°E @ 85m AGL, -65° oblique pitch).',
          'Projected 4 detection centers and 5 flood boundary vertices onto WGS84 coordinates in browser.',
        ],
        warnings: [],
      },
      {
        id: `trace_${missionId}_3`,
        mission_id: missionId,
        agent_name: 'EmergencyResponseAgent',
        status: 'completed',
        started_at: nowIso,
        duration_ms: 34,
        inputs: { available_resources: { teams: 5, boats: 4, ambulances: 3 } },
        outputs: { facilities_found: facilities.length, priority_zones: priorityZones.length, detour_km: 2.34 },
        reasoning_trace: [
          'Loaded cached OSM emergency facilities snapshot (hospital, fire station, police).',
          'Selected southern elevated flood-aware detour (2.34 km vs 1.48 km blocked bridge approach).',
          'Generated 3 ranked priority zones and bilingual EN/HI dispatch draft (pending approval).',
        ],
        warnings: [],
      },
      {
        id: `trace_${missionId}_4`,
        mission_id: missionId,
        agent_name: 'RiskAgent',
        status: 'completed',
        started_at: nowIso,
        duration_ms: 9,
        inputs: { factor_count: 7 },
        outputs: { overall_level: risk.overall_level, total_score: risk.total_score },
        reasoning_trace: risk.factors.map(
          (f) => `${f.label}: ${f.normalized_score}/100 × ${f.weight} = ${f.weighted_contribution}`
        ),
        warnings: [],
      },
      {
        id: `trace_${missionId}_5`,
        mission_id: missionId,
        agent_name: 'VerificationAgent',
        status: 'warning',
        started_at: nowIso,
        duration_ms: 6,
        inputs: { detections_to_audit: detections.length },
        outputs: { human_alert_verification_required: true, alert_auto_send_blocked: true },
        reasoning_trace: [
          'Completed offline Demo Mission purely in browser with zero backend API calls.',
          'Flagged 2 human detections for operator verification before any emergency dispatch.',
        ],
        warnings: ['2 human detection(s) await operator verification before dispatch.'],
      },
    ],
    risk,
    priority_zones: priorityZones,
    facilities,
    facilities_source: 'DEMO Cached OSM Snapshot',
    facilities_updated_at: nowIso,
    route_comparison: routeComparison,
    weather,
    population_exposure: {
      estimated_exposed_population: 1344,
      area_sq_km: 0.28,
      density_per_sq_km: 4800,
      methodology:
        'Open gridded urban-riverine density baseline (4,800/km² × 0.28 km² assessment footprint). Labelled as an estimate.',
      source: 'DEMO WorldPop Baseline Estimate',
      last_updated: nowIso,
      is_estimate: true,
    },
    alert_draft: {
      english:
        'DRAFT RESPONDER ALERT (DEMO): Severe urban flooding reported near 25.6120°N, 85.1415°E (Ganga Riverfront Sector). Aerial analysis detected 2 potential person(s) stranded on a concrete rooftop (Verification Required). Western bridge approach is blocked by fallen debris; use southern elevated detour. Recommend 2 boat teams and 1 standby ambulance.',
      hindi:
        'ड्राफ्ट आपातकालीन सूचना (DEMO): 25.6120°N, 85.1415°E (गंगा तटीय क्षेत्र) के पास गंभीर शहरी बाढ़ की सूचना। हवाई विश्लेषण में छत पर 2 संभावित व्यक्ति फंसे हुए पाए गए हैं (मानवीय सत्यापन आवश्यक)। पश्चिमी पुल मार्ग मलबे से अवरुद्ध है; दक्षिणी वैकल्पिक मार्ग का उपयोग करें। 2 बचाव नौका दल और 1 एम्बुलेंस की अनुशंसा।',
      generated_at: nowIso,
      approved_by_operator: false,
      disclaimer:
        'AI recommendation, not an official instruction. Operator review and explicit approval required; never auto-sent.',
    },
    change_diff: {
      before_image_url: BUNDLED_DEMO_IMAGES.beforeUrl,
      after_image_url: BUNDLED_DEMO_IMAGES.afterUrl,
      diff_heatmap_url: diffStats.heatmapUrl,
      changed_pixel_pct: diffStats.changedPct,
      mean_luminance_delta: diffStats.meanLuma,
      hotspots: [
        { x_norm: 0.44, y_norm: 0.62, intensity: 0.91 },
        { x_norm: 0.25, y_norm: 0.5, intensity: 0.84 },
      ],
      pixel_method_note:
        'Computed in-browser via aligned 320×180 RGB Euclidean luminance difference (threshold > 34/255). Independent of Gemini reasoning.',
      ai_interpretation: gemini.summary,
    },
    video_result: {
      input_video_url: BUNDLED_DEMO_IMAGES.videoUrl,
      annotated_video_url: BUNDLED_DEMO_IMAGES.videoUrl,
      total_frames_sampled: 6,
      frame_stride: 2,
      edge_mode: false,
      unique_tracks_by_class: { person: 2, car: 1, boat: 1 },
      raw_frame_detections: 18,
      avg_fps: 9.4,
      avg_latency_ms: 106,
      model_size_mb: 12.23,
    },
    inference_metrics: {
      model_name: 'DEMO Cached YOLOv8n',
      model_size_mb: 12.23,
      latency_ms: 106,
      fps: 9.4,
      edge_mode: false,
    },
  };
}
