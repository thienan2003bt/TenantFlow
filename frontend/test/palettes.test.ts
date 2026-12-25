// @vitest-environment node
import { readFileSync } from "node:fs";
import postcss, { type Declaration } from "postcss";
import { describe, expect, it } from "vitest";

const palettes: string = readFileSync("app/palettes.css", "utf8");
const globals: string = readFileSync("app/globals.css", "utf8");
const layout: string = readFileSync("app/layout.tsx", "utf8");
const values: Map<string, string> = new Map();
postcss.parse(palettes).walkDecls((declaration: Declaration) => {
  values.set(declaration.prop, declaration.value);
});
const colors: Map<string, string> = new Map();
postcss.parse(readFileSync("node_modules/tailwindcss/theme.css", "utf8")).walkDecls((declaration: Declaration) => {
  colors.set(declaration.prop, declaration.value);
});

/** Converts the installed palette values to linear sRGB luminance for contrast checks. */
function luminance(token: string): number {
  const reference: string = values.get(token)!;
  const name: string = /^var\(([^)]+)\)$/.exec(reference)![1];
  const value: string = colors.get(name)!;
  if (value.startsWith("#")) {
    const hex: string =
      value.length === 4
        ? value
            .slice(1)
            .split("")
            .map((unit: string) => unit + unit)
            .join("")
        : value.slice(1);
    const rgb: number[] = [0, 2, 4].map((offset: number) => Number.parseInt(hex.slice(offset, offset + 2), 16) / 255);
    const linear: number[] = rgb.map((channel: number) =>
      channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
    );
    return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  }
  const match: RegExpExecArray = /^oklch\(([\d.]+)% ([\d.]+) ([\d.]+)\)$/.exec(value)!;
  const lightness: number = Number(match[1]) / 100;
  const chroma: number = Number(match[2]);
  const hue: number = (Number(match[3]) * Math.PI) / 180;
  const a: number = chroma * Math.cos(hue);
  const b: number = chroma * Math.sin(hue);
  const l: number = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m: number = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s: number = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb: number[] = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ].map((channel: number) => Math.max(0, Math.min(1, channel)));
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}

describe("Prepared light/dark palettes without a dark-mode feature", () => {
  it("activates only orange light aliases and keeps matching cyan dark roles reserved", () => {
    const aliases: string[] = [...values.keys()].filter(
      (name: string) => name.startsWith("--") && !name.startsWith("--palette-"),
    );
    expect(values.get("color-scheme")).toBe("light");
    expect(aliases.length).toBeGreaterThan(15);
    for (const alias of aliases) {
      const role: string = alias.slice(2);
      expect(values.get(alias)).toBe(`var(--palette-light-${role})`);
      expect(values.has("--palette-dark-" + role)).toBe(true);
    }
    expect(values.get("--palette-light-primary")).toBe("var(--color-amber-800)");
    expect(values.get("--palette-dark-primary")).toBe("var(--color-cyan-300)");
    expect(palettes).not.toMatch(/prefers-color-scheme|data-theme|\.dark\s*\{/);
    expect(layout).not.toMatch(/data-theme|localStorage|matchMedia/);
    expect(globals).toContain('@import "./palettes.css"');
  });

  it.each(["light", "dark"])(
    "keeps primary, muted, story and status text readable in the %s palette",
    (mode: string) => {
      for (const [foreground, background] of [
        ["ink", "canvas"],
        ["muted", "surface"],
        ["primary", "surface"],
        ["on-primary", "primary"],
        ["on-primary", "primary-hover"],
        ["on-story", "story"],
        ["story-muted", "story"],
        ["story-kicker", "story"],
        ["success-ink", "success-bg"],
        ["error-ink", "error-bg"],
      ]) {
        const first: number = luminance(`--palette-${mode}-${foreground}`);
        const second: number = luminance(`--palette-${mode}-${background}`);
        expect(
          (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05),
          `${mode}: ${foreground}/${background}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    },
  );
});
