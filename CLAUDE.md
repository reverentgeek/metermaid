# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

MeterMaid is a cross-platform desktop **LUFS / loudness meter** built with Tauri 2: a Rust audio engine (`src-tauri/`) plus a **deliberately framework-free** TypeScript UI (`src/`) — a single `index.html` whose entry point, `src/main.ts`, wires up small modules (`capture.ts`, `devices.ts`, `rendering.ts`, `settings.ts`, `updates.ts`, …) around a canvas spectrum. Don't introduce a frontend framework. Developed primarily on macOS.

## Commands

Standard invocations are in `package.json` scripts. The non-obvious ones:

```sh
pnpm install              # also installs the git pre-commit hook via core.hooksPath
pnpm tauri dev            # HMR applies UI edits live
cargo test ebur128_matches_ffmpeg -- --ignored --nocapture   # ffmpeg cross-check (needs ffmpeg; the Linux CI job runs it)
pnpm screenshots          # rebuild the website + README screenshots and social card (scripts/screenshots/)
```

Rust checks (clippy with `-D warnings`, `cargo test`) run from `src-tauri/`. `src-tauri/` is a **Cargo workspace root**: the app package plus shared library crates under `src-tauri/crates/`. `default-members` includes every crate, so a plain `cargo test`/`cargo clippy` there (as CI and the pre-commit hook run them) covers the crates too.

The analysis tests in `src-tauri/crates/metermaid-dsp` drive the `Analyzer` (and the offline/LTAS functions) directly with synthesized frames — **no audio device required**. New analysis behavior should come with one of these golden-signal tests. Capture tests live in `src-tauri/crates/metermaid-capture`. The analyzer’s multichannel drain regression test stays in `audio.rs`.

CI (`.github/workflows/ci.yml`) runs `pnpm build`, `cargo fmt --check`, clippy, and `cargo test` on macOS + Linux (+ Windows for the ASIO path), plus a `cargo audit`. Windows is the slowest, so its lint and tests run as two jobs at the same time. A new push to a PR cancels that PR's older run. It is **path-aware**: a `changes` job classifies each push/PR (via an explicit `git diff` of the changed files) into three buckets: **site** (`site/**` plus the site-owned root files `netlify.toml` and `.github/workflows/site-deploy.yml`), **docs** (root/`docs/` markdown, `LICENSE*` — needs no build at all), and **app** (everything else: `src/`, `src-tauri/`, lockfiles, `third-party/`, the CI workflow itself, …). A change under `design/` or to `scripts/release-assets.mjs` counts as both **site** and **app**, because both read it. The diff is done by hand rather than a glob-filter action because "app = anything that isn't site or docs" can't be expressed as an OR-of-globs — a leading `**` always beats a later `!negation`. The app matrix + `audit` run only on app changes; a separate `build-site` job (Playwright suite on Node 24) runs only on site changes. So a website-only PR (and a docs-only PR) skips the whole Rust matrix, an app-only PR skips the site build, and a **docs-only PR skips both** (a `## [x.y.z]` `CHANGELOG.md` bump or a `CLAUDE.md`/`README.md` edit, even bundled into a website PR, won't spin up build-and-test). Only a genuinely empty diff falls back to running everything. Branch protection requires a single aggregate check, **`CI OK`** (the `ci-ok` job), rather than the individual jobs. `CI OK` always runs and passes only when every other job either succeeded or was intentionally skipped. The single gate is necessary because a skipped **matrix** job (`build-and-test` on a site-only change) collapses to one `build-and-test` check and never reports its per-OS contexts, so requiring `build-and-test (macos-latest)` directly would leave that context pending forever and block site-only PRs. (Skipped *non-matrix* checks like `audit` and `build-site` do satisfy their required context; the matrix legs do not.) Don't switch the path gate to a workflow-level `paths` filter either: that also leaves the check pending and blocks the merge. The pre-commit hook lints only *staged* `.rs`/`.ts`/`.md`; bypass with `git commit --no-verify`, skip just clippy with `SKIP_CLIPPY=1 git commit`.

