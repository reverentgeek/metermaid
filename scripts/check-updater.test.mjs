import assert from "node:assert/strict";
import { test } from "node:test";
import { PLATFORMS, updaterProblems } from "./check-updater.mjs";

const NAMES = [
	"MeterMaid_1.2.3_aarch64.app.tar.gz",
	"MeterMaid_1.2.3_x64.app.tar.gz",
	"MeterMaid_1.2.3_aarch64.AppImage",
	"MeterMaid_1.2.3_arm64.deb",
	"MeterMaid-1.2.3-1.aarch64.rpm",
	"MeterMaid_1.2.3_amd64.AppImage",
	"MeterMaid_1.2.3_amd64.deb",
	"MeterMaid-1.2.3-1.x86_64.rpm",
	"MeterMaid_1.2.3_arm64_en-US.msi",
	"MeterMaid_1.2.3_arm64-setup.exe",
	"MeterMaid_1.2.3_x64_en-US.msi",
	"MeterMaid_1.2.3_x64-setup.exe",
];
// Which of NAMES each platform gets, in the order of PLATFORMS.
const FILE_OF = [0, 0, 1, 1, 2, 2, 3, 4, 5, 5, 6, 7, 8, 8, 9, 10, 10, 11];

function good() {
	const assets = NAMES.map((name, i) => ({ name, id: 100 + i }));
	const platforms = Object.fromEntries(
		PLATFORMS.map((platform, i) => [
			platform,
			{
				signature: "sig",
				url: `https://api.github.com/repos/reverentgeek/metermaid/releases/assets/${100 + FILE_OF[i]}`,
			},
		]),
	);
	return [{ assets }, { version: "1.2.3", platforms }];
}

test("accepts a complete latest.json", () => {
	assert.deepEqual(updaterProblems("v1.2.3", ...good()), []);
});

test("names each platform whose entry was lost", () => {
	const [release, manifest] = good();
	delete manifest.platforms["darwin-aarch64"];
	delete manifest.platforms["linux-x86_64-deb"];
	assert.deepEqual(updaterProblems("v1.2.3", release, manifest), [
		"darwin-aarch64: missing",
		"linux-x86_64-deb: missing",
	]);
});

test("rejects the wrong version, file, signature or release", () => {
	const [release, manifest] = good();
	const { platforms } = manifest;
	manifest.version = "1.2.2";
	platforms["darwin-aarch64"].url = platforms["darwin-x86_64"].url;
	platforms["linux-x86_64"].signature = "";
	platforms["windows-x86_64"].url = "https://api.github.com/assets/9";
	const problems = updaterProblems("v1.2.3", release, manifest);
	assert.equal(problems.length, 4);
	assert.match(problems[0], /version is 1\.2\.2/);
	assert.match(problems[1], /darwin-aarch64: links to .*_x64\.app\.tar\.gz/);
	assert.match(problems[2], /linux-x86_64: no signature/);
	assert.match(problems[3], /windows-x86_64: .*not in this release/);
});
