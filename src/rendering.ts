import { fmt } from "./metering";

// The plots use the same colors as the rest of the app (design/tokens.css).
// Read once, on the first draw: getComputedStyle is too slow for every frame.
const NAMES = [
	"plot",
	"grid",
	"grid-strong",
	"text",
	"muted",
	"green",
	"green-low",
	"amber",
	"red",
	"blue",
] as const;
let cached: Record<(typeof NAMES)[number], string> | undefined;
function palette() {
	if (!cached) {
		const root = getComputedStyle(document.documentElement);
		cached = Object.fromEntries(
			NAMES.map((name) => [name, root.getPropertyValue(`--${name}`).trim()]),
		) as Record<(typeof NAMES)[number], string>;
	}
	return cached;
}
const FONT = '11px "JetBrains Mono", ui-monospace, monospace'; // --size-tick

export const SPECTRUM_FLOOR = -90;
export const SPECTRUM_TOP = 0;
// Bar-meter scale, shared by the loudness (LUFS) and true-peak (dBTP) bars.
// The top sits above 0 so inter-sample overs stay on scale.
const METER_FLOOR = -60;
const METER_TOP = 3;
// On the LU scales, within ±1 LU of the Target is "on target" (yellow), below
// is green, above is red — the EBU colour convention.
const LU_ON_TARGET = 1;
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
const PLOT_PAD_TOP = 6; // half a label's height, so the top one isn't clipped
const PLOT_PAD_RIGHT = 14;

interface SpectrumView {
	spec: number[] | undefined;
	sampleRate: number;
	ceil: number;
	peaks: number[];
	maxHoldOn: boolean;
	maxPeaks: number[];
	refCurve: number[] | null;
	guideCurve: number[] | null;
	offset: number;
	hover: { x: number; y: number } | null;
}

