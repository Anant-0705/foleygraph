import { AcousticTelemetry, FoleyGraphSpec, FoleyPresetId, SynthesisNode } from "./schemas";

export interface FoleyPresetDefinition {
  id: FoleyPresetId;
  title: string;
  category: string;
  scenePrompt: string;
  durationMs: number;
  description: string;
}

export const FOLEY_PRESETS: FoleyPresetDefinition[] = [
  {
    id: "airlock-latch",
    title: "Sci-Fi Airlock Latch",
    category: "Mechanical",
    scenePrompt: "Heavy steel airlock bolt slamming shut followed by a crisp pneumatic hiss and hollow metallic ring.",
    durationMs: 720,
    description: "Sub-bass latch thud + bandpass pneumatic hiss + resonant metallic overtone.",
  },
  {
    id: "rain-footstep",
    title: "Rain-Slicked Footstep",
    category: "Organic",
    scenePrompt: "Boot heel stepping onto wet asphalt gravel in light rain with a crisp splash transient.",
    durationMs: 480,
    description: "Low heel impact + pink-noise gravel crunch + high-pass water spray.",
  },
  {
    id: "radar-sonar",
    title: "Radar Sonar Ping",
    category: "Acoustic",
    scenePrompt: "Submarine active sonar ping echoing across deep cold water with clean harmonic tail.",
    durationMs: 1150,
    description: "Pure 1320 Hz carrier ping + octave shimmer + feedback delay tail.",
  },
];

// Deterministic PRNG so presets produce identical reference audio & telemetry across runs
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function synthesizeReferenceSamples(
  presetId: FoleyPresetId,
  sampleRate = 22050
): Float32Array {
  const preset = FOLEY_PRESETS.find((p) => p.id === presetId) ?? FOLEY_PRESETS[0];
  const length = Math.floor((preset.durationMs / 1000) * sampleRate);
  const out = new Float32Array(length);
  const rng = mulberry32(
    presetId === "airlock-latch" ? 4219 : presetId === "rain-footstep" ? 7731 : 9001
  );

  let lpState = 0;
  let hpPrev = 0;
  let hpOut = 0;

  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const white = rng() * 2 - 1;

    if (presetId === "airlock-latch") {
      // Heavy mechanical thump (0..180ms) + pneumatic hiss (90..620ms) + metallic ring
      const thumpEnv = Math.exp(-t * 22);
      const thumpFreq = 165 * Math.exp(-t * 9) + 52;
      const thump = Math.sin(2 * Math.PI * thumpFreq * t) * thumpEnv * 0.72;

      const hissGate = t > 0.07 ? Math.exp(-(t - 0.07) * 5.2) * Math.min(1, (t - 0.07) / 0.04) : 0;
      hpOut = 0.85 * (hpOut + white - hpPrev);
      hpPrev = white;
      const hiss = hpOut * hissGate * 0.34;

      const ringEnv = Math.exp(-t * 9.5);
      const ring = (Math.sin(2 * Math.PI * 840 * t) * 0.18 + Math.sin(2 * Math.PI * 1490 * t) * 0.11) * ringEnv;
      out[i] = Math.tanh((thump + hiss + ring) * 1.15);
    } else if (presetId === "rain-footstep") {
      // Low heel impact + wet gravel crunch + splash spray
      const heelEnv = Math.exp(-t * 32);
      const heel = Math.sin(2 * Math.PI * (118 - t * 90) * t) * heelEnv * 0.55;

      lpState = lpState + 0.28 * (white - lpState);
      const crunchMod = 0.6 + 0.4 * Math.sin(2 * Math.PI * 38 * t);
      const crunchEnv = Math.exp(-t * 9.5) * Math.min(1, t / 0.015);
      const crunch = lpState * crunchEnv * crunchMod * 0.65;

      hpOut = 0.9 * (hpOut + white - hpPrev);
      hpPrev = white;
      const splashEnv = t > 0.025 ? Math.exp(-(t - 0.025) * 11) : 0;
      const splash = hpOut * splashEnv * 0.38;
      out[i] = Math.tanh((heel + crunch + splash) * 1.1);
    } else {
      // Submarine radar sonar ping + harmonic shimmer + echo tail
      const mainEnv = Math.exp(-t * 3.4) * Math.min(1, t / 0.008);
      const carrier = Math.sin(2 * Math.PI * 1320 * t) * mainEnv * 0.68;
      const harmonic = Math.sin(2 * Math.PI * 2640 * t) * Math.exp(-t * 6.5) * 0.16;
      const echo = t > 0.28 ? Math.sin(2 * Math.PI * 1320 * (t - 0.28)) * Math.exp(-(t - 0.28) * 3.8) * 0.26 : 0;
      const echo2 = t > 0.56 ? Math.sin(2 * Math.PI * 1320 * (t - 0.56)) * Math.exp(-(t - 0.56) * 4.2) * 0.11 : 0;
      out[i] = Math.tanh(carrier + harmonic + echo + echo2);
    }
  }
  return out;
}

