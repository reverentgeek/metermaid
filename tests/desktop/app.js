// Installed only by Playwright, before the built frontend imports Tauri.
function mockDesktop(settings) {
	const callbacks = [];
	const listeners = new Map();
	const devices = ["Interface", "Mic"].map((name, i) => ({
		id: name,
		name,
		host: "default",
		isDefault: i === 0,
	}));
	const desktop = {
		settings,
		devices,
		alwaysOnTop: false,
		calls: [],
		overrides: {},
		generation: 0,
		emit(event, payload) {
			callbacks[listeners.get(event)]({ event, payload });
		},
		hold(command) {
			this.overrides[command] = () =>
				new Promise((resolve, reject) => {
					delete this.overrides[command];
					this.resolve = resolve;
					this.reject = reject;
				});
		},
		meter(values = {}) {
			this.emit("meter-update", {
				sessionId: this.sessionId,
				generation: this.generation,
				integrated: -28,
				momentary: -24,
				shortTerm: -26,
				lra: 3,
				truePeakDb: -6,
				truePeakMaxDb: -2,
				truePeakChDb: [-6, -8],
				truePeakChMaxDb: [-2, -4],
				droppedMs: 0,
				channels: 2,
				sampleRate: 48000,
				spectrum: Array(96).fill(-36),
				...values,
			});
		},
	};
	window.desktop = desktop;
	window.__TAURI_INTERNALS__ = {
		metadata: { currentWindow: { label: "main" } },
		transformCallback: (callback) => callbacks.push(callback) - 1,
		async invoke(command, args = {}) {
			desktop.calls.push({ command, args });
			if (desktop.overrides[command]) return desktop.overrides[command](args);
			switch (command) {
				case "plugin:window|is_always_on_top":
					return desktop.alwaysOnTop;
				case "plugin:window|set_always_on_top":
					desktop.alwaysOnTop = args.value;
					return;
				case "plugin:event|listen":
					listeners.set(args.event, args.handler);
					return args.handler;
				case "plugin:store|load":
					return 1;
				case "plugin:store|entries":
					return Object.entries(settings);
				case "plugin:store|get":
					return [settings[args.key], args.key in settings];
				case "plugin:store|set":
					settings[args.key] = args.value;
					return;
				case "plugin:store|save":
					return;
				case "plugin:app|version":
					return "0.8.0";
				case "plugin:updater|check":
					return null;
				case "asio_build":
					return false;
				case "list_devices":
					return desktop.devices;
				case "get_device_config":
					return {
						channels: args.device === "Mic" ? 1 : 4,
						sampleRates: [44100, 48000],
						defaultSampleRate: 48000,
					};
				case "noise_reference":
					return { bands: Array(96).fill(-40), loudness: -23 };
				case "start_capture":
					desktop.sessionId = args.sessionId;
					return {
						deviceName: args.device,
						sampleRate: args.sampleRate,
						channels: args.channels.length,
						generation: ++desktop.generation,
					};
				case "reset_integrated":
					return ++desktop.generation;
				case "stop_capture":
					return;
				default:
					throw new Error(`Unexpected command ${command}`);
			}
		},
	};
}

export async function launch(page, settings = {}) {
	await page.addInitScript(mockDesktop, settings);
	await page.goto("/");
	await page.waitForFunction(() =>
		window.desktop.calls.some((c) => c.command === "plugin:updater|check"),
	);
}

export function calls(page, command) {
	return page.evaluate(
		(name) =>
			window.desktop.calls.filter((c) => c.command === name).map((c) => c.args),
		command,
	);
}
