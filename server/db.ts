import Database from 'better-sqlite3';
import path from 'path';
import type {
  AgentTrace,
  DetectionRecord,
  EvaluationMetrics,
  MissionRecord,
  PriorityZone,
} from '../src/types/disaster.ts';
import { DATA_DIR, IS_SERVERLESS } from './runtimePaths.ts';

let db: Database.Database | null = null;
const memMissions = new Map<string, MissionRecord>();
const memEvals: EvaluationMetrics[] = [];
const memExtCache = new Map<string, { source: string; updated_at: string; data: unknown }>();

try {
  const dbPath = path.join(DATA_DIR, 'disasterlens.db');
  const instance = new Database(dbPath);
  if (!IS_SERVERLESS) {
    instance.pragma('journal_mode = WAL');
  }
  instance.pragma('foreign_keys = ON');
  instance.exec(`
    CREATE TABLE IF NOT EXISTS missions (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL,
      created_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS detections (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL,
      track_id INTEGER,
      object_class TEXT NOT NULL,
      source TEXT NOT NULL,
      bbox_norm_json TEXT NOT NULL,
      bbox_px_json TEXT NOT NULL,
      confidence REAL NOT NULL,
      damage_scale TEXT NOT NULL,
      damage_reason TEXT,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      timestamp TEXT NOT NULL,
      source_frame TEXT NOT NULL,
      georef_method TEXT NOT NULL,
      is_estimated INTEGER NOT NULL DEFAULT 0,
      verification_status TEXT NOT NULL,
      notes TEXT,
      FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS agent_traces (
      id TEXT PRIMARY KEY,
      mission_id TEXT NOT NULL,
      agent_name TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      duration_ms INTEGER NOT NULL,
      payload_json TEXT NOT NULL,
      FOREIGN KEY (mission_id) REFERENCES missions(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS evaluation_runs (
      id TEXT PRIMARY KEY,
      measured_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS external_cache (
      cache_key TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL
    );
  `);
  db = instance;
} catch (err) {
  console.warn('SQLite unavailable, using in-memory store fallback:', err instanceof Error ? err.message : err);
  db = null;
}