export function extractAcousticTelemetry(
  samples: Float32Array,
  sampleRate = 22050
): AcousticTelemetry {
  const n = samples.length;
  const durationMs = Math.max(80, Math.round((n / sampleRate) * 1000));

  // RMS dB
  let sumSq = 0;
  let peakIdx = 0;
  let peakVal = 0;
  for (let i = 0; i < n; i++) {
    const v = samples[i];
    sumSq += v * v;
    const av = Math.abs(v);
    if (av > peakVal) {
      peakVal = av;
      peakIdx = i;
    }
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  const rmsDb = Number(Math.max(-60, 20 * Math.log10(Math.max(1e-5, rms))).toFixed(1));
  const attackMs = Math.max(4, Math.round((peakIdx / sampleRate) * 1000));
  const decayMs = Math.max(40, durationMs - attackMs);

  // 64-bin waveform envelope
  const waveform: number[] = [];
  const wfStep = Math.max(1, Math.floor(n / 64));
  for (let b = 0; b < 64; b++) {
    let maxB = 0;
    const start = b * wfStep;
    const end = Math.min(n, start + wfStep);
    for (let i = start; i < end; i++) {
      const a = Math.abs(samples[i]);
      if (a > maxB) maxB = a;
    }
    waveform.push(Number(maxB.toFixed(3)));
  }

  // 24 log-spaced Goertzel frequency bands (60 Hz -> 8000 Hz)
  const bandCount = 24;
  const fMin = 60;
  const fMax = Math.min(8500, sampleRate * 0.45);
  const windowSize = Math.min(n, 2048);
  const startOffset = Math.max(0, Math.min(n - windowSize, Math.floor(peakIdx * 0.35)));
  const rawMags: number[] = [];
  const freqs: number[] = [];

  for (let b = 0; b < bandCount; b++) {
    const freq = fMin * Math.pow(fMax / fMin, b / (bandCount - 1));
    freqs.push(freq);
    const omega = (2 * Math.PI * freq) / sampleRate;
    const coeff = 2 * Math.cos(omega);
    let q0 = 0;
    let q1 = 0;
    let q2 = 0;
    for (let i = 0; i < windowSize; i++) {
      const hann = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (windowSize - 1)));
      const x = samples[startOffset + i] * hann;
      q0 = coeff * q1 - q2 + x;
      q2 = q1;
      q1 = q0;
    }
    const mag = Math.sqrt(Math.max(0, q1 * q1 + q2 * q2 - q1 * q2 * coeff)) / windowSize;
    rawMags.push(mag);
  }

  const maxMag = Math.max(1e-6, ...rawMags);
  const bands = rawMags.map((m) => Number(Math.min(1, m / maxMag).toFixed(3)));

  let weightedFreq = 0;
  let totalMag = 0;
  let maxBandIdx = 0;
  for (let b = 0; b < bandCount; b++) {
    weightedFreq += freqs[b] * rawMags[b];
    totalMag += rawMags[b];
    if (rawMags[b] > rawMags[maxBandIdx]) maxBandIdx = b;
  }

  const centroidHz = Math.round(totalMag > 0 ? weightedFreq / totalMag : 900);
  const peakHz = Math.round(freqs[maxBandIdx] ?? 440);

  return {
    durationMs,
    rmsDb,
    peakHz,
    centroidHz,
    attackMs,
    decayMs,
    bands,
    waveform,
  };
}

export function getPresetTelemetry(presetId: FoleyPresetId): AcousticTelemetry {
  return extractAcousticTelemetry(synthesizeReferenceSamples(presetId, 22050), 22050);
}

export interface DiffMetrics {
  matchScore: number;
  centroidDeltaHz: number;
  rmsDeltaDb: number;
  bandDeltas: number[];
}

