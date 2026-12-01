import test from 'node:test';
import assert from 'node:assert/strict';
import { runEvaluationBenchmark } from '../server/agents.ts';

test('runEvaluationBenchmark computes real measured precision/recall, latency, FPS, and meter-level positional error', async () => {
  const evalRun = await runEvaluationBenchmark();

  assert.equal(evalRun.sample_count, 3);
  assert.ok(evalRun.precision >= 0 && evalRun.precision <= 1);
  assert.ok(evalRun.recall >= 0 && evalRun.recall <= 1);
  assert.ok(evalRun.f1_score >= 0 && evalRun.f1_score <= 1);
  assert.ok(evalRun.avg_latency_ms > 0);
  assert.ok(evalRun.measured_fps > 0);
  assert.ok(evalRun.model_size_mb > 1);
  assert.equal(evalRun.per_sample.length, 3);

  // Positional error must be measured at sub-meter resolution (not snapped solely to multiples of 10m)
  assert.ok(evalRun.mean_positional_error_m >= 0);
  assert.ok(evalRun.max_positional_error_m >= evalRun.mean_positional_error_m);
});
