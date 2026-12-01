import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  BarChart3,
  Bot,
  Compass,
  FileText,
  Globe,
  Layers,
  Menu,
  Play,
  ShieldAlert,
  Target,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { MissionRecord, NavPage } from './types/disaster';
import { useHumanAlert } from './hooks/useHumanAlert';
import { fetchJson } from './utils/apiClient';
import { buildClientDemoMission } from './utils/demoMissionClient';
import { CommandCenterView } from './components/CommandCenterView';
import { GlobalMonitorView } from './components/GlobalMonitorView';
import { AiAssessmentView } from './components/AiAssessmentView';
import { GeoIntelligenceView } from './components/GeoIntelligenceView';
import { AgentControlRoomView } from './components/AgentControlRoomView';
import { RiskView } from './components/RiskView';
import { ResponsePlannerView } from './components/ResponsePlannerView';
import { ReportsView } from './components/ReportsView';
import { EvaluationView } from './components/EvaluationView';
import { EmergencyCallButton } from './components/EmergencyCallButton';

const NAV_ITEMS: Array<{ id: NavPage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'command', label: 'Command Center', icon: Compass },
  { id: 'globe', label: 'Global Monitor', icon: Globe },
  { id: 'assessment', label: 'AI Assessment', icon: Activity },
  { id: 'geo', label: 'Geo Intelligence', icon: Layers },
  { id: 'agents', label: 'Agent Control Room', icon: Bot },
  { id: 'risk', label: 'Risk', icon: ShieldAlert },
  { id: 'planner', label: 'Response Planner', icon: Target },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'evaluation', label: 'Evaluation', icon: BarChart3 },
];