export function computeDiffMetrics(
  original: AcousticTelemetry,
  synthesized: AcousticTelemetry
): DiffMetrics {
  const len = Math.min(original.bands.length, synthesized.bands.length);
  const bandDeltas: number[] = [];
  let sumAbs = 0;
  for (let i = 0; i < len; i++) {
    const d = Number((synthesized.bands[i] - original.bands[i]).toFixed(3));
    bandDeltas.push(d);
    sumAbs += Math.abs(d);
  }
  const meanBandErr = sumAbs / Math.max(1, len);
  const centroidDeltaHz = synthesized.centroidHz - original.centroidHz;
  const rmsDeltaDb = Number((synthesized.rmsDb - original.rmsDb).toFixed(1));
  const centroidPenalty = Math.min(0.28, Math.abs(centroidDeltaHz) / 6000);
  const score = Math.round(Math.max(42, Math.min(99, (1 - meanBandErr * 0.85 - centroidPenalty) * 100)));

  return {
    matchScore: score,
    centroidDeltaHz,
    rmsDeltaDb,
    bandDeltas,
  };
}

export function buildDspFallbackGraph(
  presetId: FoleyPresetId,
  sceneDescription: string,
  telemetry: AcousticTelemetry,
  xyFilter?: { cutoffNorm: number; resonanceNorm: number }
): FoleyGraphSpec {
  const cutoffHz = xyFilter
    ? Math.round(180 * Math.pow(70, xyFilter.cutoffNorm))
    : Math.max(240, Math.min(7200, telemetry.centroidHz));
  const filterQ = xyFilter ? Number((0.7 + xyFilter.resonanceNorm * 11).toFixed(2)) : 2.8;

  if (presetId === "airlock-latch") {
    const nodes: SynthesisNode[] = [
      {
        id: "osc_bolt",
        label: "Bolt Sub Oscillator",
        type: "oscillator",
        waveform: "triangle",
        frequencyHz: 165,
        endFrequencyHz: 54,
        x: 60,
        y: 55,
      },
      {
        id: "noise_hiss",
        label: "Pneumatic Hiss",
        type: "noise",
        waveform: "white",
        x: 60,
        y: 185,
      },
      {
        id: "filter_air",
        label: "Chamber Bandpass",
        type: "biquad",
        filterType: "bandpass",
        frequencyHz: cutoffHz,
        q: filterQ,
        x: 280,
        y: 185,
      },
      {
        id: "shaper_metal",
        label: "Steel Saturation",
        type: "waveshaper",
        drive: 24,
        x: 280,
        y: 55,
      },
      {
        id: "env_master",
        label: "Latch ADSR Gate",
        type: "gain",
        gain: 0.85,
        attackMs: Math.max(4, Math.min(35, telemetry.attackMs)),
        decayMs: Math.max(120, Math.min(580, telemetry.decayMs)),
        sustain: 0.14,
        releaseMs: 140,
        x: 500,
        y: 120,
      },
    ];
    return {
      id: `dsp-${presetId}`,
      name: "Airlock Bolt + Pneumatic Seal",
      summary: sceneDescription.trim() || "Synthesized metallic bolt thud layered with filtered pneumatic release.",
      durationMs: telemetry.durationMs,
      masterGain: 0.88,
      nodes,
      connections: [
        { from: "osc_bolt", to: "shaper_metal" },
        { from: "shaper_metal", to: "env_master" },
        { from: "noise_hiss", to: "filter_air" },
        { from: "filter_air", to: "env_master" },
        { from: "env_master", to: "destination" },
      ],
      reasoning: `Deterministic DSP compiler matched centroid ${telemetry.centroidHz} Hz and peak ${telemetry.peakHz} Hz using a sweeping sub-triangle bolt oscillator, waveshaper saturation, and bandpass pneumatic noise.`,
      provider: "dsp-fallback",
    };
  }

  if (presetId === "rain-footstep") {
    const nodes: SynthesisNode[] = [
      {
        id: "osc_heel",
        label: "Boot Heel Thump",
        type: "oscillator",
        waveform: "sine",
        frequencyHz: 122,
        endFrequencyHz: 48,
        x: 60,
        y: 55,
      },
      {
        id: "noise_gravel",
        label: "Wet Gravel Pink Noise",
        type: "noise",
        waveform: "pink",
        x: 60,
        y: 185,
      },
      {
        id: "filter_splash",
        label: "Asphalt Splash Filter",
        type: "biquad",
        filterType: "bandpass",
        frequencyHz: cutoffHz,
        q: filterQ,
        x: 280,
        y: 185,
      },
      {
        id: "env_step",
        label: "Step Transient ADSR",
        type: "gain",
        gain: 0.9,
        attackMs: 8,
        decayMs: Math.max(100, Math.min(360, telemetry.decayMs)),
        sustain: 0.08,
        releaseMs: 90,
        x: 500,
        y: 120,
      },
    ];
    return {
      id: `dsp-${presetId}`,
      name: "Wet Asphalt Heel & Spray",
      summary: sceneDescription.trim() || "Layered heel impact with pink-noise gravel crunch and high-band water spray.",
      durationMs: telemetry.durationMs,
      masterGain: 0.86,
      nodes,
      connections: [
        { from: "osc_heel", to: "env_step" },
        { from: "noise_gravel", to: "filter_splash" },
        { from: "filter_splash", to: "env_step" },
        { from: "env_step", to: "destination" },
      ],
      reasoning: `Deterministic DSP compiler paired a fast-decaying 122 Hz heel sine with bandpass-shaped pink noise centered at ${cutoffHz} Hz (Q=${filterQ}) for wet gravel splash.`,
      provider: "dsp-fallback",
    };
  }

  // radar-sonar
  const carrier = Math.max(400, Math.min(2600, telemetry.peakHz || 1320));
  const nodes: SynthesisNode[] = [
    {
      id: "osc_ping",
      label: "Sonar Carrier Ping",
      type: "oscillator",
      waveform: "sine",
      frequencyHz: carrier,
      endFrequencyHz: carrier,
      x: 60,
      y: 55,
    },
    {
      id: "osc_shimmer",
      label: "Harmonic Shimmer",
      type: "oscillator",
      waveform: "triangle",
      frequencyHz: carrier * 2,
      endFrequencyHz: carrier * 1.98,
      x: 60,
      y: 185,
    },
    {
      id: "filter_hull",
      label: "Deep Water Lowpass",
      type: "biquad",
      filterType: "lowpass",
      frequencyHz: Math.max(1200, cutoffHz),
      q: filterQ,
      x: 280,
      y: 120,
    },
    {
      id: "delay_ocean",
      label: "Cavern Echo Tail",
      type: "delay",
      delaySec: 0.28,
      feedback: 0.42,
      x: 420,
      y: 195,
    },
    {
      id: "env_ping",
      label: "Ping Decay Envelope",
      type: "gain",
      gain: 0.82,
      attackMs: 8,
      decayMs: 420,
      sustain: 0.16,
      releaseMs: 360,
      x: 520,
      y: 75,
    },
  ];
  return {
    id: `dsp-${presetId}`,
    name: "Active Sonar Carrier & Tail",
    summary: sceneDescription.trim() || "Pure submarine sonar ping with octave shimmer and deep-water feedback delay.",
    durationMs: telemetry.durationMs,
    masterGain: 0.84,
    nodes,
    connections: [
      { from: "osc_ping", to: "filter_hull" },
      { from: "osc_shimmer", to: "filter_hull" },
      { from: "filter_hull", to: "env_ping" },
      { from: "env_ping", to: "delay_ocean" },
      { from: "env_ping", to: "destination" },
      { from: "delay_ocean", to: "destination" },
    ],
    reasoning: `Deterministic DSP compiler locked onto peak ${carrier} Hz carrier + 2x harmonic shimmer routed through a lowpass hull filter and 280ms ocean feedback delay.`,
    provider: "dsp-fallback",
  };
}

