import os
import sys
import time
from playwright.sync_api import sync_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:3015"
OUT_DIR = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(__file__), "..", "brag-output", "shots")
os.makedirs(OUT_DIR, exist_ok=True)

console_errors = []
page_errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, channel="chrome")
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.on("console", lambda msg: console_errors.append(msg.text) if msg.type == "error" else None)
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    page.goto(URL, wait_until="networkidle", timeout=30000)
    page.wait_for_selector('[data-testid="compile-gemini-btn"]', timeout=15000)

    # 1. Hover Hairline spectrogram to verify cursor-reactive readout
    spec = page.locator('[data-testid="hairline-spectrogram"]')
    box = spec.bounding_box()
    assert box is not None, "Spectrogram box missing"
    before_readout = page.locator('[data-testid="crosshair-readout"]').inner_text()
    page.mouse.move(box["x"] + box["width"] * 0.25, box["y"] + box["height"] * 0.25)
    time.sleep(0.15)
    after_readout = page.locator('[data-testid="crosshair-readout"]').inner_text()
    assert before_readout != after_readout, f"Crosshair readout did not update: {before_readout}"
    page.screenshot(path=os.path.join(OUT_DIR, "shot_1_overview.png"))

    # 2. Switch preset to Rain-Slicked Footstep and verify code updates
    code_before = page.locator('[data-testid="exported-code"]').inner_text()
    page.click('[data-testid="preset-rain-footstep"]')
    time.sleep(0.3)
    code_after_preset = page.locator('[data-testid="exported-code"]').inner_text()
    assert code_before != code_after_preset, "Exported TS code did not update on preset switch"
    assert "Wet Asphalt Heel" in code_after_preset, "Expected Rain-Slicked Footstep patch in code"

    # 3. Click Compile with Gemini (live Gemini 3.5 Flash-Lite call!)
    page.click('[data-testid="compile-gemini-btn"]')
    page.wait_for_function(
        """() => {
            const btn = document.querySelector('[data-testid="compile-gemini-btn"]');
            return btn && !btn.disabled && btn.textContent.includes('Compile with Gemini');
        }""",
        timeout=25000,
    )
    time.sleep(0.4)
    provider_text = page.locator('[data-testid="provider-pill"]').inner_text()
    print(f"Provider after live compile: {provider_text}")
    page.screenshot(path=os.path.join(OUT_DIR, "shot_2_gemini_compiled.png"))

    # 4. Drag Hairline XY Filter Pad and verify cutoff + Q update live
    xy_pad = page.locator('[data-testid="xy-filter-pad"]')
    xy_box = xy_pad.bounding_box()
    assert xy_box is not None, "XY pad missing"
    cutoff_before = page.locator('[data-testid="xy-cutoff-val"]').inner_text()
    page.mouse.move(xy_box["x"] + xy_box["width"] * 0.78, xy_box["y"] + xy_box["height"] * 0.22)
    page.mouse.down()
    page.mouse.move(xy_box["x"] + xy_box["width"] * 0.82, xy_box["y"] + xy_box["height"] * 0.18)
    page.mouse.up()
    time.sleep(0.25)
    cutoff_after = page.locator('[data-testid="xy-cutoff-val"]').inner_text()
    assert cutoff_before != cutoff_after, f"XY Filter cutoff did not change: {cutoff_before}"
    print(f"XY Filter updated: {cutoff_before} -> {cutoff_after}")

    # Scroll slightly to show Patchbay + XY Pad + Code cleanly for shot 3
    page.evaluate("window.scrollTo(0, 420)")
    time.sleep(0.25)
    page.screenshot(path=os.path.join(OUT_DIR, "shot_3_xy_node_edit.png"))

    # 5. Test Failure-Case Lab: 94,000 Hz Hallucination Clamp
    page.evaluate("window.scrollTo(0, 900)")
    time.sleep(0.2)
    page.click('[data-testid="scenario-invalid_freq"]')
    page.wait_for_function(
        """() => {
            const btn = document.querySelector('[data-testid="compile-gemini-btn"]');
            return btn && !btn.disabled;
        }""",
        timeout=25000,
    )
    time.sleep(0.35)
    sanitizer_log = page.locator('[data-testid="sanitizer-log"]').inner_text()
    assert "94000" in sanitizer_log or "20000" in sanitizer_log, f"Sanitizer did not log 94kHz clamp: {sanitizer_log}"
    print("Failure-Case Lab 94kHz clamp verified!")
    page.screenshot(path=os.path.join(OUT_DIR, "shot_4_failure_lab.png"))

    # 6. Test Failure-Case Lab: Simulated HTTP 429 Fallback
    page.click('[data-testid="scenario-rate_limit_429"]')
    page.wait_for_function(
        """() => {
            const btn = document.querySelector('[data-testid="compile-gemini-btn"]');
            return btn && !btn.disabled;
        }""",
        timeout=15000,
    )
    time.sleep(0.25)
    banner_text = page.locator('[data-testid="fallback-banner"]').inner_text()
    assert "429" in banner_text, f"Expected 429 fallback banner, got: {banner_text}"
    print("Failure-Case Lab HTTP 429 fallback verified!")

    browser.close()

assert len(console_errors) == 0, f"Console errors found: {console_errors}"
assert len(page_errors) == 0, f"Page errors found: {page_errors}"
print("ALL E2E CHROME UI CHECKS PASSED WITH 0 CONSOLE ERRORS!")
