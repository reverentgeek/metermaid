import { expect, test } from "@playwright/test";
import { calls, launch } from "./app.js";

const setPin = "plugin:window|set_always_on_top";

test("pin follows the window across views while measuring", async ({
	page,
}) => {
	await page.setViewportSize({ width: 320, height: 560 });
	await launch(page);
	await page.click("#start");
	const pin = page.getByRole("button", { name: "Always on Top" });
	await expect(pin).toHaveAttribute("aria-pressed", "false");
	await pin.press("Space");
	await expect(pin).toHaveAttribute("aria-pressed", "true");
	await expect(pin).toHaveAttribute("title", "Stop keeping MeterMaid on top");
	await page.click("#compactToggle");
	await page.evaluate(() => window.desktop.meter({ droppedMs: 15 }));
	await expect(pin).toBeInViewport({ ratio: 1 });
	await expect(pin).toHaveAttribute("aria-pressed", "true");
	await pin.click();
	await page.click("#compactToggle");
	await expect(pin).toHaveAttribute("aria-pressed", "false");
	await expect(page.locator("#stop")).toBeVisible();
	expect(await calls(page, setPin)).toEqual([
		{ label: "main", value: true },
		{ label: "main", value: false },
	]);
	expect(await calls(page, "reset_integrated")).toHaveLength(0);
});

test("pending or refused window changes never show a false success", async ({
	page,
}) => {
	await launch(page);
	const pin = page.locator("#pinToggle");
	await page.evaluate((command) => window.desktop.hold(command), setPin);
	await pin.dblclick();
	expect(await calls(page, setPin)).toHaveLength(1);
	await page.evaluate(() => window.desktop.reject("denied"));
	await expect(page.locator("#pinNotice")).toBeVisible();
	await expect(pin).toHaveAttribute("aria-pressed", "false");
	await page.evaluate((command) => window.desktop.hold(command), setPin);
	await pin.click();
	await page.evaluate(() => window.desktop.resolve());
	await expect(page.locator("#pinNotice")).toContainText("didn’t apply");
	await expect(pin).toHaveAttribute("aria-pressed", "false");
	await pin.click();
	await expect(pin).toHaveAttribute("aria-pressed", "true");
	await expect(page.locator("#pinNotice")).toBeHidden();
	await page.reload();
	await expect(pin).toBeEnabled();
	await expect(pin).toHaveAttribute("aria-pressed", "false");
	expect(await calls(page, setPin)).toHaveLength(0);
});
