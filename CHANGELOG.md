# Changelog

All notable changes to MeterMaid are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.10.1] - 2027-01-01

### Changed

- Help for a reading opens only from its question mark, by hover, click or keyboard focus. Hovering over the reading itself no longer opens it.

### Security

- Updated `zbus` to 5.19.3 for RUSTSEC-2026-0752, a D-Bus deadlock that affects Linux, along with other npm and Rust dependencies.

## [0.10.0] - 2026-12-26

### Added

- A shared design system. `design/tokens.css` holds the colors, gaps, corners and text sizes that the app, the canvas drawing and the website use, and `docs/design-system.md` explains them. Tests fail on values outside the scales, wrong control heights and low contrast.
- The advice says to connect an audio input when there is none, and the error banner links to the issue page.

### Changed

- Toolbar buttons, menus and number fields have one height and a visible outline, and nothing in the window is smaller than 11px.
- The Target and Peak limit steppers are − and + buttons side by side.
- **Set reference** and **Clear reference** are one button. The reference curve is light and dashed, and **Clear** for max hold appears only while max hold is on.
- The pin turns light, not green, when the window is pinned. Reset is the only filled amber control.
- Shorter labels and messages, without all caps. **Auto-start** is now **Start measuring on launch**, and the sample rate moved from the toolbar to a tooltip.
- After Stop, the advice says to press Start, not Reset, and the status reads **Last take**.
- The website is shorter, and its links, buttons and downloads are easier to see.

### Removed

- The one-time Reset hint and the LIMIT flag. The advice and the peak message already say the same.

## [0.9.0] - 2026-12-18

### Added

- **Always on Top** keeps MeterMaid visible over other windows. Use the toolbar pin in regular or compact view. Each window starts unpinned.

### Fixed

- The macOS icon now leaves room for the selection highlight in the Cmd+Tab switcher.
- Corrected a roughly 6 dB underestimate in spectrum amplitudes and noise guides. LUFS and true peak calibration are unchanged. The shared DSP analyzer now rejects invalid channel selections without disrupting an existing measurement.
- Kept device settings in sync across slow input changes and hotplug retries. A missing saved input cannot trigger automatic capture on the fallback device.
- Isolated capture errors and measurements by session. Reset discards queued audio and pending overruns, and late updates no longer replace stopped readings.
- Protected measurements from held shortcuts and keyboard input in dialogs. Small windows use a scrollable Settings dialog and reserve room for both plots.

### Changed

- Suggested gain now gives one level adjustment based on the loudest peak and explains any remaining gap. New meter labels and hover or keyboard help explain what to watch during a performance or playback.
- Stop freezes the last measurement. Editing the target or ceiling updates the gain advice, including peak headroom warnings. Interrupted takes are marked incomplete.
- Added a desktop Playwright suite with simulated devices and events, separate from website tests.

## [0.8.0] - 2026-12-01

### Added

- **Dropped-audio warning.** If the engine falls behind and the realtime callback drops samples on ring overrun, an amber "⚠ Audio dropped" flag appears beside the "Measured for" timer. Clicking it opens a banner with how much audio was missed and what it affects (integrated loudness and the true-peak max). Reset, Start, and Stop clear it. Previously overruns were only written to stderr. The engine keeps a per-measurement tally and sends it as `droppedMs` in the `meter-update` payload, beside `Metrics` rather than inside it, so `metermaid-dsp` stays free of capture concerns. Debug builds can fake dropouts with `METERMAID_SIMULATE_OVERRUN=1`.

### Internal

- Moved device discovery, CPAL stream setup, PCM conversion, and the capture ring into a shared `metermaid-capture` crate (with the ASIO path behind its `asio` feature), versioned separately from the app like `metermaid-dsp`.
- Refreshed the Rust dependency tree: tauri 2.12.5 → 2.13.0, tauri-build 2.7.4 → 2.8.0, wry 0.57.1 → 0.58.2, tao 0.37.2 → 0.38.0, and on Linux gtk 0.18 → 0.19 and webkit2gtk 2.0 → 3.0, plus patch bumps to the opener, store, and window-state plugins. `cargo audit` reports no vulnerabilities; a new `chrono` "unmaintained" notice (RUSTSEC-2026-0543) joins the existing `zvariant` / `zbus_names` warnings, all transitive via Tauri.
- Refreshed the frontend dependencies: @tauri-apps/api and @tauri-apps/cli 2.13.0, plugin-opener 2.7.3, plugin-store 2.5.1, Vite 8.4.0, Biome 2.6.9 (with `biome.json` pointed at its schema), and markdownlint-cli2 0.24.2. Bumped the pinned pnpm to 12.25.1.
- Set the Cargo `homepage` to <https://getmetermaid.com> so it no longer duplicates `repository`, which newer Cargo warns about.
- Moved the website from Eleventy to SiteSquatch, now at 0.17.0.

