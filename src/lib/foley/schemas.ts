import { z } from "zod";

export const FoleyPresetIdSchema = z.enum([
  "airlock-latch",
  "rain-footstep",
  "radar-sonar",
]);
export type FoleyPresetId = z.infer<typeof FoleyPresetIdSchema>;

export const FailureScenarioSchema = z.enum([
  "none",
  "rate_limit_429",
  "invalid_freq",
  "high_q_blowup",
  "nan_envelope",
  "empty_prompt",
]);
export type FailureScenario = z.infer<typeof FailureScenarioSchema>;

export const SynthesisNodeTypeSchema = z.enum([
  "oscillator",
  "noise",
  "biquad",
  "waveshaper",
  "gain",
  "delay",
]);
export type SynthesisNodeType = z.infer<typeof SynthesisNodeTypeSchema>;

export const SynthesisNodeSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  type: SynthesisNodeTypeSchema,
  waveform: z.enum(["sine", "triangle", "sawtooth", "square", "white", "pink"]).optional(),
  frequencyHz: z.number().optional(),
  endFrequencyHz: z.number().optional(),
  filterType: z.enum(["lowpass", "highpass", "bandpass", "notch", "peaking"]).optional(),
  q: z.number().optional(),
  gain: z.number().optional(),
  attackMs: z.number().optional(),
  decayMs: z.number().optional(),
  sustain: z.number().optional(),
  releaseMs: z.number().optional(),
  drive: z.number().optional(),
  delaySec: z.number().optional(),
  feedback: z.number().optional(),
  x: z.number().optional(),
  y: z.number().optional(),
});
export type SynthesisNode = z.infer<typeof SynthesisNodeSchema>;

export const PatchConnectionSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
});
export type PatchConnection = z.infer<typeof PatchConnectionSchema>;

export const AcousticTelemetrySchema = z.object({
  durationMs: z.number().min(50).max(5000),
  rmsDb: z.number(),
  peakHz: z.number(),
  centroidHz: z.number(),
  attackMs: z.number(),
  decayMs: z.number(),
  bands: z.array(z.number()).min(8).max(64),
  waveform: z.array(z.number()).min(16).max(128),
});
export type AcousticTelemetry = z.infer<typeof AcousticTelemetrySchema>;

export const FoleyGraphSpecSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  summary: z.string().min(1),
  durationMs: z.number(),
  masterGain: z.number(),
  nodes: z.array(SynthesisNodeSchema).min(2).max(12),
  connections: z.array(PatchConnectionSchema).min(1),
  reasoning: z.string(),
  provider: z.enum(["gemini-3.5-flash-lite", "dsp-fallback"]),
  latencyMs: z.number().optional(),
});
export type FoleyGraphSpec = z.infer<typeof FoleyGraphSpecSchema>;

export interface SanitizerIssue {
  nodeId: string;
  field: string;
  raw: string;
  clamped: string;
  reason: string;
}

export interface SanitizerReport {
  clampedCount: number;
  issues: SanitizerIssue[];
  safeGraph: FoleyGraphSpec;
}

export const CompileRequestSchema = z.object({
  presetId: FoleyPresetIdSchema.default("airlock-latch"),
  sceneDescription: z.string().max(600).default(""),
  acousticTelemetry: AcousticTelemetrySchema,
  xyFilter: z
    .object({
      cutoffNorm: z.number().min(0).max(1),
      resonanceNorm: z.number().min(0).max(1),
    })
    .optional(),
  simulateFailure: FailureScenarioSchema.default("none"),
});
export type CompileRequest = z.infer<typeof CompileRequestSchema>;
