import assert from "node:assert/strict";
import { sanitizeFoleyGraph } from "../src/lib/foley/sanitizer";
import { FoleyGraphSpec } from "../src/lib/foley/schemas";

const unsafe: FoleyGraphSpec = {
  id: "unsafe-test",
  name: "Unsafe Patch",
  summary: "Test clamping",
  durationMs: 99999,
  masterGain: 5.2,
  nodes: [
    {
      id: "osc1",
      label: "Wild Osc",
      type: "oscillator",
      waveform: "sawtooth",
      frequencyHz: 94000,
      endFrequencyHz: -450,
    },
    {
      id: "flt1",
      label: "Blowup Filter",
      type: "biquad",
      filterType: "bandpass",
      frequencyHz: 1500,
      q: 180,
    },
    {
      id: "env1",
      label: "NaN Env",
      type: "gain",
      gain: 2.8,
      attackMs: Number.NaN,
      decayMs: Number.POSITIVE_INFINITY,
    },
  ],
  connections: [
    { from: "osc1", to: "flt1" },
    { from: "flt1", to: "env1" },
    { from: "env1", to: "destination" },
    { from: "ghost_node", to: "destination" },
  ],
  reasoning: "test",
  provider: "dsp-fallback",
};

const report = sanitizeFoleyGraph(unsafe);
assert.ok(report.clampedCount >= 6, `Expected >= 6 clamped fields, got ${report.clampedCount}`);
assert.equal(report.safeGraph.durationMs, 4000);
assert.equal(report.safeGraph.masterGain, 1.25);
assert.equal(report.safeGraph.nodes[0].frequencyHz, 20000);
assert.equal(report.safeGraph.nodes[0].endFrequencyHz, 20);
assert.equal(report.safeGraph.nodes[1].q, 25);
assert.equal(report.safeGraph.nodes[2].gain, 1.5);
assert.ok(Number.isFinite(report.safeGraph.nodes[2].attackMs));
assert.ok(Number.isFinite(report.safeGraph.nodes[2].decayMs));
assert.equal(report.safeGraph.connections.length, 3, "Ghost node connection must be stripped");

console.log(`PASS sanitizer.test.ts (${report.clampedCount} hazards clamped safely)`);