export function drawSpectrum(
	ctx: CanvasRenderingContext2D,
	view: SpectrumView,
) {
	const canvas = ctx.canvas;
	const {
		sampleRate,
		ceil,
		spec,
		peaks,
		maxHoldOn,
		maxPeaks,
		refCurve,
		guideCurve,
		offset,
	} = view;

	const color = palette();
	const w = canvas.clientWidth;
	const h = canvas.clientHeight;
	ctx.clearRect(0, 0, w, h);

	ctx.fillStyle = color.plot;
	ctx.fillRect(0, 0, w, h);

	// Inner plot rectangle; everything data-driven is drawn inside this.
	const pl = PLOT_PAD_LEFT;
	const pt = PLOT_PAD_TOP;
	const pw = Math.max(1, w - PLOT_PAD_LEFT - PLOT_PAD_RIGHT);
	const ph = Math.max(1, h - PLOT_PAD_TOP - PLOT_PAD_BOTTOM);
	const pb = pt + ph; // plot bottom

	const nyquist = sampleRate / 2;
	const toY = (db: number) =>
		pt + ((SPECTRUM_TOP - db) / (SPECTRUM_TOP - SPECTRUM_FLOOR)) * ph;

	ctx.font = FONT;
	ctx.lineWidth = 1;

	// dB grid lines + labels in the left gutter
	ctx.strokeStyle = color.grid;
	ctx.textBaseline = "middle";
	ctx.textAlign = "right";
	for (let db = SPECTRUM_TOP; db >= SPECTRUM_FLOOR; db -= 20) {
		const y = toY(db);
		ctx.beginPath();
		ctx.moveTo(pl, y + 0.5);
		ctx.lineTo(pl + pw, y + 0.5);
		ctx.stroke();
		ctx.fillStyle = color.muted;
		ctx.fillText(`${db}`, pl - 4, y);
	}

	// frequency grid lines + labels in the bottom gutter
	ctx.textBaseline = "alphabetic";
	ctx.textAlign = "center";
	let lastLabelX = -Infinity;
	for (const { hz, major } of GRID_HZ) {
		if (hz >= nyquist) continue;
		const x = pl + hzToX(hz, pw, nyquist);
		ctx.strokeStyle = major ? color["grid-strong"] : color.grid;
		ctx.beginPath();
		ctx.moveTo(x + 0.5, pt);
		ctx.lineTo(x + 0.5, pb);
		ctx.stroke();
		// Only label major ticks, and skip any that would crowd the previous label
		// (the log scale compresses the high end where labels would otherwise overlap).
		if (major && x - lastLabelX >= 24) {
			ctx.fillStyle = color.muted;
			ctx.fillText(fmtHz(hz), x, h - 3);
			lastLabelX = x;
		}
	}
	ctx.textAlign = "left";

	// Calibrated noise guide, re-anchored to the Target loudness each frame.
	// Drawn first: it's the most background-y of the overlays.
	if (guideCurve && guideCurve.length > 0) {
		strokeBandCurve(ctx, guideCurve, pl, pw, toY, color.blue, 1.5, offset);
	}

	// Frozen reference curve: drawn before the bars so it reads as a
	// background guide the live spectrum is compared against.
	if (refCurve && refCurve.length > 0) {
		ctx.setLineDash([6, 4]);
		strokeBandCurve(ctx, refCurve, pl, pw, toY, color.text, 1.5);
		ctx.setLineDash([]);
	}

	const hasCeil =
		Number.isFinite(ceil) && ceil <= SPECTRUM_TOP && ceil >= SPECTRUM_FLOOR;

	if (spec && spec.length > 0) {
		const n = spec.length;
		const barW = pw / n;

		const grad = ctx.createLinearGradient(0, pt, 0, pb);
		grad.addColorStop(0, color.red);
		grad.addColorStop(0.35, color.amber);
		grad.addColorStop(0.7, color.green);
		grad.addColorStop(1, color["green-low"]);

		for (let i = 0; i < n; i++) {
			const db = Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i]));
			const y = toY(db);
			// Bands over the clip ceiling render hot instead of the gradient.
			ctx.fillStyle = hasCeil && spec[i] >= ceil ? color.red : grad;
			ctx.fillRect(pl + i * barW, y, barW - 1, pb - y);
		}

		ctx.fillStyle = color.text;
		for (let i = 0; i < Math.min(n, peaks.length); i++) {
			const y = toY(peaks[i]);
			ctx.fillRect(pl + i * barW, y - 1, barW - 1, 2);
		}
	}

	// Persistent max-hold: a connected solid line, distinct from the decaying
	// peak-hold's translucent per-band ticks. It survives Stop/Start, so it is
	// drawn even while idle (latest === null).
	if (maxHoldOn && maxPeaks.length > 0) {
		strokeBandCurve(ctx, maxPeaks, pl, pw, toY, color.text, 2);
	}

	// Clip-ceiling reference line. The spectrum Y-axis and the ceiling are both
	// dBFS-family quantities — unlike the LUFS target, which deliberately isn't
	// drawn here (it's a different, time-averaged unit).
	if (hasCeil) {
		const y = toY(ceil);
		ctx.strokeStyle = color.red;
		ctx.setLineDash([4, 3]);
		ctx.beginPath();
		ctx.moveTo(pl, y + 0.5);
		ctx.lineTo(pl + pw, y + 0.5);
		ctx.stroke();
		ctx.setLineDash([]);
		ctx.fillStyle = color.red;
		ctx.textAlign = "right";
		// Near the plot top (the common −1 dBTP case) a label above the line
		// would clip against the canvas edge — drop it below the line instead.
		const labelY = y - 4 < pt + 10 ? y + 12 : y - 4;
		ctx.fillText(`${ceil} limit`, pl + pw - 2, labelY);
		ctx.textAlign = "left";
	}

	drawHover(ctx, view, pl, pt, pw, pb, nyquist, toY);
}

