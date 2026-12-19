// Generate just the Mac icon from the shared artwork. Keep the other platforms
// full bleed and give the macOS app switcher room for its selection highlight.
import { execFileSync } from "node:child_process";
import {
	copyFileSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const icons = fileURLToPath(new URL("../src-tauri/icons/", import.meta.url));
const source = readFileSync(join(icons, "metermaid.svg"), "utf8");
const viewBox = 'viewBox="0 0 512 512"';
if (!source.includes(viewBox))
	throw new Error("Check the Mac icon inset for the new SVG dimensions.");

// A 412px tile on a 512px canvas, with a fine inner rim against dark backgrounds.
const artwork = source.replace(viewBox, 'viewBox="-62 -62 636 636"').replace(
	"</svg>",
	`  <rect x="2" y="2" width="508" height="508" rx="102"
    fill="none" stroke="#fff" stroke-opacity="0.24" stroke-width="4" />
</svg>`,
);
const temp = mkdtempSync(join(tmpdir(), "metermaid-icon-"));
try {
	const svg = join(temp, "macos.svg");
	writeFileSync(svg, artwork);
	execFileSync("pnpm", ["tauri", "icon", svg, "--output", temp]);
	copyFileSync(join(temp, "icon.icns"), join(icons, "icon.icns"));
} finally {
	rmSync(temp, { recursive: true, force: true });
}
