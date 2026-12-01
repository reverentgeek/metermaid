// Bundled fonts (Latin subset) so the UI looks identical on macOS, Windows, and
// Linux instead of falling back to each OS's default sans/mono. Inter for the
// chrome, JetBrains Mono for the numeric readouts and spectrum labels.
import "@fontsource/inter/latin-400.css";
import "@fontsource/inter/latin-600.css";
import "@fontsource/inter/latin-700.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-600.css";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { relaunch } from "@tauri-apps/plugin-process";
import { load, type Store } from "@tauri-apps/plugin-store";
import { check, type Update } from "@tauri-apps/plugin-updater";

interface DeviceInfo {
	// Host-qualified identity: the <option> value and the persisted settings key.
	// ASIO devices are prefixed (`asio:`); default-host devices use the bare name.
	id: string;
	name: string;
	// "default" or "asio" — drives the disambiguating label.
	host: string;
	isDefault: boolean;
}

interface DeviceConfig {
	channels: number;
	defaultSampleRate: number;
	sampleRates: number[];
}

interface StreamInfo {
	deviceName: string;
	sampleRate: number;
	channels: number;
}

interface Metrics {
	momentary: number;
	shortTerm: number;
	integrated: number;
	lra: number;
	truePeakDb: number;
	truePeakMaxDb: number;
	truePeakChDb: number[]; // per metered channel (L, R for a stereo pair)
	truePeakChMaxDb: number[];
	spectrum: number[];
	sampleRate: number;
	channels: number;
	generation: number;
	// Capture health, added by the engine beside the analyzer's fields: audio
	// lost to ring overruns since Start or the last Reset, in milliseconds.
	droppedMs: number;
}

interface NoiseReference {
	bands: number[]; // dB at the generated level, one per spectrum band
	loudness: number; // integrated LUFS of that same signal
}

const LOUDNESS_FLOOR = -70;
const PEAK_FLOOR = -120;
const SPECTRUM_FLOOR = -90;
const SPECTRUM_TOP = 0;
// Bar-meter scale, shared by the loudness (LUFS) and true-peak (dBTP) bars.
// The top sits above 0 so inter-sample overs stay on scale.
const METER_FLOOR = -60;
const METER_TOP = 3;
// How far Integrated may sit from the Target before the suggested gain turns
// hot.
const TARGET_TOLERANCE_LU = 1;
// Ballistics expressed as dB/second so they fall at the same real-world rate
// regardless of display refresh rate or the engine's emit cadence.
const PEAK_RELEASE_DB_PER_SEC = 60; // live true-peak meter fall
// Peak-hold markers (Momentary and per-channel true peak): hold the recent
// peak, then fall back toward the bar.
const MARKER_HOLD_SEC = 1.5;
const M_MARKER_FALL_LU_PER_SEC = 5;
const TP_MARKER_FALL_DB_PER_SEC = 12;
// Short-term marker: not a peak hold but a slow follower (one-pole smoothing).
const S_MARKER_TAU_SEC = 1;
// Loudness-bar scales. "full" shares the true-peak dB scale; the others are
// the EBU Tech 3341 ranges in LU around the Target. EBU mode defines 0 LU as
// −23 LUFS, so the "ebu" scales pin the Target there (and lock its control);
// the "lu" scales are the same ranges around the user's own Target.
type MeterScale = "full" | "ebu9" | "ebu18" | "lu9" | "lu18";
const LU_9 = { top: 9, floor: -18, step: 3 };
const LU_18 = { top: 18, floor: -36, step: 6 };
const LU_SCALES = { ebu9: LU_9, ebu18: LU_18, lu9: LU_9, lu18: LU_18 };
const isMeterScale = (v: unknown): v is MeterScale =>
	v === "full" || (typeof v === "string" && v in LU_SCALES);
const EBU_TARGET_LUFS = -23;
// On the LU scales, within ±1 LU of the Target is "on target" (yellow), below
// is green, above is red — the EBU colour convention.
const LU_ON_TARGET = 1;
const SPECTRUM_PEAK_DECAY_DB_PER_SEC = 36; // spectrum peak-hold fall
// Clamp the per-tick delta so a backgrounded tab (large gap between ticks)
// doesn't make the meters jump on the first frame back.
const MAX_TICK_SEC = 0.1;

let running = false;
let capturePending = false; // Serialize Start/Stop from buttons and shortcuts.
let latest: Metrics | null = null;
let peaks: number[] = []; // smoothed spectrum peak-hold per band
// Persistent per-band maximum (no decay). Deliberately survives Stop/Start and
// Reset/Space; cleared only by its own Clear button or a band-count change.
let maxPeaks: number[] = [];
let maxHoldOn = false; // Max-hold toggle; persisted in settings.json
// Frozen reference curve (a snapshot of the max-hold or the live spectrum),
// drawn behind the bars as an EQ/tone-shaping guide. Session-only by design.
let refCurve: number[] | null = null;
// Cursor position over the spectrum canvas in CSS px; null when the pointer is
// off the canvas. Drives the hover crosshair/readout.
let hover: { x: number; y: number } | null = null;
// Calibrated noise guide (issue #9): pink/brown noise pushed through the same
// Analyzer/spectrum() pipeline in Rust, drawn behind everything and re-anchored
// to the Target input each frame ("this noise at your target loudness").
// Selection persists; curves are cached per kind+rate for the session.
type GuideKind = "" | "pink" | "brown";
let guideKind: GuideKind = "";
let guideCurve: number[] | null = null; // bands at the generated level
let guideLoudness = 0; // integrated LUFS of the generated signal
let guideRate = 0; // sample rate guideCurve was computed at
const guideCache = new Map<string, NoiseReference>(); // "pink:48000" → curve
let guideFetchSeq = 0; // discards stale async fetch results
const DEFAULT_GUIDE_TARGET_LUFS = -23; // anchor when Target is empty/invalid
// Live true peak with release ballistics, per metered channel (the bars).
let displayedPeaks: number[] = [];
// A peak-hold marker: its level, and how long it has been holding there.
interface HoldMarker {
	value: number;
	heldSec: number;
}
let tpMarkers: HoldMarker[] = []; // true-peak markers, per metered channel
let mMarker: HoldMarker = { value: LOUDNESS_FLOOR, heldSec: 0 }; // Momentary
let sMarker = LOUDNESS_FLOOR; // Short-term marker level (slow follower)
let lastPeakTs = 0; // timestamp of the last true-peak ballistics update (ms)
let lastFrameTs = 0; // timestamp of the last spectrum frame (ms)
let clipLatched = false;
// When the current integrated measurement began (Start or the last Reset), on
// the performance.now() clock; drives the "Measured for" timer.
let measureStart = 0;
let shownElapsedSec = -1;
// Which plots are visible; both persist in settings.json. The bar meters are
// the default view; the spectrum is opt-in.
let showMeters = true;
let showSpectrum = false;
// Numeric readouts for the live quantities (True Peak, Momentary, Short-term).
// Off leaves only Integrated + LRA above the bars. Persisted.
let showTpReadout = true;
let showMsReadouts = true;
let showSuggestedGain = true; // the "Suggested gain" figure in the target row
let meterScale: MeterScale = "full"; // persisted
// Compact view: only the transport, a slim readout row, and the plots — sized
// for tiling several meter windows on one display. Persisted.
let compact = false;
// Measurement generation of the most recent meter-update. The engine bumps it
// on every stream (re)configure and Reset, so metrics computed *before* a
// Reset we requested are identifiable while still in flight.
let lastGeneration = 0;
// Clip latching is suppressed for metrics at or below this generation: after a
// Reset (or a fresh Start), a stale frame still in flight carries the old held
// true-peak max, which would instantly re-latch the clip light just cleared.
let latchHoldGeneration = -1;
// Dropped-audio amount the warning flag currently shows (0 = hidden), so the
// DOM is touched only when it changes rather than on every meter-update.
let shownDroppedMs = 0;

const $ = <T extends HTMLElement>(id: string) =>
	document.getElementById(id) as T;

const deviceSelect = $<HTMLSelectElement>("device");
const channelSelect = $<HTMLSelectElement>("channels");
const rateSelect = $<HTMLSelectElement>("rate");
const startBtn = $<HTMLButtonElement>("start");
const resetBtn = $<HTMLButtonElement>("reset");
const stopBtn = $<HTMLButtonElement>("stop");
const statusEl = $<HTMLSpanElement>("status");
const targetInput = $<HTMLInputElement>("target");
const ceilingInput = $<HTMLInputElement>("ceiling");
const deltaEl = $<HTMLDivElement>("delta");
const tpCard = $<HTMLDivElement>("tpCard");
const clipFlag = $<HTMLSpanElement>("clipFlag");
const autostartInput = $<HTMLInputElement>("autostart");
const errorBanner = $<HTMLDivElement>("errorBanner");
const errorMessage = $<HTMLSpanElement>("errorMessage");
const errorCopy = $<HTMLButtonElement>("errorCopy");
const errorDismiss = $<HTMLButtonElement>("errorDismiss");
const resetHint = $<HTMLDivElement>("resetHint");
const hintDismiss = $<HTMLButtonElement>("hintDismiss");
const updateCheckBtn = $<HTMLButtonElement>("updateCheck");
const updateBanner = $<HTMLDivElement>("updateBanner");
const updateMessage = $<HTMLSpanElement>("updateMessage");
const updateNotes = $<HTMLSpanElement>("updateNotes");
const updateInstall = $<HTMLButtonElement>("updateInstall");
const updateDismiss = $<HTMLButtonElement>("updateDismiss");
const aboutModal = $<HTMLDivElement>("aboutModal");
const aboutClose = $<HTMLButtonElement>("aboutClose");
const aboutVersion = $<HTMLSpanElement>("aboutVersion");
const aboutAsio = $<HTMLParagraphElement>("aboutAsio");
const guideSelect = $<HTMLSelectElement>("guide");
const maxHoldInput = $<HTMLInputElement>("maxHold");
const maxHoldClearBtn = $<HTMLButtonElement>("maxHoldClear");
const freezeRefBtn = $<HTMLButtonElement>("freezeRef");
const clearRefBtn = $<HTMLButtonElement>("clearRef");
const compactToggle = $<HTMLButtonElement>("compactToggle");
const settingsToggle = $<HTMLButtonElement>("settingsToggle");
const settingsPanel = $<HTMLDivElement>("settingsPanel");
const elapsedEl = $<HTMLSpanElement>("elapsed");
const elapsedTime = $<HTMLSpanElement>("elapsedTime");
const dropFlag = $<HTMLButtonElement>("dropFlag");
const dropBanner = $<HTMLDivElement>("dropBanner");
const dropMessage = $<HTMLSpanElement>("dropMessage");
const dropDismiss = $<HTMLButtonElement>("dropDismiss");
const showMetersInput = $<HTMLInputElement>("showMeters");
const showSpectrumInput = $<HTMLInputElement>("showSpectrum");
const showTpReadoutInput = $<HTMLInputElement>("showTpReadout");
const showMsReadoutsInput = $<HTMLInputElement>("showMsReadouts");
const showSuggestedGainInput = $<HTMLInputElement>("showSuggestedGain");
const ebuTag = $<HTMLSpanElement>("ebuTag");
const meterScaleSelect = $<HTMLSelectElement>("meterScale");
const plots = $<HTMLElement>("plots");
const metersPanel = $<HTMLDivElement>("metersPanel");
const metersWrap = $<HTMLDivElement>("metersWrap");
const spectrumPanel = $<HTMLDivElement>("spectrumPanel");
const maxHoldHint = $<HTMLSpanElement>("maxHoldHint");
const canvas = $<HTMLCanvasElement>("spectrum");
const ctx = canvas.getContext("2d")!;
const metersCanvas = $<HTMLCanvasElement>("meters");
const mctx = metersCanvas.getContext("2d")!;