## [0.7.1] - 2026-10-30

### Internal

- Refreshed the Rust dependency tree (`cargo update`) and raised ringbuf 0.5 → 0.6. This clears RUSTSEC-2026-0382 (`rustls-webpki` 0.103.15 → 0.103.16, certificate verification could accept distrusted intermediates) and RUSTSEC-2026-0383 (`webpki-root-certs` 1.0.9 → 1.0.11, bundled roots trusted distrusted emSign intermediates), both on the self-updater's download path. ringbuf 0.6 needed no code changes in `audio.rs`. Also moves tauri 2.12.4 → 2.12.5, tauri-build 2.7.3 → 2.7.4, tauri-plugin-updater 2.14.0 → 2.14.1, wry 0.57.0 → 0.57.1, tao 0.37.1 → 0.37.2, tokio 1.53.3 → 1.54.1, ebur128 0.1.10 → 0.1.11, plist 1.10.1 → 1.10.3, and zip 4.6.1 → 9.1.3. `cargo audit` is clean.
- Removed the `quick-xml` and `zip` ignores from `src-tauri/.cargo/audit.toml`: both crates are now past the fixed versions. The new `zvariant`, `zvariant_derive`, and `zbus_names` "unmaintained" notices (RUSTSEC-2026-0370 to 0372) remain as warnings.
- Refreshed the frontend dependencies to match: @tauri-apps/cli 2.12.3 → 2.12.4, @tauri-apps/plugin-updater 2.14.0 → 2.14.1, Vite 8.3.4 → 8.3.5, Biome 2.5.15 → 2.6.4, and markdownlint-cli2 0.23.3 → 0.24.0.
- Refreshed the website dependencies: Eleventy 3.1.6 → 3.1.7, Playwright 1.63.0 → 1.64.1, eleventy-plugin-edgejs 1.1.28 → 1.1.29, and markdown-it 15.0.2 → 15.0.3, plus a lockfile refresh.
- Bumped the pinned pnpm release to 12.16.1 for the app and the site (`packageManager` + lockfiles).
- Moved the analysis code into a shared `metermaid-dsp` crate so sibling tools can reuse it. It is versioned separately from the app.

## [0.7.0] - 2026-10-07

### Added

- **Vertical loudness bar meters.** True Peak, Momentary, Short-term, and Integrated each get a bar under their numeric readout, in that order (fastest to slowest). The leveling target and clip ceiling are drawn as labelled lines across the bars. The meters resize with the window and are the default view.
- **Stereo true peak.** The engine now reports live and held true peak per metered channel (`Metrics.true_peak_ch_db` / `true_peak_ch_max_db`), so a stereo pair draws separate L and R bars. Covered by a new golden-signal test.
- **Loudness scale setting.** Besides the full-range scale shared with true peak, there are the EBU Tech 3341 ranges: **EBU +9** (−18 to +9 LU) and **EBU +18** (−36 to +18 LU), which fix the leveling target at −23 LUFS, lock its control, and show an "EBU R 128" tag beside the target and under the bars; and **+9 LU** / **+18 LU**, the same ranges around the user's own target. On the LU scales the bars are green below −1 LU, yellow within ±1 LU, and red above +1 LU, with an LU axis on the right.
- **Markers on the bars.** True Peak and Momentary get a marker that holds the recent peak for 1.5 s and then falls back; Short-term gets a slow follower. The True Peak, Momentary, and Short-term numbers show their marker so they are readable.
- **Compact view** (**C**). Strips the window down to the transport, the input picker, and the plots. The minimum window width drops from 720 to 320.
- **Settings panel.** Channels, sample rate, loudness scale, auto-start, the update check, and the display toggles live here: bar meters, true-peak readout, Momentary / Short-term readouts, suggested gain, and spectrum analyzer. All persist in `settings.json`.
- **"Measured for" timer** beside Reset, and a keyboard-shortcut hints bar along the bottom of the window.

### Changed

