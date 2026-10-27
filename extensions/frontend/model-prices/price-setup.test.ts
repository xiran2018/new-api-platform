import { describe, expect, it } from "vitest";
import { hasConfiguredPriceSpec } from "./price-setup";

describe("hasConfiguredPriceSpec", () => {
  it("treats missing and empty specifications as unset", () => {
    expect(hasConfiguredPriceSpec()).toBe(false);
    expect(hasConfiguredPriceSpec({ blocks: [] })).toBe(false);
    expect(hasConfiguredPriceSpec({ mode: "token", blocks: [{ label: "Input" }] })).toBe(false);
  });

  it("treats a numeric zero as a configured price", () => {
    expect(hasConfiguredPriceSpec({ mode: "token", blocks: [{ input: 0 }] })).toBe(true);
    expect(hasConfiguredPriceSpec({ mode: "request", blocks: [{ price: 0 }] })).toBe(true);
  });

  it("recognizes expression, table, and usage-rule prices", () => {
    expect(hasConfiguredPriceSpec({ mode: "expression", blocks: [{ baseExpression: "0" }] })).toBe(true);
    expect(hasConfiguredPriceSpec({ mode: "expression", blocks: [{ note: "" }] })).toBe(false);
    expect(hasConfiguredPriceSpec({ mode: "table", blocks: [{ table: { rows: [["price", "0"]] } }] })).toBe(true);
    expect(hasConfiguredPriceSpec({
      mode: "expression",
      blocks: [{
        usageRuleSet: {
          version: 1,
          execution: "request",
          rules: [{ id: "free", label: "Free", conditions: [], charges: [{ meter: "request", unit: "request", price: 0 }] }],
        },
      }],
    })).toBe(true);
  });

  it("does not treat a token note without a price as configured", () => {
    expect(hasConfiguredPriceSpec({ mode: "token", blocks: [{ note: "reference only" }] })).toBe(false);
  });
});