// Input types that swallow typed characters. Anything else (checkbox, button,
// range, …) leaves plain letters unused, so the letter shortcuts may claim them.
const TEXT_INPUT_TYPES = new Set([
	"text",
	"number",
	"search",
	"email",
	"url",
	"tel",
	"password",
]);

// True when focus sits somewhere that consumes typed characters, i.e. where a
// single-letter shortcut would eat the user's keystroke.
const isTextEntry = (el: HTMLElement | null) =>
	!!el &&
	(el.isContentEditable ||
		!!el.closest("textarea, [role='textbox']") ||
		(el instanceof HTMLInputElement && TEXT_INPUT_TYPES.has(el.type)));

// ---- Persisted settings (tauri-plugin-store) -----------------------------
// Device/channel/rate/target/ceiling/auto-start survive across launches. We
// keep a single JSON store and write the full control state on any change.
let store: Store | null = null;
// Suppresses persistence while we apply restored values to the controls, so
// the act of restoring doesn't immediately rewrite the store.
let restoring = true;
// Saved selections waiting to be reapplied as the device list / config load.
// Each is consumed once and cleared so later user edits use plain defaults.
let pendingDevice: string | undefined;
let pendingChannels: string | undefined;
let pendingRate: number | undefined;
// Whether the saved device is actually present this launch (gates auto-start).
let savedDeviceAvailable = true;
// One-time onboarding: show the "Reset between patches" hint until the user has
// seen it once (dismissed it or used Reset). Persisted so it never nags again.
let resetHintSeen = false;

const numOrNull = (s: string) => {
	const n = parseFloat(s);
	return Number.isFinite(n) ? n : null;
};

async function persist() {
	if (!store || restoring) return;
	try {
		await store.set("device", deviceSelect.value || "");
		await store.set("channels", channelSelect.value);
		await store.set(
			"sampleRate",
			rateSelect.value ? Number(rateSelect.value) : null,
		);
		// On an EBU scale the input shows the pinned −23; save the user's own.
		await store.set(
			"target",
			numOrNull(isEbuScale() ? userTarget : targetInput.value),
		);
		await store.set("ceiling", numOrNull(ceilingInput.value));
		await store.set("autoStart", autostartInput.checked);
		// The max-hold toggle and guide selection persist; the held data and
		// the frozen reference are deliberately session-only.
		await store.set("maxHold", maxHoldOn);
		await store.set("guide", guideKind);
		await store.set("showMeters", showMeters);
		await store.set("showSpectrum", showSpectrum);
		await store.set("showTpReadout", showTpReadout);
		await store.set("showMsReadouts", showMsReadouts);
		await store.set("showSuggestedGain", showSuggestedGain);
		await store.set("meterScale", meterScale);
		await store.set("compact", compact);
		await store.save();
	} catch {
		// Persistence is best-effort; never block metering on a failed write.
	}
}

function fmt(v: number, floor = LOUDNESS_FLOOR): string {
	if (!Number.isFinite(v) || v <= floor) return "−∞";
	return v.toFixed(1);
}

function setStatus(text: string, kind: "ok" | "err" | "idle") {
	statusEl.textContent = text;
	statusEl.className = `status status-${kind}`;
}

// Tauri command rejections are usually plain strings (our Rust commands return
// `Result<_, String>`), but normalize anything else so the user never sees an
// unhelpful "[object Object]".
function errText(e: unknown): string {
	if (typeof e === "string") return e;
	if (e instanceof Error) return e.message;
	if (e && typeof e === "object") {
		const msg = (e as { message?: unknown }).message;
		if (typeof msg === "string") return msg;
		try {
			return JSON.stringify(e);
		} catch {
			/* fall through to String() */
		}
	}
	return String(e);
}

function hideError() {
	errorBanner.hidden = true;
	errorMessage.textContent = "";
}

// Surface a failure the user can actually read, copy, and report. `context` is
// a short label for what was attempted ("Start capture"); the toolbar status
// stays terse while the banner shows the full, selectable detail. Also logs to
// the console so it's recoverable from a dev build / webview inspector.
function reportError(context: string, e: unknown) {
	const detail = errText(e);
	console.error(`${context}:`, e);
	setStatus("error", "err");
	errorMessage.textContent = `${context}: ${detail}`;
	errorBanner.hidden = false;
}

// ---- Self-update (tauri-plugin-updater) ----------------------------------
// On launch and on demand we ask GitHub Releases (via the `latest.json` the
// release workflow publishes) whether a newer signed build exists. If so, a
// banner offers a one-click download + relaunch. The download and minisign
// verification happen in Rust; failures here are non-fatal — being offline, or
// running a dev build with no newer published release, simply leaves the app
// unchanged. `currentUpdate` holds the pending handle between check and install.
let currentUpdate: Update | null = null;
let updateInFlight = false;

function showUpdateBanner(update: Update) {
	updateMessage.textContent = `MeterMaid ${update.version} is available${
		update.currentVersion ? ` (you have ${update.currentVersion})` : ""
	}.`;
	updateNotes.textContent = (update.body ?? "").trim();
	updateNotes.hidden = updateNotes.textContent === "";
	updateBanner.hidden = false;
}

// `manual` distinguishes the user clicking "Check for updates" (which deserves
// visible feedback, including "up to date" and surfaced errors) from the silent
// check on launch (which stays quiet unless an update is actually found).
async function checkForUpdates(manual: boolean) {
	if (updateInFlight) return;
	if (manual) {
		updateCheckBtn.disabled = true;
		updateCheckBtn.textContent = "Checking…";
	}
	try {
		const update = await check();
		if (update) {
			currentUpdate = update;
			showUpdateBanner(update);
		} else if (manual) {
			// Brief inline confirmation; the toolbar status is reserved for capture.
			updateCheckBtn.textContent = "Up to date";
			setTimeout(() => {
				updateCheckBtn.textContent = "Check for updates";
			}, 2000);
		}
	} catch (e) {
		if (manual) reportError("Check for updates", e);
	} finally {
		if (manual) {
			updateCheckBtn.disabled = false;
			if (updateCheckBtn.textContent === "Checking…") {
				updateCheckBtn.textContent = "Check for updates";
			}
		}
	}
}

async function installUpdate() {
	if (!currentUpdate || updateInFlight) return;
	updateInFlight = true;
	updateInstall.disabled = true;
	updateDismiss.disabled = true;
	updateInstall.textContent = "Downloading…";
	try {
		let downloaded = 0;
		let total = 0;
		await currentUpdate.downloadAndInstall((event) => {
			switch (event.event) {
				case "Started":
					total = event.data.contentLength ?? 0;
					break;
				case "Progress":
					downloaded += event.data.chunkLength;
					updateInstall.textContent = total
						? `Downloading… ${Math.round((downloaded / total) * 100)}%`
						: "Downloading…";
					break;
				case "Finished":
					updateInstall.textContent = "Installing…";
					break;
			}
		});
		// On macOS/Linux the installed bundle is staged and we relaunch into it.
		// (On Windows the NSIS installer takes over and exits the app itself.)
		await relaunch();
	} catch (e) {
		reportError("Install update", e);
		updateInFlight = false;
		updateInstall.disabled = false;
		updateDismiss.disabled = false;
		updateInstall.textContent = "Install & Restart";
	}
}

// ---- About dialog --------------------------------------------------------
// A custom, centered in-app dialog opened from the macOS "About MeterMaid" menu
// (via the `menu-about` event). Replaces the native panel so the text can be
// centered and the links are real, clickable links opened in the user's browser
// through the opener plugin.
function showAbout() {
	aboutModal.hidden = false;
}

function hideAbout() {
	aboutModal.hidden = true;
}

function configControlsEnabled(enabled: boolean) {
	deviceSelect.disabled = !enabled;
	channelSelect.disabled = !enabled;
	rateSelect.disabled = !enabled;
}

// Signature of just the default-host (WASAPI/CoreAudio/ALSA) devices, so the
// hotplug poller can skip rebuilding when nothing has changed. Enumerating ASIO
// loads its driver, so we watch only the default host here and do a full
// (ASIO-inclusive) refresh when that topology actually changes.
let lastWasapiSig = "";

// Whether the toolbar is currently showing a device-availability notice (e.g.
// "input device disconnected"). Tracked so we can clear it back to idle once the
// device returns or the user picks another one.
let deviceNotice = false;

function noteDeviceIssue(text: string) {
	deviceNotice = true;
	setStatus(text, "err");
}

// Clear a lingering device notice once the situation resolves. Leaves a real
// error banner (and any active capture status) untouched.
function clearDeviceNotice() {
	if (!deviceNotice) return;
	deviceNotice = false;
	if (!running && errorBanner.hidden) setStatus("stopped", "idle");
}

function deviceSig(devices: DeviceInfo[]): string {
	return devices.map((d) => `${d.isDefault ? "*" : ""}${d.id}`).join("\n");
}

// Display label for a device option. ASIO devices are tagged so they're
// distinguishable from the same hardware's WASAPI endpoint; the default device
// is annotated too.
function deviceLabel(d: DeviceInfo): string {
	if (d.host === "asio") return `${d.name} (ASIO)`;
	return d.isDefault ? `${d.name} (default)` : d.name;
}

function setSettingsOpen(open: boolean) {
	settingsPanel.hidden = !open;
	settingsToggle.setAttribute("aria-expanded", String(open));
}

