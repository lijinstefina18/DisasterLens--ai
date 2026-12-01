import { z } from 'zod';

export const MissionIdSchema = z
  .string()
  .trim()
  .min(1, 'Mission ID is required')
  .max(120, 'Mission ID too long')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid mission ID format');

export const DetectionIdSchema = z
  .string()
  .trim()
  .min(1, 'Detection ID is required')
  .max(120, 'Detection ID too long')
  .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid detection ID format');

export const ExportFormatSchema = z.enum(['csv', 'geojson', 'json']);

export const GlobalEventsQuerySchema = z.object({
  timeframe: z.enum(['24h', '7d', '30d', 'year']).default('7d'),
  category: z.enum(['all', 'earthquake', 'wildfire', 'flood', 'storm']).default('all'),
});

const PriorityZoneItemSchema = z.object({
  id: z.string().min(1),
  rank: z.number().int().min(1),
  name: z.string().min(1),
  reason: z.string(),
  evidence: z.array(z.string()),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  confidence: z.number().min(0).max(1),
  uncertainty: z.string(),
  recommended_teams: z.number().int().min(0),
  recommended_boats: z.number().int().min(0),
  recommended_ambulances: z.number().int().min(0),
  status: z.enum(['ai-suggested', 'approved', 'rejected', 'modified']),
  operator_note: z.string().optional(),
});

// Lightweight validated mission snapshot for stateless serverless persistence fallback
export const MissionSnapshotSchema = z
  .object({
    id: MissionIdSchema,
    name: z.string().min(1).max(200),
    is_demo: z.boolean(),
    created_at: z.string(),
    mode: z.enum(['image', 'video', 'before_after', 'sar', 'demo']),
    detections: z.array(z.any()),
    gemini: z.any(),
    telemetry: z.any(),
    risk: z.any(),
    priority_zones: z.array(z.any()),
    facilities: z.array(z.any()),
    weather: z.any(),
    alert_draft: z.any(),
  })
  .passthrough();

export const DetectionPatchSchema = z.object({
  object_class: z.string().trim().min(1).max(40).optional(),
  damage_scale: z.enum(['none', 'minor', 'major', 'destroyed']).optional(),
  verification_status: z.enum(['ai-suggested', 'confirmed', 'human-verified', 'rejected']).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
  notes: z.string().max(400).optional(),
  mission_snapshot: MissionSnapshotSchema.optional(),
});

export const PriorityZonesPatchSchema = z.object({
  zones: z.array(PriorityZoneItemSchema),
  mission_snapshot: MissionSnapshotSchema.optional(),
});

export const ReplanSchema = z.object({
  teams: z.number().int().min(0).max(500),
  boats: z.number().int().min(0).max(500),
  ambulances: z.number().int().min(0).max(500),
  mission_snapshot: MissionSnapshotSchema.optional(),
});

export const AlertApprovalSchema = z.object({
  approved: z.boolean(),
  english: z.string().trim().min(5).max(2000).optional(),
  hindi: z.string().trim().min(5).max(2000).optional(),
  mission_snapshot: MissionSnapshotSchema.optional(),
});

const optionalFiniteNumber = (min: number, max: number) =>
  z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return undefined;
    const n = Number(val);
    return Number.isFinite(n) ? n : val;
  }, z.number().min(min).max(max).optional());

const optionalResourceInt = (fallback: number) =>
  z.preprocess((val) => {
    if (val === undefined || val === null || val === '') return fallback;
    const n = Number(val);
    return Number.isFinite(n) ? Math.round(n) : val;
  }, z.number().int().min(0).max(500));

export const AssessFieldsSchema = z.object({
  mode: z.enum(['image', 'video', 'before_after', 'sar']).default('image'),
  mission_name: z
    .string()
    .trim()
    .max(100)
    .optional(),
  edge_mode: z
    .preprocess((val) => val === true || val === 'true' || val === '1', z.boolean())
    .default(false),
  lat: optionalFiniteNumber(-90, 90),
  lon: optionalFiniteNumber(-180, 180),
  altitude_m: optionalFiniteNumber(2, 15000),
  yaw_deg: optionalFiniteNumber(-360, 360),
  pitch_deg: optionalFiniteNumber(-90, 10),
  roll_deg: optionalFiniteNumber(-180, 180),
  focal_length_mm: optionalFiniteNumber(1, 500),
  teams: optionalResourceInt(4),
  boats: optionalResourceInt(2),
  ambulances: optionalResourceInt(2),
});
