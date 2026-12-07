import { FoleyGraphSpec, SanitizerIssue, SanitizerReport, SynthesisNode } from "./schemas";

function clampFinite(
  value: number | undefined,
  min: number,
  max: number,
  fallback: number,
  nodeId: string,
  field: string,
  reason: string,
  issues: SanitizerIssue[]
): number {
  if (value === undefined) return fallback;
  if (!Number.isFinite(value)) {
    issues.push({
      nodeId,
      field,
      raw: String(value),
      clamped: String(fallback),
      reason: `${reason} (non-finite value replaced)`,
    });
    return fallback;
  }
  if (value < min || value > max) {
    const next = Math.min(max, Math.max(min, value));
    issues.push({
      nodeId,
      field,
      raw: String(Number(value.toFixed(3))),
      clamped: String(Number(next.toFixed(3))),
      reason,
    });
    return next;
  }
  return value;
}

export function sanitizeFoleyGraph(rawGraph: FoleyGraphSpec): SanitizerReport {
  const issues: SanitizerIssue[] = [];

  const durationMs = clampFinite(
    rawGraph.durationMs,
    80,
    4000,
    650,
    "master",
    "durationMs",
    "Duration must stay between 80ms and 4000ms for real-time foley playback",
    issues
  );

  const masterGain = clampFinite(
    rawGraph.masterGain,
    0.05,
    1.25,
    0.8,
    "master",
    "masterGain",
    "Master gain clamped to 0.05-1.25 to prevent digital clipping",
    issues
  );

  const safeNodes: SynthesisNode[] = rawGraph.nodes.map((node, index) => {
    const safe: SynthesisNode = {
      ...node,
      x: node.x ?? 80 + (index % 3) * 210,
      y: node.y ?? 70 + Math.floor(index / 3) * 120,
    };

    if (safe.frequencyHz !== undefined || safe.type === "oscillator" || safe.type === "biquad") {
      safe.frequencyHz = clampFinite(
        safe.frequencyHz,
        20,
        20000,
        safe.type === "biquad" ? 1200 : 220,
        safe.id,
        "frequencyHz",
        "Web Audio frequency clamped to audible range (20 Hz - 20,000 Hz)",
        issues
      );
    }

    if (safe.endFrequencyHz !== undefined) {
      safe.endFrequencyHz = clampFinite(
        safe.endFrequencyHz,
        20,
        20000,
        safe.frequencyHz ?? 180,
        safe.id,
        "endFrequencyHz",
        "Sweep target frequency clamped to 20 Hz - 20,000 Hz",
        issues
      );
    }

    if (safe.q !== undefined || safe.type === "biquad") {
      safe.q = clampFinite(
        safe.q,
        0.1,
        25,
        2.4,
        safe.id,
        "q",
        "Filter Q clamped to 0.1 - 25 to prevent resonant self-oscillation blowup",
        issues
      );
    }

    if (safe.gain !== undefined || safe.type === "gain") {
      safe.gain = clampFinite(
        safe.gain,
        0.0,
        1.5,
        0.65,
        safe.id,
        "gain",
        "Node gain clamped to 0.0 - 1.5 to protect output stage",
        issues
      );
    }

    if (safe.attackMs !== undefined) {
      safe.attackMs = clampFinite(
        safe.attackMs,
        1,
        2000,
        12,
        safe.id,
        "attackMs",
        "Envelope attack clamped to 1ms - 2000ms",
        issues
      );
    }

    if (safe.decayMs !== undefined) {
      safe.decayMs = clampFinite(
        safe.decayMs,
        10,
        3500,
        240,
        safe.id,
        "decayMs",
        "Envelope decay clamped to 10ms - 3500ms",
        issues
      );
    }

    if (safe.sustain !== undefined) {
      safe.sustain = clampFinite(
        safe.sustain,
        0.001,
        1.0,
        0.15,
        safe.id,
        "sustain",
        "Envelope sustain clamped to 0.001 - 1.0",
        issues
      );
    }

    if (safe.releaseMs !== undefined) {
      safe.releaseMs = clampFinite(
        safe.releaseMs,
        10,
        3000,
        140,
        safe.id,
        "releaseMs",
        "Envelope release clamped to 10ms - 3000ms",
        issues
      );
    }

    if (safe.drive !== undefined) {
      safe.drive = clampFinite(
        safe.drive,
        0,
        100,
        18,
        safe.id,
        "drive",
        "WaveShaper drive clamped to 0 - 100",
        issues
      );
    }

    if (safe.delaySec !== undefined) {
      safe.delaySec = clampFinite(
        safe.delaySec,
        0.005,
        2.0,
        0.12,
        safe.id,
        "delaySec",
        "Delay time clamped to 5ms - 2.0s",
        issues
      );
    }

    if (safe.feedback !== undefined) {
      safe.feedback = clampFinite(
        safe.feedback,
        0,
        0.82,
        0.32,
        safe.id,
        "feedback",
        "Delay feedback clamped to <= 0.82 to prevent runaway echo",
        issues
      );
    }

    return safe;
  });

  const validIds = new Set(safeNodes.map((n) => n.id));
  validIds.add("destination");

  const safeConnections = rawGraph.connections.filter(
    (c) => validIds.has(c.from) && validIds.has(c.to) && c.from !== c.to
  );

  if (safeConnections.length === 0 && safeNodes.length > 0) {
    safeConnections.push({ from: safeNodes[safeNodes.length - 1].id, to: "destination" });
  }

  return {
    clampedCount: issues.length,
    issues,
    safeGraph: {
      ...rawGraph,
      durationMs,
      masterGain,
      nodes: safeNodes,
      connections: safeConnections,
    },
  };
}
