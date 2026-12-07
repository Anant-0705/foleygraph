"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Play,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
  Upload,
  Volume2,
  Zap,
} from "lucide-react";
import {
  AcousticTelemetry,
  FailureScenario,
  FoleyGraphSpec,
  FoleyPresetId,
  SanitizerIssue,
  SynthesisNode,
} from "@/lib/foley/schemas";
import {
  FOLEY_PRESETS,
  buildDspFallbackGraph,
  computeDiffMetrics,
  extractAcousticTelemetry,
  getPresetTelemetry,
  playGraphLive,
  playSamplesLive,
  renderGraphTelemetryInBrowser,
  synthesizeReferenceSamples,
} from "@/lib/foley/dsp";
import { sanitizeFoleyGraph } from "@/lib/foley/sanitizer";
import { generateStandaloneTypeScript } from "@/lib/foley/codegen";

interface FailureScenarioCard {
  id: FailureScenario;
  title: string;
  badge: string;
  description: string;
}

const FAILURE_SCENARIOS: FailureScenarioCard[] = [
  {
    id: "none",
    title: "Normal Gemini Compile",
    badge: "LIVE AI",
    description: "Send acoustic telemetry + scene description directly to Gemini 3.5 Flash-Lite.",
  },
  {
    id: "rate_limit_429",
    title: "Simulated HTTP 429",
    badge: "FALLBACK",
    description: "Force API rate-limit failure to verify instant local deterministic DSP fallback.",
  },
  {
    id: "invalid_freq",
    title: "94,000 Hz Hallucination",
    badge: "GUARDRAIL",
    description: "Inject impossible 94 kHz / -450 Hz frequencies to verify audible-range clamping.",
  },
  {
    id: "high_q_blowup",
    title: "Q=180 Resonance Blowup",
    badge: "SAFETY",
    description: "Inject self-oscillating Q=180 and 4.8x clipping gain to verify output protection.",
  },
  {
    id: "nan_envelope",
    title: "NaN Envelope Timings",
    badge: "FINITE",
    description: "Inject NaN / Infinity ADSR timings to verify finite-number sanitization.",
  },
  {
    id: "empty_prompt",
    title: "Blank Scene Prompt",
    badge: "TELEMETRY",
    description: "Compile purely from acoustic telemetry with zero text description.",
  },
];

const NODE_TYPE_LABELS: Record<SynthesisNode["type"], string> = {
  oscillator: "OSC",
  noise: "NOISE",
  biquad: "FILTER",
  waveshaper: "DRIVE",
  gain: "ADSR",
  delay: "DELAY",
};

