import { Linter } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";
import martPosPlugin from "./index.mjs";

function lintCode(code: string, filename = "packages/domain/src/invoice.ts") {
  const linter = new Linter({ configType: "flat" });
  return linter.verify(
    code,
    [
      {
        files: ["**/*.ts", "**/*.tsx"],
        languageOptions: {
          parser: tseslint.parser,
          ecmaVersion: 2023,
          sourceType: "module",
        },
        plugins: {
          "mart-pos": martPosPlugin,
        },
        rules: {
          "mart-pos/no-direct-date": "error",
          "mart-pos/no-float-money": "error",
          "mart-pos/no-string-built-sql": "error",
        },
      },
    ],
    { filename },
  );
}

describe("mart-pos ESLint plugin (Blueprint 4.4 guardrails)", () => {
  describe("mart-pos/no-direct-date", () => {
    it("rejects new Date(), Date.now(), and Date.parse() outside Clock service", () => {
      const a = lintCode("export const t = new Date();");
      const b = lintCode("export const t = Date.now();");
      const c = lintCode('export const t = Date.parse("2026-11-30T00:00:00Z");');

      expect(a.some((m) => m.ruleId === "mart-pos/no-direct-date")).toBe(true);
      expect(b.some((m) => m.ruleId === "mart-pos/no-direct-date")).toBe(true);
      expect(c.some((m) => m.ruleId === "mart-pos/no-direct-date")).toBe(true);
    });

    it("allows Clock service calls in domain files and Date usage inside dedicated clock.ts", () => {
      const domainUse = lintCode("export const t = clock.nowUtcIso();");
      const clockImpl = lintCode(
        "export function systemNowMs(): number { return Date.now(); }",
        "packages/domain/src/clock.ts",
      );

      expect(domainUse).toHaveLength(0);
      expect(clockImpl).toHaveLength(0);
    });
  });

  describe("mart-pos/no-float-money", () => {
    it("rejects floating-point literals, Number(), parseFloat(), toFixed(), and Math.round() on money", () => {
      const cases = [
        "export const pricePaisa = 12.5;",
        "export const totalAmount = parseFloat(rawPrice);",
        "export const taxPaisa = Number(rawTax);",
        "export const formatted = subtotalPaisa.toFixed(2);",
        "export const rounded = Math.round(discountPaisa);",
        "export const taxPaisa = lineTotalPaisa * 0.18;",
        "export const sharePaisa = totalPaisa / 3;",
      ];

      for (const sample of cases) {
        const messages = lintCode(sample);
        expect(
          messages.some((m) => m.ruleId === "mart-pos/no-float-money"),
          `Expected mart-pos/no-float-money violation for: ${sample}`,
        ).toBe(true);
      }
    });

    it("allows integer/BigInt paisa arithmetic and non-money math", () => {
      const validMoney = lintCode(
        "export const linePaisa = 75_000n;\nexport const sumPaisa = linePaisa + 25_000n;",
      );
      const validUiMath = lintCode(
        "export const pixelOffset = Math.round(viewportWidth / 2);\nexport const opacity = 0.5;",
      );

      expect(validMoney).toHaveLength(0);
      expect(validUiMath).toHaveLength(0);
    });
  });

  describe("mart-pos/no-string-built-sql", () => {
    it("rejects interpolated template literals and string concatenation in SQL queries", () => {
      const cases = [
        "export const q = `SELECT * FROM sales WHERE id = ${saleId}`;",
        "export const q = `INSERT INTO items (name) VALUES (${itemName})`;",
        "export const q = `UPDATE stock_levels SET on_hand_milli = ${qty}`;",
        "export const q = `DELETE FROM outbox WHERE id = ${eventId}`;",
        'export const q = "SELECT * FROM sales WHERE id = " + saleId;',
        'export const q = sql.raw("SELECT * FROM " + tableName);',
        "export const q = db.raw(`SELECT * FROM ${tableName}`);",
      ];

      for (const sample of cases) {
        const messages = lintCode(sample);
        expect(
          messages.some((m) => m.ruleId === "mart-pos/no-string-built-sql"),
          `Expected mart-pos/no-string-built-sql violation for: ${sample}`,
        ).toBe(true);
      }
    });

    it("allows parameterized SQL and normal non-SQL English strings", () => {
      const parameterized = lintCode(
        'export const q1 = "SELECT id, total_paisa FROM sales WHERE tenant_id = $1";\nexport const q2 = `DELETE FROM outbox WHERE id = ?`;',
      );
      const englishCopy = lintCode(
        "export const message = `Please select ${count} items to update your list`;",
      );

      expect(parameterized).toHaveLength(0);
      expect(englishCopy).toHaveLength(0);
    });
  });
});