// (Re)render the device <option>s. If `keep` is the id of a device that's still
// present it stays selected; otherwise the system default (or first device)
// is selected. Shared by the initial load and the hotplug poller.
function renderDeviceOptions(devices: DeviceInfo[], keep: string) {
	deviceSelect.innerHTML = "";
	if (devices.length === 0) {
		const opt = document.createElement("option");
		opt.textContent = "No input devices found";
		opt.disabled = true;
		deviceSelect.append(opt);
		return;
	}
	for (const d of devices) {
		const opt = document.createElement("option");
		opt.value = d.id;
		opt.textContent = deviceLabel(d);
		deviceSelect.append(opt);
	}
	if (keep && devices.some((d) => d.id === keep)) {
		deviceSelect.value = keep;
	} else {
		const def = devices.find((d) => d.isDefault) ?? devices[0];
		deviceSelect.value = def.id;
	}
}

async function loadDevices() {
	try {
		const devices = await invoke<DeviceInfo[]>("list_devices", {
			includeAsio: true,
		});
		renderDeviceOptions(devices, "");
		lastWasapiSig = deviceSig(devices.filter((d) => d.host !== "asio"));
		if (devices.length === 0) return;
		// Restore the saved device if it's still present; otherwise leave the
		// system default selected and surface a notice. When the saved device is
		// gone we also drop the saved channels/rate so the default device gets its
		// own sensible defaults rather than a mismatched selection.
		if (pendingDevice) {
			if (devices.some((d) => d.id === pendingDevice)) {
				deviceSelect.value = pendingDevice;
			} else {
				savedDeviceAvailable = false;
				pendingChannels = undefined;
				pendingRate = undefined;
				noteDeviceIssue("saved device unavailable — using default");
			}
			pendingDevice = undefined;
		}
		await refreshDeviceConfig();
	} catch (e) {
		reportError("List input devices", e);
	}
}

// How often to re-check the input-device list for hotplug changes.
const DEVICE_POLL_MS = 2000;

// cpal exposes no device-change callback, so we poll for USB/audio devices
// being plugged in or removed while the app is idle. We re-list on an interval
// and rebuild the dropdown only when the set actually changes, preserving the
// current selection. Skipped during capture (the config controls are locked
// then) and during restore; a device vanishing mid-capture is already handled
// by the stream-error path.
async function pollDevices() {
	if (running || restoring || deviceSelect.disabled) return;
	// Cheap pass: only the default host (no ASIO driver loading). If the
	// default-host set is unchanged, nothing to do — ASIO devices are stable
	// between these ticks and don't need re-enumerating.
	let wasapi: DeviceInfo[];
	try {
		wasapi = await invoke<DeviceInfo[]>("list_devices", { includeAsio: false });
	} catch {
		return; // Transient failure — try again on the next tick.
	}
	const wasapiSig = deviceSig(wasapi);
	if (wasapiSig === lastWasapiSig) return;
	lastWasapiSig = wasapiSig;
	// Topology changed (e.g. an interface was plugged in) — now do the full,
	// ASIO-inclusive enumeration to rebuild the dropdown.
	let devices: DeviceInfo[];
	try {
		devices = await invoke<DeviceInfo[]>("list_devices", { includeAsio: true });
	} catch {
		return;
	}
	const prev = deviceSelect.value;
	renderDeviceOptions(devices, prev);
	if (deviceSelect.value !== prev) {
		// The selection changed: the previously selected device went away (or the
		// first device just appeared). Resync the channel/rate pickers, and tell
		// the user when an active choice was dropped.
		if (prev) noteDeviceIssue("input device disconnected — using default");
		else clearDeviceNotice();
		await refreshDeviceConfig();
	} else {
		// Selection survived — the device topology changed but our pick is still
		// here (e.g. it was just reconnected). Retire any stale notice.
		clearDeviceNotice();
	}
}

// Build generic channel options: stereo pairs first, then mono channels.
function populateChannels(count: number) {
	channelSelect.innerHTML = "";
	const add = (label: string, indices: number[]) => {
		const opt = document.createElement("option");
		opt.value = indices.join(",");
		opt.textContent = label;
		channelSelect.append(opt);
	};
	for (let i = 0; i + 1 < count; i += 2) {
		add(`Ch ${i + 1}–${i + 2}`, [i, i + 1]);
	}
	for (let i = 0; i < count; i++) {
		add(`Ch ${i + 1} (mono)`, [i]);
	}
	if (count === 0) add("No channels", []);
	channelSelect.selectedIndex = 0; // first stereo pair (Ch 1–2) when available
}

function populateRates(rates: number[], def: number) {
	rateSelect.innerHTML = "";
	for (const r of rates) {
		const opt = document.createElement("option");
		opt.value = String(r);
		opt.textContent = `${r / 1000} kHz`;
		if (r === def) opt.selected = true;
		rateSelect.append(opt);
	}
}

async function refreshDeviceConfig() {
	try {
		const cfg = await invoke<DeviceConfig>("get_device_config", {
			device: deviceSelect.value || null,
		});
		populateChannels(cfg.channels);
		populateRates(cfg.sampleRates, cfg.defaultSampleRate);

		// Reapply saved channel/rate selections, but only if they're still valid
		// for this device — otherwise the defaults chosen above stand. Consumed
		// once: subsequent device switches fall through to plain defaults.
		if (pendingChannels !== undefined) {
			if (
				Array.from(channelSelect.options).some(
					(o) => o.value === pendingChannels,
				)
			) {
				channelSelect.value = pendingChannels;
			}
			pendingChannels = undefined;
		}
		if (pendingRate !== undefined) {
			if (cfg.sampleRates.includes(pendingRate)) {
				rateSelect.value = String(pendingRate);
			}
			pendingRate = undefined;
		}
	} catch (e) {
		reportError("Read device settings", e);
	}
}

async function start() {
	if (capturePending || running) return;
	capturePending = true;
	try {
		const channels = channelSelect.value
			? channelSelect.value.split(",").map(Number)
			: [];
		const sampleRate = rateSelect.value ? Number(rateSelect.value) : null;
		const info = await invoke<StreamInfo>("start_capture", {
			device: deviceSelect.value || null,
			sampleRate,
			channels,
		});
		running = true;
		clipLatched = false;
		latchHoldGeneration = lastGeneration;
		setDropFlag(0);
		resetBallistics();
		restartElapsed();
		// Drop the previous session's spectrum peak-hold so the new capture
		// starts clean rather than under a stale, decaying peak line. The
		// persistent max-hold and frozen reference intentionally survive
		// Stop/Start — they're cleared only by their own controls.
		peaks = [];
		// Reset becomes the in-session primary; Stop is a quiet secondary.
		startBtn.hidden = true;
		resetBtn.hidden = false;
		stopBtn.hidden = false;
		configControlsEnabled(false);
		// The stream's rate is authoritative; re-calibrate the guide if the
		// idle-time guess differed (the per-rate cache makes this cheap).
		if (guideKind && info.sampleRate !== guideRate)
			void refreshGuide(info.sampleRate);
		// Name the metered channels ("Ch 3–4"), not just how many: with several
		// windows open on one interface that is what tells them apart.
		const mode =
			channelSelect.selectedOptions[0]?.textContent ||
			(info.channels === 1 ? "mono" : `${info.channels} ch`);
		setStatus(`${info.sampleRate / 1000} kHz · ${mode}`, "ok");
		hideError();
		maybeShowResetHint();
		requestFrame(); // start the render loop (it self-sustains while running)
	} catch (e) {
		reportError("Start capture", e);
	} finally {
		capturePending = false;
	}
}

// Show the "Reset between patches" hint once, the first time capture starts.
function maybeShowResetHint() {
	if (!resetHintSeen) resetHint.hidden = false;
}

// Hide the hint and remember it's been seen, so it never shows again. Called
// when the user dismisses it or uses Reset for the first time.
async function markResetHintSeen() {
	resetHint.hidden = true;
	if (resetHintSeen) return;
	resetHintSeen = true;
	if (!store) return;
	try {
		await store.set("resetHintSeen", true);
		await store.save();
	} catch {
		// Best-effort; the hint reappearing next session is harmless.
	}
}

// Return the UI to its idle/stopped state. Shared by an explicit Stop and by
// involuntary teardown when the capture device faults.
function teardownRunningUi() {
	running = false;
	latest = null;
	startBtn.hidden = false;
	resetBtn.hidden = true;
	stopBtn.hidden = true;
	// Tuck the hint away with the session; seen-state is untouched so a user who
	// never engaged still gets it next time.
	resetHint.hidden = true;
	elapsedEl.hidden = true;
	setDropFlag(0);
	configControlsEnabled(true);
	requestFrame(); // one final repaint to clear the bars, then the loop idles
}

async function stop() {
	if (capturePending || !running) return;
	capturePending = true;
	try {
		try {
			await invoke("stop_capture");
		} catch (e) {
			reportError("Stop capture", e);
		}
		teardownRunningUi();
		setStatus("stopped", "idle");
	} finally {
		// Mirror start(): a throw in teardown must not latch capture off for
		// the rest of the session, silently killing every later Start/Stop.
		capturePending = false;
	}
}

// The audio engine emits this when the OS reports a fault that ends the
// active stream (e.g. the device is unplugged mid-capture) — recoverable
// advisories like buffer over/underruns are filtered out engine-side
// (is_fatal_stream_error). Tear down and surface why.
function handleStreamError(message: string) {
	if (!running) return;
	void invoke("stop_capture").catch(() => {});
	teardownRunningUi();
	reportError("Audio device", message);
}

// "Measured for 02:34": how long the integrated measurement has been running.
// Timed on the UI side from Start / Reset, so it can lead the engine's own
// window by the few milliseconds a Reset takes to arrive.
function restartElapsed() {
	measureStart = performance.now();
	shownElapsedSec = -1;
	elapsedEl.hidden = false;
	updateElapsed(measureStart);
}