export default function FoleyWorkbench() {
  const [presetId, setPresetId] = useState<FoleyPresetId>("airlock-latch");
  const [scenePrompt, setScenePrompt] = useState<string>(FOLEY_PRESETS[0].scenePrompt);
  const [customAudioName, setCustomAudioName] = useState<string | null>(null);
  const [referenceSamples, setReferenceSamples] = useState<Float32Array>(() =>
    synthesizeReferenceSamples("airlock-latch", 22050)
  );
  const [originalTelemetry, setOriginalTelemetry] = useState<AcousticTelemetry>(() =>
    getPresetTelemetry("airlock-latch")
  );

  // Initial local DSP graph so UI is immediately live on first paint
  const [graph, setGraph] = useState<FoleyGraphSpec>(() =>
    sanitizeFoleyGraph(
      buildDspFallbackGraph("airlock-latch", FOLEY_PRESETS[0].scenePrompt, getPresetTelemetry("airlock-latch"))
    ).safeGraph
  );
  const [synthTelemetry, setSynthTelemetry] = useState<AcousticTelemetry>(() =>
    getPresetTelemetry("airlock-latch")
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string>("filter_air");

  // Hairline XY Filter Pad state (0..1)
  const [xyFilter, setXyFilter] = useState({ cutoffNorm: 0.48, resonanceNorm: 0.25 });
  const xyDraggingRef = useRef(false);
  const xyPadRef = useRef<HTMLDivElement | null>(null);

  // Hairline Cursor-Reactive Spectrogram Crosshair state
  const [cursorReadout, setCursorReadout] = useState<{
    active: boolean;
    xPct: number;
    yPct: number;
    timeMs: number;
    freqHz: number;
    db: number;
  }>({
    active: false,
    xPct: 50,
    yPct: 50,
    timeMs: 360,
    freqHz: 1420,
    db: -14.2,
  });

  // Compile & Failure-Case Lab state
  const [activeScenario, setActiveScenario] = useState<FailureScenario>("none");
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState<string | null>(null);
  const [fallbackNote, setFallbackNote] = useState<string | null>(null);
  const [sanitizerIssues, setSanitizerIssues] = useState<SanitizerIssue[]>([]);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [abMode, setAbMode] = useState<"synthesized" | "original">("synthesized");
  const [copied, setCopied] = useState(false);
  const [playingTag, setPlayingTag] = useState<string | null>(null);

  // Re-render synthesized telemetry in OfflineAudioContext whenever graph changes
  useEffect(() => {
    let cancelled = false;
    renderGraphTelemetryInBrowser(graph)
      .then((tel) => {
        if (!cancelled) setSynthTelemetry(tel);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [graph]);

  const diffMetrics = useMemo(
    () => computeDiffMetrics(originalTelemetry, synthTelemetry),
    [originalTelemetry, synthTelemetry]
  );

  const generatedCode = useMemo(() => generateStandaloneTypeScript(graph), [graph]);

  const selectedNode = useMemo(
    () => graph.nodes.find((n) => n.id === selectedNodeId) ?? graph.nodes[0],
    [graph.nodes, selectedNodeId]
  );

  const handleSelectPreset = useCallback((nextId: FoleyPresetId) => {
    const preset = FOLEY_PRESETS.find((p) => p.id === nextId) ?? FOLEY_PRESETS[0];
    setPresetId(nextId);
    setScenePrompt(preset.scenePrompt);
    setCustomAudioName(null);
    const samples = synthesizeReferenceSamples(nextId, 22050);
    const tel = extractAcousticTelemetry(samples, 22050);
    setReferenceSamples(samples);
    setOriginalTelemetry(tel);
    const localGraph = sanitizeFoleyGraph(
      buildDspFallbackGraph(nextId, preset.scenePrompt, tel)
    ).safeGraph;
    setGraph(localGraph);
    setSelectedNodeId(localGraph.nodes[0]?.id ?? "");
    setSanitizerIssues([]);
    setFallbackNote(null);
    setCompileError(null);
  }, []);

  const handleUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const arrayBuf = await file.arrayBuffer();
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const ch = decoded.getChannelData(0);
      const maxLen = Math.min(ch.length, Math.floor(decoded.sampleRate * 3.5));
      const clipped = ch.slice(0, maxLen);
      const tel = extractAcousticTelemetry(clipped, decoded.sampleRate);
      setReferenceSamples(clipped);
      setOriginalTelemetry(tel);
      setCustomAudioName(file.name);
      await ctx.close();
    } catch {
      setCompileError("Could not decode that audio file. Please upload a valid WAV, MP3, or OGG clip.");
    }
  };

  const handleCompile = useCallback(
    async (scenarioOverride?: FailureScenario) => {
      const scenario = scenarioOverride ?? activeScenario;
      if (scenarioOverride) setActiveScenario(scenarioOverride);
      setCompiling(true);
      setCompileError(null);

      try {
        const res = await fetch("/api/compile", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            presetId,
            sceneDescription: scenePrompt,
            acousticTelemetry: originalTelemetry,
            xyFilter,
            simulateFailure: scenario,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || "Compilation failed");
        }
        setGraph(data.graph);
        setSelectedNodeId(data.graph.nodes[0]?.id ?? "");
        setSanitizerIssues(data.sanitizer?.issues ?? []);
        setFallbackNote(data.fallbackReason ?? null);
        setLatencyMs(data.latencyMs ?? null);
      } catch (err) {
        setCompileError(err instanceof Error ? err.message : "Failed to compile sound graph");
      } finally {
        setCompiling(false);
      }
    },
    [activeScenario, originalTelemetry, presetId, scenePrompt, xyFilter]
  );

  // Live-edit any parameter on the selected node
  const updateSelectedNode = (patch: Partial<SynthesisNode>) => {
    if (!selectedNode) return;
    const nextRaw: FoleyGraphSpec = {
      ...graph,
      nodes: graph.nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
    };
    const report = sanitizeFoleyGraph(nextRaw);
    setGraph(report.safeGraph);
    if (report.issues.length > 0) {
      setSanitizerIssues(report.issues);
    }
  };

  // Hairline XY Filter Pad pointer handler — updates any biquad node in real time
  const applyXyFromClient = useCallback((clientX: number, clientY: number) => {
    const el = xyPadRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const cutoffNorm = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const resonanceNorm = Math.max(0, Math.min(1, 1 - (clientY - rect.top) / rect.height));
    setXyFilter({ cutoffNorm, resonanceNorm });

    const cutoffHz = Math.round(160 * Math.pow(75, cutoffNorm));
    const nextQ = Number((0.6 + resonanceNorm * 14).toFixed(2));

    setGraph((prev) => {
      const hasBiquad = prev.nodes.some((n) => n.type === "biquad");
      const nextNodes = prev.nodes.map((n) => {
        if (n.type === "biquad") {
          return { ...n, frequencyHz: cutoffHz, q: nextQ };
        }
        if (!hasBiquad && n.type === "oscillator") {
          return { ...n, frequencyHz: Math.min(4000, cutoffHz) };
        }
        return n;
      });
      return sanitizeFoleyGraph({ ...prev, nodes: nextNodes }).safeGraph;
    });
  }, []);

  const handlePlayActive = () => {
    if (abMode === "original") {
      playSamplesLive(referenceSamples, 22050);
      setPlayingTag("ORIGINAL");
    } else {
      playGraphLive(graph);
      setPlayingTag("SYNTHESIZED");
    }
    setTimeout(() => setPlayingTag(null), Math.min(1400, graph.durationMs));
  };

  const handleCopyCode = async () => {
    try {
      await navigator.clipboard.writeText(generatedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadTs = () => {
    const blob = new Blob([generatedCode], { type: "text/typescript;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${presetId}-foley.ts`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const cutoffHzDisplay = Math.round(160 * Math.pow(75, xyFilter.cutoffNorm));
  const resonanceQDisplay = Number((0.6 + xyFilter.resonanceNorm * 14).toFixed(2));

  return (
    <div className="min-h-screen bg-[#F7F6F2] text-[#181816]">
      {/* Braun / Dieter Rams Top Bar */}
      <header className="sticky top-0 z-30 h-12 bg-white border-b border-[#D8D6CE] px-5 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 font-semibold tracking-tight text-[15px]">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#181816] text-white">
              <Activity className="h-3.5 w-3.5 text-[#D94E1F]" />
            </span>
            <span>FoleyGraph</span>
          </div>
          <span className="h-4 w-px bg-[#D8D6CE]" />
          <span className="font-mono-tabular text-[11px] uppercase tracking-wider text-[#686868]">
            Audio-to-Code Synthesis Workbench
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div
            data-testid="provider-pill"
            className="inline-flex items-center gap-1.5 rounded border border-[#D8D6CE] bg-[#FBFAF9] px-2.5 py-1 font-mono-tabular text-[11px] uppercase tracking-wider text-[#0F766E]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[#178E8B]" />
            {graph.provider === "gemini-3.5-flash-lite" ? "Gemini 3.5 Flash-Lite" : "Local DSP Engine"}
            {latencyMs !== null && <span className="text-[#686868]">· {latencyMs}ms</span>}
          </div>

          <button
            type="button"
            onClick={handlePlayActive}
            data-testid="topbar-play-btn"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded bg-[#D94E1F] hover:bg-[#C24319] text-white text-xs font-medium transition-colors"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {playingTag ? `Playing ${playingTag}` : `Audition ${abMode === "original" ? "Original" : "Synth"}`}
          </button>
        </div>
      </header>

      <main className="max-w-[1360px] mx-auto px-5 py-6 space-y-5">
        {/* Plain-English Intro Strip */}
        <section className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="font-mono-tabular text-[11px] uppercase tracking-widest text-[#D94E1F] font-medium">
              Zero-Dependency Web Audio Compiler · Team BurgerOS
            </p>
            <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-[#181816] mt-1">
              Turn any reference sound into editable TypeScript code.
            </h1>
            <p className="text-sm text-[#686868] max-w-2xl mt-1">
              Pick a preset or upload a clip, describe the scene in plain English, and compile a live Web Audio node graph. Every slider, node, and XY filter pad updates the real spectrogram diff and exported code immediately.
            </p>
          </div>

          {/* A/B Audition Toggle */}
          <div className="inline-flex items-center rounded-lg border border-[#D8D6CE] bg-white p-1 self-start">
            <button
              type="button"
              onClick={() => setAbMode("original")}
              data-testid="ab-original-btn"
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                abMode === "original"
                  ? "bg-[#181816] text-white"
                  : "text-[#686868] hover:text-[#181816]"
              }`}
            >
              A · Original Sound
            </button>
            <button
              type="button"
              onClick={() => setAbMode("synthesized")}
              data-testid="ab-synth-btn"
              className={`px-3 py-1.5 rounded text-xs font-medium transition-colors ${
                abMode === "synthesized"
                  ? "bg-[#D94E1F] text-white"
                  : "text-[#686868] hover:text-[#181816]"
              }`}
            >
              B · Synthesized Code
            </button>
          </div>
        </section>

        {/* Top Row: Module 1 (Acoustic Input & Hairline Spectrogram) + Module 2 (Closed-Loop Diff Meter) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Module 1: Acoustic Capture & Scene Prompt */}
          <section className="lg:col-span-7 module-card p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]">
                  Module 01 · Acoustic Input
                </span>
                <h2 className="text-base font-semibold text-[#181816]">
                  Reference Sound &amp; Scene Direction
                </h2>
              </div>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[#D8D6CE] bg-[#FBFAF9] hover:bg-[#F1EFE9] text-xs font-medium text-[#181816] cursor-pointer transition-colors">
                <Upload className="h-3.5 w-3.5 text-[#686868]" />
                {customAudioName ? customAudioName : "Upload WAV / MP3"}
                <input
                  type="file"
                  accept="audio/*"
                  onChange={handleUploadAudio}
                  className="hidden"
                />
              </label>
            </div>

            {/* Preset Selector Pills */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {FOLEY_PRESETS.map((preset) => {
                const active = preset.id === presetId && !customAudioName;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-testid={`preset-${preset.id}`}
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`text-left p-3 rounded-lg border transition-all ${
                      active
                        ? "border-[#181816] bg-[#181816] text-white"
                        : "border-[#D8D6CE] bg-[#FBFAF9] hover:border-[#181816] text-[#181816]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[10px] uppercase tracking-wider opacity-75">
                        {preset.category}
                      </span>
                      <span className="font-mono-tabular text-[10px] opacity-75">
                        {preset.durationMs}ms
                      </span>
                    </div>
                    <div className="text-[13px] font-semibold mt-1">{preset.title}</div>
                  </button>
                );
              })}
            </div>

            {/* Hairline Cursor-Reactive Oscilloscope & Spectrogram */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px] font-mono-tabular text-[#686868]">
                <span>LIVE WAVEFORM &amp; SPECTRUM INSPECTOR (MOVE CURSOR TO PROBE)</span>
                <span data-testid="crosshair-readout" className="text-[#181816] font-medium">
                  {cursorReadout.timeMs}ms · {cursorReadout.freqHz} Hz · {cursorReadout.db} dB
                </span>
              </div>

              <div
                data-testid="hairline-spectrogram"
                onMouseMove={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const xPct = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
                  const yPct = Math.max(0, Math.min(100, ((e.clientY - rect.top) / rect.height) * 100));
                  const timeMs = Math.round((xPct / 100) * originalTelemetry.durationMs);
                  const freqHz = Math.round(60 * Math.pow(8000 / 60, 1 - yPct / 100));
                  const db = Number((-48 + (1 - yPct / 100) * 45).toFixed(1));
                  setCursorReadout({ active: true, xPct, yPct, timeMs, freqHz, db });
                }}
                onMouseLeave={() => setCursorReadout((prev) => ({ ...prev, active: false }))}
                className="relative h-36 rounded-lg bg-[#27292D] border border-[#181816] overflow-hidden cursor-crosshair select-none px-3 py-3"
              >
                {/* Dual Waveform Bars (Original in muted silver, Synthesized in Braun orange) */}
                <div className="h-full flex items-end gap-[2px]">
                  {originalTelemetry.waveform.map((amp, i) => {
                    const synthAmp = synthTelemetry.waveform[i] ?? 0;
                    return (
                      <div key={i} className="flex-1 h-full flex items-end justify-center relative">
                        <div
                          className="w-full rounded-t-[1px] bg-white/30 transition-all duration-150"
                          style={{ height: `${Math.max(4, amp * 100)}%` }}
                        />
                        <div
                          className="w-[60%] rounded-t-[1px] bg-[#D94E1F]/90 absolute bottom-0 transition-all duration-150"
                          style={{ height: `${Math.max(3, synthAmp * 100)}%` }}
                        />
                      </div>
                    );
                  })}
                </div>

                {/* Hairline Cursor Crosshair */}
                {cursorReadout.active && (
                  <>
                    <div
                      className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#D94E1F]/80"
                      style={{ left: `${cursorReadout.xPct}%` }}
                    />
                    <div
                      className="pointer-events-none absolute left-0 right-0 h-px bg-[#178E8B]/80"
                      style={{ top: `${cursorReadout.yPct}%` }}
                    />
                    <div
                      className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-2.5 w-2.5 rounded-full border border-white bg-[#D94E1F]"
                      style={{ left: `${cursorReadout.xPct}%`, top: `${cursorReadout.yPct}%` }}
                    />
                  </>
                )}

                <div className="absolute top-2 left-2.5 flex items-center gap-3 font-mono-tabular text-[10px] text-white/75">
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-white/40" /> Original
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="h-2 w-2 rounded-sm bg-[#D94E1F]" /> Synthesized
                  </span>
                </div>
              </div>
            </div>

            {/* Scene Description + Compile Button */}
            <div className="space-y-2.5">
              <label
                htmlFor="scene-prompt-input"
                className="block font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]"
              >
                Scene Direction (Plain English)
              </label>
              <div className="flex flex-col sm:flex-row gap-2.5">
                <input
                  id="scene-prompt-input"
                  data-testid="scene-prompt-input"
                  type="text"
                  value={scenePrompt}
                  onChange={(e) => setScenePrompt(e.target.value)}
                  placeholder="Describe the material, impact, and room acoustics..."
                  className="flex-1 h-10 px-3 rounded-md border border-[#CCCCCC] bg-white text-sm text-[#181816] focus:outline-none focus:border-[#181816]"
                />
                <button
                  type="button"
                  data-testid="compile-gemini-btn"
                  disabled={compiling}
                  onClick={() => handleCompile("none")}
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-[#181816] hover:bg-[#2E2F33] disabled:opacity-60 text-white text-xs font-semibold tracking-wide transition-colors whitespace-nowrap"
                >
                  {compiling ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="h-3.5 w-3.5 text-[#D94E1F]" />
                  )}
                  {compiling ? "Compiling..." : "Compile with Gemini"}
                </button>
              </div>
            </div>

            {compileError && (
              <div className="rounded-md border border-[#D94E1F]/40 bg-[#FFF4F0] px-3 py-2 text-xs text-[#A63511]">
                {compileError}
              </div>
            )}
            {fallbackNote && (
              <div
                data-testid="fallback-banner"
                className="rounded-md border border-[#0F766E]/30 bg-[#F0FDFB] px-3 py-2 text-xs text-[#0F766E] flex items-start gap-2"
              >
                <ShieldCheck className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{fallbackNote}</span>
              </div>
            )}
          </section>

          {/* Module 2: Closed-Loop Original vs. Synthesized Diff */}
          <section className="lg:col-span-5 module-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]">
                    Module 02 · Closed-Loop Verification
                  </span>
                  <h2 className="text-base font-semibold text-[#181816]">
                    Original vs. Synthesized Spectral Diff
                  </h2>
                </div>
                <div className="text-right">
                  <div
                    data-testid="match-score"
                    className="font-mono-tabular text-2xl font-semibold text-[#0F766E] leading-none"
                  >
                    {diffMetrics.matchScore}%
                  </div>
                  <div className="font-mono-tabular text-[10px] uppercase text-[#686868] mt-0.5">
                    Acoustic Match
                  </div>
                </div>
              </div>

              {/* Key Telemetry Comparison */}
              <div className="grid grid-cols-3 gap-2.5 mt-4">
                <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-2.5">
                  <div className="font-mono-tabular text-[10px] uppercase text-[#686868]">Centroid</div>
                  <div className="font-mono-tabular text-sm font-semibold text-[#181816] mt-0.5">
                    {synthTelemetry.centroidHz} Hz
                  </div>
                  <div className="font-mono-tabular text-[10px] text-[#686868]">
                    Δ {diffMetrics.centroidDeltaHz >= 0 ? "+" : ""}
                    {diffMetrics.centroidDeltaHz} Hz
                  </div>
                </div>
                <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-2.5">
                  <div className="font-mono-tabular text-[10px] uppercase text-[#686868]">Peak Freq</div>
                  <div className="font-mono-tabular text-sm font-semibold text-[#181816] mt-0.5">
                    {synthTelemetry.peakHz} Hz
                  </div>
                  <div className="font-mono-tabular text-[10px] text-[#686868]">
                    Ref {originalTelemetry.peakHz} Hz
                  </div>
                </div>
                <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-2.5">
                  <div className="font-mono-tabular text-[10px] uppercase text-[#686868]">RMS Level</div>
                  <div className="font-mono-tabular text-sm font-semibold text-[#181816] mt-0.5">
                    {synthTelemetry.rmsDb} dB
                  </div>
                  <div className="font-mono-tabular text-[10px] text-[#686868]">
                    Δ {diffMetrics.rmsDeltaDb >= 0 ? "+" : ""}
                    {diffMetrics.rmsDeltaDb} dB
                  </div>
                </div>
              </div>

              {/* 24-Band Spectral Overlay */}
              <div className="mt-4">
                <div className="flex items-center justify-between font-mono-tabular text-[10px] uppercase text-[#686868] mb-1.5">
                  <span>60 Hz</span>
                  <span>24-Band Goertzel Spectrum Overlay</span>
                  <span>8,000 Hz</span>
                </div>
                <div className="h-28 rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-2.5 flex items-end gap-1">
                  {originalTelemetry.bands.map((origVal, idx) => {
                    const synVal = synthTelemetry.bands[idx] ?? 0;
                    return (
                      <div key={idx} className="flex-1 h-full flex items-end justify-center relative">
                        <div
                          className="w-full rounded-t-[2px] bg-[#D8D6CE]"
                          style={{ height: `${Math.max(4, origVal * 100)}%` }}
                        />
                        <div
                          className="w-[55%] rounded-t-[2px] bg-[#0F766E] absolute bottom-0 transition-all duration-150"
                          style={{ height: `${Math.max(4, synVal * 100)}%` }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Compiler Reasoning + Sanitizer Status */}
            <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-mono-tabular text-[10px] uppercase tracking-wider text-[#686868]">
                  Compiler Reasoning
                </span>
                <span
                  data-testid="sanitizer-badge"
                  className={`font-mono-tabular text-[10px] uppercase px-2 py-0.5 rounded ${
                    sanitizerIssues.length > 0
                      ? "bg-[#FFF1EB] text-[#D94E1F]"
                      : "bg-[#E6F7F5] text-[#0F766E]"
                  }`}
                >
                  {sanitizerIssues.length > 0
                    ? `${sanitizerIssues.length} Param(s) Clamped`
                    : "All Params Safe"}
                </span>
              </div>
              <p className="text-xs text-[#181816] leading-relaxed">{graph.reasoning}</p>
            </div>
          </section>
        </div>

        {/* Middle Row: Module 3 (Interactive SVG Node Patchbay + Node Inspector) + Module 4 (Hairline XY Filter Pad) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Module 3: Interactive SVG Node Patchbay */}
          <section className="lg:col-span-8 module-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]">
                  Module 03 · Editable Web Audio Graph
                </span>
                <h2 className="text-base font-semibold text-[#181816]">
                  {graph.name} — Click Any Node to Tune Live
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  playGraphLive(graph);
                  setPlayingTag("SYNTHESIZED");
                  setTimeout(() => setPlayingTag(null), Math.min(1200, graph.durationMs));
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-[#D8D6CE] bg-[#FBFAF9] hover:border-[#181816] text-xs font-medium text-[#181816]"
              >
                <Volume2 className="h-3.5 w-3.5 text-[#D94E1F]" />
                Trigger Graph
              </button>
            </div>

            {/* SVG Patchbay Canvas */}
            <div className="rounded-xl bg-[#26282B] border border-[#181816] p-3 overflow-x-auto">
              <svg
                viewBox="0 0 740 265"
                className="w-full min-w-[580px] h-[245px] select-none"
                role="img"
                aria-label="Interactive Web Audio node patchbay"
              >
                {/* Patch cables */}
                {graph.connections.map((conn, idx) => {
                  const src = graph.nodes.find((n) => n.id === conn.from);
                  const dst =
                    conn.to === "destination"
                      ? { x: 650, y: 120 }
                      : graph.nodes.find((n) => n.id === conn.to);
                  if (!src || !dst) return null;
                  const x1 = (src.x ?? 80) + 126;
                  const y1 = (src.y ?? 80) + 26;
                  const x2 = dst.x ?? 650;
                  const y2 = (dst.y ?? 120) + 26;
                  const mx = (x1 + x2) / 2;
                  const isSelectedEdge = src.id === selectedNode?.id || conn.to === selectedNode?.id;
                  return (
                    <path
                      key={`${conn.from}-${conn.to}-${idx}`}
                      d={`M ${x1} ${y1} C ${mx} ${y1}, ${mx} ${y2}, ${x2} ${y2}`}
                      fill="none"
                      stroke={isSelectedEdge ? "#E25725" : "#6E737D"}
                      strokeWidth={isSelectedEdge ? 2.6 : 1.7}
                    />
                  );
                })}

                {/* Synthesis Nodes */}
                {graph.nodes.map((node) => {
                  const x = node.x ?? 80;
                  const y = node.y ?? 80;
                  const isSelected = node.id === selectedNode?.id;
                  const metric =
                    node.frequencyHz !== undefined
                      ? `${Math.round(node.frequencyHz)} Hz`
                      : node.gain !== undefined
                        ? `Gain ${node.gain.toFixed(2)}`
                        : node.drive !== undefined
                          ? `Drive ${node.drive}`
                          : node.delaySec !== undefined
                            ? `${Math.round(node.delaySec * 1000)} ms`
                            : node.waveform ?? "white";

                  return (
                    <g
                      key={node.id}
                      data-testid={`patch-node-${node.id}`}
                      transform={`translate(${x}, ${y})`}
                      onClick={() => setSelectedNodeId(node.id)}
                      className="cursor-pointer"
                    >
                      <rect
                        width="126"
                        height="54"
                        rx="7"
                        fill={isSelected ? "#FFFFFF" : "#32353A"}
                        stroke={isSelected ? "#D94E1F" : "#4A4E57"}
                        strokeWidth={isSelected ? 2 : 1}
                      />
                      <text
                        x="10"
                        y="18"
                        fontSize="9"
                        fontFamily="IBM Plex Mono, monospace"
                        fill={isSelected ? "#D94E1F" : "#9BA1AE"}
                        fontWeight="600"
                      >
                        {NODE_TYPE_LABELS[node.type]}
                      </text>
                      <text
                        x="10"
                        y="33"
                        fontSize="11"
                        fontFamily="IBM Plex Sans, sans-serif"
                        fill={isSelected ? "#181816" : "#F2F2F0"}
                        fontWeight="600"
                      >
                        {node.label.slice(0, 16)}
                      </text>
                      <text
                        x="10"
                        y="46"
                        fontSize="9.5"
                        fontFamily="IBM Plex Mono, monospace"
                        fill={isSelected ? "#0F766E" : "#B5BBC6"}
                      >
                        {metric}
                      </text>
                    </g>
                  );
                })}

                {/* Master Output Node */}
                <g transform="translate(650, 120)">
                  <rect width="74" height="54" rx="7" fill="#0F766E" stroke="#178E8B" strokeWidth="1.5" />
                  <text x="10" y="20" fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#D5F5F2">
                    OUT
                  </text>
                  <text x="10" y="36" fontSize="11" fontFamily="IBM Plex Sans, sans-serif" fill="#FFFFFF" fontWeight="600">
                    Master
                  </text>
                  <text x="10" y="48" fontSize="9" fontFamily="IBM Plex Mono, monospace" fill="#D5F5F2">
                    {graph.masterGain.toFixed(2)}x
                  </text>
                </g>
              </svg>
            </div>

            {/* Selected Node Live Parameter Sliders */}
            {selectedNode && (
              <div
                data-testid="node-inspector"
                className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sliders className="h-4 w-4 text-[#D94E1F]" />
                    <span className="text-xs font-semibold text-[#181816]">
                      Editing Node: {selectedNode.label}
                    </span>
                    <span className="font-mono-tabular text-[10px] uppercase px-1.5 py-0.5 rounded bg-white border border-[#D8D6CE] text-[#686868]">
                      {selectedNode.type}
                    </span>
                  </div>
                  <span className="font-mono-tabular text-[11px] text-[#686868]">
                    ID: {selectedNode.id}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {(selectedNode.type === "oscillator" || selectedNode.type === "biquad") && (
                    <label className="space-y-1">
                      <div className="flex justify-between font-mono-tabular text-[11px]">
                        <span className="text-[#686868]">Frequency</span>
                        <span className="font-semibold text-[#181816]">
                          {Math.round(selectedNode.frequencyHz ?? 440)} Hz
                        </span>
                      </div>
                      <input
                        data-testid="node-freq-slider"
                        type="range"
                        min={40}
                        max={8000}
                        step={10}
                        value={Math.round(selectedNode.frequencyHz ?? 440)}
                        onChange={(e) => updateSelectedNode({ frequencyHz: Number(e.target.value) })}
                        className="w-full accent-[#D94E1F]"
                      />
                    </label>
                  )}

                  {selectedNode.type === "biquad" && (
                    <label className="space-y-1">
                      <div className="flex justify-between font-mono-tabular text-[11px]">
                        <span className="text-[#686868]">Resonance (Q)</span>
                        <span className="font-semibold text-[#181816]">
                          {(selectedNode.q ?? 2.2).toFixed(1)}
                        </span>
                      </div>
                      <input
                        data-testid="node-q-slider"
                        type="range"
                        min={0.2}
                        max={18}
                        step={0.2}
                        value={selectedNode.q ?? 2.2}
                        onChange={(e) => updateSelectedNode({ q: Number(e.target.value) })}
                        className="w-full accent-[#D94E1F]"
                      />
                    </label>
                  )}

                  {selectedNode.type === "gain" && (
                    <>
                      <label className="space-y-1">
                        <div className="flex justify-between font-mono-tabular text-[11px]">
                          <span className="text-[#686868]">Peak Gain</span>
                          <span className="font-semibold text-[#181816]">
                            {(selectedNode.gain ?? 0.8).toFixed(2)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0.1}
                          max={1.3}
                          step={0.05}
                          value={selectedNode.gain ?? 0.8}
                          onChange={(e) => updateSelectedNode({ gain: Number(e.target.value) })}
                          className="w-full accent-[#D94E1F]"
                        />
                      </label>
                      <label className="space-y-1">
                        <div className="flex justify-between font-mono-tabular text-[11px]">
                          <span className="text-[#686868]">Decay</span>
                          <span className="font-semibold text-[#181816]">
                            {Math.round(selectedNode.decayMs ?? 240)} ms
                          </span>
                        </div>
                        <input
                          type="range"
                          min={30}
                          max={1200}
                          step={10}
                          value={Math.round(selectedNode.decayMs ?? 240)}
                          onChange={(e) => updateSelectedNode({ decayMs: Number(e.target.value) })}
                          className="w-full accent-[#D94E1F]"
                        />
                      </label>
                    </>
                  )}

                  {selectedNode.type === "waveshaper" && (
                    <label className="space-y-1">
                      <div className="flex justify-between font-mono-tabular text-[11px]">
                        <span className="text-[#686868]">Drive Saturation</span>
                        <span className="font-semibold text-[#181816]">
                          {Math.round(selectedNode.drive ?? 20)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={80}
                        step={1}
                        value={Math.round(selectedNode.drive ?? 20)}
                        onChange={(e) => updateSelectedNode({ drive: Number(e.target.value) })}
                        className="w-full accent-[#D94E1F]"
                      />
                    </label>
                  )}

                  {selectedNode.type === "delay" && (
                    <label className="space-y-1">
                      <div className="flex justify-between font-mono-tabular text-[11px]">
                        <span className="text-[#686868]">Echo Delay</span>
                        <span className="font-semibold text-[#181816]">
                          {Math.round((selectedNode.delaySec ?? 0.25) * 1000)} ms
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0.03}
                        max={0.8}
                        step={0.01}
                        value={selectedNode.delaySec ?? 0.25}
                        onChange={(e) => updateSelectedNode({ delaySec: Number(e.target.value) })}
                        className="w-full accent-[#D94E1F]"
                      />
                    </label>
                  )}

                  {/* Master Gain slider always accessible */}
                  <label className="space-y-1">
                    <div className="flex justify-between font-mono-tabular text-[11px]">
                      <span className="text-[#686868]">Master Output</span>
                      <span className="font-semibold text-[#181816]">
                        {graph.masterGain.toFixed(2)}x
                      </span>
                    </div>
                    <input
                      data-testid="master-gain-slider"
                      type="range"
                      min={0.1}
                      max={1.25}
                      step={0.05}
                      value={graph.masterGain}
                      onChange={(e) =>
                        setGraph((prev) =>
                          sanitizeFoleyGraph({ ...prev, masterGain: Number(e.target.value) }).safeGraph
                        )
                      }
                      className="w-full accent-[#0F766E]"
                    />
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* Module 4: Hairline Tactile XY Filter Pad */}
          <section className="lg:col-span-4 module-card p-5 flex flex-col justify-between space-y-4">
            <div>
              <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]">
                Module 04 · Hairline Tactile Pad
              </span>
              <h2 className="text-base font-semibold text-[#181816]">
                Real-Time Cutoff &amp; Resonance XY
              </h2>
              <p className="text-xs text-[#686868] mt-1">
                Click or drag anywhere on the pad to sweep the live filter cutoff (X) and resonance Q (Y).
              </p>
            </div>

            <div
              ref={xyPadRef}
              data-testid="xy-filter-pad"
              onMouseDown={(e) => {
                xyDraggingRef.current = true;
                applyXyFromClient(e.clientX, e.clientY);
              }}
              onMouseMove={(e) => {
                if (xyDraggingRef.current) {
                  applyXyFromClient(e.clientX, e.clientY);
                }
              }}
              onMouseUp={() => {
                xyDraggingRef.current = false;
              }}
              onMouseLeave={() => {
                xyDraggingRef.current = false;
              }}
              className="relative h-56 rounded-xl border border-[#C8C8C8] xy-grid-bg overflow-hidden cursor-crosshair select-none"
            >
              {/* Hairline Crosshair Lines */}
              <div
                className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#D94E1F]/70"
                style={{ left: `${xyFilter.cutoffNorm * 100}%` }}
              />
              <div
                className="pointer-events-none absolute left-0 right-0 h-px bg-[#D94E1F]/70"
                style={{ top: `${(1 - xyFilter.resonanceNorm) * 100}%` }}
              />
              {/* Tactile Braun Handle */}
              <div
                className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 h-5 w-5 rounded-full bg-[#D94E1F] border-2 border-white shadow"
                style={{
                  left: `${xyFilter.cutoffNorm * 100}%`,
                  top: `${(1 - xyFilter.resonanceNorm) * 100}%`,
                }}
              />

              <span className="pointer-events-none absolute top-2 left-2.5 font-mono-tabular text-[10px] text-[#686868]">
                HIGH Q (SHARP)
              </span>
              <span className="pointer-events-none absolute bottom-2 right-2.5 font-mono-tabular text-[10px] text-[#686868]">
                BRIGHT CUTOFF →
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 font-mono-tabular">
              <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] px-3 py-2">
                <div className="text-[10px] uppercase text-[#686868]">X · Cutoff</div>
                <div data-testid="xy-cutoff-val" className="text-sm font-semibold text-[#181816]">
                  {cutoffHzDisplay} Hz
                </div>
              </div>
              <div className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] px-3 py-2">
                <div className="text-[10px] uppercase text-[#686868]">Y · Resonance</div>
                <div data-testid="xy-q-val" className="text-sm font-semibold text-[#181816]">
                  Q {resonanceQDisplay}
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Bottom Row: Module 5 (Failure-Case Lab) + Module 6 (Zero-Dependency TypeScript Exporter) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Module 5: Failure-Case Lab */}
          <section className="lg:col-span-5 module-card p-5 space-y-4">
            <div>
              <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#D94E1F]">
                Module 05 · Failure-Case Lab
              </span>
              <h2 className="text-base font-semibold text-[#181816]">
                Stress-Test Guardrails &amp; Fallbacks Live
              </h2>
              <p className="text-xs text-[#686868] mt-1">
                Click any failure scenario to inject real faults and watch the DSP sanitizer and fallback compiler recover without crashing audio.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {FAILURE_SCENARIOS.map((sc) => {
                const active = activeScenario === sc.id;
                return (
                  <button
                    key={sc.id}
                    type="button"
                    data-testid={`scenario-${sc.id}`}
                    disabled={compiling}
                    onClick={() => handleCompile(sc.id)}
                    className={`text-left p-2.5 rounded-lg border transition-all ${
                      active
                        ? "border-[#D94E1F] bg-[#FFF6F2]"
                        : "border-[#D8D6CE] bg-[#FBFAF9] hover:border-[#181816]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-[#181816]">{sc.title}</span>
                      <span className="font-mono-tabular text-[9px] px-1.5 py-0.5 rounded bg-white border border-[#D8D6CE] text-[#686868]">
                        {sc.badge}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#686868] mt-1 leading-snug">{sc.description}</p>
                  </button>
                );
              })}
            </div>

            {/* Sanitizer Audit Log */}
            <div
              data-testid="sanitizer-log"
              className="rounded-lg border border-[#D8D6CE] bg-[#FBFAF9] p-3 space-y-2"
            >
              <div className="flex items-center gap-1.5 font-mono-tabular text-[10px] uppercase tracking-wider text-[#686868]">
                {sanitizerIssues.length > 0 ? (
                  <AlertTriangle className="h-3.5 w-3.5 text-[#D94E1F]" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-[#0F766E]" />
                )}
                <span>DSP Sanitizer Audit ({sanitizerIssues.length} Clamps)</span>
              </div>
              {sanitizerIssues.length === 0 ? (
                <p className="text-xs text-[#0F766E]">
                  All frequencies (20–20k Hz), Q resonance (≤25), gain (≤1.5), and ADSR envelopes passed with zero violations.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {sanitizerIssues.map((iss, idx) => (
                    <li
                      key={`${iss.nodeId}-${iss.field}-${idx}`}
                      className="font-mono-tabular text-[11px] bg-white border border-[#E6DCD6] rounded px-2.5 py-1.5 text-[#181816]"
                    >
                      <span className="font-semibold text-[#D94E1F]">
                        {iss.nodeId}.{iss.field}
                      </span>
                      : {iss.raw} → <span className="font-semibold text-[#0F766E]">{iss.clamped}</span>
                      <div className="font-sans text-[11px] text-[#686868] mt-0.5">{iss.reason}</div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </section>

          {/* Module 6: Standalone Zero-Dependency TypeScript Exporter */}
          <section className="lg:col-span-7 module-card p-5 flex flex-col space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-mono-tabular text-[10px] uppercase tracking-widest text-[#686868]">
                  Module 06 · Production Code Output
                </span>
                <h2 className="text-base font-semibold text-[#181816]">
                  Zero-Dependency TypeScript Web Audio Module
                </h2>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="copy-code-btn"
                  onClick={handleCopyCode}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded border border-[#D8D6CE] bg-white hover:border-[#181816] text-xs font-medium text-[#181816]"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-[#0F766E]" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 text-[#686868]" />
                  )}
                  {copied ? "Copied!" : "Copy TS"}
                </button>
                <button
                  type="button"
                  data-testid="download-code-btn"
                  onClick={handleDownloadTs}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded bg-[#181816] hover:bg-[#2E2F33] text-white text-xs font-medium"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download .ts
                </button>
              </div>
            </div>

            <pre
              data-testid="exported-code"
              className="flex-1 max-h-[340px] overflow-auto rounded-lg bg-[#1C1D20] text-[#D7D9DF] p-4 font-mono-tabular text-[11.5px] leading-relaxed border border-[#181816]"
            >
              <code>{generatedCode}</code>
            </pre>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono-tabular text-[#686868]">
              <span className="inline-flex items-center gap-1.5">
                <Zap className="h-3.5 w-3.5 text-[#0F766E]" />
                0 KB external audio assets · Pure browser Web Audio API
              </span>
              <span>{generatedCode.split("\n").length} lines · Ready for game engines &amp; web apps</span>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
