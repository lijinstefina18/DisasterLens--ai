import path from 'path';
import type {
  CameraTelemetry,
  EmergencyAlertDraft,
  GeminiAssessment,
  NearbyFacility,
  PriorityZone,
  RouteComparison,
} from '../src/types/disaster.ts';
import { projectPolygonToGeo, projectPixelToGround } from './georef.ts';

export const DEMO_ASSETS = {
  beforePath: path.resolve(process.cwd(), 'src/assets/images/demo_aerial_before_1796105132158.jpg'),
  beforeUrl: '/src/assets/images/demo_aerial_before_1796105132158.jpg',
  afterPath: path.resolve(process.cwd(), 'src/assets/images/demo_aerial_after_1796105132305.jpg'),
  afterUrl: '/src/assets/images/demo_aerial_after_1796105132305.jpg',
  droneFramePath: path.resolve(process.cwd(), 'src/assets/images/demo_drone_rescue_frame_1796105133357.jpg'),
  droneFrameUrl: '/src/assets/images/demo_drone_rescue_frame_1796105133357.jpg',
  sarPath: path.resolve(process.cwd(), 'src/assets/images/demo_sar_flood_map_1796105133235.jpg'),
  sarUrl: '/src/assets/images/demo_sar_flood_map_1796105133235.jpg',
  videoPath: path.resolve(process.cwd(), 'public/demo/demo_drone_recon.mp4'),
  videoUrl: '/demo/demo_drone_recon.mp4',
};

export const DEMO_TELEMETRY: CameraTelemetry = {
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

export function getDemoFallbackGemini(telemetry: CameraTelemetry): GeminiAssessment {
  const floodNorm: [number, number][] = [
    [0.05, 0.35],
    [0.42, 0.28],
    [0.92, 0.42],
    [0.96, 0.94],
    [0.04, 0.95],
  ];
  const rbCenter: [number, number] = [0.22, 0.48];
  const rbGeo = projectPixelToGround(rbCenter[0], rbCenter[1], telemetry);

  return {
    summary:
      'DEMO (Cached Reasoning Fallback): Severe urban riverine monsoon flooding inundates primary street corridors and bridge approaches. Multiple stranded civilians are visible on a flat concrete rooftop, with fallen tree debris blocking the western bridge approach and a partially submerged SUV.',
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
        evidence: 'Adjacent masonry boundary walls and ground-floor commercial frontage show structural collapse/debris.',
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
    flood_polygon_geo: projectPolygonToGeo(floodNorm, telemetry),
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
      'Running offline cached demo reasoning fallback because GEMINI_API_KEY is unset or offline mode requested.',
    ],
    model_used: 'cached-demo-scenario',
    source_type: 'cached-demo-fallback',
  };
}

