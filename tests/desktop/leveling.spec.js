import { expect, test } from "@playwright/test";
import { launch } from "./app.js";

test("gain accounts for the ceiling before tolerance, including stopped edits", async ({
	page,
}) => {
	await launch(page);
	await page.click("#start");
	const meter = (values) =>
		page.evaluate((v) => window.desktop.meter(v), values);
	const gain = page.locator("#delta");
	const warning = page.locator("#peakNotice");
	await meter({});
	await expect(gain).toHaveAttribute("data-state", "risk");
	await expect(gain).toContainText("4.0 dB below target");
	await expect(warning).toBeHidden();
	await meter({ integrated: -24, truePeakMaxDb: -2 });
	await expect(gain).toHaveAttribute("data-state", "target");
	await meter({ integrated: -23.9, truePeakMaxDb: -1.3 });
	await expect(gain).toHaveAttribute("data-state", "target");
	await meter({ integrated: -23, truePeakMaxDb: -1 });
	await expect(warning).toHaveText("At peak limit");
	await meter({ integrated: -20, truePeakMaxDb: 0.5 });
	await expect(gain).toContainText("−3.0 dB");
	await expect(warning).toContainText("1.5 dB over peak limit");
	await expect(warning).toContainText("0.5 dB above 0 dBTP");
	await page.click("#stop");
	await page.fill("#ceiling", "1");
	await page.keyboard.press("Tab");
	await expect(warning).toContainText("earlier peak limit");
	await expect(warning).not.toContainText("over peak limit");
	await expect(page.locator("#tpCard")).toHaveClass(/clipping/);
});

test("missing levels do not generate false warnings or negative zero", async ({
	page,
}) => {
	await launch(page);
	await page.click("#start");
	await page.evaluate(() =>
		window.desktop.meter({ integrated: -70, truePeakMaxDb: -120 }),
	);
	await expect(page.locator("#delta strong")).toHaveText("—");
	await page.evaluate(() =>
		window.desktop.meter({ integrated: -28, truePeakMaxDb: -120 }),
	);
	await expect(page.locator("#delta strong")).toHaveText("—");
	await expect(page.locator("#gainDetail")).toContainText(
		"Measure a few seconds",
	);
	await page.evaluate(() => window.desktop.meter({ integrated: -22.99 }));
	await expect(page.locator(".delta-label")).toHaveText("On target");
	await expect(page.locator(".gain-check")).toBeVisible();
});

test("Settings adapts when resizing and plots retain usable heights", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 560 });
	await launch(page, { showSpectrum: true });
	await page.click("#start");
	await page.evaluate(() =>
		window.desktop.meter({ truePeakMaxDb: 1.5, droppedMs: 15 }),
	);
	await page.click("#settingsToggle");
	const settings = page.locator("#settingsPanel");
	await expect(settings).toHaveAttribute("aria-modal", "true");
	await expect(page.locator("#settingsClose")).toBeFocused();
	await page.keyboard.press("s");
	await expect(page.locator("#stop")).toBeVisible();
	for (const width of [320, 719, 720, 899, 900, 960, 320]) {
		await page.setViewportSize({ width, height: width === 320 ? 560 : 720 });
		await expect(page.locator("#settingsClose")).toBeVisible({
			visible: width < 900,
		});
		for (const id of ["#meters", "#spectrum"]) {
			expect(
				(await page.locator(id).boundingBox()).height,
			).toBeGreaterThanOrEqual(110);
		}
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth),
		).toBeLessThanOrEqual(width);
	}
	await page.keyboard.press("Escape");
	await expect(page.locator("#settingsToggle")).toBeFocused();
	await page.click("#compactToggle");
	await expect(page.locator("#compactToggle")).toHaveText("Expand");
	await expect(page.locator("#reset")).toBeInViewport();
	await expect(page.locator("#stop")).toBeInViewport();
});

test("visible meters draw during capture, frozen plots repaint only on changes", async ({
	page,
}) => {
	await launch(page);
	await page.evaluate(async () => {
		await document.fonts.ready;
		window.paints = { meters: 0, spectrum: 0 };
		for (const canvas of document.querySelectorAll("canvas")) {
			const ctx = canvas.getContext("2d");
			const clear = ctx.clearRect.bind(ctx);
			ctx.clearRect = (...args) => {
				window.paints[canvas.id]++;
				clear(...args);
			};
		}
	});
	const sample = () =>
		page.evaluate(async () => {
			for (let i = 0; i < 5; i++)
				await new Promise((resolve) => requestAnimationFrame(resolve));
			return window.paints;
		});
	const idle = await sample();
	expect(await sample()).toEqual(idle);
	await page.click("#start");
	const active = await sample();
	expect(active.meters).toBeGreaterThan(idle.meters);
	expect(active.spectrum).toBe(0);
	await page.click("#stop");
	const frozen = await sample();
	expect(await sample()).toEqual(frozen);
	await page.fill("#target", "-19");
	const changed = await sample();
	expect(changed.meters).toBeGreaterThan(frozen.meters);
	expect(await sample()).toEqual(changed);
});