## Architecture

**The realtime-safety contract is the central design constraint.** The audio callback must stay allocation- and lock-free. The callback itself lives in `src-tauri/crates/metermaid-capture` (`open`); the thread that drains it lives in `src-tauri/src/audio.rs`:

- A single dedicated thread, `engine_loop`, owns the `Capture` (which holds the `cpal::Stream`; cpal streams are `!Send`) and is the **sole owner** of the `Analyzer` — so the analyzer needs no synchronization.
- The realtime cpal callback does no locking/allocation in steady state: it only pushes incoming frames into a lock-free SPSC ring (`ringbuf::HeapRb`) and tallies dropped samples with a relaxed atomic on overrun. **Never add allocation, locking, or logging to this callback.**
- `engine_loop` blocks on `rx.recv_timeout(EMIT_INTERVAL)` (33 ms). On each timeout it drains the ring into the `Analyzer`, which de-interleaves the user-selected channel(s), feeds an `ebur128` analyzer (BS.1770 loudness) and a mono ring for the `rustfft` spectrum; the engine then emits a `meter-update` event with a `Metrics` struct. A separate emit thread (bounded `sync_channel(1)`, coalescing) does the Tauri `emit` so a slow UI can never stall the drain.

**Shared analysis crate.** The analysis itself (`Analyzer`, `Metrics`, the noise guide curves, plus offline loudness, a calibrated long-term average spectrum and capture-window helpers) lives in `src-tauri/crates/metermaid-dsp`: pure Rust with no cpal, Tauri or I/O, so sibling tools can reuse it. Its result types derive `Serialize` (camelCase) only behind its `serde` feature, which the app enables. It is MIT, versioned independently of the app (it is **not** part of the release version bump), and consumed externally as a git dependency pinned to a tag. Crate tags must **not** start with `v` (e.g. `metermaid-dsp-0.1.0`), or `release.yml` will cut an app release. Keep it free of cpal/Tauri.

**Shared capture crate.** `src-tauri/crates/metermaid-capture` owns device discovery, CPAL stream setup, PCM conversion, and the whole-frame capture ring. `audio.rs` owns Tauri commands, the drain cadence, and the analyzer. The capture crate has optional `serde` and `asio` features. MeterMaid enables ASIO for x64 Windows.

**Frontend ↔ backend IPC** has two directions:

- **Commands** (`invoke(...)` in `src/capture.ts`, `src/devices.ts` and `src/main.ts` → `lib.rs` `#[tauri::command]`): the capture commands forward a `Command` enum over an `mpsc::Sender` to `engine_loop` and wait on a reply `SyncSender` — i.e. command handlers are thin shims; the engine thread does the work.
- **Events** (`lib.rs`/`audio.rs` `emit` → `src/main.ts` `listen`): `meter-update` (per-frame metrics) and `stream-error` (OS stream fault, e.g. device unplugged mid-capture → UI tears down and surfaces the reason).

Rust `Metrics`/`DeviceConfig`/`StreamInfo` use `#[serde(rename_all = "camelCase")]`; the matching TS `interface`s (`Metrics` in `main.ts`, `DeviceConfig` in `devices.ts`, `StreamInfo` in `capture.ts`) must stay in sync (snake_case Rust field ↔ camelCase TS field).

**Frontend rendering** is a `requestAnimationFrame` loop (`frame`/`requestFrame` in `main.ts`) that draws the spectrum canvas. It is **gated on capture state**: it self-sustains only while `running`, and otherwise repaints exactly once per state change (start, stop/teardown, resize, load). Keep that gating intact — an always-on rAF loop redraws a static plot at the display refresh rate and burns several percent of idle CPU/GPU. Any new state that changes the canvas while idle must call `requestFrame()`.

