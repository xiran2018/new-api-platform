import type { PriceBlock, PriceSpec } from "./types";

const PRICE_FIELDS: ReadonlyArray<keyof PriceBlock> = [
  "input",
  "output",
  "cache",
  "createCache",
  "createCache1h",
  "createCache12h",
  "image",
  "imageCache",
  "imageOutput",
  "audioInput",
  "audioCache",
  "audioOutput",
  "audioDuration",
  "videoInput",
  "videoOutput",
  "multimodalOutput",
  "price",
];

function isConfiguredNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function hasConfiguredTable(block: PriceBlock): boolean {
  return Boolean(
    block.table?.rows?.some((row) =>
      row.some((cell) => String(cell ?? "").trim().length > 0),
    ),
  );
}

function hasConfiguredUsageRules(block: PriceBlock): boolean {
  return Boolean(
    block.usageRuleSet?.rules?.some((rule) =>
      rule.charges?.some((charge) => isConfiguredNumber(charge.price)),
    ),
  );
}

/**
 * Returns whether a persisted price specification contains an actual price
 * configuration. A numeric zero is intentional (for example, a free output)
 * and therefore counts as configured; empty blocks, expressions and rules do
 * not.
 */
export function hasConfiguredPriceSpec(spec?: PriceSpec | null): boolean {
  if (!spec?.blocks?.length) return false;

  return spec.blocks.some((block) => {
    if (PRICE_FIELDS.some((field) => isConfiguredNumber(block[field]))) {
      return true;
    }
    if (hasConfiguredUsageRules(block) || hasConfiguredTable(block)) {
      return true;
    }

    const expression = block.baseExpression?.trim();
    if (expression) return true;

    // Legacy expression rows used `note` instead of `baseExpression`.
    return (
      (spec.mode === "expression" || spec.mode == null) &&
      Boolean(block.note?.trim())
    );
  });
}
