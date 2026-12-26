# MeterMaid

MeterMaid is a cross-platform desktop **LUFS / loudness meter** for matching levels across instruments, vocals, and recordings. Built with [Tauri](https://tauri.app), it measures loudness according to the **ITU-R BS.1770 / EBU R128** standard and displays a real-time frequency spectrum.

![MeterMaid recommending a 12.2 dB boost for a simulated take and explaining why it will still be 4.9 dB below target](docs/screenshot.png)

> **Why match levels?** A louder sound almost always *sounds* better, even when it isn't. Matching loudness makes it easier to compare tone. For a worked example, see [Level Guitar Patches with MeterMaid](https://reverentgeek.com/leveling-guitar-patches-with-tauri/).

## Download

[**Download the latest release →**](https://github.com/reverentgeek/metermaid/releases/latest)

On the release page, pick the file for your platform:

- **macOS** — `.dmg` (Apple Silicon is `aarch64`, Intel is `x64`)
- **Windows** — `.exe` installer, or the `.msi` (both `x64` and `arm64` builds)
- **Linux** — `.AppImage`, or the `.deb` / `.rpm` (both `x64` and `arm64` builds)

macOS builds are signed with an Apple Developer ID and **notarized** by Apple, so they open without Gatekeeper warnings. Windows builds are currently **unsigned**, and SmartScreen may warn on first run (choose *More info → Run anyway*). On first launch, MeterMaid asks for **microphone access**, which it needs to read audio from any input device.

## Readouts

- **Integrated** loudness (gated), LUFS — the overall loudness of the whole take
- **Short-term** (3 s) and **Momentary** (400 ms) loudness, LUFS
- **Loudness Range (LRA)**, LU
- **True Peak**, dBTP — one bar per channel for a stereo pair
- **Bar meters** — vertical bars for True Peak, Momentary, Short-term, and Integrated, in that order. True Peak and Momentary carry a marker that holds the recent peak briefly and then falls back; Short-term has a marker that follows the bar slowly. The numbers above those bars show the marker, so they stay readable.
- **Spectrum analyzer** (optional, off by default) — log-frequency, peak-hold, with dB and frequency grid
- **Suggested gain** helps you match levels while keeping peaks within your limit

### Loudness scales

**Settings → Loudness scale** sets the range of the Momentary, Short-term, and Integrated bars:

| Scale | Range | Leveling target |
| --- | --- | --- |
| Full range | −60 to +3, shared with the true-peak scale | Yours |
| EBU +9 | −18 to +9 LU | Fixed at −23 LUFS (EBU R 128) |
| EBU +18 | −36 to +18 LU | Fixed at −23 LUFS (EBU R 128) |
| +9 LU | −18 to +9 LU | Yours |
| +18 LU | −36 to +18 LU | Yours |

On the four LU scales, 0 LU is the leveling target and the bars are green below −1 LU, yellow within ±1 LU, and red above +1 LU. The EBU scales lock the leveling target control and show an **EBU R 128** tag; your own target comes back when you choose another scale. Readouts stay in LUFS on every scale.

The loudness math uses the [`ebur128`](https://crates.io/crates/ebur128) crate (a pure-Rust implementation of BS.1770, the same algorithm behind ffmpeg's `ebur128` filter). Audio is captured with [`cpal`](https://crates.io/crates/cpal), and the spectrum is computed using [`rustfft`](https://crates.io/crates/rustfft).

## Match loudness across sounds

1. Choose your input and click **Start**. Perform or play back a short passage that includes a loud section.
2. Use the **Whole take** reading as your **Target** if you want to match that sound. Otherwise, try the default of −23 LUFS.
3. Switch to the sound you want to match, press **Reset** or **Space**, and measure a comparable passage. Follow the suggestion above the meters to adjust the level going into MeterMaid.
4. Reset and measure again after each adjustment. When the meter says **On target**, the difference is within 1 LU, roughly 1 dB.

Hover over a reading or select its **?** button for help. **Right now** follows brief accents, **Last 3 seconds** follows a phrase, and **Whole take** covers everything since Start or Reset. **Peak level** catches brief spikes that can distort even when the overall sound is quiet.

### Why a take might stay below target

**Peak limit** is the highest level you want even a brief sound to reach. The default of −1 dBTP leaves a little room below the digital maximum. MeterMaid measures your sound and suggests a change. You control the volume.

Suppose matching the target would take a 17.1 dB boost, but the highest peak can only go up 12.2 dB before reaching the limit. MeterMaid suggests **+12.2 dB** and explains that you’ll still be 4.9 dB below target. Try a lower target for all the sounds you’re comparing or use gentle compression to soften brief peaks. The suggestion assumes a simple volume change and caps predicted peaks at 0 dBTP even if you set a higher limit. Check again with the loudest part of the performance or recording.

### Read a stopped measurement

Click **Stop** to freeze the last take, including the bars, peak warnings and elapsed time. Hover over the status to check which input and channels you measured. Changing the target or peak limit recalculates the advice for that take. A successful Start clears the readings. If any audio was missed, measure again before adjusting.

The spectrum shows the peak amplitude of the mono mix in each frequency band in dBFS. Use the channel true peaks in dBTP to check for clipping. The spectrum calibration changed after 0.8.0, so the same tone can read about 6 dB higher than in earlier versions.

## Always on Top

Click the pin at the right of the toolbar to keep MeterMaid visible while you work in another app. A light, filled pin means the window is pinned. Click it again to unpin. The setting stays with that window when you switch between regular and compact views. Each new window starts unpinned.

## Keyboard shortcuts

With the MeterMaid window active:

| Key | Action |
| --- | --- |
| S | Start / stop capture. |
| Space | Reset the measurement while capturing, keeping the audio device running. Ignored when an input, dropdown, or button has focus. |
| M | Toggle spectrum Max Hold. |
| C | Toggle compact view. |

S, M and C work whenever focus is outside a text field (Target, Peak limit) and no modal dialog is open. Picking a device or clicking a button leaves them live. Hold no modifier keys; holding the letter down does not repeat the action.

## Audio source

The app meters any **input device** the OS exposes. To meter a hardware unit’s USB output (like a Helix), connect it over USB and select it in the device dropdown. Its output serves as input to the computer. To meter software/playback, route it through a virtual device, such as [BlackHole](https://github.com/ExistentialAudio/BlackHole), and select it.

**Windows — multichannel interfaces.** A multichannel interface such as the Line 6 Helix can appear twice in the dropdown: a plain entry (Windows/WASAPI, which exposes only a single channel) and an **`(ASIO)`** entry (which exposes every channel). Select the **`(ASIO)`** entry to meter individual channels — Ch 1–2 (stereo) through Ch 8. ASIO is exclusive-access, so close any DAW or app currently using the device first, and the sample rate is whatever is set in the device's own ASIO control panel. This requires a 64-bit (**x64**) Windows build; on **Windows on ARM (ARM64)** there is no ASIO driver SDK, so a multichannel device is limited to the single channel WASAPI reports (see [Platform support](#asio-multichannel-capture-windows-x64)).

## Settings

MeterMaid remembers your setup between launches: the window size, position, and monitor, as well as the selected device, channels, sample rate, target LUFS, peak limit, loudness scale, and the display options in the Settings panel (bar meters, true-peak readout, Momentary / Short-term readouts, suggested gain, spectrum analyzer, compact view). Restored selections are re-validated against the hardware actually present. If the saved device is gone, it falls back to the system default with a notice, and invalid channels or sample rates fall back gracefully. If the monitor the window was last on has been disconnected, the window is recentered on an available display rather than restored off-screen.

Turn on **Start measuring on launch** to begin capturing on launch whenever a valid saved device and channels are restored.

## Updates

MeterMaid checks for a newer release on launch and shows a banner when one is available — click **Install & Restart** to download the signed update and relaunch into it. You can also check on demand with the **Check for updates** button. Each update is verified against MeterMaid's signing key before it is applied. Self-update covers the macOS, Windows, and Linux **AppImage** builds; if you installed the Linux `.deb` or `.rpm`, update through your package manager instead.

## Develop

```sh
pnpm install
pnpm tauri dev
```

On first launch, macOS will prompt for **microphone access** (required to read any audio input device). The usage string lives in `src-tauri/Info.plist`.

## Build

```sh
pnpm tauri build
```

The bundle is written to `src-tauri/target/release/bundle/`.

## Code signing & notarization (macOS)

To distribute without Gatekeeper warnings, you need an Apple Developer account ($99/yr) and a "Developer ID Application" certificate. Tauri reads these from environment variables at build time:

```sh
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID="you@example.com"
export APPLE_PASSWORD="app-specific-password"   # appleid.apple.com app-specific password
export APPLE_TEAM_ID="TEAMID"
pnpm tauri build
```

With those set, `tauri build` signs the app, submits it to Apple's notary service, and staples the ticket. Notarization enforces the hardened runtime, under which microphone access requires the `com.apple.security.device.audio-input` entitlement — declared in [`src-tauri/Entitlements.plist`](src-tauri/Entitlements.plist) and wired in via `bundle.macOS.entitlements`. Without it, a signed build launches but is silently denied audio input.

Release builds produced by [`.github/workflows/release.yml`](.github/workflows/release.yml) sign and notarize automatically when the matching `APPLE_*` repository secrets are present (see [Building releases](#building-releases)).

## Building releases

Distributable installers for all platforms are built in CI by [`.github/workflows/release.yml`](.github/workflows/release.yml), which runs a matrix across **macOS, Windows, and Linux** for both **x64 and arm64** using [`tauri-action`](https://github.com/tauri-apps/tauri-action). Each job emits every bundle type for its OS:

| Platform | Arches | Installers |
| --- | --- | --- |
| macOS | x64, arm64 | `.dmg`, `.app` |
| Windows | x64, arm64 | `.msi`, `.exe` |
| Linux | x64, arm64 | `.deb`, `.rpm`, `.AppImage` |

To cut a release, push a version tag:

```sh
git tag v0.1.0
git push origin v0.1.0
```

The workflow builds every target and uploads the artifacts to a **draft** GitHub Release named after the tag. Review the draft and publish it manually once all jobs have finished. (You can also trigger a build from the **Actions** tab via *workflow_dispatch* to smoke-test without tagging.)

### Signing secrets

Builds run **unsigned** by default — usable for testing, but they trip Gatekeeper (macOS) and SmartScreen (Windows) on other machines. To produce signed builds, add these repository secrets (Settings → Secrets and variables → Actions); the workflow wires them in automatically when present:

- **macOS** — `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`
- **Windows** — `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD`
- **Updater (required)** — `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. These sign the in-app self-updater artifacts and are **mandatory** for a release build (`bundle.createUpdaterArtifacts` is enabled). Generate the keypair once with `pnpm tauri signer generate -w metermaid-updater.key`; put the private key file's contents in `TAURI_SIGNING_PRIVATE_KEY`, its password in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (empty if none), and the matching public key in `src-tauri/tauri.conf.json` → `plugins.updater.pubkey`. Keep the private key secret — losing it means existing installs can no longer verify updates.

## Platform support

MeterMaid is built on Tauri 2 and is developed primarily on **macOS**. Windows and Linux should work, but are less exercised.

On **Windows**, the Rust MSVC toolchain needs the Visual C++ linker (`link.exe`). Installing the Visual Studio Build Tools installer is not enough on its own — you must select the C++ components. In the **Visual Studio Installer → Modify → Individual components**, install:

- **MSVC v143 - VS 2022 C++ build tools** for your architecture
- **Windows 11 SDK** (or the Windows 10 SDK)

On **Windows on ARM (ARM64)**, this is the usual cause of `error: linker 'link.exe' not found`: the default x64 component does not include the ARM64 linker. Make sure you have:

- The **aarch64-pc-windows-msvc** Rust toolchain (`rustup default stable-aarch64-pc-windows-msvc`; confirm `rustc -vV` reports `host: aarch64-pc-windows-msvc`)
- The **MSVC v143 - VS 2022 C++ ARM64/ARM64EC build tools** component
- A build run from the **ARM64 Native Tools Command Prompt for VS 2022**, whose environment puts the matching `link.exe` on `PATH`

Mixing an x64 Rust toolchain (running under emulation) with only the ARM64 toolset installed — or vice versa — is the most common reason the linker isn't found; keep the Rust host triple and the installed C++ toolset on the same architecture.

### ASIO multichannel capture (Windows x64)

Windows audio (WASAPI shared mode) opens devices at the endpoint's "Default Format", which exposes most multichannel interfaces — including the Line 6 Helix family — as a single channel. To meter individual channels of such a device on Windows, MeterMaid also opens the **ASIO** host, where the driver presents all of its channels (e.g. 8 on the Helix). ASIO devices appear in the input picker tagged `(ASIO)` alongside their WASAPI endpoint; pick the `(ASIO)` entry for multichannel. ASIO is exclusive-access (only one app at a time), and its sample rate / buffer size are set in the device's own control panel.

This is **x64 Windows only** — there is no ARM64 ASIO SDK, so the Windows-ARM64 build (and macOS/Linux, which use CoreAudio/ALSA) is WASAPI/native-host only. Building the ASIO path requires, in addition to the C++ toolchain above:

- **LLVM/Clang** (for `libclang`, used by `bindgen`): install it (e.g. `choco install llvm`) and set `LIBCLANG_PATH` (e.g. `C:\Program Files\LLVM\bin`).
- The **vendored ASIO SDK** at [`third-party/asio`](third-party/asio), pointed to by the `CPAL_ASIO_DIR` environment variable.
- A build run from a **VS x64 Native Tools Command Prompt** (so the MSVC C++ compiler is on `PATH`), with both variables set:

  ```bat
  set CPAL_ASIO_DIR=%CD%\third-party\asio
  set LIBCLANG_PATH=C:\Program Files\LLVM\bin
  pnpm tauri dev
  ```

The ASIO host is enabled via a target-scoped cpal feature (`cfg(all(windows, target_arch = "x86_64"))`), so every other target builds unchanged with no ASIO prerequisites. CI build-tests this path on a Windows-x64 runner. Note the licensing consequence for the shipped Windows-x64 binary under [License](#license).

On **Linux**, the Tauri stack still depends on GTK3 / WebKitGTK. `cargo audit` therefore reports several "unmaintained" advisories for transitive GTK3 (`gtk`, `gdk`, `atk`, …) and `glib` crates, plus `unic-*` crates pulled in via Tauri's URL handling. These are not exploitable vulnerabilities for this app and are tracked upstream by the Tauri project; they are acknowledged in [`src-tauri/.cargo/audit.toml`](src-tauri/.cargo/audit.toml) and will clear as Tauri migrates off GTK3.

## License

MeterMaid's source is released under the [MIT License](LICENSE). © 2026 David Neal.

**One exception, for the Windows-x64 binary only.** That build links the [Steinberg ASIO SDK](third-party/asio) for multichannel capture (see "ASIO" under Platform support). The SDK is dual-licensed (Steinberg ASIO License or GPLv3); MeterMaid uses the GPLv3 option, and because GPLv3 is copyleft, the **distributed Windows-x64 installer is covered by the [GNU GPL v3](LICENSE-GPL-3.0.txt)**. This applies only to that one binary artifact — the MeterMaid source stays MIT, as do the macOS, Linux, and Windows-ARM64 binaries (none of which link ASIO). "ASIO" is a trademark of Steinberg Media Technologies GmbH.
