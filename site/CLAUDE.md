# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

Marketing / landing site for **MeterMaid** (<https://getmetermaid.com>) — a cross-platform desktop LUFS / loudness meter. Two pages: the home page (`src/index.edge`) and `/updates/` (`src/updates.edge`), which lists the release summaries.

This `site/` directory lives **inside the metermaid app repo as a monorepo**. The app (Tauri/Rust + TS) is at the repo root; the website is self-contained here with its own `package.json`, lockfile, and `pnpm-workspace.yaml` (the workspace file isolates the site so pnpm doesn't merge it with the app's root workspace). The version and download links are **not hardcoded** — they're fetched from the GitHub Releases API at build time (see `src/_data/release.js`), so a new app release updates the site on its next build.

## Build gotchas

- **The generator is [SiteSquatch](https://sitesquatch.dev/) (`ssqch`)**, configured in `ssqch.config.js` and pinned to an exact version in `package.json`. `ssqch docs <topic>` answers questions about it offline, for the installed version.
- **Templating is Edge.js** (ssqch renders `.edge` with edge.js itself), **not Nunjucks or Liquid**. `updates.edge` and the home-page teaser use `@each`/`@if`, and `{{{ item }}}` outputs pre-rendered (trusted) bullet HTML unescaped. One difference from plain edge.js: an undefined value prints nothing, not `undefined`.
- **Tailwind v4 runs as the standalone CLI**, not the PostCSS plugin, and scans the templates via `@source ".."` (i.e. `src/`) in `src/css/styles.css`. ssqch runs it: `pnpm run build` runs it once as a `beforeBuild` hook, and `pnpm run dev` (`ssqch serve`) keeps `tailwindcss --watch` running beside the server (`serve.run`). There's no separate CSS script; keep classes in the templates or data files under `src/` so Tailwind sees them.
- **pnpm's release-age gate:** `ssqch` is in `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` so a same-day ssqch release can install.
- **pnpm here is an isolated workspace** (`pnpm-workspace.yaml` keeps it from merging with the app's root workspace) — run `pnpm install` / `pnpm run …` from inside `site/`, never from the repo root.
- `pnpm test` builds first, then runs Playwright against the built `_site/` (served by `scripts/serve-site.mjs` on :3001). One-time setup: `pnpm run test:install`.
- **Hosting is Netlify, configured from the repo-root `../netlify.toml`** (`base = "site"`) — not from a config file in this directory. `../.github/workflows/site-deploy.yml` additionally pings a build hook on `release: published`, which **requires a `NETLIFY_BUILD_HOOK` repo secret** (create it in Netlify → Site configuration → Build & deploy → Build hooks).

## Data: `site.json` (static) and `release.js` (live)

Two global data files feed the templates. Keep version/URL facts here, never hardcoded in `.edge` files.

`src/_data/site.json` — static config, available as `site.*`:

- `url` — canonical site origin (canonical link, OG URLs, sitemap, JSON-LD). **Change this one value to move the site** (e.g. to a `metermaid.reverentgeek.com` subdomain).
- `repo`, `blogPost`, `author`, `name`, `tagline`, `description` — links and copy used across the page and footer.

`src/_data/release.js` — async build-time lookup, available as `release.*`:

- Calls the GitHub Releases API for the **latest published release**, then derives `release.version`, `release.tag`, `release.htmlUrl`, and `release.downloads.*` (exact `browser_download_url`s from the API; the buttons use `macArm`, `macX64`, `winX64`, `winArm`, `linX64` and `linArm`). The version in the Download heading, the 6 download buttons, and the JSON-LD all read from this — so they refresh automatically on every build.
- On API failure (offline, or the unauthenticated 60/hr rate limit) it logs a warning and falls back to a pinned `FALLBACK_VERSION` so the build never breaks. Set `GITHUB_TOKEN` in the build env to raise the limit. Bump `FALLBACK_VERSION` only as a safety net; normal builds ignore it.
- Asset matching uses the shared list in `../scripts/release-assets.mjs`, which the release notes also use (macOS `…_aarch64.dmg` / `…_x64.dmg`; Windows `…_x64-setup.exe` / `…_arm64-setup.exe`; Linux `…_amd64.AppImage` / `…_aarch64.AppImage`). The `.msi`, `.deb`, and `.rpm` formats are reached via the "release page on GitHub" link → `release.htmlUrl`. If the asset names ever change, update that file.

The Playwright suite asserts every download link still resolves to a `…/releases/download/vX.Y.Z/…` URL, so a broken fetch or renamed asset fails the build.

`src/_data/whatsnew.js` — build-time parse of the curated release summaries, available as `whatsnew.*`:

- Reads **`site/content/whatsnew.md`** (resolved via `import.meta.url`) into `whatsnew.releases` (each `{ version, date, html }`, newest first) plus `whatsnew.featured` (the newest, for the home-page teaser). Each release is a `## <version> <YYYY-MM-DD>` heading followed by a short markdown body, rendered to HTML with `markdown-it`.
- **The audience is musicians, not developers.** `content/whatsnew.md` is hand-written plain-English copy — deliberately *not* the repo's `CHANGELOG.md`, which is the developer record and stays on GitHub. Don't wire the site to `CHANGELOG.md`: its entries name internal libraries (cpal, ebur128), build/licensing details, etc. that the target audience doesn't care about.
- Auto-updates per release with no API call: add an entry to `content/whatsnew.md`, and the page refreshes on the next site rebuild (the version-bump PR merge to `main`, or the release-published deploy hook). Write it without em-dashes to keep the site consistent.
- **At release time, add a short plain-English entry** (`## <version> <YYYY-MM-DD>` plus a sentence or a few bullets) to `content/whatsnew.md`. Do this for every release: a dependency-only one gets a sentence or two saying it keeps the app current and changes nothing in use.

## Design System

The site and the app share [`../design/tokens.css`](../design/tokens.css). [`../docs/design-system.md`](../docs/design-system.md) says when to use each value and component. `src/css/styles.css` maps the tokens to Tailwind names and **switches off Tailwind's own colors, text sizes, corners and shadows**, so a class such as `text-3xl` or `bg-gray-900` makes no CSS.

- **Colors:** `bg-bg`, `bg-plot` (every second band), `border-line`, `text-text`, `text-soft` (paragraphs), `text-muted` (captions).
- **Text:** `text-caption`, `text-body`, `text-large`, `text-pair`, `text-title`, `text-page`.
- **Gaps:** steps 1, 2, 3, 4, 6, 10 and 20 only.
- **Components:** `.btn`, `.btn-primary` (one on the page), `.download`, `.link` (in text), `.nav-link`, `.key`.
- **Fonts:** `font-display` (Space Grotesk 600/700), `font-body` (Inter 400/600/700), `font-mono` (JetBrains Mono), from Google Fonts. Use Tailwind's weight names (`font-semibold`, `font-bold`). Numeric forms such as `font-600` generate no CSS.
- `tests/design.spec.js` fails on a class that makes no CSS, a gap off the scale, or a button under 48px.
- All animations are disabled under `prefers-reduced-motion` (a Playwright test enforces this).

## Edge.js Templating Notes

- `{{ }}` escaped output, `{{{ }}}` raw/unescaped (used for `{{{ content }}}` in the layout).
- Comments: `{{-- comment --}}`. Frontmatter is YAML between `---`.
- Global data is available as `site.*` (from `_data/site.json`) and `release.*` (from `_data/release.js`); ssqch supplies `page.*`.
- Front matter keys are ssqch's: `layout`, `permalink`, `excludeFromCollections` (Eleventy's `eleventyExcludeFromCollections` works but prints a note).

## Checking a generator change

For any change that could alter the output (an ssqch upgrade, a config change), compare before and after: `ssqch baseline "pnpm run build" --commit <before>` builds the old version into `.cache/ssqch/baseline/` (gitignored), then `pnpm run build` and `ssqch diff --exact .cache/ssqch/baseline/ref-1 _site`. Set `GITHUB_TOKEN` (e.g. `GITHUB_TOKEN=$(gh auth token)`) so the repeated builds don't hit the API's unauthenticated rate limit and fall back to `FALLBACK_VERSION`.

## Conventions

- **All changes go through a branch + PR.** Don't open a PR until the site has been checked locally (`pnpm test`).
- Markdown is **not hard-wrapped**: one line per paragraph / list item.
- Keep the canonical URL in `src/_data/site.json` and the version/download URLs in `src/_data/release.js` — never hardcode either in templates.
