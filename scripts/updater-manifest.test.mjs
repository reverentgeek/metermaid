import assert from "node:assert/strict";
import { test } from "node:test";
import { ASSETS } from "./release-assets.mjs";
import { updaterManifest } from "./updater-manifest.mjs";

function release(version) {
	const names = [
		...Object.values(ASSETS).map(({ name }) => name(version)),
		`MeterMaid_${version}_aarch64.app.tar.gz`,
		`MeterMaid_${version}_x64.app.tar.gz`,
	];
	const signed = names.filter((name) => !name.endsWith(".dmg"));
	const signatures = Object.fromEntries(
		signed.map((name) => [`${name}.sig`, `signature of ${name}`]),
	);
	const assets = [...names, ...Object.keys(signatures)].map((name, i) => ({
		name,
		id: 100 + i,
	}));
	return [{ assets }, signatures];
}

for (const version of ["1.2.3", "0.7.0-1"]) {
	test(`gives every platform its own signed file for ${version}`, () => {
		const [draft, signatures] = release(version);
		const manifest = updaterManifest(`v${version}`, draft, signatures);
		assert.equal(manifest.version, version);
		const files = Object.entries(manifest.platforms).map(
			([platform, { signature, url }]) => {
				const { name } = draft.assets.find(({ id }) => url.endsWith(`/${id}`));
				assert.equal(signature, `signature of ${name}`);
				return [platform, name];
			},
		);
		const v = version;
		assert.deepEqual(Object.fromEntries(files), {
			"darwin-aarch64": `MeterMaid_${v}_aarch64.app.tar.gz`,
			"darwin-aarch64-app": `MeterMaid_${v}_aarch64.app.tar.gz`,
			"darwin-x86_64": `MeterMaid_${v}_x64.app.tar.gz`,
			"darwin-x86_64-app": `MeterMaid_${v}_x64.app.tar.gz`,
			"linux-aarch64": `MeterMaid_${v}_aarch64.AppImage`,
			"linux-aarch64-appimage": `MeterMaid_${v}_aarch64.AppImage`,
			"linux-aarch64-deb": `MeterMaid_${v}_arm64.deb`,
			"linux-aarch64-rpm": `MeterMaid-${v}-1.aarch64.rpm`,
			"linux-x86_64": `MeterMaid_${v}_amd64.AppImage`,
			"linux-x86_64-appimage": `MeterMaid_${v}_amd64.AppImage`,
			"linux-x86_64-deb": `MeterMaid_${v}_amd64.deb`,
			"linux-x86_64-rpm": `MeterMaid-${v}-1.x86_64.rpm`,
			"windows-aarch64": `MeterMaid_${v}_arm64_en-US.msi`,
			"windows-aarch64-msi": `MeterMaid_${v}_arm64_en-US.msi`,
			"windows-aarch64-nsis": `MeterMaid_${v}_arm64-setup.exe`,
			"windows-x86_64": `MeterMaid_${v}_x64_en-US.msi`,
			"windows-x86_64-msi": `MeterMaid_${v}_x64_en-US.msi`,
			"windows-x86_64-nsis": `MeterMaid_${v}_x64-setup.exe`,
		});
	});
}

test("fails and names what is missing, unsigned or from another version", () => {
	const [draft, signatures] = release("1.2.3");
	draft.assets = draft.assets.filter((a) => !a.name.endsWith("_amd64.deb"));
	delete signatures["MeterMaid_1.2.3_arm64.deb.sig"];
	assert.throws(
		() => updaterManifest("v1.2.3", draft, signatures),
		/linux-aarch64-deb: .*_arm64\.deb has no \.sig\n.*linux-x86_64-deb: expected one file \(found: none\)$/,
	);
	assert.throws(
		() => updaterManifest("v1.2.4", ...release("1.2.3")),
		/darwin-aarch64: MeterMaid_1\.2\.3_\S+ is not version 1\.2\.4/,
	);
});