function updateElapsed(now: number) {
	const sec = Math.max(0, Math.floor((now - measureStart) / 1000));
	if (sec === shownElapsedSec) return; // touch the DOM once a second, not per frame
	shownElapsedSec = sec;
	const pad = (n: number) => String(n).padStart(2, "0");
	const h = Math.floor(sec / 3600);
	const ms = `${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
	elapsedTime.textContent = h > 0 ? `${h}:${ms}` : ms;
}

// Drop the meter ballistics (true-peak release, loudness markers) so a new
// measurement doesn't start under the previous one's decaying values.
function resetBallistics() {
	displayedPeaks = [];
	tpMarkers = [];
	mMarker = { value: LOUDNESS_FLOOR, heldSec: 0 };
	sMarker = LOUDNESS_FLOOR;
	lastPeakTs = 0;
}

function updateReadouts(m: Metrics) {
	// Live true peak with release ballistics; held max from the engine.
	const now = performance.now();
	const dt = lastPeakTs ? Math.min((now - lastPeakTs) / 1000, MAX_TICK_SEC) : 0;
	lastPeakTs = now;
	const release = (live: number, shown: number) =>
		live > shown ? live : Math.max(live, shown - PEAK_RELEASE_DB_PER_SEC * dt);
	displayedPeaks = m.truePeakChDb.map((live, c) =>
		release(live, displayedPeaks[c] ?? PEAK_FLOOR),
	);

	// Peak-hold markers: jump up with the level, hold, then fall back to it.
	const holdFall = (
		live: number,
		mark: HoldMarker | undefined,
		fallPerSec: number,
	): HoldMarker => {
		if (!mark || live >= mark.value) return { value: live, heldSec: 0 };
		const heldSec = mark.heldSec + dt;
		return {
			value:
				heldSec > MARKER_HOLD_SEC
					? Math.max(live, mark.value - fallPerSec * dt)
					: mark.value,
			heldSec,
		};
	};
	tpMarkers = m.truePeakChDb.map((live, c) =>
		holdFall(live, tpMarkers[c], TP_MARKER_FALL_DB_PER_SEC),
	);
	mMarker = holdFall(m.momentary, mMarker, M_MARKER_FALL_LU_PER_SEC);
	// Short-term marker: ease toward the bar; snap when there is nothing to
	// ease from (first frame, or silence on either side).
	sMarker =
		dt === 0 || sMarker <= LOUDNESS_FLOOR || m.shortTerm <= LOUDNESS_FLOOR
			? m.shortTerm
			: sMarker +
				(m.shortTerm - sMarker) * (1 - Math.exp(-dt / S_MARKER_TAU_SEC));

	// The Momentary and Short-term numbers show their marker, not the raw
	// value, so they change slowly enough to read.
	$("integrated").textContent = fmt(m.integrated);
	$("shortTerm").textContent = fmt(sMarker);
	$("momentary").textContent = fmt(mMarker.value);
	$("lra").textContent = m.lra > 0 ? m.lra.toFixed(1) : "0.0";
	// Like the loudness numbers, the true-peak number shows the marker (the
	// louder channel's), so it holds long enough to read.
	$("truePeak").textContent = fmt(
		Math.max(PEAK_FLOOR, ...tpMarkers.map((t) => t.value)),
		PEAK_FLOOR,
	);
	$("truePeakMax").textContent = fmt(m.truePeakMaxDb, PEAK_FLOOR);

	// Clip indicator latches once the held max crosses the ceiling — but only
	// for metrics computed after the latest Reset/Start (see latchHoldGeneration).
	lastGeneration = m.generation;
	const ceiling = parseFloat(ceilingInput.value);
	if (
		m.generation > latchHoldGeneration &&
		Number.isFinite(ceiling) &&
		m.truePeakMaxDb >= ceiling
	)
		clipLatched = true;
	tpCard.classList.toggle("clipping", clipLatched);
	clipFlag.classList.toggle("on", clipLatched);

	// Dropped-audio warning. The engine's tally is cumulative for the
	// measurement, so it latches by itself; a stale frame from before the
	// latest Reset/Start still carries the old tally, so it's ignored.
	setDropFlag(m.generation > latchHoldGeneration ? m.droppedMs : 0);

	const target = parseFloat(targetInput.value);
	if (Number.isFinite(target) && m.integrated > LOUDNESS_FLOOR) {
		const gain = target - m.integrated;
		const sign = gain >= 0 ? "+" : "−";
		deltaEl.innerHTML = `<span class="delta-label">Suggested gain</span> <strong>${sign}${Math.abs(gain).toFixed(1)} dB</strong>`;
		deltaEl.classList.toggle("hot", Math.abs(gain) > TARGET_TOLERANCE_LU);
	} else {
		deltaEl.innerHTML = `<span class="delta-label">Suggested gain</span> <strong>—</strong>`;
		deltaEl.classList.remove("hot");
	}
}

function syncCanvas(c: HTMLCanvasElement, cx: CanvasRenderingContext2D) {
	const dpr = window.devicePixelRatio || 1;
	const rect = c.getBoundingClientRect();
	const w = Math.max(1, Math.round(rect.width * dpr));
	const h = Math.max(1, Math.round(rect.height * dpr));
	// Skip when nothing changed — assigning canvas.width/height clears the buffer
	// even if the value is identical, and the ResizeObserver below fires an
	// initial observation plus every layout tick, so guard against pointless work.
	if (w === c.width && h === c.height) return;
	c.width = w;
	c.height = h;
	cx.setTransform(dpr, 0, 0, dpr, 0, 0);
	// Repaint at the new size; while idle the loop is stopped, so without this
	// the canvas would stay blank/stretched until the next capture.
	requestFrame();
}

function resizeCanvas() {
	syncMeterHeads();
	syncCanvas(canvas, ctx);
	syncCanvas(metersCanvas, mctx);
}

// Size the readouts above the bars to their column: large when there is room,
// abbreviated (TP / M / S / I) once the full names no longer fit.
// The grid also mirrors the canvas: one column per bar (the True Peak head
// spans its per-channel bars) and the same right gutter as the LU axis.
function syncMeterHeads() {
	headTpBars = tpBarCount();
	headLuAxis = luScale() !== null;
	metersPanel.style.setProperty("--meter-cols", String(headTpBars + 3));
	metersPanel.style.setProperty("--tp-span", String(headTpBars));
	metersPanel.classList.toggle("lu-axis", headLuAxis);
	// Measure a real column (the grid's gutters vary with the scale), not the
	// panel: the full names need ~90px before they run into their neighbours.
	const col = tpCard.getBoundingClientRect().width / headTpBars;
	metersPanel.classList.toggle("wide", col >= 142);
	metersPanel.classList.toggle("tight", col < 90);
}

// What the readout grid was last laid out for; drawMeters re-syncs on a change.
let headTpBars = 1;
let headLuAxis = false;

// One true-peak bar per metered channel: from the live metrics while
// capturing, otherwise from the channel picker so the idle layout matches.
function tpBarCount(): number {
	const n =
		latest?.truePeakChDb?.length ||
		(channelSelect.value ? channelSelect.value.split(",").length : 1);
	return Math.max(1, n);
}

// The LU scale in effect, or null on the full-range scale. An LU scale needs
// a Target to hang 0 LU on, so it falls back to full range without one.
function luScale() {
	if (meterScale === "full") return null;
	return Number.isFinite(parseFloat(targetInput.value))
		? LU_SCALES[meterScale]
		: null;
}

function isEbuScale(): boolean {
	return meterScale === "ebu9" || meterScale === "ebu18";
}

// The Target as the user set it. On an EBU scale the input is pinned to −23
// and locked; this is what comes back when they leave it (and what persists).
let userTarget = targetInput.value;

// Pin and lock the Target on an EBU scale; restore the user's own otherwise.
function syncTargetLock() {
	const ebu = isEbuScale();
	if (ebu) targetInput.value = String(EBU_TARGET_LUFS);
	else if (targetInput.disabled) targetInput.value = userTarget;
	targetInput.disabled = ebu;
	const field = targetInput.closest(".num-field");
	field?.classList.toggle("locked", ebu);
	for (const btn of field?.querySelectorAll<HTMLButtonElement>(".num-step") ??
		[])
		btn.disabled = ebu;
	ebuTag.hidden = !ebu;
}

// Show/hide the two plots and apply compact view. The readouts stay put when
// the bars are hidden. Syncing the backing stores here (rather than waiting
// for the ResizeObserver) avoids a blank frame when a plot is revealed or the
// meters widen to fill the row.
function applyView() {
	metersWrap.hidden = !showMeters;
	spectrumPanel.hidden = !showSpectrum;
	// The max-hold shortcut is only worth advertising with the spectrum up.
	maxHoldHint.hidden = !showSpectrum;
	plots.classList.toggle("no-bars", !showMeters);
	metersPanel.classList.toggle("no-tp-readout", !showTpReadout);
	metersPanel.classList.toggle("no-ms-readouts", !showMsReadouts);
	deltaEl.hidden = !showSuggestedGain;
	// The Reset hint is about settling the suggested gain; it goes with it.
	document.body.classList.toggle("no-suggested-gain", !showSuggestedGain);
	document.body.classList.toggle("compact", compact);
	compactToggle.textContent = compact ? "Expand" : "Compact";
	compactToggle.setAttribute("aria-pressed", String(compact));
	resizeCanvas();
	requestFrame();
}

// Reference grid lines at musically useful frequencies. `major` ticks get a
// brighter line plus a text label; the rest are faint, unlabeled minor ticks
// that help pinpoint which frequency is spiking without cluttering the axis.
const GRID_HZ: { hz: number; major: boolean }[] = [
	{ hz: 20, major: true },
	{ hz: 30, major: false },
	{ hz: 40, major: false },
	{ hz: 50, major: true },
	{ hz: 60, major: false },
	{ hz: 80, major: false },
	{ hz: 100, major: true },
	{ hz: 150, major: false },
	{ hz: 200, major: true },
	{ hz: 300, major: false },
	{ hz: 400, major: false },
	{ hz: 500, major: true },
	{ hz: 700, major: false },
	{ hz: 1000, major: true },
	{ hz: 1500, major: false },
	{ hz: 2000, major: true },
	{ hz: 3000, major: false },
	{ hz: 4000, major: false },
	{ hz: 5000, major: true },
	{ hz: 7000, major: false },
	{ hz: 10000, major: true },
	{ hz: 15000, major: true },
	{ hz: 20000, major: true },
];

function fmtHz(hz: number): string {
	if (hz < 1000) return `${hz}`;
	const k = hz / 1000;
	return `${Number.isInteger(k) ? k : k.toFixed(1)}k`;
}

function hzToX(hz: number, w: number, nyquist: number): number {
	const fLo = 20;
	const fHi = Math.min(20000, nyquist);
	const t = Math.log(hz / fLo) / Math.log(fHi / fLo);
	return t * w;
}

// Gutters reserved outside the plot area so axis labels stay legible — the
// bars never draw over them. Left holds the dB scale, bottom the frequencies.
const PLOT_PAD_LEFT = 28;
const PLOT_PAD_BOTTOM = 14;
const PLOT_PAD_TOP = 4;
const PLOT_PAD_RIGHT = 14;

// Hold state is tracked apart from drawing so that hiding the spectrum (or a
// throttled render loop) never leaves a gap in it.

// Persistent max-hold: fed from every meter-update, so it sees each emitted
// spectrum whether or not a frame is drawn for it.
function trackMaxHold(spec: number[]) {
	const n = spec.length;
	if (maxPeaks.length !== n) maxPeaks = new Array(n).fill(SPECTRUM_FLOOR);
	// The persistent max accumulates only while its toggle is on, so
	// enabling it holds from "now" rather than from unseen history.
	if (!maxHoldOn) return;
	for (let i = 0; i < n; i++) {
		const db = Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i]));
		if (db > maxPeaks[i]) maxPeaks[i] = db;
	}
}

// Decaying peak-hold: advanced once per frame (it needs the frame delta).
function trackPeakHold(dt: number) {
	const spec = latest?.spectrum;
	if (!spec || spec.length === 0) return;
	const n = spec.length;
	if (peaks.length !== n) peaks = new Array(n).fill(SPECTRUM_FLOOR);
	for (let i = 0; i < n; i++) {
		const db = Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i]));
		if (db > peaks[i]) peaks[i] = db;
		else
			peaks[i] = Math.max(
				SPECTRUM_FLOOR,
				peaks[i] - SPECTRUM_PEAK_DECAY_DB_PER_SEC * dt,
			);
	}
}

function drawSpectrum() {
	const w = canvas.clientWidth;
	const h = canvas.clientHeight;
	ctx.clearRect(0, 0, w, h);

	ctx.fillStyle = "#0c0e13";
	ctx.fillRect(0, 0, w, h);

	// Inner plot rectangle; everything data-driven is drawn inside this.
	const pl = PLOT_PAD_LEFT;
	const pt = PLOT_PAD_TOP;
	const pw = Math.max(1, w - PLOT_PAD_LEFT - PLOT_PAD_RIGHT);
	const ph = Math.max(1, h - PLOT_PAD_TOP - PLOT_PAD_BOTTOM);
	const pb = pt + ph; // plot bottom

	const nyquist = latest ? latest.sampleRate / 2 : 24000;
	const toY = (db: number) =>
		pt + ((SPECTRUM_TOP - db) / (SPECTRUM_TOP - SPECTRUM_FLOOR)) * ph;

	ctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
	ctx.lineWidth = 1;

	// dB grid lines + labels in the left gutter
	ctx.strokeStyle = "rgba(255,255,255,0.05)";
	ctx.textBaseline = "middle";
	ctx.textAlign = "right";
	for (let db = SPECTRUM_TOP; db >= SPECTRUM_FLOOR; db -= 20) {
		const y = toY(db);
		ctx.beginPath();
		ctx.moveTo(pl, y + 0.5);
		ctx.lineTo(pl + pw, y + 0.5);
		ctx.stroke();
		ctx.fillStyle = "rgba(255,255,255,0.32)";
		ctx.fillText(`${db}`, pl - 4, y);
	}

	// frequency grid lines + labels in the bottom gutter
	ctx.textBaseline = "alphabetic";
	ctx.textAlign = "center";
	let lastLabelX = -Infinity;
	for (const { hz, major } of GRID_HZ) {
		if (hz >= nyquist) continue;
		const x = pl + hzToX(hz, pw, nyquist);
		ctx.strokeStyle = major
			? "rgba(255,255,255,0.10)"
			: "rgba(255,255,255,0.04)";
		ctx.beginPath();
		ctx.moveTo(x + 0.5, pt);
		ctx.lineTo(x + 0.5, pb);
		ctx.stroke();
		// Only label major ticks, and skip any that would crowd the previous label
		// (the log scale compresses the high end where labels would otherwise overlap).
		if (major && x - lastLabelX >= 24) {
			ctx.fillStyle = "rgba(255,255,255,0.5)";
			ctx.fillText(fmtHz(hz), x, h - 3);
			lastLabelX = x;
		}
	}
	ctx.textAlign = "left";

	// Calibrated noise guide, re-anchored to the Target loudness each frame.
	// Drawn first: it's the most background-y of the overlays.
	if (guideCurve && guideCurve.length > 0) {
		strokeBandCurve(
			guideCurve,
			pl,
			pw,
			toY,
			"rgba(110, 168, 254, 0.6)",
			1.5,
			guideOffsetDb(),
		);
	}

	// Frozen reference curve: drawn before the bars so it reads as a
	// background guide the live spectrum is compared against.
	if (refCurve && refCurve.length > 0) {
		strokeBandCurve(refCurve, pl, pw, toY, "rgba(242, 193, 78, 0.6)", 1.5);
	}

	const ceil = parseFloat(ceilingInput.value);
	const hasCeil =
		Number.isFinite(ceil) && ceil <= SPECTRUM_TOP && ceil >= SPECTRUM_FLOOR;

	const spec = latest?.spectrum;
	if (spec && spec.length > 0) {
		const n = spec.length;
		const barW = pw / n;

		const grad = ctx.createLinearGradient(0, pt, 0, pb);
		grad.addColorStop(0, "#ff5d5d");
		grad.addColorStop(0.35, "#ffd24a");
		grad.addColorStop(0.7, "#54e08a");
		grad.addColorStop(1, "#2a9d8f");

		for (let i = 0; i < n; i++) {
			const db = Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i]));
			const y = toY(db);
			// Bands over the clip ceiling render hot instead of the gradient.
			ctx.fillStyle = hasCeil && spec[i] >= ceil ? "#ff5d5d" : grad;
			ctx.fillRect(pl + i * barW, y, barW - 1, pb - y);
		}

		ctx.fillStyle = "rgba(255,255,255,0.75)";
		for (let i = 0; i < Math.min(n, peaks.length); i++) {
			const y = toY(peaks[i]);
			ctx.fillRect(pl + i * barW, y - 1, barW - 1, 2);
		}
	}

	// Persistent max-hold: a connected solid line, distinct from the decaying
	// peak-hold's translucent per-band ticks. It survives Stop/Start, so it is
	// drawn even while idle (latest === null).
	if (maxHoldOn && maxPeaks.length > 0) {
		strokeBandCurve(maxPeaks, pl, pw, toY, "#ffffff", 2);
	}

	// Clip-ceiling reference line. The spectrum Y-axis and the ceiling are both
	// dBFS-family quantities — unlike the LUFS target, which deliberately isn't
	// drawn here (it's a different, time-averaged unit).
	if (hasCeil) {
		const y = toY(ceil);
		ctx.strokeStyle = "rgba(255, 93, 93, 0.8)";
		ctx.setLineDash([4, 3]);
		ctx.beginPath();
		ctx.moveTo(pl, y + 0.5);
		ctx.lineTo(pl + pw, y + 0.5);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillStyle = "rgba(255, 93, 93, 0.9)";
		ctx.textAlign = "right";
		// Near the plot top (the common −1 dBTP case) a label above the line
		// would clip against the canvas edge — drop it below the line instead.
		const labelY = y - 4 < pt + 10 ? y + 12 : y - 4;
		ctx.fillText(`${ceil} ceil`, pl + pw - 2, labelY);
		ctx.textAlign = "left";
	}

	drawHover(spec, pl, pt, pw, pb, nyquist, toY);
}

// Polyline through the log-band centers; shared by the persistent max-hold and
// the frozen reference curve.
function strokeBandCurve(
	vals: number[],
	pl: number,
	pw: number,
	toY: (db: number) => number,
	style: string,
	width: number,
	offset = 0,
) {
	const step = pw / vals.length;
	ctx.strokeStyle = style;
	ctx.lineWidth = width;
	ctx.beginPath();
	for (let i = 0; i < vals.length; i++) {
		const db = Math.max(
			SPECTRUM_FLOOR,
			Math.min(SPECTRUM_TOP, vals[i] + offset),
		);
		const x = pl + (i + 0.5) * step;
		if (i === 0) ctx.moveTo(x, toY(db));
		else ctx.lineTo(x, toY(db));
	}
	ctx.stroke();
	ctx.lineWidth = 1; // restore the grid default
}

// Crosshair + frequency/level readout at the cursor. Drawn last so it sits on
// top of everything; also works while idle, where the max-hold and reference
// curves (which survive teardown) are still readable.
function drawHover(
	spec: number[] | undefined,
	pl: number,
	pt: number,
	pw: number,
	pb: number,
	nyquist: number,
	toY: (db: number) => number,
) {
	if (!hover) return;
	const { x, y } = hover;
	if (x < pl || x > pl + pw || y < pt || y > pb) return;

	// Inverse of hzToX: the continuous frequency under the cursor.
	const fLo = 20;
	const fHi = Math.min(20000, nyquist);
	const t = (x - pl) / pw;
	const hz = fLo * Math.exp(Math.log(fHi / fLo) * t);
	const lines: string[] = [
		hz < 1000 ? `${Math.round(hz)} Hz` : `${(hz / 1000).toFixed(2)} kHz`,
	];

	// Band readouts come from whatever data exists: the live spectrum while
	// running, the max-hold / reference curves while idle.
	const nBands =
		spec?.length ??
		(maxPeaks.length || (refCurve?.length ?? guideCurve?.length ?? 0));
	let dotY: number | null = null;
	if (nBands > 0) {
		const i = Math.min(nBands - 1, Math.max(0, Math.floor(t * nBands)));
		if (spec) {
			lines.push(`${fmt(spec[i], SPECTRUM_FLOOR)} dB`);
			dotY = toY(Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i])));
		}
		if (maxHoldOn && maxPeaks.length === nBands && maxPeaks[i] > SPECTRUM_FLOOR)
			lines.push(`max ${maxPeaks[i].toFixed(1)}`);
		if (refCurve?.length === nBands && refCurve[i] > SPECTRUM_FLOOR)
			lines.push(`ref ${refCurve[i].toFixed(1)}`);
		if (guideCurve?.length === nBands) {
			const g = guideCurve[i] + guideOffsetDb();
			if (g > SPECTRUM_FLOOR) lines.push(`guide ${g.toFixed(1)}`);
		}
	}

	ctx.strokeStyle = "rgba(255,255,255,0.25)";
	ctx.beginPath();
	ctx.moveTo(x + 0.5, pt);
	ctx.lineTo(x + 0.5, pb);
	ctx.stroke();
	if (dotY !== null) {
		ctx.fillStyle = "#fff";
		ctx.beginPath();
		ctx.arc(x, dotY, 2.5, 0, Math.PI * 2);
		ctx.fill();
	}

	// Readout box, offset from the cursor and clamped inside the plot rect
	// (flips to the left of the cursor near the right edge).
	const lineH = 13;
	let boxW = 0;
	for (const s of lines) boxW = Math.max(boxW, ctx.measureText(s).width);
	boxW += 12;
	const boxH = lines.length * lineH + 8;
	let bx = x + 12;
	if (bx + boxW > pl + pw) bx = x - 12 - boxW;
	bx = Math.max(pl, Math.min(bx, pl + pw - boxW));
	const by = Math.max(pt, Math.min(y + 12, pb - boxH));
	ctx.fillStyle = "rgba(12, 14, 19, 0.92)";
	ctx.fillRect(bx, by, boxW, boxH);
	ctx.strokeStyle = "rgba(255,255,255,0.18)";
	ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
	ctx.fillStyle = "rgba(255,255,255,0.85)";
	ctx.textBaseline = "middle";
	for (let l = 0; l < lines.length; l++) {
		ctx.fillText(lines[l], bx + 6, by + 4 + lineH * l + lineH / 2);
	}
	ctx.textBaseline = "alphabetic";
}

// ---- Bar meters -------------------------------------------------------------
// Vertical Integrated / Short-term / Momentary loudness bars plus a true-peak
// bar, on one shared dB scale, each under its numeric readout (.meter-heads).
// Bars are the meter green; the part of a loudness bar above the Target turns
// amber, and the part of the true-peak bar above the clip ceiling turns red.
// METER_PAD_RIGHT and PLOT_PAD_LEFT are mirrored by .meter-heads' padding in
// styles.css so the readouts line up with the bars.
const METER_PAD_TOP = 6;
const METER_PAD_BOTTOM = 6;
const METER_PAD_BOTTOM_LABELS = 16; // room for the L / R and EBU labels under the bars
const METER_PAD_RIGHT = 6;
const METER_PAD_RIGHT_LU = 26; // room for the LU scale (.lu-axis in styles.css)
const METER_MAX_BAR_W = 120;
const METER_GREEN = "#54e08a";
const METER_AMBER = "#f2c14e";
const METER_RED = "#ff5d5d";

function drawMeters() {
	const nTp = tpBarCount();
	const target = parseFloat(targetInput.value);
	const lu = luScale();
	if (nTp !== headTpBars || (lu !== null) !== headLuAxis) syncMeterHeads();

	const w = metersCanvas.clientWidth;
	const h = metersCanvas.clientHeight;
	mctx.clearRect(0, 0, w, h);

	mctx.fillStyle = "#0c0e13";
	mctx.fillRect(0, 0, w, h);

	const padR = lu ? METER_PAD_RIGHT_LU : METER_PAD_RIGHT;
	const ebu = lu !== null && isEbuScale();
	const padB = nTp > 1 || ebu ? METER_PAD_BOTTOM_LABELS : METER_PAD_BOTTOM;
	const pl = PLOT_PAD_LEFT;
	const pt = METER_PAD_TOP;
	const pw = Math.max(1, w - PLOT_PAD_LEFT - padR);
	const ph = Math.max(1, h - METER_PAD_TOP - padB);
	const pb = pt + ph;

	// Two axes share the plot height: dB on the left (always the true-peak
	// bars; the loudness bars too on the full-range scale) and, on an LU
	// scale, LU around the Target on the right for the loudness bars.
	type Axis = { top: number; floor: number };
	const dbAxis: Axis = { top: METER_TOP, floor: METER_FLOOR };
	const loudAxis: Axis = lu
		? { top: target + lu.top, floor: target + lu.floor }
		: dbAxis;
	const toY = (axis: Axis, v: number) =>
		pt +
		((axis.top - Math.max(axis.floor, Math.min(axis.top, v))) /
			(axis.top - axis.floor)) *
			ph;

	const slot = pw / (nTp + 3);
	const barW = Math.max(2, Math.min(slot * 0.62, METER_MAX_BAR_W));
	const tpW = slot * nTp; // true-peak bars come first; loudness bars follow
	const loudX = pl + tpW;
	const loudW = slot * 3;

	mctx.font = '10px "JetBrains Mono", ui-monospace, monospace';
	mctx.lineWidth = 1;
	mctx.textBaseline = "middle";
	const MIN_LABEL_GAP = 13; // px between scale labels before thinning them
	const gridLine = (x0: number, x1: number, y: number) => {
		mctx.strokeStyle = "rgba(255,255,255,0.05)";
		mctx.beginPath();
		mctx.moveTo(x0, y + 0.5);
		mctx.lineTo(x1, y + 0.5);
		mctx.stroke();
	};

	// dB grid lines + labels in the left gutter: every 5 dB when there is room.
	const dbStep = (ph * 5) / (METER_TOP - METER_FLOOR) >= MIN_LABEL_GAP ? 5 : 10;
	const dbGridRight = lu ? loudX : pl + pw;
	mctx.textAlign = "right";
	mctx.fillStyle = "rgba(255,255,255,0.32)";
	for (let db = 0; db >= METER_FLOOR; db -= dbStep) {
		const y = toY(dbAxis, db);
		gridLine(pl, dbGridRight, y);
		mctx.fillText(`${db}`, pl - 4, y);
	}
	// The top of the scale, when its label clears the 0 beneath it.
	if (toY(dbAxis, 0) - pt >= MIN_LABEL_GAP - 2)
		mctx.fillText(`+${METER_TOP}`, pl - 4, pt);

	// LU grid lines + labels in the right gutter, on multiples of the step so
	// 0 LU (the Target) is always one of them.
	if (lu) {
		let step: number = lu.step;
		while ((ph * step) / (lu.top - lu.floor) < MIN_LABEL_GAP) step *= 2;
		mctx.textAlign = "left";
		for (let v = Math.ceil(lu.floor / step) * step; v <= lu.top; v += step) {
			const y = toY(loudAxis, target + v);
			gridLine(loudX, pl + pw, y);
			mctx.fillStyle = `rgba(255,255,255,${v === 0 ? 0.6 : 0.32})`;
			mctx.fillText(v > 0 ? `+${v}` : `${v}`, pl + pw + 4, y);
		}
	}

	const hasTarget = lu
		? true
		: Number.isFinite(target) && target < METER_TOP && target > METER_FLOOR;
	const ceil = parseFloat(ceilingInput.value);
	const hasCeil =
		Number.isFinite(ceil) && ceil <= METER_TOP && ceil >= METER_FLOOR;

	// Same green as the spectrum bars' lower range, anchored to the scale so
	// every bar shades identically at a given level.
	const green = mctx.createLinearGradient(0, pb, 0, pt);
	green.addColorStop(0, "#2a9d8f");
	green.addColorStop(1, METER_GREEN);

	// A bar is filled zone by zone, bottom up; `mark` is the flat colour a
	// marker takes while it sits in that zone.
	type Zone = { upTo: number; fill: string | CanvasGradient; mark: string };
	const greenTo = (upTo: number): Zone => ({
		upTo,
		fill: green,
		mark: METER_GREEN,
	});
	const loudZones: Zone[] = lu
		? [
				greenTo(target - LU_ON_TARGET),
				{ upTo: target + LU_ON_TARGET, fill: METER_AMBER, mark: METER_AMBER },
				{ upTo: Infinity, fill: METER_RED, mark: METER_RED },
			]
		: hasTarget
			? [
					greenTo(target),
					{ upTo: Infinity, fill: METER_AMBER, mark: METER_AMBER },
				]
			: [greenTo(Infinity)];
	const peakZones: Zone[] = [
		greenTo(hasCeil ? ceil : 0),
		{ upTo: Infinity, fill: METER_RED, mark: METER_RED },
	];

	// Same order as the readouts above, fastest to slowest: True Peak (one bar
	// per channel), Momentary, Short-term, Integrated.
	interface Bar {
		value: number | undefined;
		axis: Axis;
		zones: Zone[];
		marker?: { value: number; onBar: boolean };
		label?: string; // under the bar
	}
	const bars: Bar[] = [];
	for (let c = 0; c < nTp; c++) {
		bars.push({
			value: latest ? displayedPeaks[c] : undefined,
			axis: dbAxis,
			zones: peakZones,
			marker:
				latest && tpMarkers[c]
					? { value: tpMarkers[c].value, onBar: false }
					: undefined,
			label: nTp === 2 ? "LR"[c] : nTp > 2 ? `${c + 1}` : undefined,
		});
	}
	bars.push(
		{
			value: latest?.momentary,
			axis: loudAxis,
			zones: loudZones,
			marker: latest ? { value: mMarker.value, onBar: false } : undefined,
		},
		{
			value: latest?.shortTerm,
			axis: loudAxis,
			zones: loudZones,
			marker: latest ? { value: sMarker, onBar: true } : undefined,
		},
		{ value: latest?.integrated, axis: loudAxis, zones: loudZones },
	);

	// Faint divider: the true-peak bars are a different quantity (dBTP, not LUFS).
	mctx.strokeStyle = "rgba(255,255,255,0.10)";
	mctx.beginPath();
	mctx.moveTo(Math.round(loudX) + 0.5, pt);
	mctx.lineTo(Math.round(loudX) + 0.5, pb);
	mctx.stroke();

	for (let i = 0; i < bars.length; i++) {
		const { value, axis, zones, marker, label } = bars[i];
		const x = pl + (i + 0.5) * slot - barW / 2;

		mctx.fillStyle = "rgba(255,255,255,0.04)";
		mctx.fillRect(x, pt, barW, ph);

		if (value !== undefined && Number.isFinite(value) && value > axis.floor) {
			const top = Math.min(value, axis.top);
			let lo = axis.floor;
			for (const zone of zones) {
				const hi = Math.min(zone.upTo, top);
				if (hi > lo) {
					mctx.fillStyle = zone.fill;
					mctx.fillRect(x, toY(axis, hi), barW, toY(axis, lo) - toY(axis, hi));
					lo = hi;
				}
				if (lo >= top) break;
			}
		}

		// Markers: a solid pill in its zone's colour. The true-peak and
		// Momentary peak holds never sit below their bar top; the slow Short-term follower
		// can, so it gets a dark edge to stay legible against the bar.
		if (marker && marker.value > axis.floor) {
			const y = Math.round(toY(axis, marker.value));
			if (marker.onBar) {
				mctx.fillStyle = "rgba(12, 14, 19, 0.9)";
				mctx.fillRect(x, y - 2.5, barW, 5);
			}
			const zone = zones.find((z) => marker.value <= z.upTo);
			mctx.fillStyle = zone ? zone.mark : METER_GREEN;
			mctx.fillRect(x, y - 1.5, barW, 3);
		}

		if (label) {
			mctx.fillStyle = "rgba(255,255,255,0.45)";
			mctx.textAlign = "center";
			mctx.fillText(label, x + barW / 2, pb + padB / 2 + 1);
		}
	}

	// Name the mode under the loudness bars, so it shows in compact view too.
	if (ebu && lu) {
		const text = [`EBU R 128 · +${lu.top} scale`, `EBU +${lu.top}`].find(
			(t) => mctx.measureText(t).width <= loudW - 8,
		);
		if (text) {
			mctx.fillStyle = "rgba(110, 168, 254, 0.9)";
			mctx.textAlign = "center";
			mctx.fillText(text, loudX + loudW / 2, pb + padB / 2 + 1);
		}
	}

	// Target line across the loudness bars, ceiling line across the true peak.
	// Each label sits in a gap beside a bar — between Short-term and Integrated
	// for the target; for the ceiling, between the two true-peak bars, or right
	// of a lone one — never on a bar, where it would hide the bar's top edge
	// right at the limit.
	const gutter = (slot - barW) / 2;
	if (hasTarget) {
		meterLimitLine(
			loudX,
			loudW,
			toY(loudAxis, target),
			pt,
			"rgba(110, 168, 254, 0.95)",
			[`target ${target} LUFS`, `target ${target}`, `${target}`],
			loudX + slot * 2 - gutter,
			gutter * 2,
		);
	}
	if (hasCeil) {
		meterLimitLine(
			pl,
			tpW,
			toY(dbAxis, ceil),
			pt,
			"rgba(255, 93, 93, 0.95)",
			[`ceiling ${ceil} dBTP`, `ceiling ${ceil}`, `${ceil}`],
			nTp > 1 ? pl + slot - gutter : loudX - gutter,
			nTp > 1 ? gutter * 2 : gutter,
		);
	}
}

// Dashed limit line spanning [x, x + width], labelled on a dark tag centered
// in the bar-free gap [gapX, gapX + gapW]. `labels` runs longest to shortest;
// the first one that fits the gap is used, and none is drawn if none fits.
function meterLimitLine(
	x: number,
	width: number,
	yRaw: number,
	plotTop: number,
	color: string,
	labels: string[],
	gapX: number,
	gapW: number,
) {
	const y = Math.round(yRaw) + 0.5;
	mctx.strokeStyle = color;
	mctx.setLineDash([4, 3]);
	mctx.beginPath();
	mctx.moveTo(x, y);
	mctx.lineTo(x + width, y);
	mctx.stroke();
	mctx.setLineDash([]);

	const text = labels.find((t) => mctx.measureText(t).width + 6 <= gapW);
	if (!text) return;
	const tagW = mctx.measureText(text).width + 6;
	const tagH = 13;
	const left = Math.round(gapX + (gapW - tagW) / 2);
	// Above the line, unless that would run off the top of the plot.
	const top = y - 3 - tagH < plotTop ? y + 3 : y - 3 - tagH;
	mctx.fillStyle = "rgba(12, 14, 19, 0.88)";
	mctx.fillRect(left, top, tagW, tagH);
	mctx.fillStyle = color;
	mctx.textAlign = "left";
	mctx.textBaseline = "middle";
	mctx.fillText(text, left + 3, top + tagH / 2 + 0.5);
}

let rafPending = false;

// Schedule a single repaint of the plots, coalescing repeated requests within the
// same frame. While capturing, `frame` re-schedules itself for smooth
// animation; when idle it draws once and stops, so the canvas isn't redrawn at
// the display refresh rate for a static, data-less plot — that idle redraw was
// burning several percent CPU (and GPU) for nothing while metering was stopped.
function requestFrame() {
	if (rafPending) return;
	rafPending = true;
	requestAnimationFrame(frame);
}

function frame(now: number) {
	rafPending = false;
	const dt = lastFrameTs
		? Math.min((now - lastFrameTs) / 1000, MAX_TICK_SEC)
		: 0;
	lastFrameTs = now;
	trackPeakHold(dt);
	if (running) updateElapsed(now);
	if (showSpectrum) drawSpectrum();
	if (showMeters) drawMeters();
	// Keep animating only while capturing (live bars + peak-hold decay). Idle,
	// the plot is static, so stop until a state change requests a repaint.
	if (running) {
		requestFrame();
	} else {
		lastFrameTs = 0; // next repaint starts fresh (dt = 0), no decay jump
	}
}

// Show (or hide, for 0) the dropped-audio warning beside the elapsed timer.
// Clicking the flag opens a banner explaining it; the banner's amount stays
// live while open, and clearing the flag (Reset/Start/Stop) closes it.
function setDropFlag(ms: number) {
	if (ms === shownDroppedMs) return;
	shownDroppedMs = ms;
	dropFlag.hidden = ms <= 0;
	if (ms <= 0) {
		setDropBanner(false);
		return;
	}
	const amount =
		ms < 1 ? "under 1 ms" : `${Math.round(ms).toLocaleString()} ms`;
	dropMessage.textContent = `MeterMaid missed ${amount} of audio since Start or the last Reset because the computer couldn't keep up.`;
}

