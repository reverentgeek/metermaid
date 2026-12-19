# MeterMaid feature proposals

**Always on Top** is included in the upcoming release alongside the [fixes and UI improvements](implementation-plan.md). The other four ideas remain unscheduled.

## Always on Top

Keep MeterMaid visible while adjusting a patch in an editor or working in a DAW. The musician should be able to watch the meter while the other application retains keyboard focus.

### Interaction

Add a small pin toggle beside Compact or Expand. Keep it available in both views, including when Settings is hidden. Give it the accessible name **Always on Top**, a visible focus ring and a pressed state that changes the shape or fill of the pin. The tooltip should describe the next action, such as **Keep MeterMaid on top** or **Stop keeping MeterMaid on top**.

Start with the pin off. Apply it only to the current window for the current session. This lets someone pin one of several meters and avoids unexpectedly covering other windows on the next launch. Remembering the pin across launches is a separate decision after trying it in practice.

### Implementation steps

1. Add the button to [index.html](../index.html) and its normal, pinned, pending and focus styles to [styles.css](../src/styles.css). Use the existing button styling and a small inline SVG. Keep the action reachable at 320 px wide.
2. Check the permissions inherited by the main window in [default.json](../src-tauri/capabilities/default.json). Grant only missing permissions from `core:window:allow-is-always-on-top` and `core:window:allow-set-always-on-top`. Keep them scoped to the main window.
3. Use the installed Tauri window API in a small TypeScript controller. Read `getCurrentWindow().isAlwaysOnTop()` at initialization. Call `setAlwaysOnTop(desired)` on activation, then read back the state and synchronize `aria-pressed`, appearance and tooltip.
4. Ignore repeated activations while a change is pending. On failure, restore the confirmed state and display a short explanation. If the platform cannot report or honor the setting, avoid indicating success. Keep capture and app startup independent of pin availability.
5. Leave audio commands, window geometry restoration, Compact preferences and keyboard shortcuts unchanged. Do not use a timer or repeatedly bring the window into focus.
6. Add mocked UI coverage for success, rejection, rapid clicks and switching views. Document the toggle and verified platform limitations in the README when shipped.

### Acceptance checks

| Scenario | Expected behavior |
| --- | --- |
| Pin the running meter, then type in a patch editor | The meter stays visible above ordinary windows and typing stays in the editor. |
| Unpin and return to the editor | Normal window stacking resumes. Capture and elapsed time continue. |
| Switch to Compact at 320 × 560 | Pin state remains clear. Unpin, Expand, Reset and Stop remain reachable. |
| Open About or Settings while pinned | The dialog remains usable above the meter. Closing it leaves the pin unchanged. |
| Minimize, restore, move between monitors and relaunch | The window remains manageable. A fresh launch starts unpinned under the proposed session policy. |
| Native request fails | The UI shows the confirmed state, explains the failure and leaves the meter usable. |

Test with another foreground application on macOS, Windows and Linux. Record Linux desktop and display server, including Wayland or X11 where available. Verify actual stacking visually as well as checking API state. Treat exclusive full-screen applications and system surfaces as outside the initial scope.

The toolbar and simulated window commands have automated coverage, including at 320 × 560. Native window stacking and focus checks remain open.

## Other ideas under consideration

These ideas need a user workflow to justify them before implementation. The examples below are ways to evaluate demand without adding controls to the app.

### Reference patch comparison

When matching patches, would you rather choose a favorite patch as the reference or keep working toward a numeric target?

A reference could hold integrated LUFS and maximum true peak across resets and show the difference for each new take. MeterMaid already freezes a spectrum curve, so any reference for loudness would need a distinct label and clear behavior when the target changes.

#### Quick trial

Measure a favorite patch, enter its integrated value as the target and level several other patches. If copying the number is the only inconvenience, a single action to use the measured value as the target may be enough.

### Saved input presets

How often do you switch among setups beyond the last one MeterMaid already remembers?

A named preset could recall a device, channels, rate and target. Multiple presets introduce naming, replacement and missing-device handling. The smaller main-output shortcut in [TODO.md](../TODO.md) may cover the common case.

#### Quick trial

Note which settings change over a few sessions. If only the channel pair changes, consider a quick channel selector before building preset management.

### Measurement readiness indicator

Is it hard to tell when a take is representative enough to adjust gain?

An indicator could distinguish waiting for audio from collecting a measurement. A steady number alone cannot establish that someone has played a representative phrase. A fixed countdown could imply more certainty than the meter has.

#### Quick trial

Compare the existing timer and reset hint with a short mockup that says **Waiting for audio** or **Measuring**. Check whether it changes when players decide to adjust gain.

### Loudness history

Would a time plot help explain differences between patches that the existing readings miss?

A short history of short-term and integrated LUFS could reveal sustained changes and show the leveling target on the same axis. It would compete with the meters and spectrum for space, particularly in Compact mode.

#### Quick trial

Sketch one representative take with a target line and ask what adjustment the plot would change. Revisit only if it answers a recurring question that the current meters leave open.
