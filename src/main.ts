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
import { installPin } from "./always-on-top";
import { Capture, type StreamError } from "./capture";
import { createDevices } from "./devices";
import { installHelp } from "./help";
import {
	fmt,
	LOUDNESS_FLOOR,
	leveling,
	noAdvice,
	PEAK_FLOOR,
	peakWarning,
} from "./metering";
import {
	drawMeters,
	drawSpectrum,
	SPECTRUM_FLOOR,
	SPECTRUM_TOP,
} from "./rendering";
import {
	bindLevel,
	EBU_TARGET_LUFS,
	isMeterScale,
	type MeterScale,
	readSettings,
	saveSettings,
} from "./settings";
import { createUpdates } from "./updates";

interface Metrics {
	sessionId: number;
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
const LU_9 = { top: 9, floor: -18, step: 3 };
const LU_18 = { top: 18, floor: -36, step: 6 };
const LU_SCALES = { ebu9: LU_9, ebu18: LU_18, lu9: LU_9, lu18: LU_18 };
const SPECTRUM_PEAK_DECAY_DB_PER_SEC = 36; // spectrum peak-hold fall
// Clamp the per-tick delta so a backgrounded tab (large gap between ticks)
// doesn't make the meters jump on the first frame back.
const MAX_TICK_SEC = 0.1;

const capture = new Capture();
let source = "";
let interrupted = false;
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
let streamRate = 0;
let requestedGuide = "";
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
let latchedAt: number | null = null;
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

let resetHintSeen = false;
let userTarget = targetInput.valueAsNumber;
let userCeiling = ceilingInput.valueAsNumber;

function persist() {
	return saveSettings({
		...devices.selection(),
		target: userTarget,
		ceiling: userCeiling,
		autoStart: autostartInput.checked,
		maxHold: maxHoldOn,
		guide: guideKind,
		showMeters,
		showSpectrum,
		showTpReadout,
		showMsReadouts,
		showSuggestedGain,
		meterScale,
		compact,
	});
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

// ---- About dialog --------------------------------------------------------
// A custom, centered in-app dialog opened from the macOS "About MeterMaid" menu
// (via the `menu-about` event). Replaces the native panel so the text can be
// centered and the links are real, clickable links opened in the user's browser
// through the opener plugin.
let priorFocus: HTMLElement | null = null;
function showAbout() {
	if (!aboutModal.hidden) return;
	priorFocus =
		document.activeElement instanceof HTMLElement
			? document.activeElement
			: null;
	aboutModal.hidden = false;
	aboutClose.focus();
}

function hideAbout() {
	aboutModal.hidden = true;
	priorFocus?.focus();
	priorFocus = null;
}

const smallWindow = matchMedia("(max-width: 899px), (max-height: 639px)");
const settingsClose = $("settingsClose");
function syncSettingsDialog() {
	const modal = !settingsPanel.hidden && smallWindow.matches;
	document.body.classList.toggle("settings-modal", modal);
	if (modal) {
		settingsPanel.setAttribute("role", "dialog");
		settingsPanel.setAttribute("aria-modal", "true");
		if (aboutModal.hidden && !settingsPanel.contains(document.activeElement))
			settingsClose.focus();
	} else {
		settingsPanel.removeAttribute("aria-modal");
		settingsPanel.setAttribute("role", "region");
		if (document.activeElement === settingsClose) settingsToggle.focus();
	}
}
smallWindow.addListener(syncSettingsDialog);

function setSettingsOpen(open: boolean) {
	const restore = !open && settingsPanel.hasAttribute("aria-modal");
	settingsPanel.hidden = !open;
	settingsToggle.setAttribute("aria-expanded", String(open));
	syncSettingsDialog();
	if (restore) settingsToggle.focus();
}

const devices = createDevices({
	deviceSelect,
	channelSelect,
	rateSelect,
	startBtn,
	changed: () => {
		requestFrame();
		void refreshGuide();
	},
	persist,
	reportError,
	setStatus(text, kind) {
		if (latest && text === "stopped") showLastMeasurement();
		else setStatus(text, kind);
	},
	hideError,
});

async function start() {
	if (!capture.idle || startBtn.disabled) return;
	devices.lock(true);
	setStatus("Starting…", "idle");
	try {
		const info = await capture.start(
			deviceSelect.value,
			channelSelect.value.split(",").map(Number),
			Number(rateSelect.value),
		);
		if (!info) return;
		interrupted = false;
		beginTake();
		// Reset becomes the in-session primary; Stop is a quiet secondary.
		startBtn.hidden = true;
		resetBtn.hidden = false;
		stopBtn.hidden = false;

		// The stream's rate is authoritative; re-calibrate the guide if the
		// idle-time guess differed (the per-rate cache makes this cheap).
		streamRate = info.sampleRate;
		if (guideKind) void refreshGuide();
		// Name the metered channels ("Ch 3–4"), not just how many: with several
		// windows open on one interface that is what tells them apart.
		const mode =
			channelSelect.selectedOptions[0]?.textContent ||
			(info.channels === 1 ? "mono" : `${info.channels} ch`);
		source = `${info.deviceName} · ${info.sampleRate / 1000} kHz · ${mode}`;
		statusEl.title = source;
		setStatus(`${info.sampleRate / 1000} kHz · ${mode}`, "ok");
		hideError();
		maybeShowResetHint();
		requestFrame(); // start the render loop (it self-sustains while running)
	} catch (e) {
		devices.lock(false);
		reportError("Start capture", e);
	}
}

// Show the "Reset between takes" hint once, the first time capture starts.
function maybeShowResetHint() {
	if (!resetHintSeen) resetHint.hidden = false;
}

// Hide the hint and remember it's been seen, so it never shows again. Called
// when the user dismisses it or uses Reset for the first time.
async function markResetHintSeen() {
	resetHint.hidden = true;
	if (resetHintSeen) return;
	resetHintSeen = true;
	await saveSettings({ resetHintSeen: true });
}

async function stop(fault?: StreamError) {
	if (fault ? !capture.ownsFault(fault) : !capture.canStop) return;
	if (fault) {
		if (capture.running) interrupted = true;
		reportError("Audio device", fault.message);
	} else setStatus("Stopping…", "idle");
	stopBtn.disabled = true;
	resetBtn.hidden = true;
	resetHint.hidden = true;
	try {
		await capture.stop();
	} catch (error) {
		startBtn.hidden = true;
		stopBtn.hidden = false;
		stopBtn.textContent = "Retry Stop";
		reportError("Stop capture", error);
		return;
	} finally {
		stopBtn.disabled = false;
	}
	stopBtn.textContent = "Stop";
	startBtn.hidden = false;
	stopBtn.hidden = true;
	elapsedEl.hidden = !latest;
	devices.lock(false);
	if (!fault) hideError();
	showLastMeasurement();
	updateGain();
	requestFrame();
}

function showLastMeasurement() {
	const label = interrupted ? "Incomplete take" : "Stopped · Last measurement";
	setStatus(latest ? label : "Stopped", interrupted ? "err" : "idle");
	statusEl.title = latest ? `${label} · ${source}` : "";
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

	if (m.truePeakMaxDb >= userCeiling) latchedAt ??= userCeiling;
	setDropFlag(m.droppedMs);
	updateGain();
}

const gainLabel = deltaEl.querySelector(".delta-label")!;
const gainValue = deltaEl.querySelector("strong")!;
const gainDetail = $("gainDetail");
const peakNotice = $("peakNotice");
function updateGain() {
	const peak = latest?.truePeakMaxDb ?? PEAK_FLOOR;
	const result =
		interrupted || (latest && latest.droppedMs > 0)
			? noAdvice(
					capture.running
						? "Some audio was missed. Reset and measure again."
						: "Incomplete take. Start again to check your level.",
				)
			: !latest && capture.idle
				? noAdvice("Press Start, then perform or play back a short passage.")
				: leveling(
						latest?.integrated ?? LOUDNESS_FLOOR,
						peak,
						targetInput.valueAsNumber,
						ceilingInput.valueAsNumber,
					);
	if (result.label !== gainLabel.textContent)
		gainLabel.textContent = result.label;
	if (result.text !== gainValue.textContent)
		gainValue.textContent = result.text;
	if (result.state !== deltaEl.dataset.state) {
		deltaEl.dataset.state = result.state;
	}
	if (result.detail !== gainDetail.textContent)
		gainDetail.textContent = result.detail;
	const warning = peakWarning(peak, userCeiling, latchedAt);
	if (warning !== peakNotice.textContent) {
		peakNotice.textContent = warning;
		peakNotice.hidden = !warning;
		metersPanel.classList.toggle("over-limit", peak > Math.min(userCeiling, 0));
		tpCard.classList.toggle("clipping", !!warning);
		clipFlag.classList.toggle("on", !!warning);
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
	metersPanel.classList.toggle("tight", col < 133);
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

// Pin and lock the Target on an EBU scale; restore the user's own otherwise.
function syncTargetLock() {
	const ebu = isEbuScale();
	if (ebu) targetInput.value = String(EBU_TARGET_LUFS);
	else if (targetInput.disabled) targetInput.value = String(userTarget);
	targetInput.disabled = ebu;
	const field = targetInput.closest(".num-field");
	field?.classList.toggle("locked", ebu);
	for (const btn of field?.querySelectorAll<HTMLButtonElement>(".num-step") ??
		[])
		btn.disabled = ebu;
	ebuTag.hidden = !ebu;
	ebuTag.closest(".target-group")?.classList.toggle("ebu", ebu);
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
	if (capture.running) {
		trackPeakHold(dt);
		updateElapsed(now);
	}
	const ceil = ceilingInput.valueAsNumber;
	if (showSpectrum)
		drawSpectrum(ctx, {
			spec: latest?.spectrum,
			sampleRate: currentGuideRate(),
			ceil,
			peaks,
			maxHoldOn,
			maxPeaks,
			refCurve,
			guideCurve,
			offset: guideOffsetDb(),
			hover,
		});
	if (showMeters) {
		const nTp = tpBarCount();
		const lu = luScale();
		if (nTp !== headTpBars || (lu !== null) !== headLuAxis) syncMeterHeads();
		drawMeters(mctx, {
			nTp,
			target: targetInput.valueAsNumber,
			ceil,
			lu,
			ebu: lu !== null && isEbuScale(),
			latest,
			displayedPeaks,
			tpMarkers,
			mMarker,
			sMarker,
		});
	}
	// Keep animating only while capturing (live bars + peak-hold decay). Idle,
	// the plot is static, so stop until a state change requests a repaint.
	if (capture.running) {
		requestFrame();
	} else {
		lastFrameTs = 0; // next repaint starts fresh (dt = 0), no decay jump
	}
}

// Show (or hide, for 0) the dropped-audio warning beside the elapsed timer.
// Clicking the flag opens a banner explaining it; the banner's amount stays
// live while open, and clearing the flag (Reset/Start) closes it.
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

function beginTake() {
	// Persistent max hold and the frozen reference belong to the view.
	latest = null;
	peaks = [];
	resetBallistics();
	latchedAt = null;
	tpCard.classList.remove("clipping");
	clipFlag.classList.remove("on");
	for (const id of [
		"integrated",
		"momentary",
		"shortTerm",
		"lra",
		"truePeak",
		"truePeakMax",
	])
		$(id).textContent = "—";
	setDropFlag(0);
	updateGain();
	restartElapsed();
	requestFrame();
}

async function resetMeasurement() {
	try {
		if (!(await capture.reset())) return;
		beginTake();
		void markResetHintSeen();
	} catch (error) {
		reportError("Reset measurement", error);
	}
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
	if (capture.running) return streamRate;
	const r = Number(rateSelect.value);
	return Number.isFinite(r) && r > 0 ? r : 48000;
}

async function refreshGuide() {
	const kind = guideKind;
	const rate = currentGuideRate();
	const key = kind ? `${kind}:${rate}` : "";
	// Auto-start commonly confirms the rate while the first request is pending.
	if (key === requestedGuide) return;
	requestedGuide = key;
	const seq = ++guideFetchSeq;
	if (!kind) {
		guideCurve = null;
		requestFrame();
		return;
	}
	guideCurve = null;
	requestFrame();
	const cached = guideCache.get(key);
	if (cached) {
		guideCurve = cached.bands;
		guideLoudness = cached.loudness;
		return;
	}

	try {
		const ref = await invoke<NoiseReference>("noise_reference", {
			kind,
			sampleRate: rate,
		});
		guideCache.set(key, ref);
		if (seq !== guideFetchSeq || guideKind !== kind) return; // superseded
		guideCurve = ref.bands;
		guideLoudness = ref.loudness;
	} catch (e) {
		if (seq !== guideFetchSeq) return;
		requestedGuide = "";
		guideKind = "";
		guideSelect.value = "";
		guideCurve = null;
		reportError("Load guide curve", e);
	}
	requestFrame();
}

window.addEventListener("DOMContentLoaded", async () => {
	installHelp();
	void installPin($<HTMLButtonElement>("pinToggle"), $("pinNotice"));
	updateGain();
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

	let saved: Awaited<ReturnType<typeof readSettings>> | undefined;
	try {
		saved = await readSettings();
		userTarget = saved.target;
		targetInput.value = String(userTarget);
		userCeiling = saved.ceiling;
		ceilingInput.value = String(userCeiling);
		autostartInput.checked = saved.autoStart;
		resetHintSeen = saved.resetHintSeen;
		maxHoldInput.checked = maxHoldOn = saved.maxHold;
		guideSelect.value = guideKind = saved.guide;
		showMetersInput.checked = showMeters = saved.showMeters;
		showSpectrumInput.checked = showSpectrum = saved.showSpectrum;
		compact = saved.compact;
		showTpReadoutInput.checked = showTpReadout = saved.showTpReadout;
		showMsReadoutsInput.checked = showMsReadouts = saved.showMsReadouts;
		showSuggestedGainInput.checked = showSuggestedGain =
			saved.showSuggestedGain;
		meterScaleSelect.value = meterScale = saved.meterScale;
	} catch (error) {
		console.warn("Could not restore settings", error);
	}
	syncTargetLock();
	applyView();
	await listen<Metrics>("meter-update", (event) => {
		if (!capture.accepts(event.payload)) return;
		latest = event.payload;
		trackMaxHold(latest.spectrum);
		updateReadouts(latest);
	});

	await listen<StreamError>("stream-error", (event) => {
		void stop(event.payload);
	});

	const restored = await devices.load(saved);
	startBtn.addEventListener("click", () => void start());
	stopBtn.addEventListener("click", () => void stop());
	resetBtn.addEventListener("click", resetMeasurement);
	hintDismiss.addEventListener("click", () => void markResetHintSeen());
	const checkForUpdates = createUpdates(reportError);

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
	settingsClose.addEventListener("click", () => setSettingsOpen(false));
	document.addEventListener("keydown", (e) => {
		const modal = !aboutModal.hidden
			? aboutModal
			: settingsPanel.hasAttribute("aria-modal")
				? settingsPanel
				: null;
		if (modal) {
			if (e.key === "Escape") {
				e.preventDefault();
				if (modal === aboutModal) hideAbout();
				else setSettingsOpen(false);
			}
			if (e.key === "Tab") {
				const items = Array.from(
					modal.querySelectorAll<HTMLElement>(
						"button:enabled,a[href],input:enabled,select:enabled",
					),
				).filter((el) => el.getClientRects().length);
				const index = items.indexOf(document.activeElement as HTMLElement);
				e.preventDefault();
				items[
					(index + (e.shiftKey ? -1 : 1) + items.length) % items.length
				].focus();
			}
			return;
		}
		const target = e.target instanceof HTMLElement ? e.target : null;
		if (
			e.defaultPrevented ||
			e.repeat ||
			e.isComposing ||
			e.ctrlKey ||
			e.metaKey ||
			e.altKey ||
			e.shiftKey ||
			isTextEntry(target)
		)
			return;
		// Keep letter shortcuts available after picking a device. Space still
		// activates a focused control using the platform's native behavior.
		switch (e.key.toLowerCase()) {
			case "s":
				e.preventDefault();
				if (capture.canStop) void stop();
				else void start();
				break;
			case "m":
				e.preventDefault();
				maxHoldInput.click();
				break;
			case "c":
				e.preventDefault();
				compactToggle.click();
				break;
			case " ":
				if (capture.running && !target?.closest("input,button,select,a")) {
					e.preventDefault();
					void resetMeasurement();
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
		if (
			!aboutModal.hidden ||
			settingsPanel.hasAttribute("aria-modal") ||
			(e.target as HTMLElement | null)?.closest(".help-button") ||
			!(e.target as HTMLElement | null)?.closest("button")
		)
			return;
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

	autostartInput.addEventListener("change", () => void persist());
	compactToggle.addEventListener("click", () => {
		if (!settingsPanel.hidden) setSettingsOpen(false);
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
		updateGain(); // suggested gain follows the Target
		applyView();
		void persist();
	});
	targetInput.addEventListener("input", () => {
		updateGain();
		requestFrame(); // the target-anchored guide curve moves, even idle
	});
	bindLevel(targetInput, "target", (value) => {
		userTarget = value;
		void persist();
	});
	ceilingInput.addEventListener("input", () => {
		updateGain();
		requestFrame(); // the spectrum's ceiling reference line moves, even idle
	});
	bindLevel(ceilingInput, "ceiling", (value) => {
		userCeiling = value;
		updateGain();
		void persist();
	});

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

	// The macOS "Check for Updates…" menu item routes here so it shares the
	// in-app button's flow (banner, "up to date"/error feedback).
	await listen("menu-check-updates", () => void checkForUpdates(true));

	// The macOS "About MeterMaid" menu item opens the in-app About dialog.
	await listen("menu-about", () => showAbout());

	// Watch for input devices being plugged in or removed while idle.
	window.setInterval(() => void devices.poll(), 2000);

	// Optional: auto-start capture when a valid saved device + channels restored.
	// Done after the meter-update/stream-error listeners are registered so an
	// immediate stream fault on start is surfaced rather than missed — otherwise
	// the UI could sit with controls disabled and no visible failure.
	if (
		autostartInput.checked &&
		restored &&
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
