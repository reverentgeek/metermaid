# Design system

MeterMaid is a loudness meter for musicians. People glance at it with a guitar in their hands, so the numbers are large, the screen is dark, and color says whether to act.

This system covers the desktop app and getmetermaid.com. The values are in [`design/tokens.css`](../design/tokens.css), which both read. The app's components are in [`src/styles.css`](../src/styles.css), and the website's are in [`site/src/css/styles.css`](../site/src/css/styles.css).

## Five rules that decide most things

1. **The reading comes first.** Nothing on screen is larger or brighter than a measured number.
2. **Color means something.** Green is good or go, amber is careful, red is too much, and blue is a reference point. If a color says none of those, use gray.
3. **Never color alone.** A sentence, an icon, or a line's position says the same thing.
4. **One filled button.** Start before a take, Reset during it, Download on the website.
5. **Say the plain thing.** Right now, then Momentary. What happened, then what to do.

## Color

- Dark only. The app and the website have no light mode, and this doesn't add one.
- Set text in `text`. Use `soft` for website paragraphs and advice, and `muted` for labels, units, and captions.
- `bg` is the page, `panel` holds controls, `control` is inside a control, and `plot` is behind a meter.
- Outline anything people press or type in with `edge`. Use `line` only for dividers and frames.
- Text on a green or amber button is `bg`.
- `green-low` is never text. It is the bottom of a bar and a pressed button.
- The only gradients are in the logo, the bars, and the spectrum, where they show level.

Every text pair the components use reaches at least 4.5:1, and every control outline reaches at least 3:1.

## Type

- **JetBrains Mono** is for numbers that change or that you type, scale numbers, and keys. Digits keep their width, so a reading doesn't jitter.
- **Inter** is for everything else in the app, and for reading on the website.
- **Space Grotesk** is for website headings and website buttons. The app doesn't use it.
- Weights are 400, 600, and 700.
- Use sentence case. No capitals for emphasis, and no small label above a heading.
- Nothing is smaller than 11px in the app or 14px on the website.

## Spacing and size

Choose a gap by how closely two things belong together: `space-1` inside one thing, `space-2` for a label and its field, `space-3` between neighbors, `space-10` between columns.

- App controls are `control-app` (32px) tall. This is a mouse app with a 320px minimum width, so the size favors the meters.
- Website controls are `control-site` (48px) tall, because people also use phones.
- Two controls side by side are always the same height.
- Website text is at most 640px wide in the first section, and the page is 1152px.

## Corners, borders, and shadows

- Three corners: `radius-sm` for keys and tags, `radius-md` for controls, `radius-lg` for dialogs and screenshots.
- Meter bars are square, so the top edge is the level.
- Don't put a box inside a box. Separate groups with space.
- Only tooltips and dialogs have a shadow.

## Focus and motion

- The focus ring is 2px of `blue`, 2px away, in the app and on the website. Green would disappear beside a green button.
- Color changes on hover take 150ms. Only the meters move by themselves. With reduced motion on, transitions stop.

## Icons

- 24px grid, 2px round stroke, no fill, in the color of the text beside them. Use 16px in the app and 20px beside the suggested gain.
- Pin and close may stand alone, with an `aria-label`. Every other button has a word.
- Don't use characters such as ⚠, ⬆, ×, or ✓ as icons. They look different on each system.
- The logo is seven bars that form an M. Don't recolor it, except for the one-color green version.

## Words

| Where | Write | Not |
| --- | --- | --- |
| Button | Check for updates | Updates |
| Advice | After adjusting, press Reset and repeat the passage. | Gain delta applied |
| Empty | Connect an audio input. | No devices found |
| Warning | A peak may be missing, so measure again. | Buffer overrun |
| Download | Most PCs (x64) | MeterMaid_x64-setup.exe |

Write for a musician. Use the standard's term once, beside the plain one. Don't name software libraries on the website.

## Components

| Part | Class | Use it for | Right | Wrong |
| --- | --- | --- | --- | --- |
| Button | `btn` | Anything that isn't the main action | Reset and Stop at the same height | A shorter button beside a taller one |
| Main button | `btn-primary`, `btn-reset` | Start and Download in green, Reset in amber | One on screen | A green Settings button |
| Icon button | `btn-icon`, with `btn-bare` to close | The pin, and closing | `aria-label="Dismiss"` | An icon with no name |
| Link | `link` | Going somewhere | Underlined in text | Green text with no underline |
| Menu | `select` | Choosing one of several (app) | Its label is beside it | A label only in the menu |
| Number field | `num-field` | Target and peak limit (app) | The unit follows the field | The unit inside the label |
| Checkbox | `check` | Turning something on right away (app) | The whole row reacts | A checkbox that needs Save |
| Banner | `banner-error`, `-warning`, `-good` | A message that stays until dismissed (app) | Says what to do next | A dialog |
| Tag | `tag-warning`, `tag-scale` | A condition that changes how to read the numbers (app) | Audio dropped | Decoration |
| Help | `data-help` | What a reading means (app) | Secondary facts | Something people need in order to act |
| Download | `download` | One installer (site) | Most PCs (x64) | The file name |

## Using the system

### Names

- A color is named for its job (`panel`, `edge`) or its meaning (`green`, `amber`). `-bright` is hover, `-low` is pressed, and `-tint` is a background.
- `space-4` is 4 steps of 4px, the same number as Tailwind's `mt-4`.
- A component is named for what it is (`banner`, `tag`). A variation adds a word (`banner-error`).

### A checklist for a new screen

- The measured number is the largest thing on it.
- It has one filled button.
- Every size, gap, corner, and color is on the lists.
- Controls side by side are the same height.
- Each color is backed by a word, an icon, or a position.
- It works at 320px wide in the app, and 375px on the website.
- Tab reaches everything, the focus ring shows, and Escape closes what opened.
- It has been looked at empty, during a take, stopped, over the limit, and after an error.
- Changing advice or readings doesn't move the meters.

### Proposing a change

1. Try the parts that are here.
2. If a value is missing, add it with the job it does. If you can't name the job, use an existing value.
3. If a part is missing, add it with its states and one right and one wrong use.
4. Add each new color pair to the contrast check in `tests/desktop/design.spec.js`: 4.5:1 for text, and 3:1 for outlines and icons.
5. Run `pnpm build && pnpm test:ui`, and `pnpm test` in `site/`. `design.spec.js` in each fails on a value outside the scales.
