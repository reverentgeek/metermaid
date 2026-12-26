# TODO / Ideas

Future tasks and ideas for the MeterMaid app. Roughly ordered by value.

## Bugs / correctness

- [x] **Desktop measurement review**. See the [implementation checklist](docs/implementation-plan.md) for calibration, capture session handling, stopped measurements, peak guidance and UI regression tests. Native platform verification remains open.

- [x] **Multichannel drain alignment** — `engine_loop` drained the SPSC ring in fixed 8192-sample chunks, but `Analyzer::process` drops a trailing partial frame, so on devices whose channel count doesn't divide 8192 (6-, 10-, 12-, 18-channel interfaces — exactly the multichannel ASIO hardware) every full chunk rotated the channel alignment of everything after it and the meter silently blended the wrong channels. Fixed by sizing the drain buffer per stream to a whole number of frames (`drain_chunk_len`), with a 6-channel golden-signal regression test.
- [x] **Ring-overrun frame alignment** — on ring overrun the realtime callback's `push_slice` could push a partial frame, permanently rotating channel alignment even after the overrun cleared. Fixed: each push is clamped to the ring's free space rounded down to a whole frame (`push_len`, still lock- and allocation-free), with the remainder tallied as dropped.
- [x] **Make blocking commands `async`** — in Tauri 2, non-`async` commands run on the main thread; `start_capture` blocks on the engine's reply and `list_devices` with `includeAsio: true` loads ASIO drivers (can take seconds), freezing the webview meanwhile. Fixed: `list_devices` / `get_device_config` / `start_capture` / `stop_capture` are `#[tauri::command(async)]` and run on a background thread pool.
- [x] **Stale spectrum peak-hold across capture sessions** — `start()` reset `displayedPeak`/`clipLatched` but not `peaks`, so after Stop → Start the previous session's spectrum peak-hold line reappeared over the new capture. Fixed: `start()` clears `peaks`.
- [x] **Clip light can re-latch right after Reset** — a `meter-update` already in flight when Reset was pressed could still carry the old `truePeakMaxDb` and re-latch for one frame cycle. Fixed with an engine-side measurement `generation` on `Metrics` (bumped on configure/Reset); the UI ignores clip latching for frames at or below the generation last seen when Reset/Start was requested.

## Features

### "Main output" preset

- [ ] One-click preset that restores a saved device + channel pair. Device/channel/rate persistence has shipped (`settings.json`), so the groundwork is done — this is now just a save/recall UI over the existing settings keys.

### Spectrum peak-hold & reference curves ([#9](https://github.com/reverentgeek/metermaid/issues/9))

- [x] **Persistent max peak-hold** — shipped: a per-band maximum drawn as a solid white line over the live bars, with its own **Max hold** toggle (persisted in settings) + **Clear** button. It survives Stop/Start and is untouched by Reset/Space, which keep resetting integrated loudness and the decaying peak-hold only.
- [x] **Calibrated pink/brown noise reference curves** — shipped as the **Guide** dropdown: noise is synthesized in Rust and run through the same 96-band `spectrum()` pipeline as live audio (per sample rate, cached), so the curve shows what that noise actually displays as on this meter rather than an idealized −3/−6 dB/oct slope. The vertical anchor is the **Target loudness**: the same ebur128 instance measures the generated signal's integrated LUFS, and the curve is drawn offset by (target − measured) — exact, and it tracks the Target input live.