- **The spectrum analyzer is now optional and off by default.** Its tools (guide, max hold, reference) moved into the spectrum panel and show and hide with it.
- **The default leveling target is now −23 LUFS** (was −20), the EBU R 128 level. Only affects fresh installs; a previously saved target is still restored.
- The leveling helper is relabelled "Leveling target", "Suggested gain", and "Clip ceiling", and Reset is "Reset measurement".
- The true-peak scale is labelled every 5 dB, with +3 at the top, when the window is tall enough.

### Internal

- Added a `beta-release` skill for cutting prerelease test builds that existing installs and the website ignore.

## [0.6.1] - 2026-10-05

### Internal

- Refreshed the Rust dependency tree (`cargo update`) and raised ringbuf 0.4 → 0.5. This clears RUSTSEC-2026-0293 (`ringbuf` < 0.5.2, a double free / use-after-free in `Consumer::skip` and `Consumer::clear` when an element's `Drop` panics; not reachable here, since the capture ring holds `f32` and is only driven through `push_slice`/`pop_slice`) and RUSTSEC-2026-0285 (`rustls` 0.23.44 → 0.23.45, TLS 1.3 handshake messages accepted across encryption-level boundaries, on the self-updater's download path). ringbuf 0.5 needed no code changes in `audio.rs`. Also moves tauri 2.11.5 → 2.12.1, tauri-build 2.6.3 → 2.7.1, tauri-plugin-updater 2.11.0 → 2.13.1, tauri-plugin-opener 2.5.5 → 2.7.0, tauri-plugin-store 2.4.4 → 2.5.0, tauri-plugin-process 2.3.1 → 2.4.0, tauri-plugin-window-state 2.4.1 → 2.5.0, and objc2 0.6.4 → 0.6.5. `cargo audit` is clean.
- Refreshed the frontend dependencies to match: @tauri-apps/api and @tauri-apps/cli → 2.12.1, @tauri-apps/plugin-updater 2.11.0 → 2.13.1, @tauri-apps/plugin-opener 2.5.5 → 2.7.0, @tauri-apps/plugin-store → 2.5.0, @tauri-apps/plugin-process 2.3.1 → 2.4.0, Vite 8.3.0 → 8.3.2, Biome 2.5.13 → 2.5.15, and markdownlint-cli2 0.23.2 → 0.23.3. This clears three of the four advisories in markdownlint-cli2's dev-only transitive tree (`smol-toml`, `markdown-it`, `js-yaml`); the remaining `braces` advisory has no patched release yet.
- Refreshed the website dependencies: markdown-it 14.3.1 → 15.0.2 and eleventy-plugin-edgejs 1.1.25 → 1.1.28, plus a lockfile refresh that clears the `brace-expansion` advisories in Eleventy's build-time tree. The built site is byte-identical before and after.
- Bumped the pinned pnpm release from 11.26.0 to 12.9.1 for the app (`packageManager` + lockfile).

## [0.6.0] - 2026-09-12

### Added

- **Keyboard shortcuts for the leveling loop.** **S** starts and stops capture and **M** toggles spectrum Max hold, joining the existing **Space** for Reset. Both are documented in the README, on the website, and in the Start/Stop/Max hold tooltips. They fire only with no modifier held, ignore auto-repeat, and stand down while the About dialog is open or focus is in a text field (Target, Clip ceiling) — but not merely because a dropdown or button holds focus, so they stay live through the usual flow of picking a device and pressing S. The trade is single-letter typeahead on a focused-but-closed dropdown; arrow keys and typeahead inside an open dropdown are untouched, since the OS-level popup never forwards keys to the page.

### Fixed

- **Start/Stop could latch off permanently.** `stop()` cleared its in-flight guard outside a `try`/`finally`, so a throw during UI teardown left `capturePending` stuck true and silently killed every later Start and Stop for the rest of the session. It is now symmetric with `start()`.

### Internal