export function saveMission(mission: MissionRecord): void {
  memMissions.set(mission.id, mission);
  if (!db) return;

  const insertMission = db.prepare(`
    INSERT INTO missions (id, name, is_demo, mode, created_at, payload_json)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      mode = excluded.mode,
      payload_json = excluded.payload_json
  `);

  const deleteDets = db.prepare(`DELETE FROM detections WHERE mission_id = ?`);
  const insertDet = db.prepare(`
    INSERT INTO detections (
      id, mission_id, track_id, object_class, source,
      bbox_norm_json, bbox_px_json, confidence, damage_scale, damage_reason,
      lat, lon, timestamp, source_frame, georef_method, is_estimated,
      verification_status, notes
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const deleteTraces = db.prepare(`DELETE FROM agent_traces WHERE mission_id = ?`);
  const insertTrace = db.prepare(`
    INSERT INTO agent_traces (id, mission_id, agent_name, status, started_at, duration_ms, payload_json)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const tx = db.transaction(() => {
    const missionShell = {
      ...mission,
      detections: [],
      agent_traces: [],
    };
    insertMission.run(
      mission.id,
      mission.name,
      mission.is_demo ? 1 : 0,
      mission.mode,
      mission.created_at,
      JSON.stringify(missionShell)
    );

    deleteDets.run(mission.id);
    for (const d of mission.detections) {
      insertDet.run(
        d.id,
        mission.id,
        d.track_id,
        d.object_class,
        d.source,
        JSON.stringify(d.bbox_norm),
        JSON.stringify(d.bbox_px),
        d.confidence,
        d.damage_scale,
        d.damage_reason ?? null,
        d.lat,
        d.lon,
        d.timestamp,
        d.source_frame,
        d.georef_method,
        d.is_estimated ? 1 : 0,
        d.verification_status,
        d.notes ?? null
      );
    }

    deleteTraces.run(mission.id);
    for (const t of mission.agent_traces) {
      insertTrace.run(
        t.id,
        mission.id,
        t.agent_name,
        t.status,
        t.started_at,
        t.duration_ms,
        JSON.stringify(t)
      );
    }
  });

  tx();
}

export function ensureMissionStored(missionId: string, snapshot?: MissionRecord): MissionRecord | null {
  const existing = getMissionById(missionId);
  if (existing) return existing;
  if (snapshot && snapshot.id === missionId) {
    saveMission(snapshot);
    return getMissionById(missionId) ?? snapshot;
  }
  return null;
}

export function getMissionById(id: string): MissionRecord | null {
  if (!db) {
    return memMissions.get(id) ?? null;
  }

  const row = db
    .prepare(`SELECT payload_json FROM missions WHERE id = ?`)
    .get(id) as { payload_json: string } | undefined;
  if (!row) return memMissions.get(id) ?? null;

  const base = JSON.parse(row.payload_json) as MissionRecord;

  const detRows = db
    .prepare(`SELECT * FROM detections WHERE mission_id = ? ORDER BY confidence DESC`)
    .all(id) as Array<Record<string, unknown>>;

  const detections: DetectionRecord[] = detRows.map((r) => ({
    id: String(r.id),
    mission_id: String(r.mission_id),
    track_id: r.track_id === null ? null : Number(r.track_id),
    object_class: String(r.object_class),
    source: (r.source === 'human' ? 'human' : 'yolo-onnx') as 'yolo-onnx' | 'human',
    bbox_norm: JSON.parse(String(r.bbox_norm_json)),
    bbox_px: JSON.parse(String(r.bbox_px_json)),
    confidence: Number(r.confidence),
    damage_scale: String(r.damage_scale) as DetectionRecord['damage_scale'],
    damage_reason: r.damage_reason ? String(r.damage_reason) : undefined,
    lat: Number(r.lat),
    lon: Number(r.lon),
    timestamp: String(r.timestamp),
    source_frame: String(r.source_frame),
    georef_method: String(r.georef_method) as DetectionRecord['georef_method'],
    is_estimated: Number(r.is_estimated) === 1,
    verification_status: String(r.verification_status) as DetectionRecord['verification_status'],
    notes: r.notes ? String(r.notes) : undefined,
  }));

  const traceRows = db
    .prepare(`SELECT payload_json FROM agent_traces WHERE mission_id = ?`)
    .all(id) as Array<{ payload_json: string }>;

  const agent_traces: AgentTrace[] = traceRows.map((tr) => JSON.parse(tr.payload_json));

  return {
    ...base,
    detections,
    agent_traces,
  };
}

export function listMissions(): Array<{
  id: string;
  name: string;
  is_demo: boolean;
  mode: string;
  created_at: string;
  detection_count: number;
}> {
  if (!db) {
    return Array.from(memMissions.values())
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 25)
      .map((m) => ({
        id: m.id,
        name: m.name,
        is_demo: m.is_demo,
        mode: m.mode,
        created_at: m.created_at,
        detection_count: m.detections.length,
      }));
  }

  const rows = db
    .prepare(`
      SELECT m.id, m.name, m.is_demo, m.mode, m.created_at,
        (SELECT COUNT(*) FROM detections d WHERE d.mission_id = m.id) AS detection_count
      FROM missions m
      ORDER BY m.created_at DESC
      LIMIT 25
    `)
    .all() as Array<{
      id: string;
      name: string;
      is_demo: number;
      mode: string;
      created_at: string;
      detection_count: number;
    }>;

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    is_demo: r.is_demo === 1,
    mode: r.mode,
    created_at: r.created_at,
    detection_count: r.detection_count,
  }));
}

