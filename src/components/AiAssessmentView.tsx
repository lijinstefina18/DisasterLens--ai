import React, { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Check,
  CheckCircle2,
  Edit3,
  Film,
  Image as ImageIcon,
  Layers,
  Radio,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
  X,
  XCircle,
} from 'lucide-react';
import type {
  DamageScale,
  DetectionRecord,
  MissionRecord,
  VerificationStatus,
} from '../types/disaster';
import type { HumanAlertSettings } from '../hooks/useHumanAlert';
import { fetchJson } from '../utils/apiClient';
import { compressImageForUpload } from '../utils/imageCompress';
import { computeExplainableRiskClient } from '../utils/demoMissionClient';

interface AiAssessmentViewProps {
  mission: MissionRecord | null;
  onMissionUpdated: (mission: MissionRecord) => void;
  alertSettings: HumanAlertSettings;
  setAlertSettings: React.Dispatch<React.SetStateAction<HumanAlertSettings>>;
  qualifiedHumans: DetectionRecord[];
  lastAlertAt: string | null;
  onTestAlertTone: () => void;
}

const MAX_VERCEL_FORM_BYTES = 4.3 * 1024 * 1024;

export const AiAssessmentView: React.FC<AiAssessmentViewProps> = ({
  mission,
  onMissionUpdated,
  alertSettings,
  setAlertSettings,
  qualifiedHumans,
  lastAlertAt,
  onTestAlertTone,
}) => {
  const [mode, setMode] = useState<'image' | 'video' | 'before_after' | 'sar'>('image');
  const [missionName, setMissionName] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [srtFile, setSrtFile] = useState<File | null>(null);
  const [edgeMode, setEdgeMode] = useState(false);

  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [altitudeM, setAltitudeM] = useState('85');
  const [pitchDeg, setPitchDeg] = useState('-75');
  const [focalMm, setFocalMm] = useState('24');

  const [submitting, setSubmitting] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [sliderPct, setSliderPct] = useState(50);
  const [showHeatmapOverlay, setShowHeatmapOverlay] = useState(true);
  const [showAnnotated, setShowAnnotated] = useState(true);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editClass, setEditClass] = useState('');
  const [editDamage, setEditDamage] = useState<DamageScale>('none');
  const [editNotes, setEditNotes] = useState('');

  const handleUploadSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setUploadError(null);

    if (mode === 'video' && !videoFile) {
      setUploadError('Select a drone video file (MP4, MOV, or WEBM).');
      return;
    }
    if (mode !== 'video' && !imageFile) {
      setUploadError('Select a primary post-disaster or SAR image (JPG, PNG, WEBP, or TIFF).');
      return;
    }
    if (mode === 'before_after' && !beforeFile) {
      setUploadError('Select both a BEFORE image and an AFTER image.');
      return;
    }

    setSubmitting(true);
    try {
      const fd = new FormData();
      fd.append('mode', mode);
      fd.append('edge_mode', String(edgeMode));
      if (missionName.trim()) fd.append('mission_name', missionName.trim());

      let totalBytes = 0;

      if (imageFile) {
        const compressed = await compressImageForUpload(
          imageFile,
          mode === 'before_after' ? 1.6 * 1024 * 1024 : 3.5 * 1024 * 1024
        );
        totalBytes += compressed.size;
        fd.append('image', compressed);
      }

      if (beforeFile) {
        const compressedBefore = await compressImageForUpload(beforeFile, 1.6 * 1024 * 1024);
        totalBytes += compressedBefore.size;
        fd.append('before_image', compressedBefore);
      }

      if (videoFile) {
        if (videoFile.size > 4 * 1024 * 1024) {
          throw new Error(
            `Video "${videoFile.name}" is ${(videoFile.size / (1024 * 1024)).toFixed(1)} MB (max ≤4 MB for serverless upload).`
          );
        }
        totalBytes += videoFile.size;
        fd.append('video', videoFile);
      }

      if (srtFile) {
        totalBytes += srtFile.size;
        fd.append('srt', srtFile);
      }

      if (totalBytes > MAX_VERCEL_FORM_BYTES) {
        throw new Error('Combined upload exceeds the 4 MB request size limit. Please choose smaller files.');
      }

      if (lat.trim()) fd.append('lat', lat.trim());
      if (lon.trim()) fd.append('lon', lon.trim());
      if (altitudeM.trim()) fd.append('altitude_m', altitudeM.trim());
      if (pitchDeg.trim()) fd.append('pitch_deg', pitchDeg.trim());
      if (focalMm.trim()) fd.append('focal_length_mm', focalMm.trim());

      const json = await fetchJson<{ mission?: MissionRecord }>('/api/assess', {
        method: 'POST',
        body: fd,
      });
      if (!json.mission) {
        throw new Error('Assessment completed without returning a mission record.');
      }
      onMissionUpdated(json.mission);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload assessment failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDetectionUpdate = async (
    detId: string,
    patch: {
      verification_status?: VerificationStatus;
      object_class?: string;
      damage_scale?: DamageScale;
      notes?: string;
    }
  ) => {
    if (!mission) return;
    setActionError(null);

    if (mission.is_demo) {
      const updatedDetections = mission.detections.map((d) =>
        d.id === detId
          ? {
              ...d,
              ...(patch.verification_status ? { verification_status: patch.verification_status } : {}),
              ...(patch.object_class ? { object_class: patch.object_class } : {}),
              ...(patch.damage_scale ? { damage_scale: patch.damage_scale } : {}),
              ...(patch.notes !== undefined ? { notes: patch.notes } : {}),
            }
          : d
      );
      const nextMission: MissionRecord = {
        ...mission,
        detections: updatedDetections,
        risk: computeExplainableRiskClient({
          detections: updatedDetections,
          gemini: mission.gemini,
          facilities: mission.facilities,
          weather: mission.weather,
          telemetry: mission.telemetry,
        }),
      };
      onMissionUpdated(nextMission);
      setEditingId(null);
      return;
    }

    try {
      const data = await fetchJson<{ mission?: MissionRecord }>(
        `/api/missions/${encodeURIComponent(mission.id)}/detections/${encodeURIComponent(detId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...patch, mission_snapshot: mission }),
        }
      );
      if (data.mission) onMissionUpdated(data.mission);
      setEditingId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to update detection status.');
    }
  };

  const activeDetections = mission
    ? mission.detections.filter((d) => d.verification_status !== 'rejected')
    : [];

  return (
    <div className="space-y-6">
      {/* HUMAN DETECTED ALERT BAR */}
      <section
        className={`border rounded-lg p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 ${
          qualifiedHumans.length > 0
            ? 'border-obsidian-critical bg-obsidian-page'
            : 'border-obsidian-border bg-obsidian-panel'
        }`}
      >
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {qualifiedHumans.length > 0 ? (
              <AlertOctagon className="w-4 h-4 text-obsidian-critical shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-obsidian-warning shrink-0" />
            )}
            <span className="text-sm font-semibold text-obsidian-text">
              HUMAN DETECTED Alert Engine
            </span>
            <span
              className={`text-xs font-mono ${
                qualifiedHumans.length > 0 ? 'text-obsidian-critical' : 'text-obsidian-muted'
              }`}
            >
              {qualifiedHumans.length > 0
                ? `${qualifiedHumans.length} person(s) above ${(alertSettings.confidenceThreshold * 100).toFixed(0)}% · Verification required`
                : 'Standby — triggers only on real YOLO person detections'}
            </span>
          </div>
          {lastAlertAt && (
            <div className="text-xs font-mono text-obsidian-highlight">
              Last audible alert triggered at {new Date(lastAlertAt).toLocaleTimeString()}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <button
            type="button"
            onClick={() =>
              setAlertSettings((s) => ({ ...s, enabled: !s.enabled }))
            }
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md font-semibold border cursor-pointer transition-colors ${
              alertSettings.enabled
                ? 'border-obsidian-primary bg-obsidian-primary text-obsidian-page'
                : 'border-obsidian-border bg-obsidian-page text-obsidian-muted hover:text-obsidian-text'
            }`}
          >
            {alertSettings.enabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {alertSettings.enabled ? 'Audio ON' : 'Audio OFF'}
          </button>

          <label className="flex items-center gap-2 text-obsidian-text">
            <span>Vol</span>
            <input
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              value={alertSettings.volume}
              onChange={(e) =>
                setAlertSettings((s) => ({ ...s, volume: Number(e.target.value) }))
              }
              className="w-20 accent-obsidian-primary"
            />
            <span className="font-mono tabular-nums w-8">
              {Math.round(alertSettings.volume * 100)}%
            </span>
          </label>

          <label className="flex items-center gap-2 text-obsidian-text">
            <span>Conf</span>
            <input
              type="range"
              min={0.25}
              max={0.85}
              step={0.05}
              value={alertSettings.confidenceThreshold}
              onChange={(e) =>
                setAlertSettings((s) => ({
                  ...s,
                  confidenceThreshold: Number(e.target.value),
                }))
              }
              className="w-20 accent-obsidian-primary"
            />
            <span className="font-mono tabular-nums w-8">
              {(alertSettings.confidenceThreshold * 100).toFixed(0)}%
            </span>
          </label>

          <label className="flex items-center gap-2 text-obsidian-text">
            <span>Cooldown</span>
            <input
              type="number"
              min={3}
              max={120}
              value={alertSettings.cooldownSec}
              onChange={(e) =>
                setAlertSettings((s) => ({
                  ...s,
                  cooldownSec: Math.max(3, Number(e.target.value) || 10),
                }))
              }
              className="w-14 bg-obsidian-page border border-obsidian-border rounded px-2 py-1 font-mono text-xs text-obsidian-text"
            />
            <span>s</span>
          </label>

          <button
            type="button"
            onClick={onTestAlertTone}
            className="px-3 py-1.5 rounded-md border border-obsidian-border hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
          >
            Test Tone
          </button>
        </div>
      </section>

      {/* UPLOAD & INFERENCE FORM */}
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-obsidian-border pb-3">
          <div>
            <h2 className="text-base font-semibold text-obsidian-text">Ingest Aerial / Satellite Media</h2>
            <p className="text-xs text-obsidian-muted mt-0.5">
              Supported formats: Images (JPG, PNG, WEBP, TIF/TIFF — auto-compressed to ≤4 MB) · Drone
              Video (MP4, MOV, WEBM ≤4 MB) · Telemetry (DJI .SRT or EXIF GNSS)
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-obsidian-page border border-obsidian-border rounded-md">
            {(
              [
                { id: 'image', label: 'Single Image', icon: ImageIcon },
                { id: 'video', label: 'Drone Video', icon: Film },
                { id: 'before_after', label: 'Before / After', icon: Layers },
                { id: 'sar', label: 'SAR Flood Image', icon: Radio },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setMode(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer whitespace-nowrap ${
                  mode === tab.id
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-raised'
                }`}
              >
                <tab.icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <form onSubmit={handleUploadSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs text-obsidian-muted mb-1">Mission Name (optional)</label>
              <input
                type="text"
                value={missionName}
                onChange={(e) => setMissionName(e.target.value)}
                placeholder="e.g. Assam Brahmaputra Sector 4"
                className="w-full bg-obsidian-page border border-obsidian-border rounded-md px-3 py-2 text-sm text-obsidian-text placeholder:text-obsidian-muted"
              />
            </div>

            {mode !== 'video' && (
              <div>
                <label className="block text-xs text-obsidian-muted mb-1">
                  {mode === 'before_after'
                    ? 'After-Disaster Image (compressed ≤4 MB)'
                    : mode === 'sar'
                    ? 'SAR Radar Image (≤4 MB)'
                    : 'Aerial / Drone Image (compressed ≤4 MB)'}
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.tif,.tiff"
                  onChange={(e) => setImageFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-obsidian-text file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-obsidian-raised file:text-obsidian-text hover:file:bg-obsidian-primary hover:file:text-obsidian-page"
                />
              </div>
            )}

            {mode === 'before_after' && (
              <div>
                <label className="block text-xs text-obsidian-muted mb-1">
                  Before-Disaster Baseline Image (compressed ≤4 MB)
                </label>
                <input
                  type="file"
                  accept=".jpg,.jpeg,.png,.webp,.tif,.tiff"
                  onChange={(e) => setBeforeFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-obsidian-text file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-obsidian-raised file:text-obsidian-text hover:file:bg-obsidian-primary hover:file:text-obsidian-page"
                />
              </div>
            )}

            {mode === 'video' && (
              <div>
                <label className="block text-xs text-obsidian-muted mb-1">
                  Drone Video (MP4/MOV/WEBM ≤4 MB)
                </label>
                <input
                  type="file"
                  accept=".mp4,.mov,.webm"
                  onChange={(e) => setVideoFile(e.target.files?.[0] ?? null)}
                  className="w-full text-xs text-obsidian-text file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-obsidian-raised file:text-obsidian-text hover:file:bg-obsidian-primary hover:file:text-obsidian-page"
                />
              </div>
            )}

            <div>
              <label className="block text-xs text-obsidian-muted mb-1">
                Optional DJI Flight Telemetry (.SRT)
              </label>
              <input
                type="file"
                accept=".srt"
                onChange={(e) => setSrtFile(e.target.files?.[0] ?? null)}
                className="w-full text-xs text-obsidian-text file:mr-3 file:py-1.5 file:px-3 file:rounded file:border-0 file:bg-obsidian-raised file:text-obsidian-text hover:file:bg-obsidian-primary hover:file:text-obsidian-page"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-3 pt-2 border-t border-obsidian-border">
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">
                Incident Lat (if no EXIF)
              </label>
              <input
                type="text"
                value={lat}
                onChange={(e) => setLat(e.target.value)}
                placeholder="25.6120"
                className="w-full bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">
                Incident Lon (if no EXIF)
              </label>
              <input
                type="text"
                value={lon}
                onChange={(e) => setLon(e.target.value)}
                placeholder="85.1415"
                className="w-full bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Altitude (m AGL)</label>
              <input
                type="number"
                value={altitudeM}
                onChange={(e) => setAltitudeM(e.target.value)}
                className="w-full bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Pitch (deg, -90 nadir)</label>
              <input
                type="number"
                value={pitchDeg}
                onChange={(e) => setPitchDeg(e.target.value)}
                className="w-full bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Focal Len (mm)</label>
              <input
                type="number"
                value={focalMm}
                onChange={(e) => setFocalMm(e.target.value)}
                className="w-full bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs font-mono text-obsidian-text"
              />
            </div>
            <div className="flex items-end">
              <label className="flex items-center gap-2 text-xs text-obsidian-text pb-1.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={edgeMode}
                  onChange={(e) => setEdgeMode(e.target.checked)}
                  className="accent-obsidian-primary"
                />
                Lightweight Edge Mode
              </label>
            </div>
          </div>

          {uploadError && (
            <div className="text-xs text-obsidian-critical border border-obsidian-critical bg-obsidian-page rounded px-3 py-2 flex items-center gap-2">
              <AlertOctagon className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-obsidian-muted inline-flex items-center gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 text-obsidian-warning shrink-0" />
              <span>
                If EXIF/SRT GNSS is missing, coordinates are projected from the incident location and
                explicitly marked <span className="text-obsidian-warning font-mono">estimated</span>.
              </span>
            </span>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-2 px-5 py-2 rounded-md bg-obsidian-primary hover:bg-obsidian-highlight disabled:opacity-60 text-obsidian-page text-sm font-semibold cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              {submitting ? 'Running ONNX + Gemini Pipeline...' : 'Analyze Upload'}
            </button>
          </div>
        </form>
      </section>

      {/* ACTIVE ASSESSMENT INSPECTION */}
      {mission ? (
        <div className="space-y-6">
          <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-obsidian-text">
                    {mission.mode === 'sar'
                      ? 'SAR Radar Flood Assessment'
                      : 'Object Detection & Hazard Overlay'}
                  </h3>
                  <div className="text-xs font-mono text-obsidian-muted">
                    Detector: {mission.inference_metrics.model_name} ·{' '}
                    {mission.inference_metrics.latency_ms} ms ({mission.inference_metrics.fps} FPS)
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAnnotated((v) => !v)}
                    className="px-3 py-1 rounded border border-obsidian-border text-xs text-obsidian-text hover:bg-obsidian-raised cursor-pointer"
                  >
                    {showAnnotated ? 'Show Raw Frame' : 'Show Annotated'}
                  </button>
                </div>
              </div>

              <div className="relative rounded-md overflow-hidden border border-obsidian-border bg-obsidian-page">
                <img
                  src={showAnnotated ? mission.annotated_image_url : mission.image_url}
                  alt={mission.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-auto block"
                />
              </div>

              {mission.video_result && (
                <div className="border-t border-obsidian-border pt-3 space-y-2">
                  <div className="flex flex-wrap items-center justify-between text-xs">
                    <span className="font-semibold text-obsidian-text">
                      Annotated Video Tracker Output (IoU Deduplicated)
                    </span>
                    <span className="font-mono text-obsidian-highlight">
                      {mission.video_result.total_frames_sampled} frames · stride{' '}
                      {mission.video_result.frame_stride} ·{' '}
                      {mission.video_result.raw_frame_detections} raw hits →{' '}
                      {Object.entries(mission.video_result.unique_tracks_by_class)
                        .map(([k, v]) => `${v} unique ${k}`)
                        .join(', ') || '0 tracks'}
                    </span>
                  </div>
                  <video
                    controls
                    src={mission.video_result.annotated_video_url}
                    className="w-full rounded border border-obsidian-border bg-obsidian-page max-h-72"
                  />
                </div>
              )}

              {mission.change_diff && (
                <div className="border-t border-obsidian-border pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-obsidian-primary" />
                        Before / After Pixel Change Detection
                      </h4>
                      <div className="text-xs font-mono text-obsidian-muted mt-0.5">
                        Pixel Diff: {mission.change_diff.changed_pixel_pct}% area changed · Mean
                        luminance delta {mission.change_diff.mean_luminance_delta}
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-obsidian-text cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showHeatmapOverlay}
                        onChange={(e) => setShowHeatmapOverlay(e.target.checked)}
                        className="accent-obsidian-critical"
                      />
                      Pixel Diff Heatmap
                    </label>
                  </div>

                  <div className="relative rounded-md overflow-hidden border border-obsidian-border select-none">
                    <img
                      src={mission.change_diff.after_image_url}
                      alt="After disaster"
                      referrerPolicy="no-referrer"
                      className="w-full h-auto block"
                    />
                    {showHeatmapOverlay && (
                      <img
                        src={mission.change_diff.diff_heatmap_url}
                        alt="Pixel difference heatmap"
                        referrerPolicy="no-referrer"
                        className="absolute inset-0 w-full h-full object-cover pointer-events-none opacity-75"
                      />
                    )}
                    <div
                      className="absolute inset-0 overflow-hidden"
                      style={{ clipPath: `inset(0 ${100 - sliderPct}% 0 0)` }}
                    >
                      <img
                        src={mission.change_diff.before_image_url}
                        alt="Before disaster"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div
                      className="absolute top-0 bottom-0 w-0.5 bg-obsidian-highlight pointer-events-none"
                      style={{ left: `${sliderPct}%` }}
                    />
                    <div className="absolute top-2 left-2 bg-obsidian-page/90 border border-obsidian-border px-2 py-0.5 rounded text-[11px] font-mono text-obsidian-text">
                      BEFORE
                    </div>
                    <div className="absolute top-2 right-2 bg-obsidian-page/90 border border-obsidian-border px-2 py-0.5 rounded text-[11px] font-mono text-obsidian-highlight">
                      AFTER {showHeatmapOverlay ? '+ PIXEL DIFF' : ''}
                    </div>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={sliderPct}
                    onChange={(e) => setSliderPct(Number(e.target.value))}
                    className="w-full accent-obsidian-primary"
                  />
                  <p className="text-[11px] text-obsidian-muted">
                    {mission.change_diff.pixel_method_note}
                  </p>
                </div>
              )}
            </div>

            {/* Right Column: Gemini Multimodal Damage & Hazard Reasoning */}
            <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-4">
              <div className="border-b border-obsidian-border pb-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-obsidian-text">
                    Gemini Multimodal Hazard & Damage Reasoning
                  </h3>
                  <span className="text-[11px] font-mono text-obsidian-highlight">
                    {mission.gemini.source_type}
                  </span>
                </div>
                <p className="text-[11px] text-obsidian-muted mt-0.5">
                  Separated from YOLO ONNX object bounding boxes. Model: {mission.gemini.model_used}
                </p>
              </div>

              <p className="text-sm text-obsidian-text leading-relaxed">{mission.gemini.summary}</p>

              <div className="space-y-2">
                <div className="text-xs font-medium text-obsidian-muted">Hazard Assessment</div>
                <div className="grid grid-cols-1 gap-2">
                  {mission.gemini.hazards.map((h) => {
                    const isCritical = h.severity === 'critical' || h.severity === 'high';
                    const isModerate = h.severity === 'moderate';
                    return (
                      <div
                        key={h.type}
                        className="border border-obsidian-border bg-obsidian-page rounded px-3 py-2 flex flex-col gap-1"
                      >
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-obsidian-text capitalize">
                            {h.type.replace('_', ' ')}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-mono ${
                              isCritical
                                ? 'text-obsidian-critical'
                                : isModerate
                                ? 'text-obsidian-warning'
                                : 'text-obsidian-success'
                            }`}
                          >
                            {isCritical ? (
                              <AlertOctagon className="w-3.5 h-3.5" />
                            ) : isModerate ? (
                              <AlertTriangle className="w-3.5 h-3.5" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            {h.present ? h.severity.toUpperCase() : 'NOT DETECTED'} ·{' '}
                            {(h.confidence * 100).toFixed(0)}%
                          </span>
                        </div>
                        <p className="text-xs text-obsidian-muted">{h.evidence}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {mission.gemini.building_assessments.length > 0 && (
                <div className="space-y-2">
                  <div className="text-xs font-medium text-obsidian-muted">
                    Building Damage Scale (none / minor / major / destroyed)
                  </div>
                  <div className="space-y-2">
                    {mission.gemini.building_assessments.map((b) => {
                      const isSevere = b.damage_scale === 'destroyed' || b.damage_scale === 'major';
                      const isMinor = b.damage_scale === 'minor';
                      return (
                        <div
                          key={b.id}
                          className="border border-obsidian-border bg-obsidian-page rounded px-3 py-2 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-medium text-obsidian-text">{b.label}</span>
                            <span
                              className={`inline-flex items-center gap-1 font-mono uppercase ${
                                isSevere
                                  ? 'text-obsidian-critical'
                                  : isMinor
                                  ? 'text-obsidian-warning'
                                  : 'text-obsidian-success'
                              }`}
                            >
                              {isSevere ? (
                                <AlertOctagon className="w-3.5 h-3.5" />
                              ) : isMinor ? (
                                <AlertTriangle className="w-3.5 h-3.5" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              {b.damage_scale}
                            </span>
                          </div>
                          <p className="text-obsidian-muted mt-1">{b.reason}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {mission.gemini.uncertainties.length > 0 && (
                <div className="border-t border-obsidian-border pt-3 space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-obsidian-warning">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>Stated Uncertainties</span>
                  </div>
                  <ul className="text-xs text-obsidian-muted space-y-1 list-disc list-inside">
                    {mission.gemini.uncertainties.map((u, idx) => (
                      <li key={idx}>{u}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>

          {/* Operator Detection Verification Table */}
          <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-obsidian-text">
                  Detection Verification Queue ({activeDetections.length} active /{' '}
                  {mission.detections.length} total)
                </h3>
                <p className="text-xs text-obsidian-muted">
                  Every YOLO detection starts as AI-suggested. Confirm, verify, edit, or reject any
                  record.
                </p>
              </div>
              <div className="text-xs font-mono text-obsidian-highlight">
                Georef: {mission.telemetry.is_estimated ? 'Estimated (Manual)' : mission.telemetry.source.toUpperCase()}
              </div>
            </div>

            {actionError && (
              <div className="text-xs text-obsidian-critical border border-obsidian-critical bg-obsidian-page rounded px-3 py-2 flex items-center gap-2">
                <AlertOctagon className="w-4 h-4 shrink-0" />
                <span>{actionError}</span>
              </div>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-obsidian-border text-obsidian-muted">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Object / Track</th>
                    <th className="py-2 pr-3 font-medium">Confidence</th>
                    <th className="py-2 pr-3 font-medium">Damage Scale</th>
                    <th className="py-2 pr-3 font-medium">Projected Location</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    <th className="py-2 font-medium text-right">Operator Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-obsidian-border/60">
                  {mission.detections.map((d) => {
                    const isEditing = editingId === d.id;
                    return (
                      <tr key={d.id} className="hover:bg-obsidian-raised/50">
                        <td className="py-2.5 pr-3 font-mono text-obsidian-text">
                          {isEditing ? (
                            <input
                              type="text"
                              value={editClass}
                              onChange={(e) => setEditClass(e.target.value)}
                              className="bg-obsidian-page border border-obsidian-border rounded px-2 py-1 text-xs w-28 text-obsidian-text"
                            />
                          ) : (
                            <span>
                              {d.object_class}
                              {d.track_id !== null ? ` #${d.track_id}` : ''}
                            </span>
                          )}
                          <div className="text-[11px] text-obsidian-muted">{d.source_frame}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-obsidian-text">
                          {(d.confidence * 100).toFixed(1)}%
                        </td>
                        <td className="py-2.5 pr-3 font-mono">
                          {isEditing ? (
                            <select
                              value={editDamage}
                              onChange={(e) => setEditDamage(e.target.value as DamageScale)}
                              className="bg-obsidian-page border border-obsidian-border rounded px-2 py-1 text-xs text-obsidian-text"
                            >
                              <option value="none">none</option>
                              <option value="minor">minor</option>
                              <option value="major">major</option>
                              <option value="destroyed">destroyed</option>
                            </select>
                          ) : (
                            <span className="capitalize text-obsidian-text">{d.damage_scale}</span>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-obsidian-highlight">
                          {d.lat.toFixed(5)}, {d.lon.toFixed(5)}
                          <div className="text-[11px] text-obsidian-muted">
                            {d.georef_method}
                            {d.is_estimated ? ' (estimated)' : ''}
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 font-mono">
                          {d.verification_status === 'human-verified' ? (
                            <span className="inline-flex items-center gap-1 text-obsidian-success">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              human-verified
                            </span>
                          ) : d.verification_status === 'confirmed' ? (
                            <span className="inline-flex items-center gap-1 text-obsidian-highlight">
                              <Check className="w-3.5 h-3.5" />
                              confirmed
                            </span>
                          ) : d.verification_status === 'rejected' ? (
                            <span className="inline-flex items-center gap-1 text-obsidian-muted line-through">
                              <XCircle className="w-3.5 h-3.5" />
                              rejected
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-obsidian-warning">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              ai-suggested
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                          {isEditing ? (
                            <>
                              <input
                                type="text"
                                placeholder="Note"
                                value={editNotes}
                                onChange={(e) => setEditNotes(e.target.value)}
                                className="bg-obsidian-page border border-obsidian-border rounded px-2 py-1 text-xs w-28 mr-1 text-obsidian-text"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  handleDetectionUpdate(d.id, {
                                    object_class: editClass,
                                    damage_scale: editDamage,
                                    notes: editNotes,
                                    verification_status: 'human-verified',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-obsidian-primary hover:bg-obsidian-highlight text-obsidian-page font-semibold cursor-pointer"
                              >
                                <Check className="w-3 h-3" /> Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="px-2 py-1 rounded border border-obsidian-border text-obsidian-text hover:bg-obsidian-raised cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                title="Confirm detection"
                                onClick={() =>
                                  handleDetectionUpdate(d.id, { verification_status: 'confirmed' })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-obsidian-primary bg-obsidian-page hover:bg-obsidian-raised text-obsidian-highlight cursor-pointer"
                              >
                                <Check className="w-3 h-3" /> Confirm
                              </button>
                              <button
                                type="button"
                                title="Mark human-verified"
                                onClick={() =>
                                  handleDetectionUpdate(d.id, {
                                    verification_status: 'human-verified',
                                  })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-obsidian-success bg-obsidian-page hover:bg-obsidian-raised text-obsidian-success cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3" /> Verify
                              </button>
                              <button
                                type="button"
                                title="Edit detection"
                                onClick={() => {
                                  setEditingId(d.id);
                                  setEditClass(d.object_class);
                                  setEditDamage(d.damage_scale);
                                  setEditNotes(d.notes ?? '');
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" /> Edit
                              </button>
                              <button
                                type="button"
                                title="Reject false positive"
                                onClick={() =>
                                  handleDetectionUpdate(d.id, { verification_status: 'rejected' })
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-obsidian-critical bg-obsidian-page hover:bg-obsidian-raised text-obsidian-critical hover:text-obsidian-text cursor-pointer"
                              >
                                <X className="w-3 h-3" /> Reject
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      ) : (
        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center space-y-2">
          <div className="text-sm font-medium text-obsidian-text">No assessment loaded yet</div>
          <p className="text-xs text-obsidian-muted">
            Upload an image, drone video, before/after pair, or SAR image above — or run the Demo
            Mission from Command Center.
          </p>
        </div>
      )}
    </div>
  );
};