Implementation note: "freeze current spectrum as a background reference" shipped as the **Set reference** button, which becomes **Clear reference** while a curve is set — it snapshots the max-hold when populated (else the live spectrum) as a light dashed background curve, session-only. This already covers the play-noise-then-freeze workflow from the [#9](https://github.com/reverentgeek/metermaid/issues/9) discussion; the calibrated curves above remain the built-in convenience version.

Work-package note (done): **persistent max peak-hold**, the **ceiling reference line**, and the **spectrum hover readout** shipped together — they all touch `drawSpectrum`/`toY` and the canvas interaction layer, which now gives the reference-curve work a richer foundation to land on (`strokeBandCurve`, hover readout, idle-repaint wiring).

## Distribution

- [x] **Code signing + notarization (macOS)** — Apple Developer account ($99/yr), Developer ID Application cert. Env vars are already documented in the README.
- [x] Add hardened-runtime entitlements file (`com.apple.security.device.audio-input`).
- [x] Decide on **Windows / Linux** support — decided and shipped: the release matrix builds macOS/Windows/Linux (x64 + arm64), with ASIO multichannel capture on Windows x64. What remains is the Windows-signing item below.
- [ ] CI to produce signed builds reproducibly for contributors.
- [x] **Auto-updater** — `tauri-plugin-updater` ships in 0.3.0: silent launch + manual ("Check for updates") checks, an Install & Restart banner with release notes, and minisign-verified downloads. `release.yml` signs the update artifacts and publishes `latest.json`. Requires the `TAURI_SIGNING_PRIVATE_KEY` / `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` repo secrets.
- [ ] **Windows code signing** — builds are currently unsigned, so SmartScreen warns on first run. Configure `bundle.windows.signCommand` (Azure Trusted Signing or a `.pfx`) plus the matching secrets.
- [ ] **Automate the release download table** — generate the per-OS asset-link table in `release.yml` from the uploaded artifacts instead of hand-building the release notes each time (error-prone — asset names must match exactly). The website already maps asset names to per-OS links in `site/src/_data/release.js` (`ASSET_MAP`); extract or reuse that logic so both consumers share one mapping and the "names must match exactly" failure mode dies in both places at once.

## Possible enhancements

- [ ] **Spectrum reference lines.** Note: the spectrum already draws a numeric dB grid (horizontal lines + labels every 20 dB) and a frequency grid in `drawSpectrum` — so the "dB grid" is largely done. Two distinct follow-ups remain, which the original "dB grid / target line overlay" item conflated:
  - [x] **Ceiling reference line** — shipped: a dashed line at the clip-ceiling value (live-updating from the Ceiling input, even while idle), with any band crossing it rendered hot red. The spectrum Y-axis is per-band FFT peak magnitude (dBFS), the same family as the ceiling, so this is dimensionally meaningful.
  - **dB grid polish** (trivial) — optionally finer ticks (every 10 dB) and/or a toggle.
  - **Do NOT draw the LUFS target on the spectrum.** The Target control is integrated LUFS (BS.1770-weighted, time-averaged) — a different quantity from per-band FFT magnitude, so a horizontal target line on the spectrum would be dimensionally wrong and misleading. The LUFS target line belongs on the loudness history graph below, where the Y-axis *is* LUFS.
- [ ] **Loudness history** graph (integrated/short-term over time). Natural home for a **−20 LUFS target reference line** (and standard-preset lines), since its Y-axis is loudness — unlike the spectrum.
- [x] **Overrun indicator in the UI** — shipped: the engine keeps a per-measurement tally of samples dropped on ring overrun (cleared on Start/Stop/Reset) and sends it as `droppedMs` in the `meter-update` payload. It rides beside `Metrics` (flattened, in `audio.rs`), not inside it, so `metermaid-dsp` stays free of capture concerns. The UI shows an amber "⚠ Audio dropped" flag by the elapsed timer; clicking it opens an amber banner with the amount lost and what to do. Stop retains the warning with the take. Reset or a fresh Start clears it. Debug builds can fake a dropout with `METERMAID_SIMULATE_OVERRUN=1`.
- [ ] Selectable **loudness standard presets** (streaming −14, broadcast −23 EBU R128, etc.).
- [ ] **Stereo balance readout** — show which side of a stereo pair is quieter and how much to raise it (such as "R +1.2 dB"). A July 2026 prototype is on the [`stereo-balance-readout`](https://github.com/reverentgeek/metermaid/tree/stereo-balance-readout) branch. It compares short-term loudness on the left and right, hides the value when either side is silent, and smooths it so it doesn't flicker. It predates the `metermaid-dsp` crate and the design system, so rework it instead of merging it.
- [ ] **A/B compare** two captures for matching patch levels.
- [ ] Spectrum options: linear/log toggle, adjustable averaging/smoothing, peak vs RMS.
- [ ] **Run the ffmpeg cross-check in CI** — the `ebur128_matches_ffmpeg` golden test already exists (`#[ignore]`d in `audio.rs`); the remaining work is a ~10-line CI change: install ffmpeg on the macOS/Linux app-matrix legs and run `cargo test ebur128_matches_ffmpeg -- --ignored`.
- [x] **Spectrum hover readout** — shipped: crosshair + frequency/dB at the cursor (plus max-hold and reference values when present), working both while capturing and idle.
- [x] **Keyboard shortcut for Reset** (Space) — the leveling loop hits Reset constantly between patches, so a shortcut tightens the core workflow. Gated on capture being active and focus not in an input/select/button.

## Tooling

- [ ] **Generated TS bindings (tauri-specta)** — the Rust `Metrics`/`DeviceInfo`/`DeviceConfig`/`StreamInfo` structs and the hand-written TS interfaces in `main.ts` are kept in sync by convention only. [tauri-specta](https://github.com/specta-rs/tauri-specta) (or plain `ts-rs`) would generate the TS types and command bindings from the Rust definitions, eliminating that class of drift bugs for a one-time setup cost.
- [ ] **Split `main.ts` into plain ES modules** — it's at ~1,000 lines and the queued canvas features will grow it. Extracting `updater.ts`, `devices.ts`, `spectrum.ts` costs nothing at runtime and keeps the no-framework decision intact.
- [ ] **Small cleanups** — batch `persist()` into a single `store.set` of one settings object instead of six sequential awaited writes; extend the Space-shortcut focus guard to `TEXTAREA`/contenteditable if such elements ever appear.
- [x] **Frontend UI framework** — investigated; not worth it. Hot path is canvas (a framework doesn't help raw 2D drawing), the DOM-sync surface is small and stable, and a runtime dep fights the lean-bundle / low-idle-CPU goals. Revisit *only* if interactive stateful UI grows substantially — and then reach for signals (Preact/Solid), not React/Vue. Skip Tailwind: hand-written CSS is fine for a finished single-window design.
- [x] **Project cSpell dictionary** — committed `cspell.json` at the repo root with the shared domain word list (`nyquist`, `ebur`, `LUFS`, `clippy`, `serde`, `SPSC`, `rustfft`, `hotplug`, `cpal`, `ringbuf`, `minisign`, …), so the editor stops flagging domain terms on every Markdown/source edit. (Editor-agnostic; the per-machine `.vscode/settings.json` is gitignored.)
