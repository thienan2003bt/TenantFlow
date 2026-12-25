# Account palette foundation

## Decision

Light mode uses Tailwind Orange + Stone surfaces with warm-brown Amber primary controls. The future dark palette uses Tailwind Cyan + Slate.
Only light aliases are active. There is no dark selector, preference detection, toggle, theme persistence or theme API.
Success/error colors keep their functional green/red meaning; they are not additional brand accents.

## Candidates researched

| Candidate | Strength | Decision |
| --- | --- | --- |
| [Tailwind CSS v4 colors](https://tailwindcss.com/docs/colors) | Existing dependency, named shade families and CSS variables; no extra package. | Selected Orange/Stone and Cyan/Slate. |
| [Radix Colors](https://www.radix-ui.com/colors/docs/palette-composition/understanding-the-scale) | Explicit background, border, interaction and text roles with light/dark scales. | Useful role model; not installed. |
| [Material 3 color system](https://m3.material.io/styles/color/the-color-system/) | Tonal roles and coordinated surface/foreground pairs. | Suitable for a larger generated design system; unnecessary runtime machinery here. |

A palette name alone does not establish contrast. Check the specific foreground/background pairs.
Amber 800 gives primary controls a warm-brown appearance; Amber 900 provides hover. This avoids the error-like appearance of the earlier Orange 700 buttons. Red remains reserved for errors.

## Roles and implementation

[app/palettes.css](app/palettes.css) contains reserved light/dark values and active semantic aliases.
[app/globals.css](app/globals.css) consumes semantic roles for surfaces, text, controls, focus, borders, side panel and status feedback.

| Role | Active light | Reserved dark |
| --- | --- | --- |
| Canvas | Stone 50 | Slate 950 |
| Surface | White | Slate 900 |
| Text | Stone 900 | Slate 100 |
| Secondary text | Stone 600 | Slate 300 |
| Primary | Amber 800 (warm brown) | Cyan 300 |
| Primary hover | Amber 900 | Cyan 200 |
| Text on primary | White | Slate 950 |
| Side panel | Orange 950 | Slate 950 |
| Focus | Amber 800 | Cyan 300 |

Both sets reference the installed Tailwind theme values; hex copies and new design-system dependencies are unnecessary.
Component styling must use semantic aliases rather than combining orange and cyan accents.
A future dark-mode feature must deliberately activate aliases, choose persistence/hydration behavior and add browser coverage.
The reserved tokens do not claim a fully verified dark UI.

## Verification

Three regression cases cover active light-only mapping, reserved role parity and key text contrast for both palettes.
Contrast uses the installed OKLCH values converted to linear sRGB; key text/button/status pairs must meet 4.5:1.
These checks do not certify every visual state or full WCAG conformance.
The orange light interface was observed in the running browser during release acceptance.