function setDropBanner(open: boolean) {
	dropBanner.hidden = !open;
	dropFlag.setAttribute("aria-expanded", String(open));
}

function resetMeasurement() {
	// Using Reset means the workflow has been learned — retire the hint for good.
	void markResetHintSeen();
	// Reset clears the measurement + decaying peak-hold only; the persistent
	// max-hold and frozen reference have their own Clear controls.
	peaks = [];
	resetBallistics();
	clipLatched = false;
	if (running) restartElapsed();
	// Suppress clip latching for frames from before this reset; the engine
	// bumps the generation when it processes it (see latchHoldGeneration).
	latchHoldGeneration = lastGeneration;
	tpCard.classList.remove("clipping");
	clipFlag.classList.remove("on");
	setDropFlag(0);
	invoke("reset_integrated").catch((e) => reportError("Reset measurement", e));
}

// ---- Calibrated noise guide ------------------------------------------------

// Vertical anchor for the guide: the curve is stored at its generated level,
// and shifting it by (target − measured loudness) is exact — a gain of g dB
// moves integrated LUFS and per-band spectrum dB identically.
function guideOffsetDb(): number {
	const t = parseFloat(targetInput.value);
	return (Number.isFinite(t) ? t : DEFAULT_GUIDE_TARGET_LUFS) - guideLoudness;
}

