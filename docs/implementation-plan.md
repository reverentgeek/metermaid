# MeterMaid fixes and UI improvements

This plan is complete apart from the native hardware checks, which are tracked in [TODO.md](../TODO.md). It shipped in 0.9.0. Some labels have changed since.

It covers the desktop review of v0.8.0 (`c0757e8`). The first priority is making sure the meter describes the right audio from the right take. The second is making the leveling decision clear, including when the target would push a peak past the ceiling.

[Always on Top](feature-proposals.md#always-on-top) shipped in the same release. The other feature proposals remain separate.

## Implementation status

The automated checks cover the shared analyzer, the engine reset boundary and the built frontend with simulated Tauri events. The native matrix below remains open. The desktop screenshot uses simulated readings. The proposed numeric bounds are implemented and still need feedback from real sessions.

## Delivery order

| Work | Outcome | Depends on |
| --- | --- | --- |
| A1 | Reproduce frontend failures in CI | None |
| A2 | Calibrate spectrum and validate DSP inputs | None |
| A3 | Keep device, channels, rate and guide in sync | A1 |
| A4 | Isolate capture sessions and reset boundaries | A1 |
| A5 | Preserve an accurate result after Stop | A4 |
| A6 | Prevent accidental resets and fix modal focus | A1 |
| B1 | Make gain and peak risk actionable | A5 |
| B2 | Keep controls usable at minimum window size | A3, A6, B1 |
| B3 | Finish accessibility, performance and release checks | A2 through B2 |

Land each row as a reviewable change with its tests. Keep the framework-free frontend and the existing visual language. Extract code as its behavior comes under test. Keep the audio callback free of allocation, locking and logging.

## Milestone A. Measurement correctness

### A1. Add desktop frontend regression tests

- [x] Add a root Playwright configuration, a `pnpm test:ui` script and tests under `tests/desktop/`. Serve the built frontend on a dedicated loopback port. Keep the [website suite](../site/tests/site.spec.js) independent.
- [x] Provide a test-only Tauri adapter for commands, event delivery, saved settings, menus and updater responses. Allow tests to resolve requests out of order, inject faults and deliver metrics with explicit session and generation IDs. Avoid timing tests based on arbitrary sleeps.
- [x] Start with launch, restore, Start, Reset, Stop and Compact smoke tests. Add each failure case below alongside its fix. Assert command arguments, displayed values and element dimensions. Use screenshots for visual review.
- [x] Run Chromium once on the Linux app job in [CI](../.github/workflows/ci.yml) after the build. Keep site-only and docs-only jobs unchanged. Document local browser installation and test commands in [CONTRIBUTING.md](../CONTRIBUTING.md).

**Done when** a clean run needs no microphone, installed audio driver, real settings file or updater connection. Native checks remain part of release testing.

### A2. Calibrate the spectrum and protect the shared analyzer

In [analyzer.rs](../src-tauri/crates/metermaid-dsp/src/analyzer.rs), the review measured −6.023 dB for a full-scale sine centered on FFT bin 80 at 48 kHz. True peak was approximately 0 dBTP.

- [x] Compute the one-sided amplitude scale once from the actual Hann coefficients using `2.0 / sum(window)`. Apply it to the positive-frequency bins used by the live spectrum. Leave loudness, true peak and the independently calibrated LTAS unchanged.
- [x] Check the pink and brown guides, hover values, max hold, frozen references and ceiling coloring against the corrected spectrum. Label spectral amplitude in dBFS. A mono downmix or a tone between bins can read below the channel peak, so use channel true peaks for clip decisions.
- [x] Validate channel count, nonzero device stride, unique indices and bounds before changing analyzer state. Match the mono/stereo contract in [capture](../src-tauri/crates/metermaid-capture/src/lib.rs). An index equal to the stride currently reads the next frame. Document the shared crate behavior change for downstream users.

**Tests** should place full- and half-amplitude bin-centered tones within 0.1 dB of 0 and −6.02 dBFS at 44.1 and 48 kHz. Cover silence, valid multichannel selections and invalid configurations that leave a working analyzer intact. Retain the FFmpeg comparison for loudness.

### A3. Keep device selection and settings consistent

Move device discovery and configuration out of [main.ts](../src/main.ts) into `src/devices.ts`. Put settings validation, migration and writes in `src/settings.ts`.

- [x] Give each configuration request a sequence number and device ID. Clear obsolete choices immediately. Only the current request may populate controls, report errors, persist settings or enable Start. Apply the same readiness check to S and auto-start.
- [x] Disable Start during discovery, with no usable inputs, and after configuration failure. Show a loading or recovery message. Never auto-start a fallback microphone after the saved device disappears.
- [x] Serialize idle polls. Recheck capture state after each await. Commit the default-host signature only after the full refresh succeeds, so transient failures retry. Preserve the cheap poll that avoids repeatedly loading ASIO drivers.
- [x] Refresh the guide and idle plot after a rate or device change. Invalidate older guide requests even on cache hits or when switching the guide off. Use the confirmed stream rate during capture. Keep the frequency axis and guide on the same rate.
- [x] Parse numeric settings once for restore, edits and persistence. Proposed bounds are −70 to 0 LUFS for target and −60 to +3 dBTP for ceiling, based on the current meter floors and top. Confirm these choices against existing use cases before shipping. Allow temporary blank input while editing, explain invalid values on commit and retain the last valid value. Preserve the user's unlocked target across EBU mode.
- [x] Save a consistent snapshot after validation. Coalesce overlapping writes so a slow save cannot restore an older selection. Preserve existing setting keys and migrations.

**Tests** should delay a mono response until after a four-channel device is selected, fail a full refresh once, unplug the saved device, switch guide rates rapidly and restore invalid settings. Verify the next Start receives the displayed device, channels and rate.

### A4. Isolate capture sessions and Reset

Coordinate [Tauri commands](../src-tauri/src/lib.rs), the [engine](../src-tauri/src/audio.rs) and a frontend controller in `src/capture.ts`.

- [x] Model idle, starting, running and stopping explicitly. Freeze configuration before invoking Start. Show progress and ignore duplicate actions. Derive status from the confirmed selection.
- [x] Assign a session ID before invoking Start. Carry it through the engine, metric events, fatal errors and Stop. A fatal error during startup must cancel that attempt, release its stream and remain visible even if a success reply arrives later. Ignore late errors and Stop requests from superseded sessions.
- [x] Fail closed on Stop errors. Keep the failure visible and offer recovery until shutdown is confirmed. Prevent late frames from changing readouts, peak holds, clip state or drop warnings.
- [x] On the engine thread, use the existing `Capture::discard_pending()` and `take_dropped_samples()` at Reset. Clear the accumulated drop count, reset the analyzer and acknowledge the resulting generation. Define the boundary at engine processing time. Keep persistent max hold and frozen references until explicitly cleared.
- [x] While Reset is pending, suppress stale display updates. Accept only the acknowledged session and generation for all measurement consumers. Clear transient markers and restart elapsed time on success. Report command failures without presenting the old take as a new one.

**Tests** should inject a fault before Start resolves, deliver old frames after Stop and restart, and deliver an old fatal error during a new take. Use a synthetic queue with a loud pre-reset impulse, a pending overrun and quiet post-reset audio. Verify no stale peak, dropped-audio warning or loudness survives. Repeat with a multichannel input.

### A5. Freeze the last completed take

- [x] On confirmed Stop, retain the last accepted metrics, displayed markers, bars, elapsed time and source identity. Show **Stopped · Last measurement**. Keep an unexpected disconnect clearly identified and mark any retained take incomplete.
- [x] Separate calculations from incoming-frame processing in `src/metering.ts`. Recalculate gain, headroom and target lines when editing settings without advancing ballistics, changing elapsed time or replaying clip events.
- [x] Keep frozen plots tied to their recorded channels and rate if the next input changes. Clear the snapshot on the next successful Start. Show placeholders when there is no measurement. Preserve the idle rendering rule of one repaint per change.

**Tests** should stop at −28 LUFS with a −14 dBTP maximum, a −1 dBTP limit and a −23 LUFS target, then change the target to −20 LUFS. Gain must change from +5 to +8 dB while bars and measurement values stay fixed. A failed restart must leave the last result available.

### A6. Protect keyboard and dialog interactions

- [x] Use a native modal dialog or equivalent focus management for About. Move focus inside on opening, contain Tab and Shift+Tab, support Escape and restore prior focus on close.
- [x] Centralize shortcuts. Suppress them under a modal, during composition and on modified or repeated keystrokes. Respect editable fields, normal Space activation on focused controls and the existing S shortcut after choosing an input.
- [x] Verify pointer interactions with steppers leave Space available for the next reset.

**Tests** should open About while measuring and press Space, S, M and C. No measurement or view state may change. Holding Space after closing should issue one Reset per press.

## Milestone B. Leveling and layout

### B1. Make Suggested Gain easier to act on

Give the gain value more space and stronger type in the center of the target row in [index.html](../index.html) and [styles.css](../src/styles.css). Keep the existing visibility preference. Use the held maximum across channels for peak predictions.

| Quantity | Calculation |
| --- | --- |
| Requested gain | Target LUFS − integrated LUFS |
| Peak headroom | Ceiling dBTP − maximum true peak dBTP |
| Predicted peak | Maximum true peak dBTP + requested gain |
| Excess over ceiling | Predicted peak − ceiling |

- [x] Show one actionable level change. Round the available boost down or the required cut up to tenths of a dB. Recommend no change within ±1 LU when measured peaks are within limits. Keep the predicted peak at or below 0 dBTP even if the configured limit is higher.
- [x] Explain any remaining gap. When a +17.1 dB change would exceed the available +12.2 dB, recommend +12.2 dB and explain that the patch will remain 4.9 dB below target. Withhold recommendations for missing peaks or incomplete audio.
- [x] Use musician-friendly labels and discoverable tooltips for measurements, target, peak limit, gain and spectrum. Support hover, clicks, keyboard focus and Escape.
- [x] Distinguish the measured peak warning from the prediction. Report the amount over the configured ceiling and separately flag peaks above 0 dBTP. Use an explicit at-ceiling state for equality. Preserve the historical warning until Reset or a new take and label it clearly if the ceiling changes.
- [x] Show a dash when integrated loudness is unavailable. With missing peak data, withhold the safety assessment. Cache text nodes and update only changed values instead of rebuilding HTML on every event.

**Tests** should cover both gain directions, equality, tolerance boundaries, missing signal, an existing overage, a predicted overage, stopped edits and EBU target locking. Check the most verbose warning at minimum width.

### B2. Make Settings usable at every supported size

The review reproduced zero-height canvases at 320 × 560 with Settings open. With Spectrum enabled, the footer also overlapped controls.

- [x] Keep the inline layout where it fits. When the remaining plot area is too short, open Settings in a scrollable overlay with an obvious close action. Reuse A6 keyboard behavior. Resize safely while open and restore focus on dismissal.
- [x] Group channels and sample rate under **Input**, meter scale and visibility controls under **Display**, and auto-start and update checks under **Application**.
- [x] Reserve usable plot heights, stack spectrum controls when needed and hide the shortcut footer before it competes with the plots. Allow scrolling as a fallback. Keep Start, Stop, Reset and Expand reachable.
- [x] Check 320 × 560, 960 × 720 and widths around the existing 720 and 900 px breakpoints. Exercise Compact, long device names, both plots, each plot alone, numeric-only mode and visible hint, error, update and dropout banners.

**Done when** every enabled plot has positive usable dimensions, axis labels remain legible and no control is overlapped or unreachable. Capture must continue uninterrupted through view changes.

### B3. Finish accessibility, performance and release checks

- [x] Give selectors and canvases explicit accessible names. Expose equivalent numeric readings in text. Add visible focus styles and announce meaningful state changes without reading every frame. Check label contrast against the actual backgrounds and use text or symbols with color.
- [x] Keep [main.ts](../src/main.ts) responsible for startup and wiring. Move canvas drawing into `src/rendering.ts` and updater logic into `src/updates.ts` in small behavior-preserving changes. Keep one animation scheduler and one set of listeners.
- [x] Profile active capture and verify idle, stopped and hidden plots do no continuous drawing. Check that changing a setting still repaints once while idle.
- [x] Run the automated checks below. Update [README](../README.md), [TODO](../TODO.md), [changelog](../CHANGELOG.md) and screenshots to reflect shipped behavior. Call out the spectrum calibration change for people comparing earlier readings.

```sh
pnpm build
pnpm lint
pnpm test:ui
cd src-tauri
cargo fmt --check
cargo clippy -- -D warnings
cargo test
cargo test ebur128_matches_ffmpeg -- --ignored --nocapture
```

The UI command is added in A1. The last check requires FFmpeg.

- [ ] Verify the native matrix with actual audio interfaces and desktop webviews, tracked in [TODO.md](../TODO.md).

| Native environment | Verify before release |
| --- | --- |
| macOS | Permission denial and recovery, menu dialogs, keyboard focus, Retina scaling and monitor changes |
| Windows x64 | WASAPI and ASIO, slow driver startup, channel mapping, unplug and retry, display scaling |
| Windows ARM64 and Linux | Default-host capture, hotplug, shortcuts, minimum-size layout and settings restore |

Record OS, device, sample rate and any untested hardware paths in the release checklist. Browser simulations cannot establish native driver behavior.
