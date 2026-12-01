import type { DetectionRecord, MissionRecord } from '../types/disaster';

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildMissionCsv(mission: MissionRecord): string {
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
  return [headers.join(','), ...rows].join('\n');
}

export function buildMissionGeoJson(mission: MissionRecord): string {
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

  return JSON.stringify(
    {
      type: 'FeatureCollection',
      metadata: {
        mission_id: mission.id,
        mission_name: mission.name,
        is_demo: mission.is_demo,
        exported_at: new Date().toISOString(),
      },
      features,
    },
    null,
    2
  );
}

export function downloadMissionExport(
  mission: MissionRecord,
  format: 'csv' | 'geojson' | 'json'
): void {
  const safeId = mission.id.replace(/[^a-zA-Z0-9_-]/g, '');
  if (format === 'csv') {
    triggerDownload(buildMissionCsv(mission), `disasterlens_${safeId}.csv`, 'text/csv;charset=utf-8');
  } else if (format === 'geojson') {
    triggerDownload(
      buildMissionGeoJson(mission),
      `disasterlens_${safeId}.geojson`,
      'application/geo+json;charset=utf-8'
    );
  } else {
    triggerDownload(
      JSON.stringify(mission, null, 2),
      `disasterlens_${safeId}.json`,
      'application/json;charset=utf-8'
    );
  }
}
