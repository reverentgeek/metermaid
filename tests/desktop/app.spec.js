import { expect, test } from "@playwright/test";
import { calls, launch } from "./app.js";

test("restores the input, meters a take, resets and stops", async ({
	page,
}) => {
	await launch(page, {
		device: "Interface",
		channels: "2,3",
		sampleRate: 44100,
	});
	await page.click("#start");
	await expect(page.locator("#stop")).toBeVisible();
	expect(await calls(page, "start_capture")).toMatchObject([
		{ device: "Interface", channels: [2, 3], sampleRate: 44100 },
	]);
	await page.evaluate(() => window.desktop.meter());
	await expect(page.locator("#integrated")).toHaveText("-28.0");
	await page.keyboard.press("Space");
	await expect.poll(() => calls(page, "reset_integrated")).toHaveLength(1);
	await page.click("#stop");
	await expect(page.locator("#start")).toBeVisible();
	expect(await calls(page, "stop_capture")).toHaveLength(1);
});

test("compact mode keeps meters visible and persists", async ({ page }) => {
	await launch(page);
	await page.keyboard.press("c");
	await expect(page.locator("#compactToggle")).toHaveText("Expand");
	await expect(page.locator("#meters")).toBeVisible();
	await expect
		.poll(() => page.evaluate(() => window.desktop.settings.compact))
		.toBe(true);
});

test("a slow device cannot overwrite the current channels or start early", async ({
	page,
}) => {
	await launch(page);
	await page.evaluate(() => window.desktop.hold("get_device_config"));
	await page.selectOption("#device", "Mic");
	await expect(page.locator("#start")).toBeDisabled();
	await page.keyboard.press("s");
	expect(await calls(page, "start_capture")).toHaveLength(0);
	await page.selectOption("#device", "Interface");
	await page.evaluate(() =>
		window.desktop.resolve({
			channels: 1,
			sampleRates: [44100],
			defaultSampleRate: 44100,
		}),
	);
	await expect(page.locator("#channels")).toHaveValue("0,1");
	await expect(page.locator("#rate")).toHaveValue("48000");
	await page.keyboard.press("s");
	await expect
		.poll(() => calls(page, "start_capture"))
		.toMatchObject([
			{ device: "Interface", channels: [0, 1], sampleRate: 48000 },
		]);
});

test("missing saved input never auto-starts the fallback or saves it on a view change", async ({
	page,
}) => {
	await launch(page, {
		device: "Disconnected",
		autoStart: true,
		target: -100,
		ceiling: 10,
	});
	expect(await calls(page, "start_capture")).toHaveLength(0);
	await expect(page.locator("#target")).toHaveValue("-23");
	await expect(page.locator("#ceiling")).toHaveValue("-1");
	await page.click("#compactToggle");
	await expect
		.poll(() => page.evaluate(() => window.desktop.settings.compact))
		.toBe(true);
	expect(await page.evaluate(() => window.desktop.settings.device)).toBe(
		"Disconnected",
	);
});

test("a failed full scan is retried after hotplug", async ({ page }) => {
	await page.clock.install();
	await launch(page);
	await page.evaluate(() => {
		const d = window.desktop;
		d.devices = d.devices.slice(1);
		d.overrides.list_devices = ({ includeAsio }) => {
			if (includeAsio) {
				delete d.overrides.list_devices;
				throw new Error("busy");
			}
			return d.devices;
		};
	});
	await page.clock.fastForward(2100);
	await expect(page.locator("#device")).toHaveValue("Interface");
	await page.clock.fastForward(2100);
	await expect(page.locator("#device")).toHaveValue("Mic");
	await expect(page.locator("#channels")).toHaveValue("0");
});

test("changing rates refreshes the guide and EBU unlock restores the custom target", async ({
	page,
}) => {
	await launch(page, { guide: "pink", target: -18 });
	await page.click("#settingsToggle");
	await page.selectOption("#rate", "44100");
	expect(await calls(page, "noise_reference")).toMatchObject([
		{ sampleRate: 48000 },
		{ sampleRate: 44100 },
	]);
	await page.selectOption("#meterScale", "ebu9");
	await expect(page.locator("#target")).toHaveValue("-23");
	await page.selectOption("#meterScale", "full");
	await expect(page.locator("#target")).toHaveValue("-18");
	await page.fill("#target", "5");
	await page.keyboard.press("Tab");
	await expect(page.locator("#target")).toHaveValue("-18");
});

test("polling leaves slow device configuration alone", async ({ page }) => {
	await page.clock.install();
	await launch(page);
	await page.evaluate(() => window.desktop.hold("get_device_config"));
	await page.selectOption("#device", "Mic");
	await page.clock.fastForward(4100);
	await expect(page.locator("#start")).toBeDisabled();
	expect(await calls(page, "get_device_config")).toHaveLength(2);
	await page.evaluate(() =>
		window.desktop.resolve({
			channels: 1,
			sampleRates: [44100],
			defaultSampleRate: 44100,
		}),
	);
	await expect(page.locator("#start")).toBeEnabled();
	await expect(page.locator("#rate")).toHaveValue("44100");
});

test("overlapping preference writes preserve the most recent values", async ({
	page,
}) => {
	await launch(page);
	await page.evaluate(() => window.desktop.hold("plugin:store|save"));
	await page.click("#compactToggle");
	await page.click("#compactToggle");
	await page.fill("#target", "-17");
	await page.keyboard.press("Tab");
	await page.evaluate(() => window.desktop.resolve());
	await expect
		.poll(() => page.evaluate(() => window.desktop.settings))
		.toMatchObject({ compact: false, target: -17 });
});

test("auto-start reuses the guide request for the restored input", async ({
	page,
}) => {
	await launch(page, {
		device: "Interface",
		autoStart: true,
		sampleRate: 44100,
		channels: "2,3",
		guide: "brown",
	});
	await expect(page.locator("#stop")).toBeVisible();
	expect(await calls(page, "noise_reference")).toEqual([
		{ kind: "brown", sampleRate: 44100 },
	]);
	expect(await calls(page, "start_capture")).toMatchObject([
		{ device: "Interface", channels: [2, 3], sampleRate: 44100 },
	]);
});

test("the advice only names a button that is on screen", async ({ page }) => {
	await launch(page);
	const detail = page.locator("#gainDetail");
	await expect(detail).toContainText("Press Start");
	await page.click("#start");
	await page.evaluate(() => window.desktop.meter({ truePeakMaxDb: -14 }));
	await expect(detail).toContainText("press Reset");
	await page.click("#stop");
	await expect(detail).toContainText("press Start");
});

test("with no inputs, asks for one instead of offering Start", async ({
	page,
}) => {
	await page.clock.install();
	await launch(page);
	await page.evaluate(() => {
		window.desktop.devices = [];
	});
	await page.clock.fastForward(2100);
	await expect(page.locator("#gainDetail")).toHaveText(
		"Connect an audio input.",
	);
	await expect(page.locator("#start")).toBeDisabled();
	await expect(page.locator("#device option:checked")).toHaveText(
		"No input devices found",
	);
});

test("one button sets and clears the spectrum reference", async ({ page }) => {
	await launch(page, { showSpectrum: true });
	const reference = page.locator("#freezeRef");
	await page.click("#start");
	await page.evaluate(() => window.desktop.meter());
	await reference.click();
	await expect(reference).toHaveText("Clear reference");
	await reference.click();
	await expect(reference).toHaveText("Set reference");
	await expect(page.locator("#maxHoldClear")).toBeHidden();
	await page.check("#maxHold");
	await expect(page.locator("#maxHoldClear")).toBeVisible();
});
