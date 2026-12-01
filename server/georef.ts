import exifr from 'exifr';
import sharp from 'sharp';
import fs from 'fs';
import type { CameraTelemetry, GeorefMethod } from '../src/types/disaster.ts';

export interface SrtEntry {
  frame: number;
  lat: number;
  lon: number;
  altitude_m: number;
  focal_length_mm?: number;
  yaw_deg?: number;
  pitch_deg?: number;
  roll_deg?: number;
}

export function parseDjiSrt(srtContent: string): SrtEntry[] {
  const entries: SrtEntry[] = [];
  const blocks = srtContent.trim().split(/\r?\n\r?\n/);

  for (let idx = 0; idx < blocks.length; idx++) {
    const block = blocks[idx];
    const latMatch = block.match(/\[latitude\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
    const lonMatch = block.match(/\[longitude\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
    const altMatch =
      block.match(/\[(?:rel_alt|abs_alt|altitude)\s*:\s*([+-]?\d+(?:\.\d+)?)/i);
    const focalMatch = block.match(/\[focal_len\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
    const yawMatch = block.match(/\[(?:gb_yaw|yaw)\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
    const pitchMatch = block.match(/\[(?:gb_pitch|pitch)\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);
    const rollMatch = block.match(/\[(?:gb_roll|roll)\s*:\s*([+-]?\d+(?:\.\d+)?)\]/i);

    if (latMatch && lonMatch) {
      entries.push({
        frame: idx + 1,
        lat: Number(latMatch[1]),
        lon: Number(lonMatch[1]),
        altitude_m: altMatch ? Math.max(5, Number(altMatch[1])) : 80,
        focal_length_mm: focalMatch ? Number(focalMatch[1]) : undefined,
        yaw_deg: yawMatch ? Number(yawMatch[1]) : undefined,
        pitch_deg: pitchMatch ? Number(pitchMatch[1]) : undefined,
        roll_deg: rollMatch ? Number(rollMatch[1]) : undefined,
      });
    }
  }
  return entries;
}

export async function extractCameraTelemetry(
  imagePath: string,
  overrides: Partial<CameraTelemetry> = {},
  srtPath?: string
): Promise<CameraTelemetry> {
  const meta = await sharp(imagePath).metadata();
  const imageWidth = meta.width ?? 1280;
  const imageHeight = meta.height ?? 720;

  let exifData: Record<string, unknown> | null = null;
  try {
    exifData = await exifr.parse(imagePath, {
      gps: true,
      xmp: true,
      tiff: true,
      exif: true,
    });
  } catch {
    exifData = null;
  }

  let srtFirst: SrtEntry | undefined;
  if (srtPath && fs.existsSync(srtPath)) {
    const srtText = fs.readFileSync(srtPath, 'utf-8');
    srtFirst = parseDjiSrt(srtText)[0];
  }

  const exifLat = typeof exifData?.latitude === 'number' ? exifData.latitude : undefined;
  const exifLon = typeof exifData?.longitude === 'number' ? exifData.longitude : undefined;
  const exifAlt = typeof exifData?.GPSAltitude === 'number' ? exifData.GPSAltitude : undefined;
  const exifFocal = typeof exifData?.FocalLength === 'number' ? exifData.FocalLength : undefined;

  const hasExifGps = exifLat !== undefined && exifLon !== undefined && !Number.isNaN(exifLat) && !Number.isNaN(exifLon);
  const hasSrtGps = srtFirst !== undefined;

  const source: CameraTelemetry['source'] = hasSrtGps
    ? 'srt'
    : hasExifGps
    ? 'exif'
    : 'manual';

  const lat = overrides.lat ?? srtFirst?.lat ?? exifLat ?? 25.612;
  const lon = overrides.lon ?? srtFirst?.lon ?? exifLon ?? 85.1415;
  const altitude_m = overrides.altitude_m ?? srtFirst?.altitude_m ?? (exifAlt && exifAlt > 2 ? exifAlt : 85);
  const yaw_deg = overrides.yaw_deg ?? srtFirst?.yaw_deg ?? Number(exifData?.GimbalYawDegree ?? 0);
  const pitch_deg = overrides.pitch_deg ?? srtFirst?.pitch_deg ?? Number(exifData?.GimbalPitchDegree ?? -75);
  const roll_deg = overrides.roll_deg ?? srtFirst?.roll_deg ?? Number(exifData?.GimbalRollDegree ?? 0);
  const focal_length_mm = overrides.focal_length_mm ?? srtFirst?.focal_length_mm ?? exifFocal ?? 24;
  const sensor_width_mm = overrides.sensor_width_mm ?? 36;
  const sensor_height_mm = overrides.sensor_height_mm ?? Number((36 * (imageHeight / imageWidth)).toFixed(2));

  return {
    lat,
    lon,
    altitude_m,
    yaw_deg: Number.isFinite(yaw_deg) ? yaw_deg : 0,
    pitch_deg: Number.isFinite(pitch_deg) ? pitch_deg : -75,
    roll_deg: Number.isFinite(roll_deg) ? roll_deg : 0,
    focal_length_mm,
    sensor_width_mm,
    sensor_height_mm,
    image_width: imageWidth,
    image_height: imageHeight,
    source,
    is_estimated: source === 'manual',
    camera_model: typeof exifData?.Model === 'string' ? exifData.Model : undefined,
    captured_at:
      exifData?.DateTimeOriginal instanceof Date
        ? exifData.DateTimeOriginal.toISOString()
        : undefined,
  };
}

export function getGeorefMethod(telemetry: CameraTelemetry): GeorefMethod {
  if (telemetry.source === 'exif') return 'exif_gnss_pinhole';
  if (telemetry.source === 'srt') return 'srt_gnss_pinhole';
  return 'manual_location_estimated';
}

/**
 * Pinhole camera model projecting normalized image coordinates (u, v in [0..1])
 * onto a flat ground plane at z = -altitude_m using camera yaw, pitch, roll,
 * focal length, and sensor size.
 *
 * Coordinate convention:
 * - Camera frame before rotation: +X right, +Y down in image, +Z forward (optical axis).
 * - Pitch = -90 deg means camera points straight nadir (-Z_world).
 * - Pitch = 0 deg means camera points horizontally along heading (yaw).
 * - Yaw = 0 deg means North (+Y_world), 90 deg means East (+X_world).
 */
export function projectPixelToGround(
  uNorm: number,
  vNorm: number,
  telemetry: CameraTelemetry
): { lat: number; lon: number; east_m: number; north_m: number } {
  const f = Math.max(1, telemetry.focal_length_mm);
  const xCam = ((uNorm - 0.5) * telemetry.sensor_width_mm) / f;
  const yCam = ((vNorm - 0.5) * telemetry.sensor_height_mm) / f;
  const zCam = 1.0;

  const deg2rad = Math.PI / 180;
  // Convert camera ray (right, down, forward) to level North-East-Up (ENU) frame
  // Pitch is elevation relative to horizon (-90 = nadir down, -60 = oblique downward)
  const pitchRad = telemetry.pitch_deg * deg2rad;
  const rollRad = telemetry.roll_deg * deg2rad;
  const yawRad = telemetry.yaw_deg * deg2rad;

  // Apply roll in camera plane
  const cosR = Math.cos(rollRad);
  const sinR = Math.sin(rollRad);
  const xr = xCam * cosR - yCam * sinR;
  const yr = xCam * sinR + yCam * cosR;
  const zr = zCam;

  // Map camera axes to pitch-tilted local body frame (Forward = +Y_b, Right = +X_b, Up = +Z_b)
  // At pitch = 0: forward = +Y_b, right = +X_b, image_down = -Z_b
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);

  const rightB = xr;
  const forwardB = zr * cosP + yr * sinP;
  const upB = zr * sinP - yr * cosP;

  // Rotate around Up axis by Yaw (clockwise from North)
  const cosY = Math.cos(yawRad);
  const sinY = Math.sin(yawRad);
  const eastDir = rightB * cosY + forwardB * sinY;
  const northDir = -rightB * sinY + forwardB * cosY;
  const upDir = upB;

  // Intersect ray with ground plane Z_world = -altitude_m
  const safeUp = upDir < -0.08 ? upDir : -0.08;
  const t = -telemetry.altitude_m / safeUp;

  // Clamp extreme horizon projections to 400m max ground swath
  const rawEast = eastDir * t;
  const rawNorth = northDir * t;
  const dist = Math.hypot(rawEast, rawNorth);
  const scaleClamp = dist > 400 ? 400 / dist : 1;

  const east_m = Number((rawEast * scaleClamp).toFixed(2));
  const north_m = Number((rawNorth * scaleClamp).toFixed(2));

  const metersPerDegLat = 111320;
  const metersPerDegLon = 111320 * Math.cos(telemetry.lat * deg2rad);

  const lat = Number((telemetry.lat + north_m / metersPerDegLat).toFixed(6));
  const lon = Number((telemetry.lon + east_m / Math.max(1000, metersPerDegLon)).toFixed(6));

  return { lat, lon, east_m, north_m };
}

export function projectPolygonToGeo(
  pointsNorm: [number, number][],
  telemetry: CameraTelemetry
): [number, number][] {
  return pointsNorm.map(([u, v]) => {
    const p = projectPixelToGround(u, v, telemetry);
    return [p.lon, p.lat];
  });
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return Number((R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))).toFixed(2));
}
