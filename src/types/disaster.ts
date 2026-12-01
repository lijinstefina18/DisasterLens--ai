export type NavPage =
  | 'command'
  | 'globe'
  | 'assessment'
  | 'geo'
  | 'agents'
  | 'risk'
  | 'planner'
  | 'reports'
  | 'evaluation';

export type VerificationStatus =
  | 'ai-suggested'
  | 'confirmed'
  | 'human-verified'
  | 'rejected';

export type DamageScale = 'none' | 'minor' | 'major' | 'destroyed';

export type GeorefMethod =
  | 'exif_gnss_pinhole'
  | 'srt_gnss_pinhole'
  | 'manual_location_estimated';

export interface CameraTelemetry {
  lat: number;
  lon: number;
  altitude_m: number;
  yaw_deg: number;
  pitch_deg: number;
  roll_deg: number;
  focal_length_mm: number;
  sensor_width_mm: number;
  sensor_height_mm: number;
  image_width: number;
  image_height: number;
  source: 'exif' | 'srt' | 'manual';
  is_estimated: boolean;
  camera_model?: string;
  captured_at?: string;
}

export interface DetectionRecord {
  id: string;
  mission_id: string;
  track_id: number | null;
  object_class: string;
  source: 'yolo-onnx' | 'human';
  bbox_norm: [number, number, number, number]; // [x1, y1, x2, y2] 0..1
  bbox_px: [number, number, number, number];
  confidence: number;
  damage_scale: DamageScale;
  damage_reason?: string;
  lat: number;
  lon: number;
  timestamp: string;
  source_frame: string;
  georef_method: GeorefMethod;
  is_estimated: boolean;
  verification_status: VerificationStatus;
  notes?: string;
}

export interface HazardAssessment {
  type: 'flood' | 'fire' | 'collapsed_buildings' | 'blocked_roads';
  present: boolean;
  severity: 'none' | 'low' | 'moderate' | 'high' | 'critical';
  confidence: number;
  evidence: string;
}

export interface BuildingDamageItem {
  id: string;
  label: string;
  damage_scale: DamageScale;
  confidence: number;
  reason: string;
  approx_center_norm?: [number, number];
}

export interface GeminiAssessment {
  summary: string;
  hazards: HazardAssessment[];
  building_assessments: BuildingDamageItem[];
  flood_polygon_norm: [number, number][];
  flood_polygon_geo: [number, number][]; // [lon, lat]
  road_blockages: Array<{
    description: string;
    severity: 'partial' | 'full';
    approx_center_norm: [number, number];
    lat?: number;
    lon?: number;
  }>;
  uncertainties: string[];
  model_used: string;
  source_type: 'gemini-multimodal' | 'cached-demo-fallback' | 'unavailable';
  error?: string;
}

export interface AgentTrace {
  id: string;
  mission_id: string;
  agent_name:
    | 'VisionAgent'
    | 'GeospatialAgent'
    | 'RiskAgent'
    | 'EmergencyResponseAgent'
    | 'VerificationAgent';
  status: 'pending' | 'running' | 'completed' | 'warning' | 'error';
  started_at: string;
  duration_ms: number;
  inputs: Record<string, unknown>;
  outputs: Record<string, unknown>;
  reasoning_trace: string[];
  warnings: string[];
}

export interface RiskFactorBreakdown {
  id: string;
  label: string;
  raw_value: string;
  normalized_score: number; // 0..100
  weight: number; // 0..1
  weighted_contribution: number;
  explanation: string;
  data_source: string;
}

export interface RiskBreakdown {
  overall_level: 'Low' | 'Moderate' | 'High' | 'Critical';
  total_score: number; // 0..100
  factors: RiskFactorBreakdown[];
  formula_summary: string;
  computed_at: string;
}

export interface PriorityZone {
  id: string;
  rank: number;
  name: string;
  reason: string;
  evidence: string[];
  lat: number;
  lon: number;
  confidence: number;
  uncertainty: string;
  recommended_teams: number;
  recommended_boats: number;
  recommended_ambulances: number;
  status: 'ai-suggested' | 'approved' | 'rejected' | 'modified';
  operator_note?: string;
}

