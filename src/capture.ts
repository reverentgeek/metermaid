import { invoke } from "@tauri-apps/api/core";

interface StreamInfo {
	deviceName: string;
	sampleRate: number;
	channels: number;
	generation: number;
}

export interface StreamError {
	sessionId: number;
	message: string;
}

type Phase = "idle" | "starting" | "running" | "stopping" | "stopFailed";

// A session identifies a stream (including callbacks during play()). Its
// generation identifies the take, and changes only after an acknowledged Reset.
export class Capture {
	private phase: Phase = "idle";
	private sessionId = Date.now();
	private generation = 0;
	private resetting = false;
	get idle() {
		return this.phase === "idle";
	}
	get running() {
		return this.phase === "running";
	}
	get canStop() {
		return this.running || this.phase === "stopFailed";
	}

	accepts(frame: { sessionId: number; generation: number }) {
		return (
			this.running &&
			!this.resetting &&
			frame.sessionId === this.sessionId &&
			frame.generation === this.generation
		);
	}

	async start(device: string, channels: number[], sampleRate: number) {
		if (!this.idle) return;
		const sessionId = ++this.sessionId;
		this.phase = "starting";
		try {
			const info = await invoke<StreamInfo>("start_capture", {
				sessionId,
				device,
				channels,
				sampleRate,
			});
			if (this.sessionId !== sessionId || this.phase !== "starting") return;
			this.generation = info.generation;
			this.phase = "running";
			return info;
		} catch (error) {
			if (this.sessionId !== sessionId || this.phase !== "starting") return;
			this.phase = "idle";
			throw error;
		}
	}

	ownsFault(error: StreamError) {
		return (
			error.sessionId === this.sessionId &&
			(this.running || this.phase === "starting")
		);
	}

	async stop() {
		this.phase = "stopping";
		this.resetting = false;
		try {
			await invoke("stop_capture", { sessionId: this.sessionId });
			this.phase = "idle";
		} catch (error) {
			this.phase = "stopFailed";
			throw error;
		}
	}

	async reset() {
		if (!this.running || this.resetting) return false;
		const sessionId = this.sessionId;
		this.resetting = true;
		try {
			const generation = await invoke<number>("reset_integrated", {
				sessionId,
			});
			if (this.sessionId !== sessionId || !this.running) return false;
			this.generation = generation;
			return true;
		} catch (error) {
			if (this.sessionId !== sessionId || !this.running) return false;
			throw error;
		} finally {
			if (this.sessionId === sessionId) this.resetting = false;
		}
	}
}
