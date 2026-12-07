import { NextResponse } from "next/server";
import { GoogleGenAI } from "@google/genai";
import { CompileRequestSchema, FoleyGraphSpec, FoleyGraphSpecSchema } from "@/lib/foley/schemas";
import { buildDspFallbackGraph } from "@/lib/foley/dsp";
import { sanitizeFoleyGraph } from "@/lib/foley/sanitizer";
import { generateStandaloneTypeScript } from "@/lib/foley/codegen";

export const runtime = "nodejs";
export const maxDuration = 30;

function injectFailureScenario(
  graph: FoleyGraphSpec,
  scenario: string
): { graph: FoleyGraphSpec; note: string } {
  if (scenario === "invalid_freq") {
    const mutated = structuredClone(graph);
    const osc = mutated.nodes.find((n) => n.type === "oscillator" || n.type === "biquad");
    if (osc) {
      osc.frequencyHz = 94000;
      osc.endFrequencyHz = -450;
    }
    return {
      graph: mutated,
      note: "Injected out-of-range frequency hallucination (94,000 Hz / -450 Hz) -> caught & clamped by DSP sanitizer.",
    };
  }
  if (scenario === "high_q_blowup") {
    const mutated = structuredClone(graph);
    const flt = mutated.nodes.find((n) => n.type === "biquad");
    if (flt) {
      flt.q = 180;
    }
    mutated.masterGain = 4.8;
    return {
      graph: mutated,
      note: "Injected unstable filter resonance (Q=180) and clipping master gain (4.8) -> clamped to safe Web Audio bounds.",
    };
  }
  if (scenario === "nan_envelope") {
    const mutated = structuredClone(graph);
    const env = mutated.nodes.find((n) => n.type === "gain");
    if (env) {
      env.attackMs = Number.NaN;
      env.decayMs = Number.POSITIVE_INFINITY;
    }
    return {
      graph: mutated,
      note: "Injected NaN / Infinity ADSR envelope timings -> replaced with finite safe defaults.",
    };
  }
  return { graph, note: "" };
}