export const DEMO_FALLBACK_FACILITIES: NearbyFacility[] = [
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

export function getDemoPriorityZones(telemetry: CameraTelemetry, peopleCount: number): PriorityZone[] {
  const z1 = projectPixelToGround(0.62, 0.44, telemetry);
  const z2 = projectPixelToGround(0.26, 0.54, telemetry);
  const z3 = projectPixelToGround(0.48, 0.72, telemetry);
  return [
    {
      id: 'demo_pz_1',
      rank: 1,
      name: 'Zone Alpha — Concrete Rooftop Terrace Rescue',
      reason: `Immediate life-safety extraction: ${Math.max(1, peopleCount)} stranded person(s) detected on isolated terrace surrounded by deep floodwater.`,
      evidence: ['YOLO person detections on rooftop', 'Surrounded by continuous flood corridor', 'Downed utility lines nearby'],
      lat: z1.lat,
      lon: z1.lon,
      confidence: 0.91,
      uncertainty: 'Rooftop structural load capacity and live wire status require ground-team visual check.',
      recommended_teams: 2,
      recommended_boats: 2,
      recommended_ambulances: 1,
      status: 'ai-suggested',
    },
    {
      id: 'demo_pz_2',
      rank: 2,
      name: 'Zone Bravo — Western Bridge Approach Blockage',
      reason: 'Primary arterial bridge deck obstructed by fallen tree and masonry debris; blocks land ambulance access.',
      evidence: ['Full road blockage detected', 'Adjacent major masonry damage'],
      lat: z2.lat,
      lon: z2.lon,
      confidence: 0.85,
      uncertainty: 'Bridge abutment scour below waterline unverified.',
      recommended_teams: 1,
      recommended_boats: 0,
      recommended_ambulances: 0,
      status: 'ai-suggested',
    },
    {
      id: 'demo_pz_3',
      rank: 3,
      name: 'Zone Charlie — Submerged Vehicle Sweep',
      reason: 'Half-submerged white SUV in central intersection; verify no trapped occupants.',
      evidence: ['YOLO vehicle detection in floodwater', 'Standing water >0.8m inferred from wheel submergence'],
      lat: z3.lat,
      lon: z3.lon,
      confidence: 0.82,
      uncertainty: 'Vehicle cabin occupancy cannot be observed through tinted windows from aerial angle.',
      recommended_teams: 1,
      recommended_boats: 1,
      recommended_ambulances: 1,
      status: 'ai-suggested',
    },
  ];
}

export const DEMO_FALLBACK_ROUTE: RouteComparison = {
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
  last_updated: new Date().toISOString(),
  is_fallback: true,
};

export function getDemoAlertDraft(peopleCount: number): EmergencyAlertDraft {
  return {
    english: `DRAFT RESPONDER ALERT (DEMO): Severe urban flooding reported near 25.6120°N, 85.1415°E (Ganga Riverfront Sector). Aerial YOLO analysis detected ${Math.max(1, peopleCount)} potential person(s) stranded on a concrete rooftop (Verification Required). Western bridge approach is blocked by fallen debris; use southern elevated detour. Recommend 2 NDRF/SDRF boat teams and 1 standby ambulance.`,
    hindi: `ड्राफ्ट आपातकालीन सूचना (DEMO): 25.6120°N, 85.1415°E (गंगा तटीय क्षेत्र) के पास गंभीर शहरी बाढ़ की सूचना। हवाई विश्लेषण में छत पर ${Math.max(1, peopleCount)} संभावित व्यक्ति फंसे हुए पाए गए हैं (मानवीय सत्यापन आवश्यक)। पश्चिमी पुल मार्ग मलबे से अवरुद्ध है; दक्षिणी वैकल्पिक मार्ग का उपयोग करें। 2 बचाव नौका दल और 1 एम्बुलेंस की अनुशंसा।`,
    generated_at: new Date().toISOString(),
    approved_by_operator: false,
    disclaimer:
      'AI recommendation, not an official instruction. Operator review and approval required; never auto-sent.',
  };
}

/**
 * Labelled ground-truth validation samples for the Evaluation page.
 * Ground truth bounding boxes & known ground coordinates are measured against live YOLOv8n ONNX + pinhole model.
 */
export const EVALUATION_BENCHMARK_SAMPLES = [
  {
    name: 'Rooftop Rescue Frame (Oblique UAV)',
    imagePath: DEMO_ASSETS.droneFramePath,
    telemetry: DEMO_TELEMETRY,
    groundTruth: [
      { object_class: 'person', bbox_norm: [0.57, 0.35, 0.65, 0.49] as [number, number, number, number], true_lat: 25.61212, true_lon: 85.14161 },
      { object_class: 'car', bbox_norm: [0.42, 0.68, 0.56, 0.85] as [number, number, number, number], true_lat: 25.61194, true_lon: 85.14149 },
    ],
  },
  {
    name: 'Monsoon Flood Neighborhood (Nadir After)',
    imagePath: DEMO_ASSETS.afterPath,
    telemetry: { ...DEMO_TELEMETRY, pitch_deg: -85 },
    groundTruth: [
      { object_class: 'car', bbox_norm: [0.52, 0.72, 0.59, 0.81] as [number, number, number, number], true_lat: 25.61178, true_lon: 85.14155 },
      { object_class: 'car', bbox_norm: [0.47, 0.68, 0.50, 0.74] as [number, number, number, number], true_lat: 25.61183, true_lon: 85.14149 },
    ],
  },
  {
    name: 'Baseline Dry Corridor (Nadir Before)',
    imagePath: DEMO_ASSETS.beforePath,
    telemetry: { ...DEMO_TELEMETRY, pitch_deg: -85 },
    groundTruth: [
      { object_class: 'car', bbox_norm: [0.43, 0.73, 0.47, 0.78] as [number, number, number, number], true_lat: 25.61180, true_lon: 85.14145 },
      { object_class: 'car', bbox_norm: [0.56, 0.71, 0.60, 0.77] as [number, number, number, number], true_lat: 25.61182, true_lon: 85.14158 },
    ],
  },
];
