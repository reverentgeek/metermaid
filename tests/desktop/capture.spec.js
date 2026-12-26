import { expect, test } from "@playwright/test";
import { calls, launch } from "./app.js";

async function take(page) {
	await launch(page);
	await page.click("#start");
	await expect(page.locator("#stop")).toBeVisible();
	await page.evaluate(() => window.desktop.meter());
	await expect(page.locator("#integrated")).toHaveText("-28.0");
}

test("a startup fault wins over a delayed success reply", async ({ page }) => {
	await launch(page);
	await page.evaluate(() => window.desktop.hold("start_capture"));
	await page.click("#start");
	const [{ sessionId }] = await calls(page, "start_capture");
	await page.evaluate(
		(id) =>
			window.desktop.emit("stream-error", {
				sessionId: id,
				message: "Disconnected",
			}),
		sessionId,
	);
	await expect(page.locator("#start")).toBeEnabled();
	expect(await calls(page, "stop_capture")).toEqual([{ sessionId }]);
	await page.evaluate(() =>
		window.desktop.resolve({ generation: 1, sampleRate: 48000, channels: 2 }),
	);
	await expect(page.locator("#errorMessage")).toContainText("Disconnected");
	await expect(page.locator("#stop")).toBeHidden();
});

test("a frozen result uses its own source and ignores late data and faults", async ({
	page,
}) => {
	await take(page);
	const [{ sessionId }] = await calls(page, "start_capture");
	await page.evaluate(() => window.desktop.meter({ truePeakMaxDb: -14 }));
	await page.click("#stop");
	await page.evaluate(() =>
		window.desktop.meter({ integrated: -13, droppedMs: 12 }),
	);
	await page.fill("#target", "-20");
	await expect(page.locator("#integrated")).toHaveText("-28.0");
	await expect(page.locator("#delta")).toContainText("+8.0 dB");
	await expect(page.locator("#dropFlag")).toBeHidden();
	await page.selectOption("#device", "Mic");
	await expect(page.locator("#status")).toHaveAttribute("title", /Interface/);
	await page.click("#start");
	await page.evaluate((id) => {
		window.desktop.meter({ sessionId: id, integrated: -16 });
		window.desktop.emit("stream-error", {
			sessionId: id,
			message: "Late error",
		});
	}, sessionId);
	await expect(page.locator("#integrated")).toHaveText("—");
	await expect(page.locator("#stop")).toBeVisible();
	await expect(page.locator("#errorBanner")).toBeHidden();
});

test("reset waits for acknowledgement and rejects old frames", async ({
	page,
}) => {
	await take(page);
	await page.evaluate(() => window.desktop.hold("reset_integrated"));
	await page.click("#reset");
	await page.evaluate(() =>
		window.desktop.meter({ integrated: -14, truePeakMaxDb: 2, droppedMs: 12 }),
	);
	await expect(page.locator("#integrated")).toHaveText("-28.0");
	await page.evaluate(() => window.desktop.resolve(2));
	await expect(page.locator("#integrated")).toHaveText("—");
	await page.evaluate(() =>
		window.desktop.meter({ generation: 1, truePeakMaxDb: 1, droppedMs: 12 }),
	);
	await expect(page.locator("#tpCard")).not.toHaveClass(/clipping/);
	await expect(page.locator("#dropFlag")).toBeHidden();
	await expect(page.locator("#integrated")).toHaveText("—");
	await page.evaluate(() =>
		window.desktop.meter({ generation: 2, integrated: -23 }),
	);
	await expect(page.locator("#integrated")).toHaveText("-23.0");
});

test("failed reset preserves results and failed Stop offers recovery", async ({
	page,
}) => {
	await take(page);
	await page.evaluate(() => window.desktop.hold("reset_integrated"));
	await page.click("#reset");
	await page.evaluate(() => window.desktop.reject("Reset failed"));
	await expect(page.locator("#errorMessage")).toContainText("Reset failed");
	await expect(page.locator("#integrated")).toHaveText("-28.0");
	await page.evaluate(() => window.desktop.hold("stop_capture"));
	await page.click("#stop");
	await page.evaluate(() => window.desktop.reject("Busy"));
	await expect(page.locator("#stop")).toHaveText("Retry Stop");
	await expect(page.locator("#device")).toBeDisabled();
	await page.click("#stop");
	await expect(page.locator("#start")).toBeEnabled();
});

test("About traps focus and blocks shortcuts, then Space resets once", async ({
	page,
}) => {
	await take(page);
	await page.locator("#settingsToggle").focus();
	await page.evaluate(() => window.desktop.emit("menu-about"));
	await expect(page.locator("#aboutClose")).toBeFocused();
	await page.keyboard.press("Shift+Tab");
	await expect(page.locator("#aboutModal :focus")).toHaveCount(1);
	await page.keyboard.press("Tab");
	await expect(page.locator("#aboutClose")).toBeFocused();
	for (const key of ["s", "m", "c", "Space"]) {
		await page.locator("#aboutModal a").first().focus();
		await page.keyboard.press(key);
	}
	expect(await calls(page, "stop_capture")).toHaveLength(0);
	expect(await calls(page, "reset_integrated")).toHaveLength(0);
	await expect(page.locator("#maxHold")).not.toBeChecked();
	await expect(page.locator("#compactToggle")).toHaveText("Compact");
	await page.keyboard.press("Escape");
	await expect(page.locator("#settingsToggle")).toBeFocused();
	await page.click('.num-step[data-for="target"][data-dir="up"]');
	await page.keyboard.press("Shift+Space");
	await page.keyboard.down("Space");
	await page.keyboard.down("Space");
	await page.keyboard.up("Space");
	expect(await calls(page, "reset_integrated")).toHaveLength(1);
});

test("interrupted measurements remain identifiable after changing inputs", async ({
	page,
}) => {
	await take(page);
	await page.evaluate(() =>
		window.desktop.emit("stream-error", {
			sessionId: window.desktop.sessionId,
			message: "Disconnected",
		}),
	);
	await expect(page.locator("#status")).toHaveText("Incomplete take");
	await page.selectOption("#device", "Mic");
	await expect(page.locator("#status")).toHaveText("Incomplete take");
	await expect(page.locator("#status")).toHaveAttribute("title", /Interface/);
	await expect(page.locator("#errorMessage")).toContainText("Disconnected");
});