// Browser-side OfflineAudioContext & live AudioContext execution
function wireGraphIntoContext(
  ctx: BaseAudioContext,
  graph: FoleyGraphSpec,
  startTime: number
): void {
  const duration = Math.max(0.1, graph.durationMs / 1000);
  const master = ctx.createGain();
  master.gain.setValueAtTime(graph.masterGain, startTime);
  master.connect(ctx.destination);

  const nodeMap = new Map<string, AudioNode>();
  const rng = mulberry32(1337);

  for (const spec of graph.nodes) {
    if (spec.type === "oscillator") {
      const osc = ctx.createOscillator();
      osc.type =
        spec.waveform === "square" || spec.waveform === "sawtooth" || spec.waveform === "triangle"
          ? spec.waveform
          : "sine";
      const f0 = Math.max(20, spec.frequencyHz ?? 220);
      const f1 = Math.max(20, spec.endFrequencyHz ?? f0);
      osc.frequency.setValueAtTime(f0, startTime);
      if (Math.abs(f1 - f0) > 1) {
        osc.frequency.exponentialRampToValueAtTime(f1, startTime + duration);
      }
      osc.start(startTime);
      osc.stop(startTime + duration + 0.05);
      nodeMap.set(spec.id, osc);
    } else if (spec.type === "noise") {
      const len = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buf = ctx.createBuffer(1, len, ctx.sampleRate);
      const ch = buf.getChannelData(0);
      const pink = spec.waveform === "pink";
      let b0 = 0;
      let b1 = 0;
      let b2 = 0;
      for (let i = 0; i < len; i++) {
        const w = rng() * 2 - 1;
        if (pink) {
          b0 = 0.997 * b0 + w * 0.029;
          b1 = 0.985 * b1 + w * 0.032;
          b2 = 0.95 * b2 + w * 0.048;
          ch[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + w * 0.18) * 1.4));
        } else {
          ch[i] = w;
        }
      }
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.start(startTime);
      src.stop(startTime + duration + 0.05);
      nodeMap.set(spec.id, src);
    } else if (spec.type === "biquad") {
      const flt = ctx.createBiquadFilter();
      flt.type = spec.filterType ?? "bandpass";
      flt.frequency.setValueAtTime(Math.max(20, spec.frequencyHz ?? 1200), startTime);
      flt.Q.setValueAtTime(Math.max(0.1, spec.q ?? 2.2), startTime);
      nodeMap.set(spec.id, flt);
    } else if (spec.type === "waveshaper") {
      const ws = ctx.createWaveShaper();
      const curve = new Float32Array(256);
      const drive = 1 + (spec.drive ?? 18) / 12;
      for (let i = 0; i < 256; i++) {
        const x = (i * 2) / 256 - 1;
        curve[i] = Math.tanh(x * drive);
      }
      ws.curve = curve;
      nodeMap.set(spec.id, ws);
    } else if (spec.type === "delay") {
      const d = ctx.createDelay(2.0);
      d.delayTime.setValueAtTime(Math.max(0.005, spec.delaySec ?? 0.15), startTime);
      const fb = ctx.createGain();
      fb.gain.setValueAtTime(Math.min(0.82, Math.max(0, spec.feedback ?? 0.32)), startTime);
      d.connect(fb);
      fb.connect(d);
      nodeMap.set(spec.id, d);
    } else if (spec.type === "gain") {
      const g = ctx.createGain();
      const peak = Math.max(0.001, spec.gain ?? 0.75);
      const atk = Math.max(0.001, (spec.attackMs ?? 10) / 1000);
      const dec = Math.max(0.01, (spec.decayMs ?? 240) / 1000);
      const sus = Math.max(0.001, (spec.sustain ?? 0.12) * peak);
      g.gain.setValueAtTime(0.0001, startTime);
      g.gain.linearRampToValueAtTime(peak, startTime + atk);
      g.gain.exponentialRampToValueAtTime(sus, startTime + Math.min(duration, atk + dec));
      g.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
      nodeMap.set(spec.id, g);
    }
  }

  for (const conn of graph.connections) {
    const src = nodeMap.get(conn.from);
    if (!src) continue;
    if (conn.to === "destination") {
      src.connect(master);
    } else {
      const dst = nodeMap.get(conn.to);
      if (dst) src.connect(dst);
    }
  }
}

