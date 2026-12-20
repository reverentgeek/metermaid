// Renders the website and README screenshots from the built frontend with a
// simulated desktop backend. Run with `pnpm screenshots` from the repo root.
import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4175";
export default defineConfig({
	testDir: ".",
	timeout: 120_000,
	workers: 1,
	use: { baseURL, deviceScaleFactor: 2 },
	webServer: {
		command: "pnpm exec vite preview --host 127.0.0.1 --port 4175 --strictPort",
		cwd: "../..",
		url: baseURL,
	},
});
