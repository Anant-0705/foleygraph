# FoleyGraph — Procedural Audio-to-Code Synthesis Workbench

Built by **Team BurgerOS** (Anant Singhal, Aaditya Singhal, Satvik Srivastava) for **AI OpenBuild**.

## What It Does (Plain English)
Game developers, web designers, and interactive storytellers usually ship heavy `.mp3` / `.wav` sound files that bloat apps and cannot adapt dynamically to gameplay. **FoleyGraph** lets you pick an acoustic reference sound (or upload your own `.wav`/`.mp3` clip), describe the scene in plain English, and compile a **live, editable Web Audio API synthesis graph** powered by **Gemini 3.5 Flash-Lite** + local deterministic DSP.

Every time you drag the **Hairline XY Filter Pad** or click a node in the **SVG Patchbay** to tune Frequency, Resonance (Q), Saturation, or ADSR Decay, FoleyGraph re-renders the synthesized sound in an `OfflineAudioContext`, updates the **24-band Goertzel Original vs. Synthesized Spectral Diff**, and regenerates **zero-dependency TypeScript code** you can paste straight into any web app or game engine.

## Key Engineering Highlights
- **Closed-Loop Acoustic Verification:** Extracts 24 log-spaced Goertzel frequency bands, RMS dB, peak Hz, and spectral centroid from both the reference audio and the browser-synthesized Web Audio graph.
- **Deterministic Web Audio Sanitizer:** Every AI-generated patch passes through `sanitizeFoleyGraph()` (`20–20,000 Hz`, `Q <= 25`, `gain <= 1.5`, finite ADSR guards, dangling-edge removal) with a live raw-vs-clamped audit log.
- **Built-In Failure-Case Lab:** Stress-test 6 real failure scenarios directly in the UI — including simulated HTTP 429 rate-limit fallback, 94 kHz frequency hallucinations, `Q=180` resonance blowups, `NaN` ADSR envelopes, and blank prompts.
- **Zero-Dependency TypeScript Exporter:** Generates a clean, self-contained `playFoley(ctx: AudioContext)` function with 0 KB of external audio assets.

## Local Development & Verification
```bash
npm install
npm test
npm run build
npm run dev
```

Run the real Chrome E2E UI verification suite:
```bash
python tests/e2e_ui.py http://127.0.0.1:3015
```
