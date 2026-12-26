export const LOUDNESS_FLOOR = -70;
export const PEAK_FLOOR = -120;
const tolerance = 1;

function signed(db: number) {
	return `${db < 0 ? "−" : "+"}${Math.abs(db).toFixed(1)} dB`;
}

function amount(db: number) {
	return db < 0.05 ? "<0.1 dB" : `${db.toFixed(1)} dB`;
}

export function noAdvice(detail: string) {
	return { state: "idle", label: "Suggested gain", text: "—", detail };
}

// Make one recommendation for the source level. Keep the unrounded
// difference for the comparison, then round the available boost down
// (or the required cut up) so following the display respects the limit.
export function leveling(
	integrated: number,
	peak: number,
	target: number,
	ceiling: number,
	running = true,
) {
	if (!Number.isFinite(target) || !Number.isFinite(ceiling))
		return noAdvice("Enter a target and a peak limit.");
	if (
		!Number.isFinite(integrated) ||
		integrated <= LOUDNESS_FLOOR ||
		!Number.isFinite(peak) ||
		peak <= PEAK_FLOOR
	)
		return noAdvice("Measure a few seconds, including a loud part.");

	const wanted = target - integrated;
	// Even if the user allows overs, don't recommend pushing a peak
	// beyond digital full scale.
	const available = Math.min(ceiling, 0) - peak;
	if (Math.abs(wanted) <= tolerance && available >= 0)
		return {
			state: "target",
			label: "On target",
			text: "", // the check icon stands in for a number
			detail: "Keep the current level.",
		};

	const limit = Math.floor(available * 10 + 1e-9) / 10;
	const change = Math.min(Math.round(wanted * 10) / 10, limit);
	const limited = wanted > available;
	const label =
		change < 0 ? "Lower level" : change > 0 ? "Raise level" : "Level";
	const text = change === 0 ? "No change" : signed(change);
	if (limited) {
		const gap = wanted - change;
		const reason =
			ceiling > 0
				? "Louder could cause distortion."
				: "Louder would exceed the peak limit.";
		const detail =
			gap >= 0.05
				? `You’ll be ${amount(gap)} below target. ${reason}`
				: "Your loudest peak sets the limit. Check again after adjusting.";
		return { state: "risk", label, text, detail };
	}
	return {
		state: "adjust",
		label,
		text,
		detail: `After adjusting, press ${running ? "Reset" : "Start"} and repeat the passage.`,
	};
}

export function peakWarning(
	peak: number,
	ceiling: number,
	latchedAt: number | null,
) {
	if (!Number.isFinite(peak) || peak <= PEAK_FLOOR) return "";
	const notes: string[] = [];
	if (peak > ceiling) notes.push(`${amount(peak - ceiling)} over peak limit`);
	else if (peak === ceiling) notes.push("At peak limit");
	if (peak > 0) notes.push(`${amount(peak)} above 0 dBTP, may distort`);
	if (latchedAt !== null && latchedAt !== ceiling)
		notes.push(`Reached earlier peak limit (${latchedAt} dBTP)`);
	return notes.join(". ");
}

export function fmt(v: number, floor = LOUDNESS_FLOOR): string {
	if (!Number.isFinite(v) || v <= floor) return "−∞";
	return v.toFixed(1);
}
