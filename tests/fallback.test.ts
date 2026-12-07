import assert from "node:assert/strict";
import {
  FOLEY_PRESETS,
  buildDspFallbackGraph,
  computeDiffMetrics,
  getPresetTelemetry,
} from "../src/lib/foley/dsp";
import { sanitizeFoleyGraph } from "../src/lib/foley/sanitizer";

for (const preset of FOLEY_PRESETS) {
  const tel = getPresetTelemetry(preset.id);
  assert.ok(tel.bands.length === 24, `Expected 24 bands for ${preset.id}`);
  assert.ok(tel.waveform.length === 64, `Expected 64 waveform bins for ${preset.id}`);
  assert.ok(tel.peakHz >= 60 && tel.peakHz <= 9000, `Peak Hz out of range for ${preset.id}`);

  const graph = sanitizeFoleyGraph(
    buildDspFallbackGraph(preset.id, preset.scenePrompt, tel)
  ).safeGraph;
  assert.ok(graph.nodes.length >= 4, `Expected >=4 nodes for ${preset.id}`);
  assert.ok(graph.connections.some((c) => c.to === "destination"), `Missing destination route for ${preset.id}`);

  const selfDiff = computeDiffMetrics(tel, tel);
  assert.ok(selfDiff.matchScore >= 95, `Self match score too low: ${selfDiff.matchScore}`);
}

console.log("PASS fallback.test.ts (all 3 acoustic presets & DSP compilers verified)");
