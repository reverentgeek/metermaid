import { invoke } from "@tauri-apps/api/core";

interface DeviceInfo {
	// Host-qualified identity: the <option> value and the persisted settings key.
	// ASIO devices are prefixed (`asio:`); default-host devices use the bare name.
	id: string;
	name: string;
	// "default" or "asio" — drives the disambiguating label.
	host: string;
	isDefault: boolean;
}

interface DeviceConfig {
	channels: number;
	defaultSampleRate: number;
	sampleRates: number[];
}

interface Controls {
	deviceSelect: HTMLSelectElement;
	channelSelect: HTMLSelectElement;
	rateSelect: HTMLSelectElement;
	startBtn: HTMLButtonElement;
	changed(): void;
	persist(): void;
	setStatus(text: string, kind: "idle" | "err"): void;
	reportError(context: string, error: unknown): void;
	hideError(): void;
}
interface Selection {
	device: string;
	channels: string;
	sampleRate: number;
}

export function createDevices({
	deviceSelect,
	channelSelect,
	rateSelect,
	startBtn,
	changed,
	persist,
	setStatus,
	reportError,
	hideError,
}: Controls) {
	function deviceSig(devices: DeviceInfo[]): string {
		return devices.map((d) => `${d.isDefault ? "*" : ""}${d.id}`).join("\n");
	}

	// Display label for a device option. ASIO devices are tagged so they're
	// distinguishable from the same hardware's WASAPI endpoint; the default device
	// is annotated too.
	function deviceLabel(d: DeviceInfo): string {
		if (d.host === "asio") return `${d.name} (ASIO)`;
		return d.isDefault ? `${d.name} (default)` : d.name;
	}

	// (Re)render the device <option>s. If `keep` is the id of a device that's still
	// present it stays selected; otherwise the system default (or first device)
	// is selected. Shared by the initial load and the hotplug poller.
	function renderDeviceOptions(devices: DeviceInfo[], keep: string) {
		deviceSelect.innerHTML = "";
		if (devices.length === 0) {
			const opt = document.createElement("option");
			opt.textContent = "No input devices found";
			opt.value = "";
			opt.disabled = opt.selected = true;
			deviceSelect.append(opt);
			return;
		}
		for (const d of devices) {
			const opt = document.createElement("option");
			opt.value = d.id;
			opt.textContent = deviceLabel(d);
			deviceSelect.append(opt);
		}
		if (keep && devices.some((d) => d.id === keep)) {
			deviceSelect.value = keep;
		} else {
			const def = devices.find((d) => d.isDefault) ?? devices[0];
			deviceSelect.value = def.id;
		}
	}

	// Build generic channel options: stereo pairs first, then mono channels.
	function populateChannels(count: number) {
		channelSelect.innerHTML = "";
		const add = (label: string, indices: number[]) => {
			const opt = document.createElement("option");
			opt.value = indices.join(",");
			opt.textContent = label;
			channelSelect.append(opt);
		};
		for (let i = 0; i + 1 < count; i += 2) {
			add(`Ch ${i + 1}–${i + 2}`, [i, i + 1]);
		}
		for (let i = 0; i < count; i++) {
			add(`Ch ${i + 1} (mono)`, [i]);
		}

		channelSelect.selectedIndex = 0; // first stereo pair (Ch 1–2) when available
	}

	function populateRates(rates: number[], def: number) {
		rateSelect.innerHTML = "";
		for (const r of rates) {
			const opt = document.createElement("option");
			opt.value = String(r);
			opt.textContent = `${r / 1000} kHz`;
			if (r === def) opt.selected = true;
			rateSelect.append(opt);
		}
	}

	let revision = 0;
	let signature: string | undefined;
	let busy = false;
	let configuring = false;
	let locked = false;
	let ready = false;
	let failed = false;
	let fallback = false;
	let restore: Selection | undefined;

	function sync() {
		deviceSelect.disabled = locked;
		startBtn.disabled =
			channelSelect.disabled =
			rateSelect.disabled =
				locked || !ready;
	}

	function fail(context: string, error: unknown) {
		failed = true;
		reportError(context, error);
	}

	async function configure(saved?: Selection, notice = "") {
		const device = deviceSelect.value;
		const request = ++revision;
		configuring = !!device;
		ready = false;
		channelSelect.options.length = rateSelect.options.length = 0;
		sync();
		if (!device) {
			setStatus("", "idle"); // the picker says so
			changed();
			return;
		}
		setStatus("Reading input…", "idle");
		try {
			const cfg = await invoke<DeviceConfig>("get_device_config", { device });
			if (request !== revision) return;
			if (!cfg.channels || !cfg.sampleRates.length)
				throw new Error("No usable channels or sample rates");
			populateChannels(cfg.channels);
			populateRates(cfg.sampleRates, cfg.defaultSampleRate);
			if (saved?.device === device) {
				if (
					Array.from(channelSelect.options).some(
						(o) => o.value === saved.channels,
					)
				)
					channelSelect.value = saved.channels;
				if (cfg.sampleRates.includes(saved.sampleRate))
					rateSelect.value = String(saved.sampleRate);
			}
			restore = undefined;
			ready = true;
			sync();
			if (failed) hideError();
			failed = false;
			setStatus(notice, notice ? "err" : "idle");
			changed();
			return true;
		} catch (error) {
			if (request === revision)
				fail("Couldn’t read this input’s settings", error);
		} finally {
			if (request === revision) configuring = false;
		}
	}

	async function enumerate() {
		const saved = restore;
		const request = revision;
		const devices = await invoke<DeviceInfo[]>("list_devices", {
			includeAsio: true,
		});
		if (locked || request !== revision) return false;
		const previous = saved?.device ?? deviceSelect.value;
		renderDeviceOptions(devices, previous);
		signature = deviceSig(devices.filter((d) => d.host !== "asio"));
		if (previous !== deviceSelect.value || !ready) {
			fallback = fallback || (!!previous && previous !== deviceSelect.value);
			await configure(
				saved,
				fallback ? "Saved input not found, using default" : "",
			);
		}
		return ready && !!saved?.device && saved.device === deviceSelect.value;
	}

	async function load(saved?: Selection) {
		setStatus("Finding inputs…", "idle");
		deviceSelect.disabled = true;
		try {
			restore = saved;
			return await enumerate();
		} catch (error) {
			fail("Couldn’t list inputs", error);
			return false;
		} finally {
			sync();
		}
	}

	// Keep ASIO driver loading out of routine polls. Retry a failed full scan
	// without committing the cheap scan's signature.
	async function poll() {
		if (busy || locked || configuring) return;
		busy = true;
		const request = revision;
		try {
			const devices = await invoke<DeviceInfo[]>("list_devices", {
				includeAsio: false,
			});
			if (locked || request !== revision) return;
			if (deviceSig(devices) !== signature) await enumerate();
			else if (!ready && deviceSelect.value) await configure(restore);
		} catch {
			// A transient host failure can recover on the next tick.
		} finally {
			busy = false;
		}
	}

	deviceSelect.addEventListener("change", async () => {
		restore = undefined;
		fallback = false;
		if (await configure()) persist();
	});
	rateSelect.addEventListener("change", () => {
		changed();
		persist();
	});
	sync();
	return {
		load,
		poll,
		lock(value: boolean) {
			locked = value;
			revision++;
			sync();
		},
		selection() {
			if (!ready || fallback) return {};
			return {
				device: deviceSelect.value,
				channels: channelSelect.value,
				sampleRate: Number(rateSelect.value),
			};
		},
	};
}
