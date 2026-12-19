import { getCurrentWindow } from "@tauri-apps/api/window";

export async function installPin(
	button: HTMLButtonElement,
	notice: HTMLElement,
) {
	let pinned = false;

	function render(value: boolean) {
		pinned = value;
		button.setAttribute("aria-pressed", String(value));
		button.title = value
			? "Stop keeping MeterMaid on top"
			: "Keep MeterMaid on top";
	}

	try {
		const current = getCurrentWindow();
		render(await current.isAlwaysOnTop());
		button.disabled = false;
		button.addEventListener("click", async () => {
			if (button.hasAttribute("aria-busy")) return;
			button.setAttribute("aria-busy", "true");
			notice.hidden = true;
			const desired = !pinned;
			try {
				await current.setAlwaysOnTop(desired);
				render(await current.isAlwaysOnTop());
				if (pinned !== desired) {
					notice.textContent = "Your desktop didn’t apply Always on Top.";
					notice.hidden = false;
				}
			} catch {
				notice.textContent =
					"Couldn’t confirm Always on Top. Click the pin to try again.";
				notice.hidden = false;
			} finally {
				button.removeAttribute("aria-busy");
			}
		});
	} catch {
		button.title = "Always on Top is unavailable on this desktop";
	}
}