export interface NearbyFacility {
  id: string;
  category: 'hospital' | 'fire_station' | 'police';
  name: string;
  address: string;
  distance_km: number;
  lat: number;
  lon: number;
  source: string;
}

export interface RouteComparison {
  origin_name: string;
  origin: [number, number]; // [lat, lon]
  destination: [number, number]; // [lat, lon]
  direct_route_coords: [number, number][];
  direct_distance_km: number;
  direct_duration_min: number;
  direct_blocked_reason: string;
  detour_route_coords: [number, number][];
  detour_distance_km: number;
  detour_duration_min: number;
  source: string;
  last_updated: string;
  is_fallback: boolean;
}

export interface EmergencyAlertDraft {
  english: string;
  hindi: string;
  generated_at: string;
  approved_by_operator: boolean;
  disclaimer: string;
}

export interface WeatherSnapshot {
  temperature_c: number;
  precipitation_mm: number;
  wind_kmh: number;
  humidity_pct: number;
  condition: string;
  source: string;
  last_updated: string;
  unavailable?: boolean;
}

export interface PopulationExposure {
  estimated_exposed_population: number;
  area_sq_km: number;
  density_per_sq_km: number;
  methodology: string;
  source: string;
  last_updated: string;
  is_estimate: true;
}

export interface ChangeDiffResult {
  before_image_url: string;
  after_image_url: string;
  diff_heatmap_url: string;
  changed_pixel_pct: number;
  mean_luminance_delta: number;
  hotspots: Array<{ x_norm: number; y_norm: number; intensity: number }>;
  pixel_method_note: string;
  ai_interpretation?: string;
}

export interface VideoTrackingResult {
  input_video_url: string;
  annotated_video_url: string;
  total_frames_sampled: number;
  frame_stride: number;
  edge_mode: boolean;
  unique_tracks_by_class: Record<string, number>;
  raw_frame_detections: number;
  avg_fps: number;
  avg_latency_ms: number;
  model_size_mb: number;
}

export interface MissionRecord {
  id: string;
  name: string;
  is_demo: boolean;
  created_at: string;
  mode: 'image' | 'video' | 'before_after' | 'sar' | 'demo';
  image_url: string;
  annotated_image_url: string;
  before_image_url?: string;
  sar_image_url?: string;
  telemetry: CameraTelemetry;
  detections: DetectionRecord[];
  gemini: GeminiAssessment;
  agent_traces: AgentTrace[];
  risk: RiskBreakdown;
  priority_zones: PriorityZone[];
  facilities: NearbyFacility[];
  facilities_source: string;
  facilities_updated_at: string;
  route_comparison: RouteComparison | null;
  weather: WeatherSnapshot;
  population_exposure: PopulationExposure;
  alert_draft: EmergencyAlertDraft;
  change_diff?: ChangeDiffResult;
  video_result?: VideoTrackingResult;
  inference_metrics: {
    model_name: string;
    model_size_mb: number;
    latency_ms: number;
    fps: number;
    edge_mode: boolean;
  };
}

export interface EvaluationMetrics {
  sample_count: number;
  precision: number;
  recall: number;
  f1_score: number;
  tp: number;
  fp: number;
  fn: number;
  mean_positional_error_m: number;
  max_positional_error_m: number;
  target_positional_error_m: number;
  meets_10m_target: boolean;
  avg_latency_ms: number;
  measured_fps: number;
  model_size_mb: number;
  model_file: string;
  per_sample: Array<{
    sample_name: string;
    gt_count: number;
    pred_count: number;
    matched: number;
    latency_ms: number;
    mean_pos_err_m: number;
  }>;
  measured_at: string;
}

export interface GlobalDisasterEvent {
  id: string;
  title: string;
  category: 'earthquake' | 'wildfire' | 'flood' | 'storm' | 'volcano';
  lat: number;
  lon: number;
  country: string;
  magnitude_or_severity: number;
  severity_label: string;
  timestamp: string;
  source: string;
  url?: string;
}
