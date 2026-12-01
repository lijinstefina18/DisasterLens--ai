import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Cpu } from 'lucide-react';
import type { MissionRecord } from '../types/disaster';

interface AgentControlRoomViewProps {
  mission: MissionRecord | null;
}

export const AgentControlRoomView: React.FC<AgentControlRoomViewProps> = ({ mission }) => {
  const [selectedAgent, setSelectedAgent] = useState<string | null>(null);

  if (!mission) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center">
        <p className="text-sm text-obsidian-text">
          Run the Demo Mission or analyze an upload to inspect the 5-agent orchestrator trace.
        </p>
      </div>
    );
  }

  const activeTrace =
    mission.agent_traces.find((t) => t.agent_name === selectedAgent) ??
    mission.agent_traces[0];

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-obsidian-border pb-3 mb-4">
          <div>
            <h2 className="text-base font-semibold text-obsidian-text">
              Modular Agent Orchestrator Control Room
            </h2>
            <p className="text-xs text-obsidian-muted">
              Sequential backend functions coordinated for mission {mission.id}: Vision →
              Geospatial → EmergencyResponse → Risk → Verification.
            </p>
          </div>
          <span className="text-xs font-mono text-obsidian-highlight">
            Total Pipeline:{' '}
            {mission.agent_traces.reduce((sum, t) => sum + t.duration_ms, 0)} ms
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          {mission.agent_traces.map((trace, idx) => {
            const isSelected = activeTrace?.id === trace.id;
            return (
              <button
                key={trace.id}
                type="button"
                onClick={() => setSelectedAgent(trace.agent_name)}
                className={`text-left border rounded-md p-3.5 transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-obsidian-primary bg-obsidian-raised'
                    : 'border-obsidian-border bg-obsidian-page hover:bg-obsidian-raised'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-mono text-obsidian-highlight mb-1.5">
                  <span>0{idx + 1}</span>
                  <span
                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-obsidian-page ${
                      trace.status === 'completed'
                        ? 'text-obsidian-success'
                        : trace.status === 'warning'
                        ? 'text-obsidian-warning'
                        : 'text-obsidian-highlight'
                    }`}
                  >
                    {trace.status === 'completed' ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : trace.status === 'warning' ? (
                      <AlertTriangle className="w-3.5 h-3.5" />
                    ) : (
                      <Clock className="w-3.5 h-3.5" />
                    )}
                    {trace.status}
                  </span>
                </div>
                <div className="text-sm font-semibold text-obsidian-text truncate">
                  {trace.agent_name}
                </div>
                <div className="text-xs font-mono text-obsidian-highlight mt-1 tabular-nums">
                  {trace.duration_ms} ms
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {activeTrace && (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-5 border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-obsidian-border pb-3">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-obsidian-text">
                <Cpu className="w-4 h-4 text-obsidian-primary" />
                {activeTrace.agent_name} Reasoning Trace
              </span>
              <span className="text-xs font-mono text-obsidian-muted tabular-nums">
                {activeTrace.duration_ms} ms
              </span>
            </div>

            <ol className="space-y-2.5 text-xs text-obsidian-text list-decimal list-inside">
              {activeTrace.reasoning_trace.map((step, i) => (
                <li key={i} className="leading-relaxed">
                  {step}
                </li>
              ))}
            </ol>

            {activeTrace.warnings.length > 0 && (
              <div className="border border-obsidian-warning bg-obsidian-page rounded p-3 space-y-1">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-obsidian-warning">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Audit Warnings</span>
                </div>
                {activeTrace.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-obsidian-highlight">
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-2">
              <div className="text-xs font-semibold text-obsidian-text">Structured Inputs</div>
              <pre className="text-[11px] font-mono text-obsidian-highlight bg-obsidian-page border border-obsidian-border rounded p-3 overflow-auto max-h-80">
                {JSON.stringify(activeTrace.inputs, null, 2)}
              </pre>
            </div>
            <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-2">
              <div className="text-xs font-semibold text-obsidian-text">Structured Outputs</div>
              <pre className="text-[11px] font-mono text-obsidian-text bg-obsidian-page border border-obsidian-border rounded p-3 overflow-auto max-h-80">
                {JSON.stringify(activeTrace.outputs, null, 2)}
              </pre>
            </div>
          </div>
        </section>
      )}
    </div>
  );
};
