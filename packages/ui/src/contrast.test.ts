import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { contrastRatio, THEME_TOKENS, type ThemeName } from "./index.js";

const UI_SRC_DIR = resolve(import.meta.dirname);

describe("Blueprint 7.3 WCAG AA contrast verification (light and dark themes)", () => {
  const themes: readonly ThemeName[] = ["light", "dark"];

  for (const theme of themes) {
    it(`meets WCAG AA (>= 4.5:1) for all text token pairs in ${theme} theme`, () => {
      const t = THEME_TOKENS[theme];
      const textPairs: readonly [string, string, string][] = [
        ["text.primary on bg.page", t.text.primary, t.bg.page],
        ["text.primary on bg.surface", t.text.primary, t.bg.surface],
        ["text.primary on bg.subtle", t.text.primary, t.bg.subtle],
        ["text.muted on bg.page", t.text.muted, t.bg.page],
        ["text.muted on bg.surface", t.text.muted, t.bg.surface],
        ["text.muted on bg.subtle", t.text.muted, t.bg.subtle],
        ["brand.onBrand on brand.default", t.brand.onBrand, t.brand.default],
        ["brand.onBrand on brand.strong", t.brand.onBrand, t.brand.strong],
        ["status.onDanger on status.danger", t.status.onDanger, t.status.danger],
        ["status.success on bg.page", t.status.success, t.bg.page],
        ["status.success on bg.surface", t.status.success, t.bg.surface],
        ["status.warning on bg.page", t.status.warning, t.bg.page],
        ["status.warning on bg.surface", t.status.warning, t.bg.surface],
        ["status.danger on bg.page", t.status.danger, t.bg.page],
        ["status.danger on bg.surface", t.status.danger, t.bg.surface],
        ["status.info on bg.page", t.status.info, t.bg.page],
        ["status.info on bg.surface", t.status.info, t.bg.surface],
      ];

      for (const [label, fg, bg] of textPairs) {
        const ratio = contrastRatio(fg, bg);
        expect(
          ratio,
          `${theme} ${label} (${fg} on ${bg}) contrast ${ratio.toFixed(2)}:1 is below WCAG AA 4.5:1`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it(`meets WCAG non-text focus contrast (>= 3.0:1) for brand focus ring in ${theme} theme`, () => {
      const t = THEME_TOKENS[theme];
      expect(contrastRatio(t.brand.default, t.bg.page)).toBeGreaterThanOrEqual(3.0);
      expect(contrastRatio(t.brand.default, t.bg.surface)).toBeGreaterThanOrEqual(3.0);
    });
  }

  it("enforces Blueprint 7.2-7.4 anti-AI and RTL logical CSS rules in stylesheets", () => {
    const tokensCss = readFileSync(resolve(UI_SRC_DIR, "tokens.css"), "utf8");
    const componentsCss = readFileSync(resolve(UI_SRC_DIR, "components.css"), "utf8");
    const combined = `${tokensCss}\n${componentsCss}`;

    expect(combined).not.toMatch(/linear-gradient|radial-gradient|conic-gradient/i);
    expect(combined).not.toMatch(/backdrop-filter/i);
    expect(combined).not.toMatch(/\b(margin-left|margin-right|padding-left|padding-right)\s*:/i);
    expect(tokensCss).toContain("--radius-control: 6px;");
    expect(tokensCss).toContain("--radius-panel: 8px;");
    expect(componentsCss).toContain("tabular-nums");
  });
});
