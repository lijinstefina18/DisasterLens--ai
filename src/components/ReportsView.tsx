import React, { useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileCode,
  FileJson,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import type { MissionRecord } from '../types/disaster';
import { downloadMissionExport } from '../utils/clientExports';
import { generateMissionPdfReport } from '../utils/pdfReport';

interface ReportsViewProps {
  mission: MissionRecord | null;
}

export const ReportsView: React.FC<ReportsViewProps> = ({ mission }) => {
  const [pdfGenerating, setPdfGenerating] = useState(false);

  if (!mission) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center">
        <p className="text-sm text-obsidian-text">
          No mission loaded. Run the Demo Mission or analyze an upload to export PDF, CSV, GeoJSON,
          and JSON audit packages.
        </p>
      </div>
    );
  }

  const handleDownloadPdf = async () => {
    setPdfGenerating(true);
    try {
      await generateMissionPdfReport(mission);
    } finally {
      setPdfGenerating(false);
    }
  };

  const verifiedCount = mission.detections.filter(
    (d) => d.verification_status === 'confirmed' || d.verification_status === 'human-verified'
  ).length;

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
        <div className="border-b border-obsidian-border pb-3">
          <h2 className="text-base font-semibold text-obsidian-text">
            Export Assessment & Response Reports
          </h2>
          <p className="text-xs text-obsidian-muted mt-0.5">
            All exports include annotated imagery (PDF), detection coordinates, risk factor
            breakdown, AI recommendations with disclaimer, data sources, uncertainties, and
            operator verification status.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <button
            type="button"
            onClick={handleDownloadPdf}
            disabled={pdfGenerating}
            className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md p-4 space-y-2 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <FileText className="w-5 h-5 text-obsidian-critical" />
              <Download className="w-4 h-4 text-obsidian-muted group-hover:text-obsidian-highlight" />
            </div>
            <div className="text-sm font-semibold text-obsidian-text">
              {pdfGenerating ? 'Generating PDF...' : 'Export PDF Dossier'}
            </div>
            <p className="text-xs text-obsidian-muted group-hover:text-obsidian-text">
              Embedded annotated frame, detections, risk breakdown, zones & uncertainties.
            </p>
          </button>

          <button
            type="button"
            onClick={() => downloadMissionExport(mission, 'csv')}
            className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md p-4 space-y-2 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <FileSpreadsheet className="w-5 h-5 text-obsidian-success" />
              <Download className="w-4 h-4 text-obsidian-muted group-hover:text-obsidian-highlight" />
            </div>
            <div className="text-sm font-semibold text-obsidian-text">Export CSV Table</div>
            <p className="text-xs text-obsidian-muted group-hover:text-obsidian-text">
              Tabular detection records with bbox, lat/lon, georef_method & verification.
            </p>
          </button>

          <button
            type="button"
            onClick={() => downloadMissionExport(mission, 'geojson')}
            className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md p-4 space-y-2 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <FileCode className="w-5 h-5 text-obsidian-primary" />
              <Download className="w-4 h-4 text-obsidian-muted group-hover:text-obsidian-highlight" />
            </div>
            <div className="text-sm font-semibold text-obsidian-text">Export GeoJSON</div>
            <p className="text-xs text-obsidian-muted group-hover:text-obsidian-text">
              GIS-ready FeatureCollection of detections, flood extent polygon & priority zones.
            </p>
          </button>

          <button
            type="button"
            onClick={() => downloadMissionExport(mission, 'json')}
            className="text-left border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded-md p-4 space-y-2 transition-colors cursor-pointer group"
          >
            <div className="flex items-center justify-between">
              <FileJson className="w-5 h-5 text-obsidian-warning" />
              <Download className="w-4 h-4 text-obsidian-muted group-hover:text-obsidian-highlight" />
            </div>
            <div className="text-sm font-semibold text-obsidian-text">Export Full JSON</div>
            <p className="text-xs text-obsidian-muted group-hover:text-obsidian-text">
              Complete mission audit package including 5-agent traces and raw provenance.
            </p>
          </button>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-3">
          <div className="text-sm font-semibold text-obsidian-text">
            Annotated Image Included in PDF
          </div>
          <img
            src={mission.annotated_image_url}
            alt="Annotated mission preview"
            referrerPolicy="no-referrer"
            className="w-full rounded border border-obsidian-border"
          />
          <div className="text-xs font-mono text-obsidian-muted">
            {mission.detections.length} detections ({verifiedCount} verified) · Risk{' '}
            {mission.risk.overall_level} ({mission.risk.total_score}/100)
          </div>
        </div>

        <div className="lg:col-span-7 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
          <h3 className="text-sm font-semibold text-obsidian-text">
            Provenance, Data Sources & Uncertainties Included
          </h3>
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="border border-obsidian-border bg-obsidian-page rounded p-3">
              <dt className="text-obsidian-muted">Object Detector</dt>
              <dd className="font-mono text-obsidian-text mt-0.5">
                {mission.inference_metrics.model_name} ({mission.inference_metrics.model_size_mb} MB)
              </dd>
            </div>
            <div className="border border-obsidian-border bg-obsidian-page rounded p-3">
              <dt className="text-obsidian-muted">Multimodal Reasoning</dt>
              <dd className="font-mono text-obsidian-text mt-0.5">
                {mission.gemini.model_used} ({mission.gemini.source_type})
              </dd>
            </div>
            <div className="border border-obsidian-border bg-obsidian-page rounded p-3">
              <dt className="text-obsidian-muted">Facilities & Routing</dt>
              <dd className="font-mono text-obsidian-text mt-0.5">
                {mission.facilities_source} · {mission.route_comparison?.source ?? 'N/A'}
              </dd>
            </div>
            <div className="border border-obsidian-border bg-obsidian-page rounded p-3">
              <dt className="text-obsidian-muted">Population & Weather</dt>
              <dd className="font-mono text-obsidian-text mt-0.5">
                {mission.population_exposure.source} · {mission.weather.source}
              </dd>
            </div>
          </dl>

          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-medium text-obsidian-warning">
              <AlertTriangle className="w-3.5 h-3.5" />
              <span>Documented Uncertainties</span>
            </div>
            <ul className="text-xs text-obsidian-muted space-y-1 list-disc list-inside">
              {mission.gemini.uncertainties.map((u, i) => (
                <li key={i}>{u}</li>
              ))}
              {mission.telemetry.is_estimated && (
                <li>
                  Coordinates derived from manual location anchor (no EXIF/SRT GNSS telemetry).
                </li>
              )}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
};