export function updateDetection(
  missionId: string,
  detectionId: string,
  patch: Partial<
    Pick<
      DetectionRecord,
      'object_class' | 'damage_scale' | 'verification_status' | 'lat' | 'lon' | 'notes'
    >
  >
): DetectionRecord | null {
  if (!db) {
    const m = memMissions.get(missionId);
    if (!m) return null;
    const idx = m.detections.findIndex((d) => d.id === detectionId);
    if (idx < 0) return null;
    const updated: DetectionRecord = { ...m.detections[idx], ...patch };
    m.detections[idx] = updated;
    return updated;
  }

  const existing = db
    .prepare(`SELECT * FROM detections WHERE id = ? AND mission_id = ?`)
    .get(detectionId, missionId) as Record<string, unknown> | undefined;
  if (!existing) return null;

  const nextClass = patch.object_class ?? String(existing.object_class);
  const nextDamage = patch.damage_scale ?? String(existing.damage_scale);
  const nextStatus = patch.verification_status ?? String(existing.verification_status);
  const nextLat = patch.lat ?? Number(existing.lat);
  const nextLon = patch.lon ?? Number(existing.lon);
  const nextNotes = patch.notes !== undefined ? patch.notes : (existing.notes ? String(existing.notes) : null);

  db.prepare(`
    UPDATE detections
    SET object_class = ?, damage_scale = ?, verification_status = ?, lat = ?, lon = ?, notes = ?
    WHERE id = ? AND mission_id = ?
  `).run(nextClass, nextDamage, nextStatus, nextLat, nextLon, nextNotes, detectionId, missionId);

  const mission = getMissionById(missionId);
  return mission?.detections.find((d) => d.id === detectionId) ?? null;
}

export function updateMissionPriorityZones(
  missionId: string,
  zones: PriorityZone[]
): MissionRecord | null {
  const mission = getMissionById(missionId);
  if (!mission) return null;
  mission.priority_zones = zones;
  saveMission(mission);
  return mission;
}

export function updateMissionAlertApproval(
  missionId: string,
  approved: boolean,
  english?: string,
  hindi?: string
): MissionRecord | null {
  const mission = getMissionById(missionId);
  if (!mission) return null;
  mission.alert_draft = {
    ...mission.alert_draft,
    approved_by_operator: approved,
    english: english ?? mission.alert_draft.english,
    hindi: hindi ?? mission.alert_draft.hindi,
  };
  saveMission(mission);
  return mission;
}

export function saveEvaluationRun(metrics: EvaluationMetrics): void {
  memEvals.unshift(metrics);
  if (!db) return;
  const id = `eval_${Date.now()}`;
  db.prepare(`INSERT INTO evaluation_runs (id, measured_at, payload_json) VALUES (?, ?, ?)`)
    .run(id, metrics.measured_at, JSON.stringify(metrics));
}

export function getLatestEvaluationRun(): EvaluationMetrics | null {
  if (!db) {
    return memEvals[0] ?? null;
  }
  const row = db
    .prepare(`SELECT payload_json FROM evaluation_runs ORDER BY measured_at DESC LIMIT 1`)
    .get() as { payload_json: string } | undefined;
  return row ? (JSON.parse(row.payload_json) as EvaluationMetrics) : null;
}

export function getExternalCache<T>(key: string, maxAgeMs: number): { data: T; updated_at: string; source: string } | null {
  if (!db) {
    const item = memExtCache.get(key);
    if (!item) return null;
    const age = Date.now() - new Date(item.updated_at).getTime();
    if (Number.isNaN(age) || age > maxAgeMs) return null;
    return { data: item.data as T, updated_at: item.updated_at, source: item.source };
  }

  const row = db
    .prepare(`SELECT source, updated_at, payload_json FROM external_cache WHERE cache_key = ?`)
    .get(key) as { source: string; updated_at: string; payload_json: string } | undefined;
  if (!row) return null;
  const age = Date.now() - new Date(row.updated_at).getTime();
  if (Number.isNaN(age) || age > maxAgeMs) return null;
  return {
    data: JSON.parse(row.payload_json) as T,
    updated_at: row.updated_at,
    source: row.source,
  };
}

export function setExternalCache(key: string, source: string, data: unknown): void {
  const nowIso = new Date().toISOString();
  memExtCache.set(key, { source, updated_at: nowIso, data });
  if (!db) return;
  db.prepare(`
    INSERT INTO external_cache (cache_key, source, updated_at, payload_json)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(cache_key) DO UPDATE SET
      source = excluded.source,
      updated_at = excluded.updated_at,
      payload_json = excluded.payload_json
  `).run(key, source, nowIso, JSON.stringify(data));
}
