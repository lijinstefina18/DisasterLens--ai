import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import fs from 'fs';
import { z } from 'zod';
import type {
  CameraTelemetry,
  DetectionRecord,
  EmergencyAlertDraft,
  GeminiAssessment,
  PriorityZone,
  RiskBreakdown,
} from '../src/types/disaster.ts';
import { projectPolygonToGeo, projectPixelToGround } from './georef.ts';

const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

const HazardSchema = z.object({
  type: z.enum(['flood', 'fire', 'collapsed_buildings', 'blocked_roads']),
  present: z.boolean(),
  severity: z.enum(['none', 'low', 'moderate', 'high', 'critical']),
  confidence: z.number().min(0).max(1),
  evidence: z.string(),
});

const BuildingSchema = z.object({
  id: z.string(),
  label: z.string(),
  damage_scale: z.enum(['none', 'minor', 'major', 'destroyed']),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
  approx_center_norm: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]).optional(),
});

const RoadBlockageSchema = z.object({
  description: z.string(),
  severity: z.enum(['partial', 'full']),
  approx_center_norm: z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)]),
});

const GeminiVisionResponseSchema = z.object({
  summary: z.string(),
  hazards: z.array(HazardSchema).min(1),
  building_assessments: z.array(BuildingSchema),
  flood_polygon_norm: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])),
  road_blockages: z.array(RoadBlockageSchema),
  uncertainties: z.array(z.string()),
});

const GeminiPlanResponseSchema = z.object({
  priority_zones: z.array(
    z.object({
      rank: z.number().int().min(1),
      name: z.string(),
      reason: z.string(),
      evidence: z.array(z.string()),
      lat: z.number(),
      lon: z.number(),
      confidence: z.number().min(0).max(1),
      uncertainty: z.string(),
      recommended_teams: z.number().int().min(0),
      recommended_boats: z.number().int().min(0),
      recommended_ambulances: z.number().int().min(0),
    })
  ),
  alert_english: z.string(),
  alert_hindi: z.string(),
});

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