**Design tokens.** Every color, gap, corner and text size comes from [`design/tokens.css`](design/tokens.css), which the app, the canvas drawing (`palette()` in `rendering.ts`) and the website all read. Read [`docs/design-system.md`](docs/design-system.md) before adding or restyling UI. `tests/desktop/design.spec.js` and `site/tests/design.spec.js` fail on values outside the scales.

**Device handling.** `list_input_devices` enumerates via cpal, which exposes only a name (no transport/type) — so the picker deliberately shows *all* inputs and cannot reliably filter microphones. cpal has no hotplug callback, so `main.ts` polls `list_devices` every 2 s while idle (`poll` in `devices.ts`), rebuilding the dropdown only when the device set changes and preserving the selection. `device_config` only offers candidate sample rates from supported-config ranges that match the **default config's channel count and sample format** (what `metermaid_capture::open` actually uses); offering others would let Start fail with `UnsupportedConfig`.

**Multi-host (ASIO) device identity.** On x64 Windows, `list_input_devices` also enumerates the **ASIO host** (a second cpal host opened explicitly via `host_from_id(HostId::Asio)`) so multichannel interfaces expose all their channels — WASAPI shared mode reports only the endpoint default (often mono). All ASIO code lives in the capture crate, gated `#[cfg(all(windows, target_arch = "x86_64", feature = "asio"))]` (there is no ARM64 ASIO SDK; the app enables the `asio` feature only for that target), so every other target compiles unchanged. Device identity is therefore **host-qualified**: `DeviceInfo` carries a stable `id` (ASIO devices prefixed `asio:`, default-host devices keep the bare name — so settings saved before ASIO still resolve) plus a `host` tag for the label. `find_device` routes an id to the right host. Because cpal must **load** an ASIO driver to enumerate it (slow, and disruptive to other ASIO apps), `list_devices` takes an `include_asio` flag: the 2 s idle poll passes `false` (default host only) and only triggers a full ASIO-inclusive refresh when the default-host topology changes. **ASIO capture requires opening an output stream alongside the input:** the Line 6 (and other) drivers won't run an input-only `ASIOCreateBuffers` — no callbacks fire and disposing the stream access-violates — so `metermaid_capture::open` opens a silent output stream on the same device (both go into one `ASIOCreateBuffers`) and `Capture` keeps it alive, played and dropped with the input (the input is dropped first). The three hardware-dependent ASIO tests in `metermaid-capture` are `#[ignore]`d and serialized on a mutex (ASIO drivers are single-instance). Building the ASIO path requires `CPAL_ASIO_DIR` (the vendored [`third-party/asio`](third-party/asio) SDK), `LIBCLANG_PATH` (bindgen), and the MSVC C++ toolchain on `PATH` — see README "ASIO multichannel capture".

**Settings persistence** uses `@tauri-apps/plugin-store` (`settings.json`): device, channels, sample rate, target LUFS, clip ceiling, loudness scale, and the display toggles — all re-validated against present hardware on load (missing device → system default with a notice). Window geometry persists via `tauri-plugin-window-state`; a small `window_guard_plugin` in `lib.rs` recenters the window if its last monitor is gone.

**Self-update** uses `tauri-plugin-updater` (+ `tauri-plugin-process` for the post-install relaunch). Both are registered in `lib.rs::run`; the updater is gated behind `#[cfg(desktop)]` and declared as a non-mobile target dependency in `Cargo.toml`. `checkForUpdates(manual)` in `src/updates.ts` calls `check()`; it runs on launch (silent) and from the **Check for updates** button and menu item (`manual` controls whether "up to date"/errors surface). A found update raises the green update banner; **Install & Restart** runs `downloadAndInstall()` (Rust does the HTTP fetch + minisign verify — note this bypasses the webview CSP, so no `connect-src` change is needed) then `relaunch()`. The capability permissions `updater:default` and `process:allow-restart` are in `capabilities/default.json`. The plugin checks `plugins.updater.endpoints` (the GitHub `latest.json`) and only fires once that release is **published** (the workflow drafts releases), which dovetails with the manual publish step.

