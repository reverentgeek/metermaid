// The installers a release publishes, shared by the website's download links
// (site/src/_data/release.js) and the table in the release notes
// (release-notes.mjs). If the bundler's file names change, change them here.
//
// `re` finds the uploaded file. `name` is the expected file name, which the
// website uses when it can't reach the GitHub API.

export const REPO = "reverentgeek/metermaid";

export const assetUrl = (tag, name) =>
	`https://github.com/${REPO}/releases/download/${tag}/${name}`;

export const ASSETS = {
	macArm: { re: /_aarch64\.dmg$/, name: (v) => `MeterMaid_${v}_aarch64.dmg` },
	macX64: { re: /_x64\.dmg$/, name: (v) => `MeterMaid_${v}_x64.dmg` },
	winX64: {
		re: /_x64-setup\.exe$/,
		name: (v) => `MeterMaid_${v}_x64-setup.exe`,
	},
	winX64Msi: {
		re: /_x64_en-US\.msi$/,
		name: (v) => `MeterMaid_${v}_x64_en-US.msi`,
	},
	winArm: {
		re: /_arm64-setup\.exe$/,
		name: (v) => `MeterMaid_${v}_arm64-setup.exe`,
	},
	winArmMsi: {
		re: /_arm64_en-US\.msi$/,
		name: (v) => `MeterMaid_${v}_arm64_en-US.msi`,
	},
	linX64: {
		re: /_amd64\.AppImage$/,
		name: (v) => `MeterMaid_${v}_amd64.AppImage`,
	},
	linX64Deb: { re: /_amd64\.deb$/, name: (v) => `MeterMaid_${v}_amd64.deb` },
	linX64Rpm: {
		re: /\.x86_64\.rpm$/,
		name: (v) => `MeterMaid-${v}-1.x86_64.rpm`,
	},
	linArm: {
		re: /_aarch64\.AppImage$/,
		name: (v) => `MeterMaid_${v}_aarch64.AppImage`,
	},
	linArmDeb: { re: /_arm64\.deb$/, name: (v) => `MeterMaid_${v}_arm64.deb` },
	linArmRpm: {
		re: /\.aarch64\.rpm$/,
		name: (v) => `MeterMaid-${v}-1.aarch64.rpm`,
	},
};
