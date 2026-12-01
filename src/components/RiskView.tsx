import React from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import type { MissionRecord } from '../types/disaster';

interface RiskViewProps {
  mission: MissionRecord | null;
}

export const RiskView: React.FC<RiskViewProps> = ({ mission }) => {
  if (!mission) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center">
        <p className="text-sm text-obsidian-text">
          No risk assessment computed yet. Run a mission to inspect the explainable 7-factor score
          breakdown.
        </p>
      </div>
    );
  }

  const { risk } = mission;
  const isCritical = risk.overall_level === 'Critical';
  const isHighOrMod = risk.overall_level === 'High' || risk.overall_level === 'Moderate';
  const tierColor = isCritical
    ? 'text-obsidian-critical'
    : isHighOrMod
    ? 'text-obsidian-warning'
    : 'text-obsidian-success';

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-mono text-obsidian-muted">
            <ShieldAlert className="w-4 h-4 text-obsidian-warning" />
            <span>EXPLAINABLE MULTI-FACTOR RISK ENGINE</span>
          </div>
          <h2 className="text-2xl font-semibold text-obsidian-text flex items-center gap-2">
            <span>Composite Risk:</span>
            <span className={`inline-flex items-center gap-1.5 ${tierColor}`}>
              {isCritical ? (
                <AlertOctagon className="w-6 h-6" />
              ) : isHighOrMod ? (
                <AlertTriangle className="w-6 h-6" />
              ) : (
                <CheckCircle2 className="w-6 h-6" />
              )}
              {risk.overall_level}
            </span>
          </h2>
          <p className="text-xs font-mono text-obsidian-muted">{risk.formula_summary}</p>
        </div>

        <div className="border border-obsidian-border bg-obsidian-page rounded-md px-6 py-4 text-right shrink-0">
          <div className="text-xs text-obsidian-muted">Score (0–100)</div>
          <div className={`text-4xl font-mono font-bold tabular-nums ${tierColor}`}>
            {risk.total_score}
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted mt-0.5">
            Updated {new Date(risk.computed_at).toLocaleTimeString()}
          </div>
        </div>
      </section>

      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-4">
        <h3 className="text-base font-semibold text-obsidian-text">Factor-by-Factor Score Breakdown</h3>
        <div className="space-y-4">
          {risk.factors.map((factor) => {
            const isHighCrit = factor.normalized_score >= 75;
            const isElevated = factor.normalized_score >= 50 && !isHighCrit;
            const barClass = isHighCrit
              ? 'bg-obsidian-critical'
              : isElevated
              ? 'bg-obsidian-warning'
              : 'bg-obsidian-primary';
            return (
              <div
                key={factor.id}
                className="border border-obsidian-border bg-obsidian-page rounded-md p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium text-obsidian-text flex items-center gap-2">
                      <span>{factor.label}</span>
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-mono ${
                          isHighCrit
                            ? 'text-obsidian-critical'
                            : isElevated
                            ? 'text-obsidian-warning'
                            : 'text-obsidian-success'
                        }`}
                      >
                        {isHighCrit ? (
                          <AlertOctagon className="w-3 h-3 shrink-0" />
                        ) : isElevated ? (
                          <AlertTriangle className="w-3 h-3 shrink-0" />
                        ) : (
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                        )}
                        {isHighCrit ? 'CRITICAL' : isElevated ? 'ELEVATED' : 'LOW'}
                      </span>
                    </div>
                    <div className="text-xs text-obsidian-muted">{factor.explanation}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <div className="text-sm font-semibold text-obsidian-highlight">
                      +{factor.weighted_contribution} pts
                    </div>
                    <div className="text-[11px] text-obsidian-muted">
                      {factor.normalized_score}/100 × weight {(factor.weight * 100).toFixed(0)}%
                    </div>
                  </div>
                </div>

                <div className="w-full h-2 bg-obsidian-panel rounded-full overflow-hidden">
                  <div
                    className={`h-full ${barClass}`}
                    style={{ width: `${factor.normalized_score}%` }}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between text-[11px] font-mono text-obsidian-muted">
                  <span>Observed Input: {factor.raw_value}</span>
                  <span>Source: {factor.data_source}</span>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