export default function App() {
  const [activePage, setActivePage] = useState<NavPage>('command');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [mission, setMission] = useState<MissionRecord | null>(null);
  const [missionList, setMissionList] = useState<
    Array<{ id: string; name: string; is_demo: boolean; mode: string; created_at: string; detection_count: number }>
  >([]);
  const [localMissions, setLocalMissions] = useState<Record<string, MissionRecord>>({});
  const [health, setHealth] = useState<{
    yolo_model_ready: boolean;
    yolo_model_size_mb: number;
    gemini_configured: boolean;
    google_maps_configured: boolean;
    nasa_firms_configured: boolean;
  } | null>(null);

  const [demoRunning, setDemoRunning] = useState(false);
  const [demoStepLabel, setDemoStepLabel] = useState('');
  const [demoProgressPct, setDemoProgressPct] = useState(0);

  const {
    settings: alertSettings,
    setSettings: setAlertSettings,
    qualifiedHumans,
    lastTriggeredAt,
    triggerManualTest,
  } = useHumanAlert(mission?.detections ?? [], mission?.id ?? null);

  const refreshMissionsList = async () => {
    try {
      const d = await fetchJson<{ missions?: typeof missionList }>('/api/missions');
      const serverMissions = d.missions ?? [];
      setMissionList((prev) => {
        const localDemoEntries = prev.filter((p) => p.is_demo && !serverMissions.some((s) => s.id === p.id));
        return [...localDemoEntries, ...serverMissions];
      });
    } catch {
      // Ignore silent list fetch failures when offline or running demo-only
    }
  };

  useEffect(() => {
    void fetchJson<NonNullable<typeof health>>('/api/health')
      .then((d) => setHealth(d))
      .catch(() => {});
    void refreshMissionsList();
  }, []);

  const handleSelectMission = async (id: string) => {
    if (!id) return;
    if (localMissions[id]) {
      setMission(localMissions[id]);
      return;
    }
    try {
      const d = await fetchJson<{ mission?: MissionRecord }>(`/api/missions/${encodeURIComponent(id)}`);
      if (d.mission) {
        setMission(d.mission);
      }
    } catch {
      // Keep active mission if lookup fails
    }
  };

  const handleMissionUpdated = (updated: MissionRecord) => {
    setMission(updated);
    setLocalMissions((prev) => ({ ...prev, [updated.id]: updated }));
    setMissionList((prev) => {
      const entry = {
        id: updated.id,
        name: updated.name,
        is_demo: updated.is_demo,
        mode: updated.mode,
        created_at: updated.created_at,
        detection_count: updated.detections.length,
      };
      return [entry, ...prev.filter((m) => m.id !== updated.id)].slice(0, 25);
    });
    if (!updated.is_demo) {
      void refreshMissionsList();
    }
  };

  // Pure client-side Demo Mission: ZERO backend calls required
  const handleRunDemoMission = async () => {
    if (demoRunning) return;
    setDemoRunning(true);
    setDemoProgressPct(12);
    setDemoStepLabel('01. Ingesting bundled before/after aerial & drone video scenario');

    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    try {
      await wait(450);
      setDemoProgressPct(34);
      setDemoStepLabel('02. Loading YOLOv8n cached detections & IoU tracks');

      await wait(450);
      setDemoProgressPct(58);
      setDemoStepLabel('03. Projecting pinhole GNSS coordinates & flood extent');

      const builtMission = await buildClientDemoMission();

      await wait(450);
      setDemoProgressPct(82);
      setDemoStepLabel('04. Coordinating 5 agents, OSM facilities & OSRM detour');

      await wait(400);
      setDemoProgressPct(100);
      setDemoStepLabel('05. Finalizing risk breakdown, EN/HI draft alert & report package');
      handleMissionUpdated(builtMission);

      await wait(250);
      setDemoRunning(false);
      setActivePage('assessment');
    } catch {
      setDemoRunning(false);
      setDemoStepLabel('');
      setDemoProgressPct(0);
    }
  };

  const currentNavLabel = NAV_ITEMS.find((n) => n.id === activePage)?.label ?? 'Command Center';

  return (
    <div className="min-h-screen bg-obsidian-page text-obsidian-text flex">
      {/* Desktop Sidebar (240px) */}
      <aside className="hidden lg:flex w-60 shrink-0 flex-col border-r border-obsidian-border bg-obsidian-panel">
        <div className="h-14 px-5 flex items-center border-b border-obsidian-border">
          <span className="font-display text-base font-bold tracking-tight text-obsidian-text whitespace-nowrap">
            DisasterLens AI
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {NAV_ITEMS.map((item) => {
            const active = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActivePage(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                    : 'text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-raised'
                }`}
              >
                <item.icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-obsidian-page' : 'text-obsidian-muted'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-obsidian-border text-[11px] font-mono text-obsidian-muted space-y-1">
          <div>PromptWars × TechSpark</div>
          <div>ISRO-Aligned EO & UAV</div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 bg-obsidian-panel border-r border-obsidian-border flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-obsidian-border">
              <span className="font-display text-base font-bold text-obsidian-text">
                DisasterLens AI
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 text-obsidian-highlight hover:text-obsidian-text cursor-pointer"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
              {NAV_ITEMS.map((item) => {
                const active = activePage === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActivePage(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-sm cursor-pointer ${
                      active
                        ? 'bg-obsidian-primary text-obsidian-page font-semibold'
                        : 'text-obsidian-text hover:bg-obsidian-raised'
                    }`}
                  >
                    <item.icon
                      className={`w-4 h-4 ${
                        active ? 'text-obsidian-page' : 'text-obsidian-muted'
                      }`}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
          <div
            className="flex-1 bg-obsidian-page/80"
            onClick={() => setMobileMenuOpen(false)}
          />
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract: Breadcrumb/Title — Mission Selector — Controls */}
        <header className="min-h-14 py-1.5 border-b border-obsidian-border bg-obsidian-panel px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden min-h-[44px] min-w-[44px] flex items-center justify-center rounded border border-obsidian-border text-obsidian-text hover:bg-obsidian-raised cursor-pointer shrink-0"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-xs sm:text-sm font-medium text-obsidian-text truncate">
              {currentNavLabel}
            </div>
          </div>

          <div className="hidden xl:flex items-center gap-3 min-w-0">
            {missionList.length > 0 && (
              <select
                value={mission?.id ?? ''}
                onChange={(e) => handleSelectMission(e.target.value)}
                aria-label="Select stored mission"
                className="bg-obsidian-page border border-obsidian-border rounded px-2.5 py-1.5 text-xs text-obsidian-text max-w-xs truncate"
              >
                {!mission && <option value="">Select mission...</option>}
                {missionList.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name} ({m.detection_count})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() =>
                setAlertSettings((s) => ({ ...s, enabled: !s.enabled }))
              }
              aria-label={alertSettings.enabled ? 'Mute human detection sound alert' : 'Enable human detection sound alert'}
              aria-pressed={alertSettings.enabled}
              title={alertSettings.enabled ? 'Human alert audio ON' : 'Human alert audio OFF'}
              className={`min-h-[44px] min-w-[44px] sm:min-w-0 sm:px-2.5 inline-flex items-center justify-center gap-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors shrink-0 ${
                alertSettings.enabled
                  ? 'border-obsidian-border bg-obsidian-page text-obsidian-highlight hover:bg-obsidian-raised'
                  : 'border-obsidian-border bg-obsidian-page text-obsidian-muted hover:text-obsidian-text hover:bg-obsidian-raised'
              }`}
            >
              {alertSettings.enabled ? (
                <Volume2 className="w-4 h-4 shrink-0 text-obsidian-primary" />
              ) : (
                <VolumeX className="w-4 h-4 shrink-0 text-obsidian-muted" />
              )}
              <span className="hidden md:inline font-mono text-[11px]">
                {alertSettings.enabled ? 'Alert Sound' : 'Muted'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleRunDemoMission}
              disabled={demoRunning}
              className="min-h-[44px] inline-flex items-center gap-1.5 px-2 sm:px-3.5 py-1.5 rounded-md bg-obsidian-primary hover:bg-obsidian-highlight disabled:opacity-60 text-obsidian-page text-[11px] sm:text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Play className="w-3.5 h-3.5 shrink-0" />
              <span>{demoRunning ? 'Running...' : 'Run demo mission'}</span>
            </button>

            <EmergencyCallButton />
          </div>
        </header>

        {/* Human Alert Persistent Strip (paired icon + text label + status color) */}
        {qualifiedHumans.length > 0 && (
          <div className="bg-obsidian-page border-b border-obsidian-critical px-4 lg:px-6 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-2 font-mono text-obsidian-critical font-medium">
              <AlertOctagon className="w-4 h-4 shrink-0 text-obsidian-critical" />
              <span>
                HUMAN DETECTED: {qualifiedHumans.length} person(s) above{' '}
                {(alertSettings.confidenceThreshold * 100).toFixed(0)}% threshold · Verification
                required
              </span>
            </span>
            <button
              type="button"
              onClick={() => setActivePage('assessment')}
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-obsidian-critical text-obsidian-page font-semibold hover:opacity-90 cursor-pointer"
            >
              <AlertOctagon className="w-3.5 h-3.5" />
              Verify in AI Assessment
            </button>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          {activePage === 'command' && (
            <CommandCenterView
              mission={mission}
              demoRunning={demoRunning}
              demoStepLabel={demoStepLabel}
              demoProgressPct={demoProgressPct}
              onRunDemoMission={handleRunDemoMission}
              onNavigate={setActivePage}
              health={health}
            />
          )}
          {activePage === 'globe' && <GlobalMonitorView />}
          {activePage === 'assessment' && (
            <AiAssessmentView
              mission={mission}
              onMissionUpdated={handleMissionUpdated}
              alertSettings={alertSettings}
              setAlertSettings={setAlertSettings}
              qualifiedHumans={qualifiedHumans}
              lastAlertAt={lastTriggeredAt}
              onTestAlertTone={triggerManualTest}
            />
          )}
          {activePage === 'geo' && <GeoIntelligenceView mission={mission} />}
          {activePage === 'agents' && <AgentControlRoomView mission={mission} />}
          {activePage === 'risk' && <RiskView mission={mission} />}
          {activePage === 'planner' && (
            <ResponsePlannerView mission={mission} onMissionUpdated={handleMissionUpdated} />
          )}
          {activePage === 'reports' && <ReportsView mission={mission} />}
          {activePage === 'evaluation' && <EvaluationView />}
        </main>
      </div>
    </div>
  );
}