export async function runGeminiDamageAssessment(params: {
  imagePath: string;
  beforeImagePath?: string;
  isSar?: boolean;
  telemetry: CameraTelemetry;
  yoloDetections: Array<{ object_class: string; confidence: number; bbox_norm: number[] }>;
}): Promise<GeminiAssessment> {
  const ai = getAiClient();
  if (!ai) {
    return {
      summary: 'Gemini API key is not configured on server. Showing YOLO ONNX detections only; hazard reasoning unavailable.',
      hazards: [
        { type: 'flood', present: false, severity: 'none', confidence: 0, evidence: 'Gemini API key not configured' },
        { type: 'fire', present: false, severity: 'none', confidence: 0, evidence: 'Gemini API key not configured' },
        { type: 'collapsed_buildings', present: false, severity: 'none', confidence: 0, evidence: 'Gemini API key not configured' },
        { type: 'blocked_roads', present: false, severity: 'none', confidence: 0, evidence: 'Gemini API key not configured' },
      ],
      building_assessments: [],
      flood_polygon_norm: [],
      flood_polygon_geo: [],
      road_blockages: [],
      uncertainties: ['GEMINI_API_KEY not set in server environment.'],
      model_used: PRIMARY_MODEL,
      source_type: 'unavailable',
      error: 'GEMINI_API_KEY not configured on server.',
    };
  }

  const parts: Array<{ inlineData?: { mimeType: string; data: string }; text?: string }> = [];
  if (params.beforeImagePath && fs.existsSync(params.beforeImagePath)) {
    parts.push({
      inlineData: {
        mimeType: getMimeType(params.beforeImagePath),
        data: fs.readFileSync(params.beforeImagePath).toString('base64'),
      },
    });
  }

  parts.push({
    inlineData: {
      mimeType: getMimeType(params.imagePath),
      data: fs.readFileSync(params.imagePath).toString('base64'),
    },
  });

  const detSummary =
    params.yoloDetections.length > 0
      ? params.yoloDetections
          .slice(0, 20)
          .map(
            (d, idx) =>
              `${idx + 1}. ${d.object_class} (conf ${(d.confidence * 100).toFixed(0)}%, bbox [${d.bbox_norm.map((n) => n.toFixed(2)).join(', ')}])`
          )
          .join('\n')
      : 'No objects exceeded YOLO confidence threshold.';

  const prompt = `You are a disaster damage and hazard analyst supporting human first responders.
${params.beforeImagePath ? 'Image 1 is BEFORE the disaster. Image 2 is AFTER the disaster.' : 'Analyze this aerial/satellite disaster image.'}
${params.isSar ? 'NOTE: This is a Synthetic Aperture Radar (SAR) image where dark smooth zones typically indicate specular floodwater and bright clusters indicate vertical urban structures.' : ''}

An independent YOLOv8n ONNX object detector already produced these detections (DO NOT invent or alter YOLO object detections; only add structural damage, hazard, flood extent polygon, and blocked road reasoning):
${detSummary}

Return strict JSON evaluating:
1. summary: concise 2-3 sentence factual situation assessment.
2. hazards: all 4 hazard types (flood, fire, collapsed_buildings, blocked_roads) with present, severity, confidence (0..1), and specific visual evidence.
3. building_assessments: up to 6 distinct structures or clusters visible, with damage_scale in [none, minor, major, destroyed], confidence (0..1), reason, and approx_center_norm [x, y] in [0..1].
4. flood_polygon_norm: if flooding is visible, 5 to 8 normalized [x, y] vertices in [0..1] outlining the primary inundated corridor; otherwise empty array [].
5. road_blockages: any blocked/submerged roads with description, severity (partial/full), and approx_center_norm [x, y].
6. uncertainties: honest visual limitations (cloud/shadow/occlusions/oblique angle/SAR speckle).`;

  parts.push({ text: prompt });

  const schema = {
    type: Type.OBJECT,
    properties: {
      summary: { type: Type.STRING },
      hazards: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING },
            present: { type: Type.BOOLEAN },
            severity: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            evidence: { type: Type.STRING },
          },
          required: ['type', 'present', 'severity', 'confidence', 'evidence'],
        },
      },
      building_assessments: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            id: { type: Type.STRING },
            label: { type: Type.STRING },
            damage_scale: { type: Type.STRING },
            confidence: { type: Type.NUMBER },
            reason: { type: Type.STRING },
            approx_center_norm: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          },
          required: ['id', 'label', 'damage_scale', 'confidence', 'reason'],
        },
      },
      flood_polygon_norm: {
        type: Type.ARRAY,
        items: { type: Type.ARRAY, items: { type: Type.NUMBER } },
      },
      road_blockages: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            description: { type: Type.STRING },
            severity: { type: Type.STRING },
            approx_center_norm: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          },
          required: ['description', 'severity', 'approx_center_norm'],
        },
      },
      uncertainties: { type: Type.ARRAY, items: { type: Type.STRING } },
    },
    required: ['summary', 'hazards', 'building_assessments', 'flood_polygon_norm', 'road_blockages', 'uncertainties'],
  };

  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts },
        config: {
          systemInstruction:
            'Output strictly valid JSON matching the schema. Never fabricate human counts or claim certainty when obscured.',
          responseMimeType: 'application/json',
          responseSchema: schema,
          ...(model === PRIMARY_MODEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        },
      });

      const raw = JSON.parse((response.text ?? '{}').trim());
      const parsed = GeminiVisionResponseSchema.parse(raw);

      const floodGeo = projectPolygonToGeo(parsed.flood_polygon_norm, params.telemetry);
      const blockagesWithGeo = parsed.road_blockages.map((rb) => {
        const g = projectPixelToGround(rb.approx_center_norm[0], rb.approx_center_norm[1], params.telemetry);
        return { ...rb, lat: g.lat, lon: g.lon };
      });

      return {
        ...parsed,
        flood_polygon_geo: floodGeo,
        road_blockages: blockagesWithGeo,
        model_used: model,
        source_type: 'gemini-multimodal',
      };
    } catch (err) {
      if (model === FALLBACK_MODEL) {
        const message = err instanceof Error ? err.message : 'Gemini request failed';
        return {
          summary: `Gemini multimodal reasoning unavailable: ${message}`,
          hazards: [
            { type: 'flood', present: false, severity: 'none', confidence: 0, evidence: message },
            { type: 'fire', present: false, severity: 'none', confidence: 0, evidence: message },
            { type: 'collapsed_buildings', present: false, severity: 'none', confidence: 0, evidence: message },
            { type: 'blocked_roads', present: false, severity: 'none', confidence: 0, evidence: message },
          ],
          building_assessments: [],
          flood_polygon_norm: [],
          flood_polygon_geo: [],
          road_blockages: [],
          uncertainties: [`Upstream Gemini error: ${message}`],
          model_used: model,
          source_type: 'unavailable',
          error: message,
        };
      }
    }
  }

  return {
    summary: 'Gemini unavailable',
    hazards: [],
    building_assessments: [],
    flood_polygon_norm: [],
    flood_polygon_geo: [],
    road_blockages: [],
    uncertainties: ['Model call exhausted'],
    model_used: PRIMARY_MODEL,
    source_type: 'unavailable',
  };
}

