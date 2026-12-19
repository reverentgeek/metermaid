import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:4174";
export default defineConfig({
	testDir: "tests/desktop",
	forbidOnly: !!process.env.CI,
	use: { baseURL, screenshot: "only-on-failure" },
	webServer: {
		command: "pnpm exec vite preview --host 127.0.0.1 --port 4174 --strictPort",
		url: baseURL,
	},
});