// Rate to calibrate at: the live stream's rate when running, else the rate
// picker (populated even while idle), else 48 kHz.
function currentGuideRate(): number {
	if (latest?.sampleRate) return latest.sampleRate;
	const r = Number(rateSelect.value);
	return Number.isFinite(r) && r > 0 ? r : 48000;
}

async function refreshGuide(rateOverride?: number) {
	const kind = guideKind;
	if (!kind) {
		guideCurve = null;
		requestFrame();
		return;
	}
	const rate = rateOverride ?? currentGuideRate();
	const key = `${kind}:${rate}`;
	const cached = guideCache.get(key);
	if (cached) {
		guideCurve = cached.bands;
		guideLoudness = cached.loudness;
		guideRate = rate;
		requestFrame();
		return;
	}
	const seq = ++guideFetchSeq;
	try {
		const ref = await invoke<NoiseReference>("noise_reference", {
			kind,
			sampleRate: rate,
		});
		guideCache.set(key, ref);
		if (seq !== guideFetchSeq || guideKind !== kind) return; // superseded
		guideCurve = ref.bands;
		guideLoudness = ref.loudness;
		guideRate = rate;
	} catch (e) {
		if (seq !== guideFetchSeq) return;
		guideKind = "";
		guideSelect.value = "";
		guideCurve = null;
		reportError("Load guide curve", e);
	}
	requestFrame();
}