export async function renderGraphTelemetryInBrowser(
  graph: FoleyGraphSpec
): Promise<AcousticTelemetry> {
  if (typeof window === "undefined" || typeof OfflineAudioContext === "undefined") {
    return getPresetTelemetry("airlock-latch");
  }
  const sampleRate = 22050;
  const length = Math.max(2048, Math.floor((graph.durationMs / 1000) * sampleRate));
  const offline = new OfflineAudioContext(1, length, sampleRate);
  wireGraphIntoContext(offline, graph, 0);
  const rendered = await offline.startRendering();
  return extractAcousticTelemetry(rendered.getChannelData(0), sampleRate);
}

export function playSamplesLive(samples: Float32Array, sampleRate = 22050): void {
  if (typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  const buf = ctx.createBuffer(1, samples.length, sampleRate);
  buf.getChannelData(0).set(samples);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  src.connect(ctx.destination);
  src.start();
  src.onended = () => {
    ctx.close().catch(() => {});
  };
}

export function playGraphLive(graph: FoleyGraphSpec): void {
  if (typeof window === "undefined") return;
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;
  const ctx = new AudioCtx();
  wireGraphIntoContext(ctx, graph, ctx.currentTime + 0.01);
  setTimeout(() => {
    ctx.close().catch(() => {});
  }, graph.durationMs + 500);
}