test("spectrum-only and numeric-only modes keep the readings available", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 560 });
	await launch(page, { showMeters: false, showSpectrum: true });
	await expect(page.locator("#meters")).toBeHidden();
	await expect(page.locator("#spectrum")).toBeVisible();
	await page.click("#settingsToggle");
	await page.uncheck("#showSpectrum");
	await page.click("#settingsClose");
	await page.click("#start");
	await page.evaluate(() => window.desktop.meter());
	await expect(page.locator("#spectrum")).toBeHidden();
	await expect(page.locator("#integrated")).toHaveText("-28.0");
});

test("one gain suggestion respects the loudest peak and explains the gap", async ({
	page,
}) => {
	await launch(page);
	await page.click("#start");
	const meter = (truePeakMaxDb) =>
		page.evaluate(
			(peak) =>
				window.desktop.meter({ integrated: -40.1, truePeakMaxDb: peak }),
			truePeakMaxDb,
		);
	await meter(-13.2);
	const gain = page.locator("#delta");
	await expect(gain).toContainText("Raise level");
	await expect(gain.locator("strong")).toHaveText("+12.2 dB");
	await expect(gain).toContainText("4.9 dB below target");
	await expect(gain).not.toContainText("17.1");
	for (const width of [960, 320]) {
		await page.setViewportSize({ width, height: 560 });
		expect(await page.locator(".gain-warning").boundingBox()).toMatchObject({
			width: 20,
			height: 20,
		});
	}
	await meter(-11.19);
	await expect(gain.locator("strong")).toHaveText("+10.1 dB");
	await meter(-1);
	await expect(gain.locator("strong")).toHaveText("No change");
	await meter(-0.89);
	await expect(gain).toContainText("Lower level");
	await expect(gain.locator("strong")).toHaveText("−0.2 dB");
	await page.click("#reset");
	await expect(page.locator(".gain-warning")).toBeHidden();
	await expect(page.locator(".delta-label")).toHaveText("Suggested gain");
});

test("don't suggest boosting beyond digital full scale or with missing audio", async ({
	page,
}) => {
	await launch(page, { ceiling: 2 });
	await page.click("#start");
	await page.evaluate(() => window.desktop.meter());
	await expect(page.locator("#delta strong")).toHaveText("+2.0 dB");
	await page.evaluate(() => window.desktop.meter({ droppedMs: 8 }));
	await expect(page.locator("#delta strong")).toHaveText("—");
	await expect(page.locator("#gainDetail")).toContainText(
		"Reset and measure again",
	);
});

test("musician help works by pointer and keyboard and stays inside small windows", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 560 });
	await launch(page);
	await page.click("#start");
	await page.evaluate(() => window.desktop.meter());
	// Only the question mark opens help, not the reading beside it.
	await page.hover("#integrated");
	await page.waitForTimeout(600);
	await expect(page.locator(".measurement-tip:visible")).toHaveCount(0);
	await page.hover('[data-help="take"] .help-button');
	await expect(page.locator("#help-take")).toBeVisible();
	await expect(page.locator("#help-take")).toContainText("Range (LRA)");
	await expect(page.locator("#help-take")).toBeInViewport({ ratio: 1 });
	await page.keyboard.press("Escape");
	await expect(page.locator("#help-take")).toBeHidden();
	await page.click("#delta .help-button");
	await expect(page.locator("#help-gain")).toContainText("lower target");
	await expect(page.locator("#help-gain")).toBeVisible();
	await page.click("#delta .help-button");
	await expect(page.locator("#help-gain")).toBeHidden();
	for (const name of ["target", "limit", "peak", "note", "phrase", "take"]) {
		const button = page.locator(`[data-help="${name}"] .help-button`);
		await button.focus();
		await expect(button).toHaveAttribute("aria-describedby", `help-${name}`);
		await expect(page.locator(`#help-${name}`)).toBeInViewport({ ratio: 1 });
		await page.keyboard.press("Escape");
	}
	await page.click("#compactToggle");
	await page.click("#tpCard .help-button");
	await expect(page.locator("#help-peak")).toBeInViewport({ ratio: 1 });
	await expect(page.locator("#help-peak")).toContainText("Max");
});

test("Target help keeps its emphasis and stays pinned through screenshot shortcuts", async ({
	page,
}) => {
	await launch(page);
	const tip = page.locator("#help-target");
	const button = page.locator('[data-help="target"] .help-button');
	await button.hover();
	await expect(tip).toBeVisible();
	await page.keyboard.press("Meta+Shift+4");
	await expect(tip).toBeVisible();
	await button.click();
	await page.mouse.move(5, 5);
	await page.keyboard.press("Shift+Meta+5");
	await button.blur();
	await button.focus();
	await page.keyboard.press("PrintScreen");
	await expect(tip).toBeVisible();
	await expect(tip.locator("p strong")).toHaveText("whole take");
	await expect(tip.locator("p strong")).toHaveCSS("font-weight", "700");
	await button.click();
	await expect(tip).toBeHidden();
});