export async function POST(req: Request) {
  const started = Date.now();
  try {
    const body = await req.json();
    const parsed = CompileRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid compile payload", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { presetId, sceneDescription, acousticTelemetry, xyFilter, simulateFailure } = parsed.data;
    const effectiveScene =
      simulateFailure === "empty_prompt"
        ? ""
        : sceneDescription.trim() || `Procedural Web Audio foley matching ${presetId}`;

    let rawGraph: FoleyGraphSpec | null = null;
    let fallbackReason = "";

    const apiKey = process.env.GEMINI_API_KEY;
    const shouldCallGemini = Boolean(apiKey) && simulateFailure !== "rate_limit_429";

    if (simulateFailure === "rate_limit_429") {
      fallbackReason = "Simulated HTTP 429 Gemini rate-limit -> seamlessly fell back to local deterministic DSP compiler.";
    } else if (!apiKey) {
      fallbackReason = "GEMINI_API_KEY not configured -> using local deterministic DSP compiler.";
    }

    if (shouldCallGemini && apiKey) {
      try {
        const ai = new GoogleGenAI({ apiKey });
        const prompt = `You are a senior procedural audio DSP engineer.
Compile a Web Audio API synthesis graph (JSON only, no markdown) that reproduces the target acoustic telemetry and scene description.

Target Preset: ${presetId}
Scene Description: "${effectiveScene || "(empty prompt — infer purely from acoustic telemetry)"}"
Acoustic Telemetry:
- Duration: ${acousticTelemetry.durationMs} ms
- RMS Level: ${acousticTelemetry.rmsDb} dB
- Peak Frequency: ${acousticTelemetry.peakHz} Hz
- Spectral Centroid: ${acousticTelemetry.centroidHz} Hz
- Attack: ${acousticTelemetry.attackMs} ms, Decay: ${acousticTelemetry.decayMs} ms
${xyFilter ? `- User Filter XY Override: cutoffNorm=${xyFilter.cutoffNorm.toFixed(2)}, resonanceNorm=${xyFilter.resonanceNorm.toFixed(2)}` : ""}

Return ONLY valid JSON matching this exact shape:
{
  "id": "gemini-patch-1",
  "name": "Short 2-5 word patch title",
  "summary": "One plain-English sentence explaining how the sound is built",
  "durationMs": ${acousticTelemetry.durationMs},
  "masterGain": 0.85,
  "nodes": [
    { "id": "osc_1", "label": "Sub Body", "type": "oscillator", "waveform": "triangle", "frequencyHz": 180, "endFrequencyHz": 60, "x": 60, "y": 55 },
    { "id": "noise_1", "label": "Air Texture", "type": "noise", "waveform": "white", "x": 60, "y": 185 },
    { "id": "flt_1", "label": "Body Filter", "type": "biquad", "filterType": "bandpass", "frequencyHz": 1200, "q": 3.0, "x": 280, "y": 185 },
    { "id": "ws_1", "label": "Warm Drive", "type": "waveshaper", "drive": 20, "x": 280, "y": 55 },
    { "id": "env_1", "label": "Main Envelope", "type": "gain", "gain": 0.85, "attackMs": 8, "decayMs": 260, "sustain": 0.14, "releaseMs": 120, "x": 500, "y": 120 }
  ],
  "connections": [
    { "from": "osc_1", "to": "ws_1" },
    { "from": "ws_1", "to": "env_1" },
    { "from": "noise_1", "to": "flt_1" },
    { "from": "flt_1", "to": "env_1" },
    { "from": "env_1", "to": "destination" }
  ],
  "reasoning": "Plain-English 1-2 sentence explanation of why these nodes match the target spectrum.",
  "provider": "gemini-3.5-flash-lite"
}
Rules:
- Use 4 to 6 nodes. Allowed types: oscillator, noise, biquad, waveshaper, gain, delay.
- At least one node must connect to "destination".
- Keep frequencyHz in 20..18000, q in 0.2..20, gain in 0.1..1.2.`;

        const modelsToTry = ["gemini-3.5-flash-lite", "gemini-3.5-flash"];
        let lastErr = "";
        for (const modelName of modelsToTry) {
          try {
            const resp = await ai.models.generateContent({
              model: modelName,
              contents: prompt,
              config: {
                responseMimeType: "application/json",
                temperature: 0.35,
              },
            });

            const text = resp.text?.trim() ?? "";
            const jsonStr = text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
            const candidate = JSON.parse(jsonStr);
            candidate.provider = "gemini-3.5-flash-lite";
            const validated = FoleyGraphSpecSchema.safeParse(candidate);
            if (validated.success) {
              rawGraph = validated.data;
              break;
            }
            lastErr = "Non-conforming graph JSON";
          } catch (innerErr) {
            lastErr = innerErr instanceof Error ? innerErr.message : "Gemini request failed";
          }
        }
        if (!rawGraph && lastErr) {
          fallbackReason = `Gemini high demand (${lastErr.slice(0, 70)}) -> switched cleanly to deterministic DSP compiler.`;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Gemini request failed";
        fallbackReason = `Gemini unavailable (${msg.slice(0, 90)}) -> switched to deterministic DSP compiler.`;
      }
    }

    if (!rawGraph) {
      rawGraph = buildDspFallbackGraph(presetId, effectiveScene, acousticTelemetry, xyFilter);
    }

    if (simulateFailure === "empty_prompt") {
      fallbackReason =
        "Empty scene prompt handled gracefully: compiled graph strictly from raw acoustic telemetry (centroid + peak Hz).";
    }

    const injected = injectFailureScenario(rawGraph, simulateFailure);
    const sanitizerReport = sanitizeFoleyGraph(injected.graph);
    sanitizerReport.safeGraph.latencyMs = Date.now() - started;

    const code = generateStandaloneTypeScript(sanitizerReport.safeGraph);

    return NextResponse.json({
      graph: sanitizerReport.safeGraph,
      sanitizer: {
        clampedCount: sanitizerReport.clampedCount,
        issues: sanitizerReport.issues,
      },
      code,
      fallbackReason: injected.note || fallbackReason || null,
      latencyMs: sanitizerReport.safeGraph.latencyMs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Compilation error" },
      { status: 500 }
    );
  }
}
