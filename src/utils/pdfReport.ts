import { jsPDF } from 'jspdf';
import type { MissionRecord } from '../types/disaster';
import { getThemeTokens, hexToRgbTuple } from './themeTokens';

async function loadImageDataUrl(url: string): Promise<string | null> {
  if (!url) return null;
  if (url.startsWith('data:')) return url;
  try {
    const resp = await fetch(url);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function generateMissionPdfReport(mission: MissionRecord): Promise<void> {
  const tokens = getThemeTokens();
  const pageRgb = hexToRgbTuple(tokens.page);
  const panelRgb = hexToRgbTuple(tokens.panel);
  const primaryRgb = hexToRgbTuple(tokens.primary);
  const highlightRgb = hexToRgbTuple(tokens.highlight);
  const textRgb = hexToRgbTuple(tokens.text);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  let y = 14;

  const ensureSpace = (needed: number) => {
    if (y + needed > 280) {
      doc.addPage();
      y = 14;
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(14);
    doc.setFontSize(11);
    doc.setTextColor(...panelRgb);
    doc.text(title, 14, y);
    doc.setDrawColor(...primaryRgb);
    doc.setLineWidth(0.35);
    doc.line(14, y + 1.5, 196, y + 1.5);
    y += 6.5;
    doc.setTextColor(...pageRgb);
  };

  // Obsidian black header banner
  doc.setFillColor(...pageRgb);
  doc.rect(0, 0, 210, 29, 'F');
  doc.setDrawColor(...primaryRgb);
  doc.setLineWidth(0.6);
  doc.line(0, 29, 210, 29);

  doc.setTextColor(...textRgb);
  doc.setFontSize(16);
  doc.text('DisasterLens AI — Assessment & Response Report', 14, 13);
  doc.setFontSize(9);
  doc.setTextColor(...highlightRgb);
  doc.text(
    `Mission: ${mission.name} | ID: ${mission.id} | Generated: ${new Date().toISOString()}`,
    14,
    21
  );

  y = 37;
  drawSectionHeading('1. Situation Overview & Provenance');
  doc.setFontSize(9);
  const summaryLines = doc.splitTextToSize(mission.gemini.summary, 182);
  doc.text(summaryLines, 14, y);
  y += summaryLines.length * 4.5 + 3;

  doc.text(
    `Location: ${mission.telemetry.lat.toFixed(5)}, ${mission.telemetry.lon.toFixed(5)} (${mission.telemetry.is_estimated ? 'ESTIMATED' : mission.telemetry.source.toUpperCase()} @ ${mission.telemetry.altitude_m}m AGL)`,
    14,
    y
  );
  y += 5;
  doc.text(
    `Overall Risk: ${mission.risk.overall_level.toUpperCase()} (${mission.risk.total_score}/100) | Detector: ${mission.inference_metrics.model_name} (${mission.inference_metrics.latency_ms} ms) | Reasoning: ${mission.gemini.source_type}`,
    14,
    y
  );
  y += 8;

  // Embedded Annotated Image
  const imgData = await loadImageDataUrl(mission.annotated_image_url);
  if (imgData) {
    ensureSpace(90);
    drawSectionHeading('2. Annotated Aerial Reconnaissance Frame');
    doc.addImage(imgData, 'JPEG', 14, y, 180, 78);
    y += 85;
  }

  // Detections Table
  drawSectionHeading(`3. Object Detections (${mission.detections.length})`);
  doc.setFontSize(8);
  for (const d of mission.detections.slice(0, 18)) {
    ensureSpace(6);
    doc.text(
      `• ${d.object_class}${d.track_id !== null ? ` #${d.track_id}` : ''} | conf ${(d.confidence * 100).toFixed(0)}% | ${d.lat.toFixed(5)}, ${d.lon.toFixed(5)} | ${d.georef_method} | ${d.verification_status}`,
      14,
      y
    );
    y += 4.5;
  }
  y += 5;

  // Risk Breakdown
  drawSectionHeading('4. Explainable Risk Breakdown');
  doc.setFontSize(8);
  for (const f of mission.risk.factors) {
    ensureSpace(6);
    doc.text(
      `• ${f.label}: ${f.normalized_score}/100 (weight ${f.weight}) -> +${f.weighted_contribution} [${f.raw_value}]`,
      14,
      y
    );
    y += 4.5;
  }
  y += 5;

  // Priority Zones (AI Recommendation disclaimer)
  drawSectionHeading('5. Ranked Priority Zones (AI Recommendation — Not an Official Instruction)');
  doc.setFontSize(8);
  for (const pz of mission.priority_zones) {
    ensureSpace(12);
    const lines = doc.splitTextToSize(
      `#${pz.rank} ${pz.name} [${pz.status.toUpperCase()}] (conf ${(pz.confidence * 100).toFixed(0)}%) — ${pz.reason} | Teams: ${pz.recommended_teams}, Boats: ${pz.recommended_boats}, Amb: ${pz.recommended_ambulances}`,
      182
    );
    doc.text(lines, 14, y);
    y += lines.length * 4 + 2;
  }
  y += 3;

  // Data Sources & Uncertainties
  drawSectionHeading('6. Data Sources, Population Estimate & Uncertainties');
  doc.setFontSize(8);
  doc.text(
    `Population Exposure (Estimate): ~${mission.population_exposure.estimated_exposed_population} (${mission.population_exposure.source})`,
    14,
    y
  );
  y += 4.5;
  doc.text(
    `Weather: ${mission.weather.condition} (${mission.weather.source}) | Facilities: ${mission.facilities_source}`,
    14,
    y
  );
  y += 5;
  for (const u of mission.gemini.uncertainties) {
    ensureSpace(6);
    const uLines = doc.splitTextToSize(`Uncertainty: ${u}`, 182);
    doc.text(uLines, 14, y);
    y += uLines.length * 4 + 1;
  }

  doc.save(`disasterlens_report_${mission.id}.pdf`);
}
