// Prints the Download section of the release notes, linking the files that were
// really uploaded. release.yml runs it once every build has finished. By hand:
//
//   gh api repos/reverentgeek/metermaid/releases/tags/v0.10.0 | node scripts/release-notes.mjs

import { text } from "node:stream/consumers";
import { ASSETS, assetUrl, REPO } from "./release-assets.mjs";

const ROWS = [
	["**macOS** (Apple Silicon)", ["`.dmg`", "macArm"]],
	["**macOS** (Intel)", ["`.dmg`", "macX64"]],
	[
		"**Windows** (x64)",
		["`.exe` installer", "winX64"],
		["`.msi`", "winX64Msi"],
	],
	[
		"**Windows** (ARM64)",
		["`.exe` installer", "winArm"],
		["`.msi`", "winArmMsi"],
	],
	[
		"**Linux** (x64)",
		["`.AppImage`", "linX64"],
		["`.deb`", "linX64Deb"],
		["`.rpm`", "linX64Rpm"],
	],
	[
		"**Linux** (ARM64)",
		["`.AppImage`", "linArm"],
		["`.deb`", "linArmDeb"],
		["`.rpm`", "linArmRpm"],
	],
];

// Update the signing line when Windows builds are signed.
const CAVEATS = `macOS builds are signed with a Developer ID and notarized. Windows builds are currently unsigned, so SmartScreen may show a warning — choose **More info → Run anyway**.

The **Windows (x64)** build links the Steinberg ASIO SDK for multichannel capture and is therefore distributed under the **[GNU GPL v3](https://github.com/${REPO}/blob/main/LICENSE-GPL-3.0.txt)**. The project source and every other binary (macOS, Linux, Windows ARM64) remain MIT.`;

/** Takes a release from the GitHub API. Throws unless each installer was uploaded exactly once. */
export function downloadSection({ tag_name: tag, assets }) {
	const problems = [];
	const link = ([label, key]) => {
		const { re, name } = ASSETS[key];
		const hits = assets.filter((asset) => re.test(asset.name));
		if (hits.length !== 1) {
			const found = hits.map((hit) => hit.name).join(", ") || "none";
			problems.push(`${name(tag.replace(/^v/, ""))} (found: ${found})`);
			return "";
		}
		// Built from the tag: a draft's own URLs use a temporary address that
		// stops working when the release is published.
		return `[${label}](${assetUrl(tag, hits[0].name)})`;
	};
	const rows = ROWS.map(([platform, installer, ...others]) => {
		const rest = others.map(link).join(" · ") || "—";
		return `| ${platform} | ${link(installer)} | ${rest} |`;
	});
	if (problems.length)
		throw new Error(
			`Expected one of each installer in ${tag}:\n  ${problems.join("\n  ")}`,
		);
	return `## Download

| Platform | Installer | Other formats |
| --- | --- | --- |
${rows.join("\n")}

${CAVEATS}
`;
}

if (import.meta.main)
	process.stdout.write(downloadSection(JSON.parse(await text(process.stdin))));