// Polyline through the log-band centers; shared by the persistent max-hold and
// the frozen reference curve.
function strokeBandCurve(
	ctx: CanvasRenderingContext2D,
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
	ctx: CanvasRenderingContext2D,
	view: SpectrumView,
	pl: number,
	pt: number,
	pw: number,
	pb: number,
	nyquist: number,
	toY: (db: number) => number,
) {
	const { hover, spec, maxHoldOn, maxPeaks, refCurve, guideCurve, offset } =
		view;
	if (!hover) return;
	const color = palette();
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
	// running or stopped, plus any held or frozen reference curves.
	const nBands =
		spec?.length ??
		(maxPeaks.length || (refCurve?.length ?? guideCurve?.length ?? 0));
	let dotY: number | null = null;
	if (nBands > 0) {
		const i = Math.min(nBands - 1, Math.max(0, Math.floor(t * nBands)));
		if (spec) {
			lines.push(`${fmt(spec[i], SPECTRUM_FLOOR)} dBFS`);
			dotY = toY(Math.max(SPECTRUM_FLOOR, Math.min(SPECTRUM_TOP, spec[i])));
		}
		if (maxHoldOn && maxPeaks.length === nBands && maxPeaks[i] > SPECTRUM_FLOOR)
			lines.push(`max ${maxPeaks[i].toFixed(1)} dBFS`);
		if (refCurve?.length === nBands && refCurve[i] > SPECTRUM_FLOOR)
			lines.push(`ref ${refCurve[i].toFixed(1)} dBFS`);
		if (guideCurve?.length === nBands) {
			const g = guideCurve[i] + offset;
			if (g > SPECTRUM_FLOOR) lines.push(`guide ${g.toFixed(1)} dBFS`);
		}
	}

	ctx.strokeStyle = color.muted;
	ctx.beginPath();
	ctx.moveTo(x + 0.5, pt);
	ctx.lineTo(x + 0.5, pb);
	ctx.stroke();
	if (dotY !== null) {
		ctx.fillStyle = color.text;
		ctx.beginPath();
		ctx.arc(x, dotY, 2.5, 0, Math.PI * 2);
		ctx.fill();
	}

	// Readout box, offset from the cursor and clamped inside the plot rect
	// (flips to the left of the cursor near the right edge).
	const lineH = 14;
	let boxW = 0;
	for (const s of lines) boxW = Math.max(boxW, ctx.measureText(s).width);
	boxW += 12;
	const boxH = lines.length * lineH + 8;
	let bx = x + 12;
	if (bx + boxW > pl + pw) bx = x - 12 - boxW;
	bx = Math.max(pl, Math.min(bx, pl + pw - boxW));
	const by = Math.max(pt, Math.min(y + 12, pb - boxH));
	ctx.fillStyle = color.plot;
	ctx.fillRect(bx, by, boxW, boxH);
	ctx.strokeStyle = color.muted;
	ctx.strokeRect(bx + 0.5, by + 0.5, boxW - 1, boxH - 1);
	ctx.fillStyle = color.text;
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

interface MeterView {
	nTp: number;
	target: number;
	ceil: number;
	lu: { top: number; floor: number; step: number } | null;
	ebu: boolean;
	latest: { momentary: number; shortTerm: number; integrated: number } | null;
	displayedPeaks: number[];
	tpMarkers: { value: number }[];
	mMarker: { value: number };
	sMarker: number;
}

export function drawMeters(mctx: CanvasRenderingContext2D, view: MeterView) {
	const {
		nTp,
		target,
		ceil,
		lu,
		ebu,
		latest,
		displayedPeaks,
		tpMarkers,
		mMarker,
		sMarker,
	} = view;
	const color = palette();
	const metersCanvas = mctx.canvas;
	const w = metersCanvas.clientWidth;
	const h = metersCanvas.clientHeight;
	mctx.clearRect(0, 0, w, h);

	mctx.fillStyle = color.plot;
	mctx.fillRect(0, 0, w, h);

	const padR = lu ? METER_PAD_RIGHT_LU : METER_PAD_RIGHT;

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
	const barW = Math.max(2, Math.min(slot * 0.6, METER_MAX_BAR_W));
	const tpW = slot * nTp; // true-peak bars come first; loudness bars follow
	const loudX = pl + tpW;
	const loudW = slot * 3;

	mctx.font = FONT;
	mctx.lineWidth = 1;
	mctx.textBaseline = "middle";
	const MIN_LABEL_GAP = 14; // px between scale labels before thinning them
	const gridLine = (x0: number, x1: number, y: number) => {
		mctx.strokeStyle = color.grid;
		mctx.beginPath();
		mctx.moveTo(x0, y + 0.5);
		mctx.lineTo(x1, y + 0.5);
		mctx.stroke();
	};

	// dB grid lines + labels in the left gutter: every 5 dB when there is room.
	let dbStep = 5;
	while ((ph * dbStep) / (METER_TOP - METER_FLOOR) < MIN_LABEL_GAP) dbStep *= 2;
	const dbGridRight = lu ? loudX : pl + pw;
	mctx.textAlign = "right";
	mctx.fillStyle = color.muted;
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
			mctx.fillStyle = v === 0 ? color.text : color.muted;
			mctx.fillText(v > 0 ? `+${v}` : `${v}`, pl + pw + 4, y);
		}
	}

	const hasTarget = lu
		? true
		: Number.isFinite(target) && target < METER_TOP && target > METER_FLOOR;

	const hasCeil =
		Number.isFinite(ceil) && ceil <= METER_TOP && ceil >= METER_FLOOR;

	// Same green as the spectrum bars' lower range, anchored to the scale so
	// every bar shades identically at a given level.
	const green = mctx.createLinearGradient(0, pb, 0, pt);
	green.addColorStop(0, color["green-low"]);
	green.addColorStop(1, color.green);

	// A bar is filled zone by zone, bottom up; `mark` is the flat colour a
	// marker takes while it sits in that zone.
	type Zone = { upTo: number; fill: string | CanvasGradient; mark: string };
	const greenTo = (upTo: number): Zone => ({
		upTo,
		fill: green,
		mark: color.green,
	});
	const loudZones: Zone[] = lu
		? [
				greenTo(target - LU_ON_TARGET),
				{ upTo: target + LU_ON_TARGET, fill: color.amber, mark: color.amber },
				{ upTo: Infinity, fill: color.red, mark: color.red },
			]
		: hasTarget
			? [
					greenTo(target),
					{ upTo: Infinity, fill: color.amber, mark: color.amber },
				]
			: [greenTo(Infinity)];
	const peakZones: Zone[] = [
		greenTo(hasCeil ? ceil : 0),
		{ upTo: Infinity, fill: color.red, mark: color.red },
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
	mctx.strokeStyle = color["grid-strong"];
	mctx.beginPath();
	mctx.moveTo(Math.round(loudX) + 0.5, pt);
	mctx.lineTo(Math.round(loudX) + 0.5, pb);
	mctx.stroke();

	for (let i = 0; i < bars.length; i++) {
		const { value, axis, zones, marker, label } = bars[i];
		const x = pl + (i + 0.5) * slot - barW / 2;

		mctx.fillStyle = color.grid;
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
				mctx.fillStyle = color.plot;
				mctx.fillRect(x, y - 2.5, barW, 5);
			}
			const zone = zones.find((z) => marker.value <= z.upTo);
			mctx.fillStyle = zone ? zone.mark : color.green;
			mctx.fillRect(x, y - 1.5, barW, 3);
		}

		if (label) {
			mctx.fillStyle = color.muted;
			mctx.textAlign = "center";
			mctx.fillText(label, x + barW / 2, pb + padB / 2 + 1);
		}
	}

	// Name the mode under the loudness bars, so it shows in compact view too.
	if (ebu && lu) {
		const text = [`EBU R 128, +${lu.top} scale`, `EBU +${lu.top}`].find(
			(t) => mctx.measureText(t).width <= loudW - 8,
		);
		if (text) {
			mctx.fillStyle = color.blue;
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
			mctx,
			loudX,
			loudW,
			toY(loudAxis, target),
			pt,
			color.blue,
			[`target ${target} LUFS`, `target ${target}`, `${target}`],
			loudX + slot * 2 - gutter,
			gutter * 2,
		);
	}
	if (hasCeil) {
		meterLimitLine(
			mctx,
			pl,
			tpW,
			toY(dbAxis, ceil),
			pt,
			color.red,
			[`limit ${ceil} dBTP`, `limit ${ceil}`, `${ceil}`],
			nTp > 1 ? pl + slot - gutter : loudX - gutter,
			nTp > 1 ? gutter * 2 : gutter,
		);
	}
}

// Dashed limit line spanning [x, x + width], labelled on a dark tag centered
// in the bar-free gap [gapX, gapX + gapW]. `labels` runs longest to shortest;
// the first one that fits the gap is used, and none is drawn if none fits.
function meterLimitLine(
	mctx: CanvasRenderingContext2D,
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

	const text = labels.find((t) => mctx.measureText(t).width + 4 <= gapW);
	if (!text) return;
	const tagW = mctx.measureText(text).width + 4;
	const tagH = 13;
	const left = Math.round(gapX + (gapW - tagW) / 2);
	// Above the line, unless that would run off the top of the plot.
	const top = y - 3 - tagH < plotTop ? y + 3 : y - 3 - tagH;
	mctx.fillStyle = palette().plot;
	mctx.fillRect(left, top, tagW, tagH);
	mctx.fillStyle = color;
	mctx.textAlign = "left";
	mctx.textBaseline = "middle";
	mctx.fillText(text, left + 2, top + tagH / 2 + 0.5);
}
