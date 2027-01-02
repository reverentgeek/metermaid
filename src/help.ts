// Keep explanations available to assistive technology even when the visual
// tooltip is closed. Only the help buttons participate in the tab order.
const tips: Record<string, [string, string, string]> = {
	target: [
		"Target loudness",
		"Use the same target for the sounds you want to match. LUFS measures perceived loudness. A reading closer to zero sounds louder.",
		"Try −23 LUFS to start. Or measure a sound you like and use its whole take reading as your target.",
	],
	limit: [
		"Peak limit",
		"The highest level you want even a brief sound to reach. Going above 0 dBTP can cause harsh digital distortion called clipping.",
		"Leave this at −1 dBTP for a little room. MeterMaid measures your sound but doesn’t limit it for you.",
	],
	gain: [
		"How to adjust your level",
		"Gain is a change in volume, measured in decibels (dB). Adjust the level going into MeterMaid. If the reading stays the same, you may be adjusting only what you hear in your headphones.",
		"After adjusting, press Reset and repeat the same passage. This keeps the old level out of the new reading.",
	],
	peak: [
		"Peak level (true peak)",
		"A peak is a brief spike in level. The number holds a recent peak so you can read it. Max is the highest peak on any selected channel since Start or Reset.",
		"dBTP measures peaks relative to the digital maximum of 0. If Max is above your peak limit, lower the level of the sound you’re measuring.",
	],
	note: [
		"Right now (momentary)",
		"How loud the last 0.4 seconds sounded. The bar reacts quickly and the number holds briefly so you can read it.",
		"Use this to spot sudden accents. To match overall loudness, compare the whole take readings.",
	],
	phrase: [
		"Last 3 seconds (short-term)",
		"The average loudness over the past three seconds. It follows a musical phrase more smoothly than the Right now meter.",
		"Compare a quiet verse with a loud chorus. A reading of −18 LUFS sounds louder than −24 LUFS.",
	],
	take: [
		"Whole take (integrated)",
		"The overall loudness since Start or Reset, with very quiet passages filtered out. Compare this number with your target. For a fair comparison, measure the same passage at each setting.",
		"Range (LRA) shows how much the loudness varies. A bigger range means more contrast between soft and loud parts. A change of 1 LU is about 1 dB.",
	],
	spectrum: [
		"Spectrum",
		"Bass is on the left, midrange in the middle and treble on the right. Taller bars mean more sound at that frequency.",
		"Hover over the graph to see frequency in hertz (Hz) and level in dBFS, where 0 is the digital maximum. Compare the shape for tone and the whole take reading for volume.",
	],
};

const limitedAdvice =
	"Try a lower target for all the sounds you want to match. A compressor can also soften brief peaks. Reset and measure again after each change.";

export function installHelp() {
	let current: HTMLElement | undefined;
	let pinned = false;
	let timer: number | undefined;
	function hide() {
		window.clearTimeout(timer);
		if (current) current.hidden = true;
		current = undefined;
		pinned = false;
	}
	for (const group of document.querySelectorAll<HTMLElement>("[data-help]")) {
		const key = group.dataset.help!;
		const [name, explanation, advice] = tips[key];
		const button = document.createElement("button");
		button.type = "button";
		button.className = "help-button";
		button.textContent = "?";
		button.setAttribute("aria-label", `About ${name}`);
		const anchor = group.querySelector(".label, .gain-heading, label") ?? group;
		if (anchor.tagName === "LABEL") anchor.after(button);
		else anchor.append(button);
		const tip = document.createElement("div");
		tip.id = `help-${key}`;
		tip.className = "measurement-tip";
		tip.setAttribute("role", "tooltip");
		tip.hidden = true;
		const title = document.createElement("strong");
		title.textContent = name;
		const body = document.createElement("p");
		body.textContent = explanation;
		const next = document.createElement("p");
		if (key === "target") {
			const [before, after] = advice.split("whole take");
			const reading = document.createElement("strong");
			reading.textContent = "whole take";
			next.append(before, reading, after);
		} else next.textContent = advice;
		tip.append(title, body, next);
		document.body.append(tip);
		button.setAttribute("aria-describedby", tip.id);
		group.querySelector("input")?.setAttribute("aria-describedby", tip.id);

		function show(pin = false) {
			hide();
			current = tip;
			pinned = pin;
			if (key === "gain")
				next.textContent =
					group.dataset.state === "risk" ? limitedAdvice : advice;
			tip.hidden = false;
			const rect = group.getBoundingClientRect();
			const margin = 8;
			const left = (rect.left + rect.right - tip.offsetWidth) / 2;
			tip.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - tip.offsetWidth - margin))}px`;
			const below = rect.bottom + margin;
			tip.style.top = `${below + tip.offsetHeight + margin <= window.innerHeight ? below : Math.max(margin, rect.top - tip.offsetHeight - margin)}px`;
		}
		button.addEventListener("pointerenter", (e) => {
			if (pinned || e.pointerType === "touch" || current === tip) return;
			// A tip closing under a still mouse also fires this. Don't let it
			// replace help opened from the keyboard.
			if (current && document.activeElement?.matches(".help-button")) return;
			hide();
			timer = window.setTimeout(() => show(), 350);
		});
		function leave() {
			window.clearTimeout(timer);
			if (current === tip && !pinned && document.activeElement !== button)
				timer = window.setTimeout(hide, 150);
		}
		button.addEventListener("pointerleave", leave);
		tip.addEventListener("pointerenter", () => window.clearTimeout(timer));
		tip.addEventListener("pointerleave", leave);
		button.addEventListener("focus", () => {
			if (current !== tip) show();
		});
		button.addEventListener("blur", (event) => {
			// A screen capture overlay can temporarily take window focus.
			if (current === tip && (!pinned || event.relatedTarget)) hide();
		});
		button.addEventListener("click", () => {
			if (pinned && current === tip) hide();
			else show(true);
		});
	}
	document.addEventListener("pointerdown", (e) => {
		if (!(e.target as Element).closest(".help-button, .measurement-tip"))
			hide();
	});
	document.addEventListener("keydown", (e) => {
		if (e.key === "Escape" && current) {
			e.preventDefault();
			hide();
			return;
		}
		// Leave system shortcuts alone, including macOS screenshot shortcuts.
		if (
			e.metaKey ||
			e.ctrlKey ||
			e.altKey ||
			e.shiftKey ||
			e.key === "PrintScreen"
		)
			return;
		if (e.key !== "Enter" && e.key !== " ") hide();
	});
	window.addEventListener("resize", hide);
	document.addEventListener("scroll", hide, true);
}
