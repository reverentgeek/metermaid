# TODO

Open work for the MeterMaid app, roughly in order of value. Finished work is in the [changelog](CHANGELOG.md). Ideas that still need a reason to build them are in the [feature proposals](docs/feature-proposals.md).

## Next

- [ ] **Test on real hardware.** The automated checks use simulated devices, so they can't show how native drivers and windows behave. Work through the [native matrix](docs/implementation-plan.md#b3-finish-accessibility-performance-and-release-checks) and the [Always on Top checks](docs/feature-proposals.md#always-on-top), and record the OS, device, sample rate and anything left untested.
- [ ] **Windows code signing.** Builds are unsigned, so SmartScreen warns on first run. Configure `bundle.windows.signCommand` for Azure Artifact Signing (formerly Trusted Signing) and add the matching secrets.
- [ ] **Automate the release download table.** Generate the per-OS asset links in `release.yml` from the uploaded files instead of building them by hand for each release. The website already maps asset names to links in `site/src/_data/release.js` (`ASSET_MAP`). Share that mapping, so the names only have to match in one place.
- [ ] **Run the ffmpeg cross-check in CI.** `ebur128_matches_ffmpeg` exists in `metermaid-dsp` but is `#[ignore]`d. Install ffmpeg on a CI leg and run `cargo test ebur128_matches_ffmpeg -- --ignored`. The test passes without checking anything when ffmpeg is missing, so make the CI step fail in that case. It allows a difference of up to 1 LU; see whether that can be tighter.

## Features

- [ ] **Stereo balance readout.** Show which side of a stereo pair is quieter and how much to raise it (such as "R +1.2 dB"). A July 2026 prototype is on the [`stereo-balance-readout`](https://github.com/reverentgeek/metermaid/tree/stereo-balance-readout) branch. It compares short-term loudness on the left and right, hides the value when either side is silent, and smooths it so it doesn't flicker. It predates the `metermaid-dsp` crate and the design system, so rework it instead of merging it.
- [ ] **Say where an ASIO device's sample rate is set.** It comes from the device's own control panel, but only the README says so. Add a note to the sample rate control when an ASIO device is selected, or hide the control.

## Optional

- [ ] **Generated TypeScript types.** The Rust `Metrics`, `DeviceInfo`, `DeviceConfig` and `StreamInfo` structs are matched by hand in `main.ts`, `devices.ts` and `capture.ts`. [tauri-specta](https://github.com/specta-rs/tauri-specta) or `ts-rs` could generate them.
- [ ] **Finer spectrum grid.** Add dB lines every 10 dB, or a toggle for the grid.

## Decided against

- **A LUFS target line on the spectrum.** The target is integrated loudness (BS.1770-weighted and averaged over time), and the spectrum shows peak amplitude per frequency band. They are different quantities, so the line would mislead. It would belong on a loudness history graph.
- **A frontend framework.** The busiest code draws on a canvas, which a framework doesn't help, and the rest of the UI is small. Reconsider only if interactive UI grows a lot, and then look at signals (Preact or Solid) before React or Vue.
