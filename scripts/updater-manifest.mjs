// Prints latest.json, which the in-app updater reads, from a release's uploaded
// files. release.yml runs it once every build has finished. The build jobs used
// to merge their own entries into one file, and in 0.10.1 they lost some.
//
//   node scripts/updater-manifest.mjs <tag> release.json <folder with the .sig files>

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { ASSETS, REPO } from "./release-assets.mjs";

const MAC_ARM = /_aarch64\.app\.tar\.gz$/;
const MAC_X64 = /_x64\.app\.tar\.gz$/;

// The updater looks for `<os>-<arch>-<installer>`, then `<os>-<arch>`.
const FILES = {
	"darwin-aarch64": MAC_ARM,
	"darwin-aarch64-app": MAC_ARM,
	"darwin-x86_64": MAC_X64,
	"darwin-x86_64-app": MAC_X64,
	"linux-aarch64": ASSETS.linArm.re,
	"linux-aarch64-appimage": ASSETS.linArm.re,
	"linux-aarch64-deb": ASSETS.linArmDeb.re,
	"linux-aarch64-rpm": ASSETS.linArmRpm.re,
	"linux-x86_64": ASSETS.linX64.re,
	"linux-x86_64-appimage": ASSETS.linX64.re,
	"linux-x86_64-deb": ASSETS.linX64Deb.re,
	"linux-x86_64-rpm": ASSETS.linX64Rpm.re,
	"windows-aarch64": ASSETS.winArmMsi.re,
	"windows-aarch64-msi": ASSETS.winArmMsi.re,
	"windows-aarch64-nsis": ASSETS.winArm.re,
	"windows-x86_64": ASSETS.winX64Msi.re,
	"windows-x86_64-msi": ASSETS.winX64Msi.re,
	"windows-x86_64-nsis": ASSETS.winX64.re,
};

/**
 * Takes the release from the GitHub API and the contents of its .sig files by
 * name. Throws unless every platform has exactly one signed file.
 */
export function updaterManifest(tag, { assets }, signatures) {
	const version = tag.replace(/^v/, "");
	const problems = [];
	const platforms = {};
	for (const [platform, re] of Object.entries(FILES)) {
		const hits = assets.filter(({ name }) => re.test(name));
		const [file] = hits;
		const signature = signatures[`${file?.name}.sig`];
		if (hits.length !== 1) {
			const found = hits.map(({ name }) => name).join(", ") || "none";
			problems.push(`${platform}: expected one file (found: ${found})`);
		} else if (!file.name.includes(version))
			problems.push(`${platform}: ${file.name} is not version ${version}`);
		else if (!signature) problems.push(`${platform}: ${file.name} has no .sig`);
		else
			platforms[platform] = {
				signature,
				url: `https://api.github.com/repos/${REPO}/releases/assets/${file.id}`,
			};
	}
	if (problems.length)
		throw new Error(
			`Can't write latest.json for ${tag}:\n  ${problems.join("\n  ")}`,
		);
	return { version, notes: "", pub_date: new Date().toISOString(), platforms };
}

if (import.meta.main) {
	const [tag, releaseFile, folder] = process.argv.slice(2);
	const release = JSON.parse(await readFile(releaseFile, "utf8"));
	const names = await readdir(folder);
	const signatures = Object.fromEntries(
		await Promise.all(
			names.map(async (name) => [
				name,
				await readFile(join(folder, name), "utf8"),
			]),
		),
	);
	const manifest = updaterManifest(tag, release, signatures);
	process.stdout.write(JSON.stringify(manifest, null, 2));
}
