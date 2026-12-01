import React, { useEffect, useState } from 'react';
import { AlertOctagon, AlertTriangle, CheckCircle2, Gauge, RefreshCw, Target } from 'lucide-react';
import type { EvaluationMetrics } from '../types/disaster';
import { fetchJson } from '../utils/apiClient';

export const EvaluationView: React.FC = () => {
  const [metrics, setMetrics] = useState<EvaluationMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadEvaluation = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchJson<{ evaluation?: EvaluationMetrics }>('/api/evaluation');
      if (!data.evaluation) throw new Error('Evaluation metrics were unavailable.');
      setMetrics(data.evaluation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load evaluation metrics.');
    } finally {
      setLoading(false);
    }
  };

  const runFreshBenchmark = async () => {
    setRunning(true);
    setError(null);
    try {
      const data = await fetchJson<{ evaluation?: EvaluationMetrics }>('/api/evaluation/run', {
        method: 'POST',
      });
      if (!data.evaluation) throw new Error('Benchmark run returned no metrics.');
      setMetrics(data.evaluation);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark run failed.');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    void loadEvaluation();
  }, []);

  if (loading) {
    return (
      <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-8 text-center text-sm text-obsidian-muted">
        Measuring live YOLOv8n ONNX precision, recall, latency, and pinhole positional error...
      </div>
    );
  }

  if (error || !metrics) {
    return (
      <div className="border border-obsidian-critical bg-obsidian-page rounded-lg p-6 text-sm text-obsidian-critical flex items-center gap-2">
        <AlertOctagon className="w-4 h-4 shrink-0" />
        <span>{error || 'Evaluation metrics unavailable'}</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-obsidian-text">
            Empirical Model & Georeferencing Evaluation
          </h2>
          <p className="text-xs text-obsidian-muted mt-0.5">
            Real measured values from live {metrics.model_file} inference across{' '}
            {metrics.sample_count} labelled aerial ground-truth frames. Measured at{' '}
            {new Date(metrics.measured_at).toLocaleString()}.
          </p>
        </div>

        <button
          type="button"
          onClick={runFreshBenchmark}
          disabled={running}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-obsidian-primary hover:bg-obsidian-highlight disabled:opacity-60 text-obsidian-page text-xs font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
          {running ? 'Running Live Benchmark...' : 'Re-run Measured Benchmark'}
        </button>
      </section>

      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Precision / Recall</div>
          <div className="text-xl font-mono font-semibold text-obsidian-text tabular-nums">
            {(metrics.precision * 100).toFixed(1)}% / {(metrics.recall * 100).toFixed(1)}%
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted">
            TP {metrics.tp} · FP {metrics.fp} · FN {metrics.fn}
          </div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Mean Positional Error</div>
          <div
            className={`text-xl font-mono font-semibold tabular-nums flex items-center gap-1.5 ${
              metrics.meets_10m_target ? 'text-obsidian-success' : 'text-obsidian-warning'
            }`}
          >
            {metrics.meets_10m_target ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{metrics.mean_positional_error_m.toFixed(2)} m</span>
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted flex items-center gap-1">
            <Target className="w-3 h-3 shrink-0" />
            <span>
              {metrics.meets_10m_target ? 'Within' : 'Above'} {metrics.target_positional_error_m} m
              target (Max {metrics.max_positional_error_m} m)
            </span>
          </div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Inference Latency</div>
          <div className="text-xl font-mono font-semibold text-obsidian-highlight tabular-nums">
            {metrics.avg_latency_ms} ms
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted">CPU ONNX Runtime mean</div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">Measured Throughput</div>
          <div className="text-xl font-mono font-semibold text-obsidian-text tabular-nums flex items-center gap-1.5">
            <Gauge className="w-4 h-4 text-obsidian-primary" />
            {metrics.measured_fps} FPS
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted">640×640 letterbox tensor</div>
        </div>

        <div className="border border-obsidian-border bg-obsidian-panel rounded-lg p-4 space-y-1">
          <div className="text-xs text-obsidian-muted">ONNX Model Size</div>
          <div className="text-xl font-mono font-semibold text-obsidian-text tabular-nums">
            {metrics.model_size_mb} MB
          </div>
          <div className="text-[11px] font-mono text-obsidian-muted truncate">{metrics.model_file}</div>
        </div>
      </section>

      <section className="border border-obsidian-border bg-obsidian-panel rounded-lg p-5 space-y-3">
        <h3 className="text-sm font-semibold text-obsidian-text">Per-Sample Benchmark Measurements</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono">
            <thead className="border-b border-obsidian-border text-obsidian-muted">
              <tr>
                <th className="py-2 pr-3">Sample Frame</th>
                <th className="py-2 pr-3">Ground Truth</th>
                <th className="py-2 pr-3">Predicted</th>
                <th className="py-2 pr-3">Matched (IoU ≥ 0.25)</th>
                <th className="py-2 pr-3">Mean Pos. Error</th>
                <th className="py-2">Latency</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-obsidian-border/60">
              {metrics.per_sample.map((row) => (
                <tr key={row.sample_name} className="hover:bg-obsidian-raised/50">
                  <td className="py-2.5 pr-3 font-sans text-obsidian-text">{row.sample_name}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-obsidian-muted">{row.gt_count}</td>
                  <td className="py-2.5 pr-3 tabular-nums text-obsidian-muted">{row.pred_count}</td>
                  <td className="py-2.5 pr-3 tabular-nums">
                    <span className="inline-flex items-center gap-1 text-obsidian-success">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {row.matched} matched
                    </span>
                  </td>
                  <td className="py-2.5 pr-3 tabular-nums text-obsidian-highlight">
                    {row.mean_pos_err_m.toFixed(2)} m
                  </td>
                  <td className="py-2.5 tabular-nums text-obsidian-muted">{row.latency_ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