## macOS entitlement gotcha

Capturing from **any** input device on macOS requires the microphone permission — this is an OS rule, not a MeterMaid choice, and applies even to USB interfaces. Under the notarized hardened runtime, that means the `com.apple.security.device.audio-input` entitlement in `src-tauri/Entitlements.plist` (wired via `bundle.macOS.entitlements`) is mandatory: without it a *signed* build launches but is silently denied audio. The usage string lives in `src-tauri/Info.plist`.

## Release & signing

**Signing posture.** macOS builds are signed with a Developer ID and notarized (the `APPLE_*` repo secrets are configured); **Windows builds are currently unsigned** (no `signCommand` in `tauri.conf.json`); Linux packages are unsigned by nature.

**ASIO makes the Windows-x64 artifact GPLv3.** Only `x86_64-pc-windows-msvc` links the vendored [`third-party/asio`](third-party/asio) SDK, which is GPLv3 — so the **distributed Windows-x64 installer is GPLv3** ([`LICENSE-GPL-3.0.txt`](LICENSE-GPL-3.0.txt)) while MeterMaid's source and every other binary (macOS, Linux, Windows-ARM64) stay MIT. This is a per-artifact distinction; **don't relicense the project.**

**Updater signing is separate from OS code signing, and rotating the key is a footgun.** The in-app self-updater needs its own minisign keypair: the public key lives in `tauri.conf.json` (`plugins.updater.pubkey`), the private key in the `TAURI_SIGNING_PRIVATE_KEY` repo secret (generated with `pnpm tauri signer generate`, empty password → `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` may be empty). It is **mandatory** now that `bundle.createUpdaterArtifacts` is on — without it the release build fails. Rotating it requires shipping a build carrying the new pubkey *before* any release signed by it, or existing installs will reject the update.

**To cut a release, use the `release` skill** ([`.claude/skills/release/SKILL.md`](.claude/skills/release/SKILL.md)) — it carries the four-file version-bump checklist, the tag/watch/verify/publish steps, the 27-asset expectation, and the download-table asset patterns.

Signing secrets and the full signed-build env are documented in `README.md` ("Code signing & notarization", "Signing secrets"); Windows toolchain/cross-compile setup is in README "Platform support".

## Website (`site/`)

The marketing/landing site (<https://getmetermaid.com>) lives in [`site/`](site) as a self-contained monorepo sibling of the app, with its own toolchain and workspace. Work on it from inside `site/` — **its conventions live in [`site/CLAUDE.md`](site/CLAUDE.md)** and load automatically when you touch files there.

Two facts that matter from the *app* side:

- **At release time, add a short plain-English entry to [`site/content/whatsnew.md`](site/content/whatsnew.md)** (`## <version> <YYYY-MM-DD>` + a sentence or a few bullets, no em-dashes). Every release gets one, dependency-only releases included, because a version missing from the updates page makes the app look abandoned; for those, say in a sentence or two that the release keeps the app current and changes nothing in use. This is deliberately **separate from `CHANGELOG.md`** — the site's audience is musicians, so it must not name internal libraries (cpal, ebur128) or build/licensing detail. The site needs no manual version bump; it reads the GitHub Releases API at build time.
- **If the release asset names ever change, update [`scripts/release-assets.mjs`](scripts/release-assets.mjs).** The website's download buttons and the download table in the release notes both read it.

## Workflow conventions

- **All changes go through a branch + PR — never push directly to `main`.** Don't push/open a PR until the user has tested locally.
- Markdown is **not hard-wrapped**: one line per paragraph / list item (enforced by `.markdownlint.json` via markdownlint-cli2).
- Commit messages end with the project's Co-Authored-By trailer.
