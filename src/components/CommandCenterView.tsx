import React from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Compass,
  FileText,
  Layers,
  PhoneCall,
  Play,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { MissionRecord, NavPage } from '../types/disaster';

interface CommandCenterViewProps {
  mission: MissionRecord | null;
  demoRunning: boolean;
  demoStepLabel: string;
  demoProgressPct: number;
  onRunDemoMission: () => void;
  onNavigate: (page: NavPage) => void;
  health: {
    yolo_model_ready: boolean;
    yolo_model_size_mb: number;
    gemini_configured: boolean;
    google_maps_configured: boolean;
    nasa_firms_configured: boolean;
  } | null;
}

const INDIA_HELPLINES = [
  { number: '112', label: 'National Emergency (All-in-One)' },
  { number: '1070', label: 'NDMA / State Disaster Helpline' },
  { number: '101', label: 'Fire & Rescue Services' },
  { number: '102', label: 'Emergency Ambulance' },
  { number: '100', label: 'Police Control Room' },
  { number: '1098', label: 'Childline Emergency' },
];

export const CommandCenterView: React.FC<CommandCenterViewProps> = ({
  mission,
  demoRunning,
  demoStepLabel,
  demoProgressPct,
  onRunDemoMission,
  onNavigate,
  health,
}) => {
  const activeDetections = mission
    ? mission.detections.filter((d) => d.verification_status !== 'rejected')
    : [];
  const peopleCount = activeDetections.filter((d) => d.object_class === 'person').length;
  const verifiedCount = activeDetections.filter(
    (d) => d.verification_status === 'confirmed' || d.verification_status === 'human-verified'
  ).length;

  return (
    <div className="space-y-6">
      {/* Hero Operations Banner */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch border border-obsidian-border bg-obsidian-panel rounded-lg p-6">
        <div className="lg:col-span-7 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-obsidian-highlight">
              <span>ISRO-Aligned EO & UAV Assessment</span>
              <span aria-hidden="true">·</span>
              <span>ONNX YOLOv8n ({health ? `${health.yolo_model_size_mb} MB` : '12.23 MB'})</span>
              <span aria-hidden="true">·</span>
              <span>{health?.gemini_configured ? 'Gemini Flash Live' : 'Offline Demo Ready'}</span>
            </div>
            <h1 className="text-2xl lg:text-3xl font-semibold tracking-tight text-obsidian-text max-w-2xl text-balance">
              See the Disaster. Understand the Impact. Coordinate the Response.
            </h1>
            <p className="text-sm text-obsidian-muted leading-relaxed max-w-2xl">
              Upload drone imagery, reconnaissance video, SAR radar frames, or before/after pairs.
              DisasterLens AI separates real ONNX object detection from Gemini multimodal hazard
              reasoning, projects coordinates via pinhole camera geometry, and enforces human
              verification before dispatch.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onRunDemoMission}
              disabled={demoRunning}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-obsidian-primary hover:bg-obsidian-highlight disabled:opacity-60 text-obsidian-page font-semibold text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-4 h-4" />
              {demoRunning ? 'Running Demo Mission...' : 'Run demo mission'}
            </button>
            <button
              type="button"
              onClick={() => onNavigate('assessment')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-obsidian-border hover:bg-obsidian-raised text-obsidian-text text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="w-4 h-4 text-obsidian-highlight" />
              Upload Imagery / Video
            </button>
            <button
              type="button"
              onClick={() => onNavigate('globe')}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-md border border-obsidian-border hover:bg-obsidian-raised text-obsidian-text text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Compass className="w-4 h-4 text-obsidian-warning" />
              Open 3D Global Monitor
            </button>
          </div>

          {demoRunning && (
            <div className="border border-obsidian-primary bg-obsidian-page rounded-md p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs font-mono">
                <span className="text-obsidian-highlight">DEMO MISSION PIPELINE · {demoStepLabel}</span>
                <span className="text-obsidian-text tabular-nums">{demoProgressPct}%</span>
              </div>
              <div className="w-full h-1.5 bg-obsidian-panel rounded-full overflow-hidden">
                <div
                  className="h-full bg-obsidian-primary transition-all duration-300"
                  style={{ width: `${demoProgressPct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Right visual preview */}
        <div className="lg:col-span-5 relative rounded-md overflow-hidden border border-obsidian-border bg-obsidian-page min-h-[230px]">
          <img
            src={mission ? mission.annotated_image_url : '/src/assets/images/demo_drone_rescue_frame_1796105133357.jpg'}
            alt="Aerial disaster reconnaissance preview"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-obsidian-page/95 via-obsidian-page/30 to-transparent flex flex-col justify-end p-4">
            <div className="text-xs font-mono text-obsidian-highlight">
              {mission ? (
                <>
                  <span>{mission.is_demo ? 'DEMO SCENARIO' : 'ACTIVE MISSION'}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    {mission.telemetry.lat.toFixed(4)}°N, {mission.telemetry.lon.toFixed(4)}°E
                  </span>
                </>
              ) : (
                <span>BUNDLED DEMO READY · Patna Ganga Riverfront Flood Scenario</span>
              )}
            </div>
            <p className="text-sm font-medium text-obsidian-text mt-0.5 truncate">
              {mission ? mission.name : 'Click "Run demo mission" to execute full 5-agent workflow'}
            </p>
          </div>
        </div>
      </section>

      {/* 4-Column KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Active Detections (YOLO ONNX)</div>
          <div className="text-2xl font-mono font-semibold text-obsidian-text tabular-nums">
            {mission ? activeDetections.length : '0'}
          </div>
          <div className="text-xs font-mono text-obsidian-muted flex items-center gap-1.5">
            {mission ? (
              <>
                <CheckCircle2 className="w-3.5 h-3.5 text-obsidian-success shrink-0" />
                <span>
                  {verifiedCount} verified · {mission.inference_metrics.latency_ms} ms
                </span>
              </>
            ) : (
              <span>Awaiting mission assessment</span>
            )}
          </div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Human Detections (Alert Gate)</div>
          <div className="text-2xl font-mono font-semibold tabular-nums flex items-center gap-2 text-obsidian-text">
            {peopleCount > 0 && <AlertOctagon className="w-5 h-5 text-obsidian-critical shrink-0" />}
            <span>{mission ? peopleCount : '0'}</span>
          </div>
          <div className="text-xs font-mono text-obsidian-muted">
            {peopleCount > 0 ? (
              <span className="inline-flex items-center gap-1 text-obsidian-warning">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                Verification required
              </span>
            ) : (
              'No unverified person hits'
            )}
          </div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Composite Risk Score</div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-mono font-semibold tabular-nums text-obsidian-text">
              {mission ? `${mission.risk.total_score}/100` : '--'}
            </span>
            <span
              className={`text-xs font-mono inline-flex items-center gap-1 ${
                mission?.risk.overall_level === 'Critical'
                  ? 'text-obsidian-critical'
                  : mission?.risk.overall_level === 'High' || mission?.risk.overall_level === 'Moderate'
                  ? 'text-obsidian-warning'
                  : 'text-obsidian-highlight'
              }`}
            >
              {mission?.risk.overall_level === 'Critical' && (
                <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
              )}
              {(mission?.risk.overall_level === 'High' || mission?.risk.overall_level === 'Moderate') && (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              )}
              {mission?.risk.overall_level === 'Low' && (
                <CheckCircle2 className="w-3.5 h-3.5 text-obsidian-success shrink-0" />
              )}
              {mission ? mission.risk.overall_level : 'N/A'}
            </span>
          </div>
          <div className="text-xs font-mono text-obsidian-muted">7 explainable weighted factors</div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Exposed Population (Estimate)</div>
          <div className="text-2xl font-mono font-semibold text-obsidian-text tabular-nums">
            {mission ? `~${mission.population_exposure.estimated_exposed_population.toLocaleString()}` : '--'}
          </div>
          <div className="text-xs font-mono text-obsidian-muted truncate">
            {mission ? mission.population_exposure.source : 'WorldPop / Gridded Baseline'}
          </div>
        </div>
      </section>

      {/* Active Mission Summary & Quick Module Links */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-obsidian-border pb-3">
            <h2 className="text-base font-semibold text-obsidian-text">Mission Workflow Modules</h2>
            <span className="text-xs font-mono text-obsidian-muted">All 5 Agents Modularized</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {[
              {
                page: 'assessment' as NavPage,
                icon: Activity,
                title: 'AI Assessment & Verification',
                desc: 'YOLO ONNX boxes, Gemini damage scale, audio human alert, before/after diff.',
              },
              {
                page: 'geo' as NavPage,
                icon: Layers,
                title: 'Geo Intelligence Map',
                desc: 'Pinhole GNSS projection, flood polygons, OSM facilities, SAR & weather.',
              },
              {
                page: 'agents' as NavPage,
                icon: ShieldCheck,
                title: 'Agent Control Room',
                desc: 'Live trace, inputs, outputs & reasoning across all 5 backend agents.',
              },
              {
                page: 'planner' as NavPage,
                icon: AlertTriangle,
                title: 'Response Planner & EN/HI Alerts',
                desc: 'Ranked priority zones, flood-aware OSRM detours & operator approval.',
              },
              {
                page: 'reports' as NavPage,
                icon: FileText,
                title: 'Exportable Audit Reports',
                desc: 'Download PDF (with annotated image), CSV, GeoJSON, and JSON.',
              },
              {
                page: 'evaluation' as NavPage,
                icon: Compass,
                title: 'Measured Evaluation Metrics',
                desc: 'Real precision/recall, positional error vs 10m target, FPS & latency.',
              },
            ].map((item) => (
              <button
                key={item.page}
                type="button"
                onClick={() => onNavigate(item.page)}
                className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md p-3.5 transition-colors group cursor-pointer"
              >
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-sm font-medium text-obsidian-text">
                    <item.icon className="w-4 h-4 text-obsidian-primary group-hover:text-obsidian-highlight" />
                    {item.title}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5 text-obsidian-muted group-hover:text-obsidian-highlight" />
                </div>
                <p className="text-xs text-obsidian-muted group-hover:text-obsidian-text mt-1.5 leading-relaxed">
                  {item.desc}
                </p>
              </button>
            ))}
          </div>
        </div>

        {/* Emergency Connect India Directory */}
        <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-obsidian-border pb-3">
            <h2 className="text-base font-semibold text-obsidian-text">Emergency Connect (India)</h2>
            <span className="inline-flex items-center gap-1 text-xs font-mono text-obsidian-warning">
              <AlertTriangle className="w-3.5 h-3.5" />
              Manual Operator Dial
            </span>
          </div>
          <p className="text-xs text-obsidian-muted leading-relaxed">
            Click-to-call official Indian emergency helplines. DisasterLens AI never auto-dials or
            claims external agencies were contacted.
          </p>
          <div className="grid grid-cols-2 gap-2.5">
            {INDIA_HELPLINES.map((h) => (
              <a
                key={h.number}
                href={`tel:${h.number}`}
                className="group flex items-center justify-between border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md px-3 py-2.5 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-base font-mono font-semibold text-obsidian-text tabular-nums">
                    {h.number}
                  </div>
                  <div className="text-[11px] text-obsidian-muted group-hover:text-obsidian-text truncate">
                    {h.label}
                  </div>
                </div>
                <PhoneCall className="w-4 h-4 text-obsidian-critical shrink-0 ml-2" />
              </a>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};
