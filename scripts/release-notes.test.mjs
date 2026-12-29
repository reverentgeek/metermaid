import assert from "node:assert/strict";
import { test } from "node:test";
import { ASSETS } from "./release-assets.mjs";
import { downloadSection } from "./release-notes.mjs";

// The files a release has, as the GitHub API returns them for a draft.
function draft(version) {
	const installers = Object.values(ASSETS).map(({ name }) => name(version));
	const archives = ["aarch64", "x64"].map(
		(arch) => `MeterMaid_${version}_${arch}.app.tar.gz`,
	);
	const signed = [...installers, ...archives].filter(
		(name) => !name.endsWith(".dmg"),
	);
	const names = [
		"latest.json",
		...installers,
		...archives,
		...signed.map((name) => `${name}.sig`),
	];
	return {
		tag_name: `v${version}`,
		assets: names.map((name) => ({
			name,
			browser_download_url: `https://github.com/reverentgeek/metermaid/releases/download/untagged-1a2b3c/${name}`,
		})),
	};
}

for (const version of ["0.10.0", "0.7.0-1"]) {
	test(`links every installer once for ${version}`, () => {
		const release = draft(version);
		assert.equal(release.assets.length, 27);
		const section = downloadSection(release);
		const links = [...section.matchAll(/\]\((\S+\/download\/\S+)\)/g)].map(
			(match) => match[1],
		);
		const base = `https://github.com/reverentgeek/metermaid/releases/download/v${version}/`;
		assert.deepEqual(
			links.sort(),
			Object.values(ASSETS)
				.map(({ name }) => base + name(version))
				.sort(),
		);
	});
}

test("puts each installer in its own platform's row", () => {
	const section = downloadSection(draft("1.2.3"));
	const row = (platform) =>
		section.split("\n").find((line) => line.startsWith(`| ${platform} |`));
	assert.match(row("**macOS** (Apple Silicon)"), /_aarch64\.dmg\) \| — \|$/);
	assert.match(row("**macOS** (Intel)"), /_x64\.dmg\) \| — \|$/);
	assert.match(row("**Windows** (x64)"), /_x64-setup\.exe.*_x64_en-US\.msi/);
	assert.match(
		row("**Windows** (ARM64)"),
		/_arm64-setup\.exe.*_arm64_en-US\.msi/,
	);
	assert.match(
		row("**Linux** (x64)"),
		/_amd64\.AppImage.*_amd64\.deb.*\.x86_64\.rpm/,
	);
	assert.match(
		row("**Linux** (ARM64)"),
		/_aarch64\.AppImage.*_arm64\.deb.*\.aarch64\.rpm/,
	);
});

test("fails and names an installer that is missing or uploaded twice", () => {
	const missing = draft("1.2.3");
	missing.assets = missing.assets.filter((a) => !a.name.endsWith("_x64.dmg"));
	assert.throws(
		() => downloadSection(missing),
		/MeterMaid_1\.2\.3_x64\.dmg \(found: none\)/,
	);

	const twice = draft("1.2.3");
	twice.assets.push({ name: "MeterMaid_1.2.2_amd64.deb" });
	assert.throws(
		() => downloadSection(twice),
		/MeterMaid_1\.2\.3_amd64\.deb \(found: .*1\.2\.3.*1\.2\.2/,
	);
});
