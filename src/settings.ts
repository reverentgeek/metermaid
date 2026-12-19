import { load, type Store } from "@tauri-apps/plugin-store";

export type MeterScale = "full" | "ebu9" | "ebu18" | "lu9" | "lu18";
export const EBU_TARGET_LUFS = -23;
export function isMeterScale(value: unknown): value is MeterScale {
	return (
		value === "full" ||
		value === "ebu9" ||
		value === "ebu18" ||
		value === "lu9" ||
		value === "lu18"
	);
}

const ranges = { target: [-70, 0], ceiling: [-60, 3] } as const;
type Level = keyof typeof ranges;
function validLevel(key: Level, value: unknown): value is number {
	const [min, max] = ranges[key];
	return typeof value === "number" && value >= min && value <= max;
}

export function bindLevel(
	input: HTMLInputElement,
	key: Level,
	commit: (value: number) => void,
) {
	const [min, max] = ranges[key];
	input.min = String(min);
	input.max = String(max);
	let previous = input.value;
	input.addEventListener("change", () => {
		if (!validLevel(key, input.valueAsNumber)) {
			input.value = previous;
			input.dispatchEvent(new Event("input"));
			input.setCustomValidity(`Enter a value between ${min} and ${max}.`);
			input.reportValidity();
			input.setCustomValidity("");
			return;
		}
		previous = input.value;
		commit(input.valueAsNumber);
	});
}

let store: Store | undefined;
export async function readSettings() {
	store = await load("settings.json");
	const values = Object.fromEntries(await store.entries<unknown>());
	const scale = values.meterScale;
	// Beta 2 used a combined readout switch and target-dependent LU scales.
	const meterScale: MeterScale = isMeterScale(scale)
		? scale
		: scale === "9" || scale === "18"
			? `${values.target === EBU_TARGET_LUFS ? "ebu" : "lu"}${scale}`
			: "full";
	return {
		device: typeof values.device === "string" ? values.device : "",
		channels: typeof values.channels === "string" ? values.channels : "",
		sampleRate: typeof values.sampleRate === "number" ? values.sampleRate : 0,
		target: validLevel("target", values.target) ? values.target : -23,
		ceiling: validLevel("ceiling", values.ceiling) ? values.ceiling : -1,
		autoStart: values.autoStart === true,
		resetHintSeen: values.resetHintSeen === true,
		maxHold: values.maxHold === true,
		guide:
			values.guide === "pink" || values.guide === "brown" ? values.guide : "",
		showMeters: values.showMeters !== false,
		showSpectrum: values.showSpectrum === true,
		compact: values.compact === true,
		showTpReadout: (values.showTpReadout ?? values.showLiveReadouts) !== false,
		showMsReadouts:
			(values.showMsReadouts ?? values.showLiveReadouts) !== false,
		showSuggestedGain: values.showSuggestedGain !== false,
		meterScale,
	} as const;
}

type Settings = Awaited<ReturnType<typeof readSettings>>;
let pending: Partial<Settings> | undefined;
let writing = false;

// Snapshot values before awaiting IPC. Merge changes made during an older save.
export async function saveSettings(changes: Partial<Settings>) {
	if (!store) return;
	pending = { ...pending, ...changes };
	if (writing) return;
	writing = true;
	try {
		while (pending) {
			const snapshot = pending;
			pending = undefined;
			try {
				for (const [key, value] of Object.entries(snapshot))
					await store.set(key, value);
				await store.save();
			} catch (error) {
				console.warn("Could not save settings", error);
			}
		}
	} finally {
		writing = false;
	}
}