- Frontend toolchain: Vite 8.2.2 → 8.3.0 and Biome 2.5.12 → 2.5.13 (with `biome.json`'s `$schema` migrated to match).
- Ignored pnpm's local `.pnpm-store/` content-addressable cache.
- Restored the website's alternating section backgrounds after the new Keyboard shortcuts section shifted their parity.

## [0.5.3] - 2026-09-10

### Internal

- Refreshed the Rust dependency tree to the latest compatible versions (`cargo update`). This clears RUSTSEC-2026-0221 (`event-listener` 5.4.1 → 5.4.2, an unsoundness allowing `!Send` tags to cross thread boundaries via `StackSlot`), and moves cpal 0.18.1 → 0.18.2, tauri-plugin-updater 2.10.1 → 2.11.0, tauri-plugin-opener 2.5.4 → 2.5.5, serde 1.0.229, and serde_json 1.0.151. `cargo audit` is clean.
- **Dropped the `windows-core = "0.61"` pin.** cpal 0.18.2 declares `windows` and `windows-core` as a matched 0.62 pair instead of the loose `>=0.61, <=0.62` range that let them drift apart — which is the resolution bug the pin was added for in 0.5.1. cpal's WASAPI backend now resolves both crates consistently on its own, so the pin no longer constrained anything; it only parked an unused `windows-core` 0.61 in the dependency graph. The tao/webview2-com side of the tree keeps its own matched `windows` 0.61.3 / `windows-core` 0.61.2 pair, unchanged. The base cpal requirement is raised from `0.18` to `0.18.2` to keep the fix from being resolved away.
- Refreshed the frontend lockfile, which clears GHSA-2v37-7h3g-55p8 (`nanoid` < 3.3.18, reached through Vite's PostCSS). Vite 8.2.0 → 8.2.2, Biome 2.5.7 → 2.5.12, @tauri-apps/plugin-updater 2.10.1 → 2.11.0, @tauri-apps/plugin-opener 2.5.4 → 2.5.5, and `biome.json`'s `$schema` migrated to match the installed Biome.
- Refreshed the website lockfile, clearing 12 advisories in Eleventy's build-time transitive tree (`js-yaml`, `brace-expansion`, `linkify-it`, `liquidjs` — all denial-of-service issues in parsing, none reachable at runtime since the site is statically generated). Playwright 1.61.1 → 1.63.0, Tailwind 4.3.1 → 4.3.3, eleventy-plugin-edgejs 1.1.14 → 1.1.25, markdown-it 14.2.0 → 14.3.1.
- Bumped the pinned pnpm release from 11.20.0 to 11.26.0 (`packageManager` + lockfile).

## [0.5.2] - 2026-07-20

### Added

- **"Buy me a coffee" link.** The About dialog now carries an optional tip link (Ko-fi) next to Submit feedback, opened in the system browser through the existing `.about-link` opener handler. The website gains a matching Support section on the home page and a footer link on every page, and the repo gets a `.github/FUNDING.yml` Sponsor button. MeterMaid stays free, MIT-licensed, and fully featured; nothing is gated.

### Internal

- Bumped the pinned pnpm release from 11.15.0 to 11.15.1 (`packageManager` + lockfile).

## [0.5.1] - 2026-07-19

### Internal

- Refreshed the Rust dependency tree to the latest compatible versions (`cargo update`), including the Tauri stack (tauri 2.11.5, tauri-runtime-wry 2.11.4, tauri-plugin\* 2.6.3, tauri-plugin-store 2.4.4). The `windows`/`windows-core` crates are deliberately held at the 0.61 line: `cargo update` tried to move cpal's WASAPI backend onto the untested `windows` 0.62, so those two are pinned back to 0.61.3/0.61.2 (the pair cpal 0.18's `implement` macro is written against). No user-facing changes.
- Updated the frontend build toolchain: TypeScript 6 → 7, Vite 8.1.2 → 8.1.5, Biome 2.5.2 → 2.5.4, markdownlint-cli2 0.23.0 → 0.23.1, and pnpm 11.9.0 → 11.15.0. Type-check, Vite build, and lint all pass on the new versions.

## [0.5.0] - 2026-07-03

### Added

- **Persistent spectrum max peak-hold.** A new **Max hold** toggle draws each band's maximum as a solid white line that never decays, with its own Clear button. It survives Stop/Start and is deliberately untouched by Reset/Space (which keep resetting integrated loudness and the decaying peak-hold); the toggle state persists across launches. ([#9](https://github.com/reverentgeek/metermaid/issues/9))
- **Freeze-as-reference.** **Freeze ref** snapshots the held maximum (or the live spectrum) as an amber background curve to EQ against — e.g. capture pink/brown noise, freeze it, then shape a guitar tone against the curve. Session-only; **Clear ref** removes it. ([#9](https://github.com/reverentgeek/metermaid/issues/9))
- **Clip ceiling drawn on the spectrum.** A dashed line marks the Ceiling value over the bars (both are dBFS-family quantities), and any band crossing it renders hot red. The line tracks Ceiling edits live, including while stopped.
- **Spectrum hover readout.** Pointing at the spectrum shows a crosshair with the frequency and level under the cursor, plus the max-hold and reference values when present — while capturing or idle.
- **Calibrated noise guide curves.** A Guide dropdown draws what pink or brown noise at your Target loudness would look like on this meter — generated in Rust and measured through the same 96-band analyzer as live audio (not an idealized −3/−6 dB per octave line, which the peak-bin display would not match), anchored via the same signal's integrated LUFS and tracking the Target input live. The selection persists across launches. ([#9](https://github.com/reverentgeek/metermaid/issues/9))

## [0.4.5] - 2026-07-02

### Fixed

- **Linux: a momentary buffer over/underrun no longer stops the meter.** ALSA reports a capture xrun through cpal's error callback, but cpal recovers the stream on its own (re-prepare + restart) — the stream is alive again milliseconds later. MeterMaid treated every stream error as fatal, so a single xrun (routine on machines without realtime scheduling, e.g. cloud VMs) tore down capture with "A buffer underrun or overrun occurred." Stream errors are now classified by `cpal::ErrorKind`: recoverable advisories (`Xrun`, `DeviceChanged`, `RealtimeDenied`) are logged and metering continues; only errors that actually end the stream (device disconnected, stream invalidated, unclassified backend faults) still stop capture and surface in the UI.
- **Linux/Windows: the last-clicked button could hijack the Space shortcut.** Those webviews leave focus on a clicked button (macOS WebKit doesn't), and the Space-to-Reset shortcut defers to focused controls — so after nudging the LUFS target with the stepper buttons, Space kept stepping the target instead of resetting the measurement. Mouse clicks on buttons no longer move focus (the `mousedown` default action is prevented and the previously focused control is blurred, as the click would have); keyboard behavior — Tab focus, Space/Enter activation — is unchanged.

### Internal

- Added RUSTSEC-2026-0194/0195 (quick-xml < 0.41 DoS on untrusted XML) to the curated `cargo audit` ignore list: quick-xml is only reachable through Tauri's `plist` handling of the app's own trusted plists, and `plist` 1.9.0 (latest) still pins quick-xml 0.39, so no dependency bump can pick up the fix yet. Re-check when plist releases.

## [0.4.4] - 2026-07-01

### Fixed

- **Linux: "uses an audio format MeterMaid can't read (I32)" on class-compliant USB interfaces.** ALSA typically reports S32_LE (signed 32-bit) as the default input format for class-compliant USB audio devices — e.g. the Line 6 Helix Stadium — but the capture path only handled F32, I16, U16, and I24, so Start failed before a stream was built. Sample conversion is now a single generic, realtime-safe path covering every PCM format cpal can deliver (I8/I16/I24/I32/I64, U8/U16/U24/U32/U64, F64), with a unit test pinning the full-scale-to-±1.0 conversion semantics. Only the DSD bitstream formats remain unsupported. ([#33](https://github.com/reverentgeek/metermaid/issues/33))
- **Linux: the same device no longer appears many times in the picker.** ALSA exposes one physical card as several PCM aliases (`sysdefault`, `front`, `plughw`, …) that share a description, so cpal listed the same name repeatedly. Device identity is the (host-qualified) id and `find_device` resolves an id to its first name match, so the duplicate rows were indistinguishable and all selected the same device anyway; the list now collapses entries that share an id, keeping the first. ([#33](https://github.com/reverentgeek/metermaid/issues/33))

## [0.4.3] - 2026-07-01

### Fixed

- **Channel misalignment when metering multichannel devices.** The engine drained the capture ring in fixed 8192-sample chunks, but the analyzer drops a trailing partial frame — so on devices whose channel count doesn't divide 8192 (6-, 10-, 12-, or 18-channel interfaces, on any platform) every full chunk rotated the channel alignment of everything drained after it, and the meter silently blended the wrong channels. The drain buffer is now sized per stream to a whole number of interleaved frames, covered by a 6-channel golden-signal regression test. Mono, stereo, 4-, and 8-channel devices were unaffected.
- **Channel misalignment after a capture-ring overrun.** The realtime callback's `push_slice` could push a partial frame when the ring was nearly full, permanently rotating channel alignment even after the overrun cleared. The callback now clamps each push to the ring's free space rounded down to a whole frame (still lock- and allocation-free) and tallies the remainder as dropped.
- **Stale spectrum peak-hold across capture sessions.** Starting a new capture no longer shows the previous session's decaying peak-hold line over the fresh spectrum.
- **Clip light could re-latch immediately after Reset.** A `meter-update` already in flight when Reset was pressed could still carry the old held true-peak max and instantly re-latch the clip indicator. `Metrics` now carries a measurement `generation` (bumped by the engine on every stream configure and Reset) and the UI ignores clip latching for frames from before the reset it requested.

### Changed

- **Device listing and capture start/stop no longer run on the webview's main thread.** These Tauri commands block — enumerating devices can load ASIO drivers (seconds) and start/stop waits on the audio engine's reply — which could visibly freeze the UI. They are now declared `#[tauri::command(async)]` and run on a background thread pool.

## [0.4.2] - 2026-06-28

### Fixed

- **macOS: input devices not detected and no microphone prompt.** MeterMaid now explicitly requests microphone access via AVFoundation (`AVCaptureDevice`) at launch. cpal's CoreAudio HAL never triggers the OS permission prompt on its own, and on older macOS (e.g. Catalina) the HAL returns an empty input-device list until access is granted — leaving the picker stuck with no devices and no way to grant permission. Requesting access up front raises the prompt; once granted, the device picker repopulates. ([#31](https://github.com/reverentgeek/metermaid/issues/31))
- **Older macOS (Catalina): blank/non-functional UI.** Set the Vite build target to `safari13` so the frontend bundle is transpiled for the older system WebKit shipped on macOS 10.15. Previously the bundle used syntax too new for that WebKit to parse, so the JavaScript silently never executed — the window rendered but every control (device/channel/rate pickers, buttons) was dead. ([#31](https://github.com/reverentgeek/metermaid/issues/31))

## [0.4.1] - 2026-06-27

### Internal

- Updated Tauri to 2.11.3 / tauri-build 2.6.3 (patch releases; pulls in tauri-utils 2.9.3 and tray-icon 0.24.1). Lockfile-only dependency maintenance with no behavior change.

## [0.4.0] - 2026-06-27

### Added

- **Multichannel capture on Windows via ASIO.** Multichannel interfaces such as the Line 6 Helix Stadium XL now expose all their channels on Windows (e.g. Ch 1–8) through the **ASIO** host, where WASAPI shared mode reported only a single channel. ASIO devices appear in the input picker tagged `(ASIO)` next to their WASAPI endpoint; pick the `(ASIO)` entry for multichannel. ASIO is exclusive-access and its sample rate is set in the device's own control panel. This is x64-Windows only (no ARM64 ASIO SDK); macOS, Linux, and Windows-ARM64 are unaffected. See the README "ASIO multichannel capture" section.

### Changed

- Upgraded **cpal 0.15 → 0.18**, which adds the 24-bit ASIO sample support the Helix driver requires (plus newer audio-backend improvements across platforms).

### Internal

- The distributed **Windows-x64 binary is now licensed GPLv3** because it links the (GPLv3-or-Steinberg) ASIO SDK; MeterMaid's source and all other platform binaries remain MIT. The SDK is vendored at `third-party/asio` and linked only on the `x86_64-pc-windows-msvc` target. CI gained a Windows-x64 leg that build-tests the ASIO path.

## [0.3.3] - 2026-06-25

### Added

- **Space resets the measurement** while capturing. The leveling loop hits Reset constantly between patches, so the shortcut removes a mouse round-trip from the most-repeated action. It's ignored when focus is in an input, select, or button so Space still types and activates normally there, and the Reset button tooltip advertises it.

### Changed

- The About dialog now puts **Submit feedback** on its own line so it no longer wraps mid-phrase.

### Internal

- Added a committed `cspell.json` project dictionary with the shared domain word list (`cpal`, `ebur128`, `lufs`, `rustfft`, `ringbuf`, `minisign`, …) so editors stop flagging domain terms.

## [0.3.2] - 2026-06-25

### Fixed

- The spectrum plot could occasionally start blank when metering began, correcting itself only after the window was resized. The canvas backing store now re-syncs on any layout change (such as bundled fonts finishing loading and reflowing the header), not just on window resizes.

## [0.3.1] - 2026-06-25

### Added

- An application menu with **About MeterMaid** and **Check for Updates…** items: on macOS in the app menu, and on Windows/Linux under a new **Help** menu. Check for Updates runs the same check as the in-app button.
- A redesigned **About MeterMaid** dialog: a centered in-app panel showing the app version, description, author, and copyright, with clickable links to the author's website, the GitHub repository, and the issue tracker (opened in the default browser).

## [0.3.0] - 2026-06-25

### Added

- MeterMaid can now update itself. It checks GitHub Releases for a newer signed build on launch (quietly, nothing appears unless an update exists) and via a **Check for updates** button in the config row. When a newer version is available, a banner shows the version and release notes with a one-click **Install & Restart**; the download is signature-verified before it is applied. Self-update covers the macOS, Windows, and Linux AppImage builds (Linux `.deb`/`.rpm` installs continue to update through their package manager).

## [0.2.0] - 2026-06-23

### Added

- The input-device list now updates automatically while the app is idle: plug in or remove a USB/audio device and it appears in (or disappears from) the picker within a couple of seconds, without reopening the dropdown. The current selection is preserved, and if the selected device is unplugged the picker falls back to the system default with a notice that clears once a device is reselected or reconnected.

### Fixed

- The spectrum canvas no longer redraws at the display refresh rate while idle. The render loop now runs only while capturing and otherwise repaints once per state change, eliminating several percent of idle CPU/GPU usage when metering is stopped.
- The sample-rate picker no longer offers rates that the device only supports under a different channel count or sample format than the one capture actually uses. Such rates would appear selectable and then fail on Start; the picker is now filtered to the configuration the capture stream is built with.
- Auto-start now begins capture only after the meter and stream-error listeners are registered, so an immediate stream fault on launch is surfaced instead of leaving the UI with controls disabled and no visible error.

## [0.1.1] - 2026-06-22

### Changed

- Capture failures now produce plain-language, actionable messages instead of raw backend strings: they name the device, suggest a fix (e.g. reconnect the device or try a different sample rate), and add an OS-specific hint to check microphone permission when a start fails for an opaque reason.
- Errors are now shown in a dismissible banner with the full, selectable message and a **Copy** button (plus a link to the issue tracker) so they can be read and reported, rather than truncated in the toolbar status.
- The default target loudness is now −20 LUFS (was −14). Only affects fresh installs; a previously saved target is still restored.
- While capturing, **Reset** is now the prominent (amber) primary control for the action you take between patch changes, and **Stop** is a quiet secondary button; Reset is hidden when idle. A one-time hint on first capture explains the Reset-between-patches workflow.
- The UI now bundles its fonts (Inter for the interface, JetBrains Mono for the numeric readouts and spectrum labels) so typography is identical on macOS, Windows, and Linux instead of falling back to each OS's default fonts.

### Fixed

- The Target and Ceiling steppers are now custom, theme-styled up/down controls. The native number-input arrows rendered nearly invisibly on the dark theme (and differently on each platform); the replacements are legible and consistent everywhere.

## [0.1.0] - 2026-06-18

### Added

- Initial release: ITU-R BS.1770 / EBU R128 loudness metering (integrated, short-term, momentary, LRA), true-peak with peak-hold, a log-frequency spectrum analyzer, and a target/apply gain helper.
- Persist configuration between sessions: window size/position/monitor (via `tauri-plugin-window-state`), plus the selected audio device, channels, sample rate, target LUFS, and clip ceiling (via `tauri-plugin-store`). Restored selections are re-validated against the current device: a missing device falls back to the system default with a notice, and out-of-range channels or sample rates fall back gracefully.
- If the monitor the window was last shown on is gone at launch (e.g. an external display was unplugged), the window is recentered on an available monitor instead of restoring off-screen.
- Optional **Auto-start** toggle that begins capture on launch when a valid saved device and channels are restored.
- Surface OS audio stream faults (e.g. the device being unplugged mid-capture) in the UI instead of silently freezing the meter.

### Changed

- True-peak and spectrum peak-hold ballistics now fall at a fixed dB/second rate, independent of display refresh rate and the engine's emit cadence.
- The realtime audio callback no longer logs on ring overrun; it tallies dropped samples lock-free and the engine thread reports them, keeping the callback allocation- and lock-free even under overrun.
- Tightened the webview Content-Security-Policy (`style-src` no longer allows `'unsafe-inline'`).
- CI now also builds and tests on macOS and runs `cargo audit`.

### Fixed

- Reject invalid channel selections (more than two channels, or a stereo pair pointing at the same channel) in the audio engine.
