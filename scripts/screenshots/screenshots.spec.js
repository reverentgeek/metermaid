// Website and README screenshots, rendered from the built frontend with the
// desktop test suite's simulated backend. Every reading is made up: the bars,
// the spectrum and the noise guide are synthesized here, not measured.
//
// Run `pnpm screenshots` from the repo root. It rebuilds the frontend, then
// overwrites the images listed in SHOTS below. Tests run in file order: the
// social preview reuses the compact-view capture.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { launch } from "../../tests/desktop/app.js";

const root = (path) => fileURLToPath(new URL(`../../${path}`, import.meta.url));
const SHOTS = {
	main: root("site/src/images/screenshot.png"),
	spectrum: root("site/src/images/screenshot-spectrum.png"),
	compact: root("site/src/images/screenshot-compact.png"),
	social: root("site/src/images/social-preview.png"),
	readme: root("docs/screenshot.png"),
};
const DEVICE = "Helix Stadium XL";
const FRAME_MS = 33; // the engine's emit interval
// Window sizes in CSS pixels; captured at 2x.
const WIDE = { width: 1087, height: 684 };
const COMPACT = { width: 596, height: 684 };

// The engine's 96 log-spaced bands from 20 Hz to 20 kHz, by centre frequency.
const centres = Array.from(
	{ length: 96 },
	(_, b) => 20 * 1000 ** ((b + 0.5) / 96),
);
// A guitar-amp-like spectrum: little below 50 Hz, most energy between 150 and
// 600 Hz, and rolled off by 5 kHz. [Hz, dB] points, joined on a log axis.
const shape = [
	[20, -90],
	[42, -90],
	[50, -80],
	[70, -62],
	[100, -42],
	[200, -30],
	[400, -25],
	[700, -33],
	[1200, -46],
	[2500, -54],
	[4000, -70],
	[5500, -88],
	[6500, -90],
	[20000, -90],
];
function envelope(f) {
	for (let i = 1; i < shape.length; i++) {
		const [f1, d1] = shape[i - 1];
		const [f2, d2] = shape[i];
		if (f <= f2) return d1 + ((d2 - d1) * Math.log(f / f1)) / Math.log(f2 / f1);
	}
	return -90;
}
// Seeded, so every run draws the same spectrum.
let seed = 7;
const rand = () => {
	seed = (seed * 16807) % 2147483647;
	return seed / 2147483647;
};
const texture = centres.map(() => (rand() - 0.5) * 10);
const spectrum = () =>
	centres.map((f, b) => {
		const level = envelope(f);
		if (level <= -89) return -90;
		const jitter = (rand() - 0.5) * 5;
		return Math.min(-12, Math.max(-90, level + texture[b] + jitter));
	});
// The pink-noise guide as the engine reports it at -23 LUFS on this display:
// a straight line falling about 2.3 dB per octave.
const pink = {
	bands: centres.map((f) => -42 - 2.3 * Math.log2(f / 20)),
	loudness: -23,
};

// Load the app with a fake clock, name the device, and start capture.
async function open(page, settings, size) {
	await page.setViewportSize(size);
	// Runs before the mock in launch(): adjust the mock as it is installed.
	await page.addInitScript(
		({ device, pink }) => {
			Object.defineProperty(window, "desktop", {
				configurable: true,
				get() {
					return this.__desktop;
				},
				set(mock) {
					mock.devices = [
						{ id: device, name: device, host: "default", isDefault: false },
					];
					mock.overrides.noise_reference = () => pink;
					this.__desktop = mock;
				},
			});
		},
		{ device: DEVICE, pink },
	);
	await page.clock.install();
	await launch(page, {
		device: DEVICE,
		channels: "0,1",
		sampleRate: 48000,
		resetHintSeen: true,
		...settings,
	});
	await page.click("#start");
	await page.waitForSelector("#stop:visible");
}

const emit = (page, values) =>
	page.evaluate((v) => window.desktop.meter(v), values);

