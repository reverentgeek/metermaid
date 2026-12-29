# MeterMaid feature proposals

These ideas need a user workflow to justify them before implementation. The quick trials are ways to evaluate demand without adding controls to the app. Work that is ready to build is in [TODO.md](../TODO.md).

## Compare takes

When matching patches, would you rather choose a favorite patch as the reference or keep working toward a numeric target?

A reference could hold integrated LUFS and maximum true peak across resets and show the difference for each new take. MeterMaid already freezes a spectrum curve, so any reference for loudness would need a distinct label and clear behavior when the target changes.

A user in [discussion #48](https://github.com/reverentgeek/metermaid/discussions/48) asked for a history of integrated readings, to avoid writing them down while comparing presets. They later said they could work from the target value instead.

### Quick trial

Measure a favorite patch, enter its integrated value as the target and level several other patches. If copying the number is the only inconvenience, a single action to use the measured value as the target may be enough.

## Saved input presets

How often do you switch among setups beyond the last one MeterMaid already remembers?

A named preset could recall a device, channels, rate and target. Multiple presets introduce naming, replacement and missing-device handling. A single main-output shortcut, which saves and recalls one device and channel pair, may cover the common case.

### Quick trial

Note which settings change over a few sessions. If only the channel pair changes, consider a quick channel selector before building preset management.

## Measurement readiness indicator

Is it hard to tell when a take is representative enough to adjust gain?

An indicator could distinguish waiting for audio from collecting a measurement. A steady number alone cannot establish that someone has played a representative phrase. A fixed countdown could imply more certainty than the meter has.

### Quick trial

Compare the existing timer and advice with a short mockup that says **Waiting for audio** or **Measuring**. Check whether it changes when players decide to adjust gain.

## Loudness history graph

Would a time plot help explain differences between patches that the existing readings miss?

A short history of short-term and integrated LUFS could reveal sustained changes and show the leveling target on the same axis. It would compete with the meters and spectrum for space, particularly in Compact mode.

### Quick trial

Sketch one representative take with a target line and ask what adjustment the plot would change. Revisit only if it answers a recurring question that the current meters leave open.

## Loudness standard presets

Would you choose a target by name, such as streaming (−14 LUFS) or EBU R 128 (−23 LUFS), instead of typing the number? The EBU meter scales already set the target to −23 LUFS.

## Spectrum options

Would a linear frequency scale, adjustable smoothing or an RMS display change what you do with the spectrum? Each one adds a control to a panel that is off by default.

## Always on Top

Shipped in 0.9.0. The toolbar and simulated window commands have automated coverage, including at 320 × 560. These native window stacking and focus checks remain open and are tracked in [TODO.md](../TODO.md).

| Scenario | Expected behavior |
| --- | --- |
| Pin the running meter, then type in a patch editor | The meter stays visible above ordinary windows and typing stays in the editor. |
| Unpin and return to the editor | Normal window stacking resumes. Capture and elapsed time continue. |
| Switch to Compact at 320 × 560 | Pin state remains clear. Unpin, Expand, Reset and Stop remain reachable. |
| Open About or Settings while pinned | The dialog remains usable above the meter. Closing it leaves the pin unchanged. |
| Minimize, restore, move between monitors and relaunch | The window remains manageable. A fresh launch starts unpinned under the proposed session policy. |
| Native request fails | The UI shows the confirmed state, explains the failure and leaves the meter usable. |

Test with another foreground application on macOS, Windows and Linux. Record Linux desktop and display server, including Wayland or X11 where available. Verify actual stacking visually as well as checking API state. Treat exclusive full-screen applications and system surfaces as outside the initial scope.
