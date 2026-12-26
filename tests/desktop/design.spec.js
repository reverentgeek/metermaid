// Keeps the app on the shared design tokens. When this fails, use a value from
// design/tokens.css. docs/design-system.md says which, and how to add one.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";
import { launch } from "./app.js";

const read = (path) =>
	readFileSync(
		fileURLToPath(new URL(`../../${path}`, import.meta.url)),
		"utf8",
	);
const strip = (css) =>
	css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/url\("data:[^"]*"\)/g, "");
const tokens = strip(read("design/tokens.css"));
const value = Object.fromEntries(
	[...tokens.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
);

test("App styles only use the shared colors, gaps, corners and text sizes", () => {
	const css = strip(read("src/styles.css"));
	const own = [...css.matchAll(/^\s*--([\w-]+):/gm)].map((m) => m[1]);
	const used = [...css.matchAll(/var\(--([\w-]+)/g)].map((m) => m[1]);
	const set = ["meter-cols", "tp-span"]; // by main.ts
	expect(
		used.filter((n) => !(n in value) && !own.includes(n) && !set.includes(n)),
	).toEqual([]);
	expect(css.match(/#[0-9a-f]{3,8}\b(?=[^{}]*;)|rgba?\(|hsla?\(/gi)).toBeNull();
	const wrong = [];
	for (const [, name, list] of css.matchAll(
		/(?:^|[;{\s])((?:margin|padding|gap|row-gap|column-gap|border-radius|font-size)[\w-]*):\s*([^;}]+)/g,
	))
		for (const part of list.replace(/\([^)]*\)/g, "").split(/[\s/]+/))
			if (!/^(var|0|auto|50%|inherit)$/.test(part))
				wrong.push(`${name}: ${list}`);
	expect(wrong).toEqual([]);
	expect(read("src/rendering.ts")).not.toMatch(
		/"#[0-9a-f]{3,8}"|rgba?\((?!\$)/i,
	);
});

test("Text and control outlines have enough contrast", () => {
	const light = (name) => {
		const hex = value[name].slice(1);
		const [r, g, b] = [0, 2, 4].map((i) => {
			const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		});
		return 0.2126 * r + 0.7152 * g + 0.0722 * b;
	};
	const low = [];
	const check = (names, grounds, least) => {
		for (const name of names)
			for (const ground of grounds) {
				const [a, b] = [light(name), light(ground)].sort((x, y) => y - x);
				const ratio = (a + 0.05) / (b + 0.05);
				if (ratio < least)
					low.push(`${name} on ${ground}: ${ratio.toFixed(2)}`);
			}
	};
	const grounds = ["bg", "plot", "panel", "control"];
	check(["text", "soft", "muted"], grounds, 4.5);
	check(["green", "amber", "red", "blue"], ["bg", "plot", "panel"], 4.5);
	const filled = ["green", "green-bright", "green-low"];
	check(["bg"], [...filled, "amber", "amber-bright", "amber-low"], 4.5);
	check(["edge", "blue"], grounds, 3);
	expect(low).toEqual([]);
});

test("Controls keep their height in every view", async ({ page }) => {
	await launch(page, { showSpectrum: true, maxHold: true });
	await page.click("#start");
	for (const width of [960, 800, 320]) {
		await page.setViewportSize({ width, height: 720 });
		for (const compact of [false, true]) {
			const sizes = await page.evaluate(() =>
				[...document.querySelectorAll(".btn, .select, .num-field")]
					.map((e) => [e.id || e.className, e.getBoundingClientRect().height])
					.filter(([, height]) => height && height !== 32),
			);
			expect(sizes, `${width}px, compact ${compact}`).toEqual([]);
			expect(
				await page.evaluate(
					() => document.documentElement.scrollWidth - innerWidth,
				),
			).toBeLessThanOrEqual(0);
			await page.click("#compactToggle");
		}
	}
});