// Meter a take of `elapsed` seconds. The last few seconds play frame by frame,
// so the peak-hold markers and the short-term follower settle naturally:
// a momentary and true-peak hit about 1 s before the shot sets the held
// markers (and so the Peak and Right now numbers), then the bars drop back.
//
// tp / tpHit / tpMax: per-channel [L, R] true peak at the shot, at the hit, and
// the take's maximum (dBTP). m / mHit: momentary at the shot and at the hit.
async function take(page, { elapsed, tp, tpHit, tpMax, m, mHit, s, i, lra }) {
	seed = 99; // the same frame-to-frame jitter in every shot, whatever ran first
	const common = {
		integrated: i,
		lra,
		truePeakMaxDb: Math.max(...tpMax),
		truePeakChMaxDb: tpMax,
	};
	const tailSec = 4;
	await page.clock.runFor((elapsed - tailSec) * 1000);
	const frames = Math.round((tailSec * 1000) / FRAME_MS);
	for (let k = 0; k < frames; k++) {
		const left = ((frames - k) * FRAME_MS) / 1000; // seconds before the shot
		const hit = left > 0.9 && left < 1.1;
		const settled = left < 0.9;
		const wobble = Math.sin(k / 3) * 0.8;
		const chPeaks = hit
			? tpHit
			: tp.map((x) => (settled ? x : x - 2 + wobble * 0.5));
		await emit(page, {
			...common,
			momentary: hit ? mHit : m + wobble - (settled ? 0 : 1.5),
			shortTerm: s,
			truePeakDb: Math.max(...chPeaks),
			truePeakChDb: chPeaks,
			spectrum: spectrum(),
		});
		await page.clock.runFor(FRAME_MS);
	}
	await emit(page, {
		...common,
		momentary: m,
		shortTerm: s,
		truePeakDb: Math.max(...tp),
		truePeakChDb: tp,
		spectrum: spectrum(),
	});
	await page.clock.runFor(FRAME_MS);
	await page.mouse.move(1, page.viewportSize().height - 1); // no hover states
}

test("main: default bar-meter view, on target", async ({ page }) => {
	await open(page, {}, WIDE);
	await take(page, {
		elapsed: 20.5,
		tp: [-13.8, -15.1],
		tpHit: [-11.8, -12.9],
		tpMax: [-6.7, -7.4],
		m: -26.3,
		mHit: -23.8,
		s: -25.4,
		i: -23.5,
		lra: 4.1,
	});
	await page.screenshot({ path: SHOTS.main });
});

test("spectrum: Settings open, spectrum with the pink noise guide", async ({
	page,
}) => {
	await open(page, { showSpectrum: true, guide: "pink" }, WIDE);
	await page.click("#settingsToggle");
	await take(page, {
		elapsed: 90.5,
		tp: [-10.0, -11.5],
		tpHit: [-9.9, -11.0],
		tpMax: [-5.7, -6.6],
		m: -23.4,
		mHit: -19.0,
		s: -22.2,
		i: -23.6,
		lra: 4.8,
	});
	await page.screenshot({ path: SHOTS.spectrum });
});

test("compact view", async ({ page }) => {
	await open(page, { compact: true }, COMPACT);
	await take(page, {
		elapsed: 144.5,
		tp: [-8.0, -9.2],
		tpHit: [-7.9, -9.0],
		tpMax: [-5.7, -6.3],
		m: -23.0,
		mHit: -20.1,
		s: -24.5,
		i: -23.7,
		lra: 4.6,
	});
	await page.screenshot({ path: SHOTS.compact });
});

test("readme: a quiet take the peak limit keeps below target", async ({
	page,
}) => {
	// 12.2 dB of headroom to the -1 dBTP limit, 17.1 dB short of -23 LUFS.
	await open(page, {}, { width: 1088, height: 684 });
	await take(page, {
		elapsed: 30.5,
		tp: [-18.2, -19.0],
		tpHit: [-17.4, -18.3],
		tpMax: [-13.2, -14.0],
		m: -36.0,
		mHit: -35.2,
		s: -38.1,
		i: -40.1,
		lra: 5.4,
	});
	await page.screenshot({ path: SHOTS.readme });
});

test("social preview card", async ({ page }) => {
	await page.setViewportSize({ width: 1200, height: 630 });
	await page.goto(new URL("social-preview.html", import.meta.url).href);
	const png = readFileSync(SHOTS.compact).toString("base64");
	await page.evaluate(async (src) => {
		const img = document.getElementById("shot");
		img.src = src;
		await img.decode();
		await document.fonts.ready;
	}, `data:image/png;base64,${png}`);
	await page.screenshot({ path: SHOTS.social, scale: "css" });
});
