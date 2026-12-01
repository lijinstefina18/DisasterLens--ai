import React, { useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  Navigation,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import type { MissionRecord, PriorityZone } from '../types/disaster';
import { fetchJson } from '../utils/apiClient';

interface ResponsePlannerViewProps {
  mission: MissionRecord | null;
  onMissionUpdated: (mission: MissionRecord) => void;
}

const INDIA_EMERGENCY_NUMBERS = [
  { code: '112', name: 'National Emergency' },
  { code: '100', name: 'Police' },
  { code: '101', name: 'Fire Brigade' },
  { code: '102', name: 'Ambulance' },
  { code: '1070', name: 'Disaster Helpline (NDMA)' },
  { code: '1098', name: 'Childline' },
];

export const ResponsePlannerView: React.FC<ResponsePlannerViewProps> = ({
  mission,
  onMissionUpdated,
}) => {
  const [teams, setTeams] = useState(4);
  const [boats, setBoats] = useState(3);
  const [ambulances, setAmbulances] = useState(2);
  const [replanning, setReplanning] = useState(false);
  const [plannerError, setPlannerError] = useState<string | null>(null);

  const [editingZoneId, setEditingZoneId] = useState<string | null>(null);
  const [editTeams, setEditTeams] = useState(0);
  const [editBoats, setEditBoats] = useState(0);
  const [editAmbs, setEditAmbs] = useState(0);
  const [editNote, setEditNote] = useState('');

  const [draftEn, setDraftEn] = useState<string | null>(null);
  const [draftHi, setDraftHi] = useState<string | null>(null);

  if (!mission) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center">
        <p className="text-sm text-obsidian-text">
          No active mission. Run Demo Mission or analyze an upload to generate priority zones,
          facility routing, and responder alerts.
        </p>
      </div>
    );
  }

  const handleReplan = async () => {
    setPlannerError(null);
    if (mission.is_demo) {
      let remTeams = teams;
      let remBoats = boats;
      let remAmbs = ambulances;
      const zones = mission.priority_zones.map((zItem) => {
        const t = Math.min(remTeams, Math.max(1, Math.ceil(teams / Math.max(1, mission.priority_zones.length))));
        const b = Math.min(remBoats, Math.ceil(boats / Math.max(1, mission.priority_zones.length)));
        const a = Math.min(remAmbs, Math.ceil(ambulances / Math.max(1, mission.priority_zones.length)));
        remTeams = Math.max(0, remTeams - t);
        remBoats = Math.max(0, remBoats - b);
        remAmbs = Math.max(0, remAmbs - a);
        return {
          ...zItem,
          recommended_teams: t,
          recommended_boats: b,
          recommended_ambulances: a,
          status: 'ai-suggested' as const,
        };
      });
      onMissionUpdated({ ...mission, priority_zones: zones });
      return;
    }

    setReplanning(true);
    try {
      const data = await fetchJson<{ mission?: MissionRecord }>(
        `/api/missions/${encodeURIComponent(mission.id)}/replan`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ teams, boats, ambulances, mission_snapshot: mission }),
        }
      );
      if (data.mission) onMissionUpdated(data.mission);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'Unable to re-allocate resources.');
    } finally {
      setReplanning(false);
    }
  };

  const updateZoneStatus = async (zoneId: string, patch: Partial<PriorityZone>) => {
    setPlannerError(null);
    const updatedZones = mission.priority_zones.map((z) =>
      z.id === zoneId ? { ...z, ...patch } : z
    );

    if (mission.is_demo) {
      onMissionUpdated({ ...mission, priority_zones: updatedZones });
      setEditingZoneId(null);
      return;
    }

    try {
      const data = await fetchJson<{ mission?: MissionRecord }>(
        `/api/missions/${encodeURIComponent(mission.id)}/priority-zones`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ zones: updatedZones, mission_snapshot: mission }),
        }
      );
      if (data.mission) onMissionUpdated(data.mission);
      setEditingZoneId(null);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'Unable to update priority zone.');
    }
  };

  const handleAlertApproval = async (approved: boolean) => {
    setPlannerError(null);
    const nextEn = draftEn ?? mission.alert_draft.english;
    const nextHi = draftHi ?? mission.alert_draft.hindi;

    if (mission.is_demo) {
      onMissionUpdated({
        ...mission,
        alert_draft: {
          ...mission.alert_draft,
          approved_by_operator: approved,
          english: nextEn,
          hindi: nextHi,
        },
      });
      return;
    }

    try {
      const data = await fetchJson<{ mission?: MissionRecord }>(
        `/api/missions/${encodeURIComponent(mission.id)}/alert-approval`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            approved,
            english: nextEn,
            hindi: nextHi,
            mission_snapshot: mission,
          }),
        }
      );
      if (data.mission) onMissionUpdated(data.mission);
    } catch (err) {
      setPlannerError(err instanceof Error ? err.message : 'Unable to save responder alert draft.');
    }
  };

  const enText = draftEn ?? mission.alert_draft.english;
  const hiText = draftHi ?? mission.alert_draft.hindi;

  return (
    <div className="space-y-6">
      {/* Mandatory AI Disclaimer Banner */}
      <div className="border border-obsidian-warning bg-obsidian-panel rounded-lg px-4 py-3 flex items-center gap-3 text-xs text-obsidian-text">
        <AlertTriangle className="w-4 h-4 text-obsidian-warning shrink-0" />
        <span>
          <strong>AI recommendation, not an official instruction.</strong> All priority zones,
          resource allocations, detour routes, and bilingual alerts require explicit human operator
          approval before action.
        </span>
      </div>

      {plannerError && (
        <div className="border border-obsidian-critical bg-obsidian-panel rounded-lg px-4 py-3 flex items-center gap-2 text-xs text-obsidian-critical">
          <AlertOctagon className="w-4 h-4 shrink-0" />
          <span>{plannerError}</span>
        </div>
      )}

      {/* Available Resources Allocation Bar */}
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-obsidian-text">
              Available Field Resources & Allocation
            </h2>
            <p className="text-xs text-obsidian-muted">
              Enter available units to re-compute ranked priority zone assignments.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Rescue Teams</label>
              <input
                type="number"
                min={0}
                max={100}
                value={teams}
                onChange={(e) => setTeams(Math.max(0, Number(e.target.value)))}
                className="w-20 bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-sm font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Rescue Boats</label>
              <input
                type="number"
                min={0}
                max={100}
                value={boats}
                onChange={(e) => setBoats(Math.max(0, Number(e.target.value)))}
                className="w-20 bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-sm font-mono text-obsidian-text"
              />
            </div>
            <div>
              <label className="block text-[11px] text-obsidian-muted mb-1">Ambulances</label>
              <input
                type="number"
                min={0}
                max={100}
                value={ambulances}
                onChange={(e) => setAmbulances(Math.max(0, Number(e.target.value)))}
                className="w-20 bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-sm font-mono text-obsidian-text"
              />
            </div>
            <button
              type="button"
              onClick={handleReplan}
              disabled={replanning}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-obsidian-primary hover:bg-obsidian-highlight disabled:opacity-60 text-obsidian-page text-xs font-semibold cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${replanning ? 'animate-spin' : ''}`} />
              {replanning ? 'Re-allocating...' : 'Re-allocate Resources'}
            </button>
          </div>
        </div>

        {/* Ranked Priority Zones */}
        <div className="space-y-3 pt-2">
          {mission.priority_zones.map((pz) => {
            const isEditing = editingZoneId === pz.id;
            return (
              <div
                key={pz.id}
                className="border border-obsidian-border bg-obsidian-page rounded-md p-4 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs font-mono">
                      <span className="text-obsidian-highlight font-semibold">RANK #{pz.rank}</span>
                      <span aria-hidden="true">·</span>
                      <span className="text-obsidian-muted">
                        Conf {(pz.confidence * 100).toFixed(0)}%
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-obsidian-muted">
                        {pz.lat.toFixed(5)}, {pz.lon.toFixed(5)}
                      </span>
                      <span aria-hidden="true">·</span>
                      {pz.status === 'approved' ? (
                        <span className="inline-flex items-center gap-1 text-obsidian-success">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          APPROVED
                        </span>
                      ) : pz.status === 'rejected' ? (
                        <span className="inline-flex items-center gap-1 text-obsidian-critical">
                          <XCircle className="w-3.5 h-3.5" />
                          REJECTED
                        </span>
                      ) : pz.status === 'modified' ? (
                        <span className="inline-flex items-center gap-1 text-obsidian-highlight">
                          <Edit3 className="w-3.5 h-3.5" />
                          MODIFIED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-obsidian-warning">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          AI-SUGGESTED
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-semibold text-obsidian-text">{pz.name}</h3>
                    <p className="text-xs text-obsidian-muted">{pz.reason}</p>
                  </div>

                  <div className="flex items-center gap-1.5 text-xs shrink-0">
                    <button
                      type="button"
                      onClick={() => updateZoneStatus(pz.id, { status: 'approved' })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-obsidian-success bg-obsidian-page hover:bg-obsidian-raised text-obsidian-success cursor-pointer"
                    >
                      <Check className="w-3 h-3" /> Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingZoneId(pz.id);
                        setEditTeams(pz.recommended_teams);
                        setEditBoats(pz.recommended_boats);
                        setEditAmbs(pz.recommended_ambulances);
                        setEditNote(pz.operator_note ?? '');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised text-obsidian-text cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> Modify
                    </button>
                    <button
                      type="button"
                      onClick={() => updateZoneStatus(pz.id, { status: 'rejected' })}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-obsidian-critical bg-obsidian-page hover:bg-obsidian-raised text-obsidian-critical hover:text-obsidian-text cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Reject
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="flex flex-wrap items-end gap-3 border-t border-obsidian-border pt-3 text-xs">
                    <div>
                      <label className="block text-obsidian-muted mb-1">Teams</label>
                      <input
                        type="number"
                        value={editTeams}
                        onChange={(e) => setEditTeams(Number(e.target.value))}
                        className="w-16 bg-obsidian-panel border border-obsidian-border rounded px-2 py-1 font-mono text-obsidian-text"
                      />
                    </div>
                    <div>
                      <label className="block text-obsidian-muted mb-1">Boats</label>
                      <input
                        type="number"
                        value={editBoats}
                        onChange={(e) => setEditBoats(Number(e.target.value))}
                        className="w-16 bg-obsidian-panel border border-obsidian-border rounded px-2 py-1 font-mono text-obsidian-text"
                      />
                    </div>
                    <div>
                      <label className="block text-obsidian-muted mb-1">Ambulances</label>
                      <input
                        type="number"
                        value={editAmbs}
                        onChange={(e) => setEditAmbs(Number(e.target.value))}
                        className="w-16 bg-obsidian-panel border border-obsidian-border rounded px-2 py-1 font-mono text-obsidian-text"
                      />
                    </div>
                    <div className="flex-1 min-w-[180px]">
                      <label className="block text-obsidian-muted mb-1">Operator Note</label>
                      <input
                        type="text"
                        value={editNote}
                        onChange={(e) => setEditNote(e.target.value)}
                        className="w-full bg-obsidian-panel border border-obsidian-border rounded px-2 py-1 text-obsidian-text"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        updateZoneStatus(pz.id, {
                          recommended_teams: editTeams,
                          recommended_boats: editBoats,
                          recommended_ambulances: editAmbs,
                          operator_note: editNote,
                          status: 'modified',
                        })
                      }
                      className="px-3 py-1.5 rounded bg-obsidian-primary text-obsidian-page font-semibold cursor-pointer"
                    >
                      Save
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-obsidian-border/60">
                    <div className="font-mono text-obsidian-text">
                      Allocation: {pz.recommended_teams} teams · {pz.recommended_boats} boats ·{' '}
                      {pz.recommended_ambulances} ambulances
                    </div>
                    <div className="text-obsidian-warning inline-flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>Uncertainty: {pz.uncertainty}</span>
                    </div>
                  </div>
                )}

                <div className="text-[11px] text-obsidian-muted">
                  Evidence: {pz.evidence.join(' · ')}
                  {pz.operator_note ? ` · Note: ${pz.operator_note}` : ''}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Flood-Aware Routing + Nearby Facilities */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-obsidian-border pb-2.5">
            <h3 className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
              <Navigation className="w-4 h-4 text-obsidian-success" />
              Flood-Aware Detour Routing
            </h3>
            <span className="text-[11px] font-mono text-obsidian-muted">
              {mission.route_comparison?.source ?? 'N/A'}
            </span>
          </div>

          {mission.route_comparison ? (
            <div className="space-y-3 text-xs">
              <div className="text-obsidian-muted">
                Staging Origin:{' '}
                <strong className="text-obsidian-text">{mission.route_comparison.origin_name}</strong>
              </div>
              <div className="border border-obsidian-critical bg-obsidian-page rounded p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 font-mono text-obsidian-critical font-semibold">
                  <AlertOctagon className="w-3.5 h-3.5" />
                  <span>
                    BLOCKED DIRECT ROUTE · {mission.route_comparison.direct_distance_km} km (
                    {mission.route_comparison.direct_duration_min} min)
                  </span>
                </div>
                <div className="text-obsidian-muted">
                  {mission.route_comparison.direct_blocked_reason}
                </div>
              </div>
              <div className="border border-obsidian-success bg-obsidian-page rounded p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 font-mono text-obsidian-success font-semibold">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>
                    SAFE DETOUR ROUTE · {mission.route_comparison.detour_distance_km} km (
                    {mission.route_comparison.detour_duration_min} min)
                  </span>
                </div>
                <div className="text-obsidian-muted">
                  Bypasses flagged flood/blockage coordinates. View full geometry on Geo Intelligence
                  map.
                </div>
              </div>
            </div>
          ) : (
            <p className="text-xs text-obsidian-muted">
              No nearby staging facility available to compute detour route.
            </p>
          )}
        </div>

        <div className="lg:col-span-7 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-obsidian-border pb-2.5">
            <h3 className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
              <Building2 className="w-4 h-4 text-obsidian-primary" />
              Nearby Hospitals, Fire & Police Stations ({mission.facilities.length})
            </h3>
            <span className="text-[11px] font-mono text-obsidian-muted">
              {mission.facilities_source} ·{' '}
              {new Date(mission.facilities_updated_at).toLocaleTimeString()}
            </span>
          </div>

          {mission.facilities.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-obsidian-border text-obsidian-muted">
                  <tr>
                    <th className="py-1.5 pr-3">Name</th>
                    <th className="py-1.5 pr-3">Type</th>
                    <th className="py-1.5 pr-3">Address</th>
                    <th className="py-1.5 pr-3">Distance</th>
                    <th className="py-1.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-obsidian-border/60">
                  {mission.facilities.map((f) => (
                    <tr key={f.id} className="hover:bg-obsidian-raised/50">
                      <td className="py-2 pr-3 font-medium text-obsidian-text">{f.name}</td>
                      <td className="py-2 pr-3 font-mono text-obsidian-highlight capitalize">
                        {f.category.replace('_', ' ')}
                      </td>
                      <td className="py-2 pr-3 text-obsidian-muted">{f.address}</td>
                      <td className="py-2 pr-3 font-mono tabular-nums text-obsidian-text">
                        {f.distance_km} km
                      </td>
                      <td className="py-2 text-obsidian-muted">{f.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-obsidian-muted">
              External facility lookup returned no records or is unavailable offline.
            </p>
          )}
        </div>
      </section>

      {/* Emergency Connect + Draft Bilingual Responder Alert (EN + HI) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-3">
          <h3 className="text-sm font-semibold text-obsidian-text">Emergency Connect (India)</h3>
          <p className="text-xs text-obsidian-muted">
            Click-to-call official numbers. Services are never contacted automatically.
          </p>
          <div className="space-y-2">
            {INDIA_EMERGENCY_NUMBERS.map((n) => (
              <a
                key={n.code}
                href={`tel:${n.code}`}
                className="flex items-center justify-between border border-obsidian-border hover:bg-obsidian-raised bg-obsidian-page rounded px-3 py-2 text-xs transition-colors"
              >
                <span className="text-obsidian-text">
                  <strong className="font-mono text-obsidian-highlight mr-2">{n.code}</strong>
                  {n.name}
                </span>
                <PhoneCall className="w-3.5 h-3.5 text-obsidian-critical" />
              </a>
            ))}
          </div>
        </div>

        <div className="lg:col-span-8 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-obsidian-border pb-2.5">
            <div>
              <h3 className="text-sm font-semibold text-obsidian-text flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-obsidian-primary" />
                Draft Responder Alert (English & Hindi)
              </h3>
              <p className="text-[11px] text-obsidian-muted">{mission.alert_draft.disclaimer}</p>
            </div>
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-mono ${
                mission.alert_draft.approved_by_operator
                  ? 'text-obsidian-success'
                  : 'text-obsidian-warning'
              }`}
            >
              {mission.alert_draft.approved_by_operator ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>OPERATOR APPROVED (Manual Dispatch Ready)</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>PENDING OPERATOR APPROVAL</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-obsidian-muted mb-1">English Dispatch Draft</label>
              <textarea
                rows={5}
                value={enText}
                onChange={(e) => setDraftEn(e.target.value)}
                className="w-full bg-obsidian-page border border-obsidian-border rounded p-3 text-xs text-obsidian-text leading-relaxed"
              />
            </div>
            <div>
              <label className="block text-xs text-obsidian-muted mb-1">
                Hindi Dispatch Draft (हिन्दी ड्राफ्ट)
              </label>
              <textarea
                rows={5}
                value={hiText}
                onChange={(e) => setDraftHi(e.target.value)}
                className="w-full bg-obsidian-page border border-obsidian-border rounded p-3 text-xs text-obsidian-text leading-relaxed"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-obsidian-muted">
              Never auto-sent. Copy approved text to official radio/SMS/NDMA portal.
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleAlertApproval(!mission.alert_draft.approved_by_operator)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-md text-xs font-semibold cursor-pointer ${
                  mission.alert_draft.approved_by_operator
                    ? 'border border-obsidian-border text-obsidian-text hover:bg-obsidian-raised'
                    : 'bg-obsidian-primary hover:bg-obsidian-highlight text-obsidian-page'
                }`}
              >
                {!mission.alert_draft.approved_by_operator && <CheckCircle2 className="w-3.5 h-3.5" />}
                {mission.alert_draft.approved_by_operator
                  ? 'Revoke Approval'
                  : 'Approve Responder Draft'}
              </button>
              <button
                type="button"
                onClick={() => navigator.clipboard?.writeText(`${enText}\n\n${hiText}`)}
                className="px-3 py-2 rounded-md border border-obsidian-border hover:bg-obsidian-raised text-xs text-obsidian-text cursor-pointer"
              >
                Copy Draft
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
