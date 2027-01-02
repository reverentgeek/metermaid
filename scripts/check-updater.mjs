// Fails unless latest.json, which the in-app updater reads, covers every
// platform and points at files in the same release. The build jobs merge their
// entries into it at the same time and can lose each other's (0.10.1 did).
//
//   node scripts/check-updater.mjs <tag> release.json latest.json

import { readFile } from "node:fs/promises";

// The updater looks for `<os>-<arch>-<installer>`, then `<os>-<arch>`.
const FILES = {
	"darwin-aarch64": /_aarch64\.app\.tar\.gz$/,
	"darwin-aarch64-app": /_aarch64\.app\.tar\.gz$/,
	"darwin-x86_64": /_x64\.app\.tar\.gz$/,
	"darwin-x86_64-app": /_x64\.app\.tar\.gz$/,
	"linux-aarch64": /_aarch64\.AppImage$/,
	"linux-aarch64-appimage": /_aarch64\.AppImage$/,
	"linux-aarch64-deb": /_arm64\.deb$/,
	"linux-aarch64-rpm": /\.aarch64\.rpm$/,
	"linux-x86_64": /_amd64\.AppImage$/,
	"linux-x86_64-appimage": /_amd64\.AppImage$/,
	"linux-x86_64-deb": /_amd64\.deb$/,
	"linux-x86_64-rpm": /\.x86_64\.rpm$/,
	"windows-aarch64": /_arm64(_en-US\.msi|-setup\.exe)$/,
	"windows-aarch64-msi": /_arm64_en-US\.msi$/,
	"windows-aarch64-nsis": /_arm64-setup\.exe$/,
	"windows-x86_64": /_x64(_en-US\.msi|-setup\.exe)$/,
	"windows-x86_64-msi": /_x64_en-US\.msi$/,
	"windows-x86_64-nsis": /_x64-setup\.exe$/,
};
export const PLATFORMS = Object.keys(FILES);

/** Takes the release from the GitHub API and the parsed latest.json. Returns what is wrong, if anything. */
export function updaterProblems(tag, { assets }, { version, platforms }) {
	const problems = [];
	if (version !== tag.replace(/^v/, ""))
		problems.push(`version is ${version}, expected ${tag}`);
	for (const [platform, file] of Object.entries(FILES)) {
		const entry = platforms?.[platform];
		if (!entry) {
			problems.push(`${platform}: missing`);
			continue;
		}
		if (!entry.signature) problems.push(`${platform}: no signature`);
		// tauri-action links by asset id, not by file name.
		const asset = assets.find(({ id }) => entry.url?.endsWith(`/assets/${id}`));
		if (!asset || !file.test(asset.name))
			problems.push(
				`${platform}: links to ${asset?.name ?? `${entry.url}, which is not in this release`}`,
			);
	}
	return problems;
}

if (import.meta.main) {
	const [tag, ...files] = process.argv.slice(2);
	const [release, manifest] = await Promise.all(
		files.map(async (file) => JSON.parse(await readFile(file, "utf8"))),
	);
	const problems = updaterProblems(tag, release, manifest);
	if (problems.length) {
		console.error(
			`Don't publish ${tag}: latest.json is wrong, so some installs won't update.\n  ${problems.join("\n  ")}`,
		);
		process.exit(1);
	}
	console.log(`latest.json covers all ${PLATFORMS.length} platforms.`);
}
