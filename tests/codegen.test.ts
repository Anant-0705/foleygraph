import assert from "node:assert/strict";
import { buildDspFallbackGraph, getPresetTelemetry } from "../src/lib/foley/dsp";
import { generateStandaloneTypeScript } from "../src/lib/foley/codegen";
import { sanitizeFoleyGraph } from "../src/lib/foley/sanitizer";

const tel = getPresetTelemetry("airlock-latch");
const graph = sanitizeFoleyGraph(buildDspFallbackGraph("airlock-latch", "Airlock slam", tel)).safeGraph;
const ts = generateStandaloneTypeScript(graph);

assert.ok(ts.includes("export function playFoley(ctx: AudioContext"), "Missing playFoley export");
assert.ok(ts.includes("ctx.createOscillator()"), "Missing oscillator node");
assert.ok(ts.includes("ctx.createBiquadFilter()"), "Missing biquad filter node");
assert.ok(ts.includes(".connect(master)"), "Missing connection to master output");
assert.ok(!ts.includes("import "), "Exported code must be zero-dependency");

console.log(`PASS codegen.test.ts (${ts.split("\n").length} lines generated)`);