export async function runGeminiResponsePlanner(params: {
  detections: DetectionRecord[];
  gemini: GeminiAssessment;
  risk: RiskBreakdown;
  telemetry: CameraTelemetry;
  availableResources: { teams: number; boats: number; ambulances: number };
}): Promise<{
  priority_zones: PriorityZone[];
  alert_draft: EmergencyAlertDraft;
  model_used: string;
} | null> {
  const ai = getAiClient();
  if (!ai) return null;

  const peopleCount = params.detections.filter(
    (d) => d.object_class === 'person' && d.verification_status !== 'rejected'
  ).length;

  const prompt = `You are an emergency response planner generating AI recommendations (NOT official instructions).
Incident center: lat ${params.telemetry.lat}, lon ${params.telemetry.lon} (${params.telemetry.is_estimated ? 'estimated manual coordinates' : 'GNSS pinhole projected'}).
Risk Level: ${params.risk.overall_level} (${params.risk.total_score}/100).
Active detections: ${peopleCount} person(s), ${params.detections.length} total objects.
Gemini Hazard Summary: ${params.gemini.summary}
Available operator resources: ${params.availableResources.teams} rescue teams, ${params.availableResources.boats} boats, ${params.availableResources.ambulances} ambulances.

Generate:
1. 3 ranked priority_zones around (${params.telemetry.lat}, ${params.telemetry.lon}) within +/-0.004 deg, allocating available resources conservatively without exceeding available counts in total. Include concrete evidence, confidence (0..1), and explicit uncertainty.
2. alert_english: concise responder dispatch draft in English stating location, hazards, people detected (requiring human verification), and resources requested.
3. alert_hindi: accurate Hindi translation of the same responder dispatch draft.`;

  const schema = {
    type: Type.OBJECT,
    properties: {
      priority_zones: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            rank: { type: Type.INTEGER },
            name: { type: Type.STRING },
            reason: { type: Type.STRING },
            evidence: { type: Type.ARRAY, items: { type: Type.STRING } },
            lat: { type: Type.NUMBER },
            lon: { type: Type.NUMBER },
            confidence: { type: Type.NUMBER },
            uncertainty: { type: Type.STRING },
            recommended_teams: { type: Type.INTEGER },
            recommended_boats: { type: Type.INTEGER },
            recommended_ambulances: { type: Type.INTEGER },
          },
          required: [
            'rank', 'name', 'reason', 'evidence', 'lat', 'lon',
            'confidence', 'uncertainty', 'recommended_teams',
            'recommended_boats', 'recommended_ambulances',
          ],
        },
      },
      alert_english: { type: Type.STRING },
      alert_hindi: { type: Type.STRING },
    },
    required: ['priority_zones', 'alert_english', 'alert_hindi'],
  };

  for (const model of [PRIMARY_MODEL, FALLBACK_MODEL]) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: schema,
          ...(model === PRIMARY_MODEL ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        },
      });
      const parsed = GeminiPlanResponseSchema.parse(JSON.parse((response.text ?? '{}').trim()));
      const zones: PriorityZone[] = parsed.priority_zones.map((zItem, idx) => ({
        id: `pz_${Date.now()}_${idx + 1}`,
        ...zItem,
        status: 'ai-suggested',
      }));
      return {
        priority_zones: zones,
        alert_draft: {
          english: parsed.alert_english,
          hindi: parsed.alert_hindi,
          generated_at: new Date().toISOString(),
          approved_by_operator: false,
          disclaimer:
            'AI-generated draft alert. Operator review and explicit approval required before external dispatch. Never auto-sent.',
        },
        model_used: model,
      };
    } catch {
      if (model === FALLBACK_MODEL) return null;
    }
  }
  return null;
}