window.addEventListener("DOMContentLoaded", async () => {
	resizeCanvas();
	// `resize` only fires for window-level changes (and catches DPR changes when
	// dragging between monitors). It misses layout-driven size changes of the
	// flex-sized canvas — e.g. when bundled fonts finish loading and reflow the
	// header — which left the backing store stale and the spectrum blank/cropped
	// until a manual window resize. Observe the element itself so any size change
	// re-syncs the backing store.
	window.addEventListener("resize", resizeCanvas);
	const canvasObserver = new ResizeObserver(resizeCanvas);
	canvasObserver.observe(canvas);
	canvasObserver.observe(metersCanvas);
	canvasObserver.observe(metersPanel);

	// Load persisted settings before touching the controls. Target/ceiling apply
	// immediately; device/channels/rate are staged as "pending" and reapplied as
	// the device list and per-device config load (with validation) below.
	try {
		store = await load("settings.json");
		const dev = (await store.get<string>("device")) ?? "";
		const ch = await store.get<string>("channels");
		const sr = await store.get<number>("sampleRate");
		const tgt = await store.get<number>("target");
		const ceil = await store.get<number>("ceiling");
		const auto = await store.get<boolean>("autoStart");
		const hintSeen = await store.get<boolean>("resetHintSeen");
		const mh = await store.get<boolean>("maxHold");
		const gd = await store.get<string>("guide");
		const sm = await store.get<boolean>("showMeters");
		const ss = await store.get<boolean>("showSpectrum");
		const cp = await store.get<boolean>("compact");
		const tr = await store.get<boolean>("showTpReadout");
		const mr = await store.get<boolean>("showMsReadouts");
		const sg = await store.get<boolean>("showSuggestedGain");
		// Beta 2 had one combined toggle and target-dependent "9" / "18" scales.
		const lr = await store.get<boolean>("showLiveReadouts");
		const ms = await store.get<string>("meterScale");
		if (dev) pendingDevice = dev;
		if (typeof ch === "string") pendingChannels = ch;
		if (typeof sr === "number") pendingRate = sr;
		if (typeof tgt === "number") targetInput.value = String(tgt);
		userTarget = targetInput.value;
		if (typeof ceil === "number") ceilingInput.value = String(ceil);
		autostartInput.checked = auto === true;
		resetHintSeen = hintSeen === true;
		maxHoldOn = mh === true;
		maxHoldInput.checked = maxHoldOn;
		if (gd === "pink" || gd === "brown") {
			guideKind = gd;
			guideSelect.value = gd;
		}
		showMeters = sm !== false;
		showSpectrum = ss === true;
		compact = cp === true;
		showMetersInput.checked = showMeters;
		showSpectrumInput.checked = showSpectrum;
		showTpReadout = (tr ?? lr) !== false;
		showMsReadouts = (mr ?? lr) !== false;
		showTpReadoutInput.checked = showTpReadout;
		showMsReadoutsInput.checked = showMsReadouts;
		showSuggestedGain = sg !== false;
		showSuggestedGainInput.checked = showSuggestedGain;
		if (isMeterScale(ms)) meterScale = ms;
		else if (ms === "9" || ms === "18")
			meterScale = `${tgt === EBU_TARGET_LUFS ? "ebu" : "lu"}${ms}`;
		meterScaleSelect.value = meterScale;
	} catch {
		// No store yet (first launch) or a read error — fall back to UI defaults.
	}

	syncTargetLock();
	applyView();

	await loadDevices();

	// Restore is complete; allow control changes to persist from here on.
	restoring = false;

	// Fetch the restored guide curve now that loadDevices has populated the
	// rate picker (the calibration rate should match what capture will use).
	if (guideKind) void refreshGuide();

	deviceSelect.addEventListener("change", async () => {
		await refreshDeviceConfig();
		clearDeviceNotice();
		void persist();
	});
	startBtn.addEventListener("click", () => void start());
	stopBtn.addEventListener("click", () => void stop());
	resetBtn.addEventListener("click", resetMeasurement);
	hintDismiss.addEventListener("click", () => void markResetHintSeen());
	updateCheckBtn.addEventListener("click", () => void checkForUpdates(true));
	updateInstall.addEventListener("click", () => void installUpdate());
	updateDismiss.addEventListener("click", () => {
		updateBanner.hidden = true;
	});

	// About dialog: links open in the system browser (not the webview), and a
	// backdrop click, the close button, or Escape dismisses it.
	void getVersion().then((v) => {
		aboutVersion.textContent = v;
	});
	// Surface the ASIO trademark + GPLv3 notice only on the build that links ASIO
	// (x64 Windows); that binary is GPLv3 while the rest stay MIT.
	void invoke<boolean>("asio_build")
		.then((on) => {
			if (on) aboutAsio.hidden = false;
		})
		.catch(() => {});
	aboutModal.addEventListener("click", (e) => {
		const target = e.target as HTMLElement;
		const link = target.closest<HTMLAnchorElement>(".about-link");
		if (link) {
			e.preventDefault();
			void openUrl(link.href);
			return;
		}
		if (target === aboutModal) hideAbout();
	});
	aboutClose.addEventListener("click", hideAbout);
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && !aboutModal.hidden) hideAbout();
		// Letter shortcuts defer to text entry and system shortcuts — but not to
		// every focusable control. Nothing blurs the device <select> after a
		// pick, so excluding selects/buttons left S and M dead through the most
		// common flow of all: launch, choose a device, press S. The trade is
		// single-letter typeahead on a focused-but-closed <select>; arrow keys
		// and typeahead inside the open popup are untouched, since the OS-level
		// popup never forwards keys here.
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (
			!e.defaultPrevented &&
			!e.repeat &&
			!e.isComposing &&
			!e.ctrlKey &&
			!e.metaKey &&
			!e.altKey &&
			!e.shiftKey &&
			aboutModal.hidden &&
			!isTextEntry(target)
		) {
			if (e.key.toLowerCase() === "s") {
				e.preventDefault();
				// start()/stop() each no-op unless their precondition holds.
				if (running) void stop();
				else void start();
			} else if (e.key.toLowerCase() === "m") {
				e.preventDefault();
				maxHoldInput.click(); // Reuse the checkbox's persistence and repaint.
			} else if (e.key.toLowerCase() === "c") {
				e.preventDefault();
				compactToggle.click();
			}
		}

		// Space resets the measurement — the leveling loop hits Reset constantly
		// between patches, so a shortcut tightens the core workflow. Gated on the
		// Reset button being visible (i.e. capturing) and on focus not being in a
		// field/button, so Space still types/activates normally there.
		if (e.code === "Space" && !resetBtn.hidden) {
			const t = e.target as HTMLElement | null;
			const tag = t?.tagName;
			if (tag !== "INPUT" && tag !== "BUTTON" && tag !== "SELECT") {
				e.preventDefault();
				resetMeasurement();
			}
		}
	});

	// Mouse clicks must not park focus on a button: Linux/Windows webviews
	// focus a clicked button (macOS WebKit doesn't), and the Space guard above
	// defers to focused BUTTONs — so after clicking, say, a target stepper,
	// Space kept clicking the stepper instead of resetting. Focus-on-click is
	// the default action of mousedown; preventing it (and dropping focus from
	// wherever it was, as the click normally would) keeps Space owned by Reset
	// after any pointer interaction, while Tab + Space/Enter keyboard
	// activation of buttons is untouched.
	document.addEventListener("mousedown", (e) => {
		if (!(e.target as HTMLElement | null)?.closest("button")) return;
		e.preventDefault();
		const active = document.activeElement;
		if (active instanceof HTMLElement) active.blur();
	});

	errorDismiss.addEventListener("click", hideError);
	dropFlag.addEventListener("click", () =>
		setDropBanner(dropBanner.hidden !== false),
	);
	dropDismiss.addEventListener("click", () => setDropBanner(false));
	errorCopy.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(errorMessage.textContent ?? "");
			errorCopy.textContent = "Copied";
			setTimeout(() => (errorCopy.textContent = "Copy"), 1500);
		} catch {
			// Clipboard unavailable — the message is selectable in the banner.
		}
	});
	// Custom number steppers: nudge the target input by its step, then fire the
	// same input/change events typing would, so readouts update and the value
	// persists through the existing listeners.
	for (const btn of document.querySelectorAll<HTMLButtonElement>(".num-step")) {
		btn.addEventListener("click", () => {
			const input = $<HTMLInputElement>(btn.dataset.for ?? "");
			if (!input) return;
			if (btn.dataset.dir === "up") input.stepUp();
			else input.stepDown();
			input.dispatchEvent(new Event("input", { bubbles: true }));
			input.dispatchEvent(new Event("change", { bubbles: true }));
		});
	}

	channelSelect.addEventListener("change", () => {
		requestFrame(); // mono ↔ stereo changes the number of true-peak bars
		void persist();
	});
	settingsToggle.addEventListener("click", () =>
		setSettingsOpen(settingsPanel.hasAttribute("hidden")),
	);
	rateSelect.addEventListener("change", () => void persist());
	autostartInput.addEventListener("change", () => void persist());
	compactToggle.addEventListener("click", () => {
		compact = !compact;
		applyView();
		void persist();
	});
	showMetersInput.addEventListener("change", () => {
		showMeters = showMetersInput.checked;
		applyView();
		void persist();
	});
	showSpectrumInput.addEventListener("change", () => {
		showSpectrum = showSpectrumInput.checked;
		applyView();
		void persist();
	});
	showTpReadoutInput.addEventListener("change", () => {
		showTpReadout = showTpReadoutInput.checked;
		applyView();
		void persist();
	});
	showMsReadoutsInput.addEventListener("change", () => {
		showMsReadouts = showMsReadoutsInput.checked;
		applyView();
		void persist();
	});
	showSuggestedGainInput.addEventListener("change", () => {
		showSuggestedGain = showSuggestedGainInput.checked;
		applyView();
		void persist();
	});
	meterScaleSelect.addEventListener("change", () => {
		const v = meterScaleSelect.value;
		meterScale = isMeterScale(v) ? v : "full";
		syncTargetLock();
		if (latest) updateReadouts(latest); // suggested gain follows the Target
		applyView();
		void persist();
	});
	targetInput.addEventListener("input", () => {
		userTarget = targetInput.value;
		if (latest) updateReadouts(latest);
		requestFrame(); // the target-anchored guide curve moves, even idle
	});
	targetInput.addEventListener("change", () => void persist());
	ceilingInput.addEventListener("input", () => {
		if (latest) updateReadouts(latest);
		requestFrame(); // the spectrum's ceiling reference line moves, even idle
	});
	ceilingInput.addEventListener("change", () => void persist());

	guideSelect.addEventListener("change", () => {
		const v = guideSelect.value;
		guideKind = v === "pink" || v === "brown" ? v : "";
		void persist();
		void refreshGuide(); // repaints on arrival; clears immediately for None
	});
	maxHoldInput.addEventListener("change", () => {
		maxHoldOn = maxHoldInput.checked;
		void persist();
		requestFrame(); // shows/hides the held line, even while idle
	});
	maxHoldClearBtn.addEventListener("click", () => {
		maxPeaks = []; // reallocated at the next meter-update
		requestFrame();
	});
	freezeRefBtn.addEventListener("click", () => {
		// Snapshot the held maximum when it has data; otherwise the live
		// spectrum. No-op when nothing has been captured yet.
		const src =
			maxHoldOn && maxPeaks.some((v) => v > SPECTRUM_FLOOR)
				? maxPeaks
				: latest?.spectrum;
		if (!src || src.length === 0) return;
		refCurve = src.slice();
		clearRefBtn.disabled = false;
		requestFrame();
	});
	clearRefBtn.addEventListener("click", () => {
		refCurve = null;
		clearRefBtn.disabled = true;
		requestFrame();
	});

	// Hover crosshair/readout. requestFrame() coalesces via rafPending, so this
	// is free while the capture loop is animating and exactly one repaint per
	// move while idle.
	canvas.addEventListener("pointermove", (e) => {
		const rect = canvas.getBoundingClientRect();
		hover = { x: e.clientX - rect.left, y: e.clientY - rect.top };
		requestFrame();
	});
	canvas.addEventListener("pointerleave", () => {
		hover = null;
		requestFrame(); // erase the crosshair, even while idle
	});

	await listen<Metrics>("meter-update", (event) => {
		latest = event.payload;
		trackMaxHold(latest.spectrum);
		updateReadouts(latest);
	});

	await listen<string>("stream-error", (event) => {
		handleStreamError(event.payload);
	});

	// The macOS "Check for Updates…" menu item routes here so it shares the
	// in-app button's flow (banner, "up to date"/error feedback).
	await listen("menu-check-updates", () => void checkForUpdates(true));

	// The macOS "About MeterMaid" menu item opens the in-app About dialog.
	await listen("menu-about", () => showAbout());

	// Watch for input devices being plugged in or removed while idle.
	window.setInterval(() => void pollDevices(), DEVICE_POLL_MS);

	// Optional: auto-start capture when a valid saved device + channels restored.
	// Done after the meter-update/stream-error listeners are registered so an
	// immediate stream fault on start is surfaced rather than missed — otherwise
	// the UI could sit with controls disabled and no visible failure.
	if (
		autostartInput.checked &&
		savedDeviceAvailable &&
		!deviceSelect.disabled &&
		deviceSelect.value &&
		channelSelect.value
	) {
		await start();
	}

	// Quietly check for a newer release in the background. Non-blocking and
	// failure-silent (see checkForUpdates); a found update raises the banner.
	void checkForUpdates(false);

	// Wait for the bundled fonts before the first draw so the canvas spectrum
	// labels render in JetBrains Mono rather than briefly flashing a fallback.
	await document.fonts.ready;
	requestFrame();
});
