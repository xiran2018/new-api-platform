import { Clock3 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PricingCurrency } from "@/features/model-pricing/currency";
import { useSystemConfigStore } from "@/stores/system-config-store";
import { splitBillingExprAndRequestRules } from "@/features/pricing/lib/billing-expr";
import {
  getCachePriceLabels,
  getCachePricingMode,
  type CachePricingMode,
} from "@/features/pricing/lib/cache-pricing";
import {
  parseVisualBillingDocument,
  type VisualCondition,
  type VisualPricingNode,
} from "@/features/pricing/lib/billing-expression/visual";
import { tryParseVisualConfig } from "@/features/pricing/lib/tier-expr";
import type { PriceBlock, PriceSpec, UsageRuleSet } from "./types";
import { matchingUsageRuleSet } from "./usage-rule-expression";
import {
  DEFAULT_PRICE_FRACTION_DIGITS,
  formatPriceDecimal,
  isAudioDurationPriceField,
  isAudioDurationUsageRuleSet,
  priceFractionDigits,
} from "./price-precision";

const money = (
  value: number | null | undefined,
  currency: PricingCurrency,
  fractionDigits = DEFAULT_PRICE_FRACTION_DIGITS,
) => {
  if (value == null) return "-";
  const converted = value * currency.exchangeRate;
  if (!Number.isFinite(converted)) return "-";
  return `${currency.symbol}${formatPriceDecimal(converted, fractionDigits)}`;
};

const hasNonZeroPrice = (
  value: number | null | undefined,
): value is number =>
  typeof value === "number" && Number.isFinite(value) && value !== 0;

const blockHasVisiblePrice = (block: PriceBlock, requestMode: boolean) =>
  requestMode
    ? hasNonZeroPrice(block.price)
    : [
        block.input,
        block.output,
        block.cache,
        block.createCache,
        block.createCache1h,
        block.createCache12h,
        block.image,
        block.imageCache,
        block.imageOutput,
        block.audioInput,
        block.audioCache,
        block.audioOutput,
        block.audioDuration,
        block.videoInput,
        block.videoOutput,
        block.multimodalOutput,
    ].some(hasNonZeroPrice);

export type PublicPriceRowField =
  | "price"
  | "input"
  | "output"
  | "cache"
  | "createCache"
  | "createCache1h"
  | "createCache12h"
  | "image"
  | "imageCache"
  | "imageOutput"
  | "audioInput"
  | "audioCache"
  | "audioOutput"
  | "audioDuration"
  | "videoInput"
  | "videoOutput"
  | "multimodalOutput";

export type PublicPriceRow = {
  field: PublicPriceRowField;
  label: string;
  value: number;
};

const SIMPLE_MODALITY_PRICE_TABLES: ReadonlyArray<{
  marker: string;
  columns: ReadonlyArray<{ label: string; field: PublicPriceRowField }>;
}> = [
  {
    marker: "gemini omni easy shared input text/video output",
    columns: [
      { label: "Text/image/video/audio input", field: "input" },
      { label: "Text output", field: "output" },
      { label: "Video output", field: "videoOutput" },
    ],
  },
  {
    marker: "gemini image easy shared input text/image output",
    columns: [
      { label: "Text/image input", field: "input" },
      { label: "Text output", field: "output" },
      { label: "Image output", field: "imageOutput" },
    ],
  },
  {
    marker: "gemini image easy shared text/image/video input/output",
    columns: [
      { label: "Text/image/video input", field: "input" },
      { label: "Text/thinking output", field: "output" },
      { label: "Image output", field: "imageOutput" },
    ],
  },
  {
    marker: "gemini native audio easy text/media input/output",
    columns: [
      { label: "Text input", field: "input" },
      { label: "Audio/video input", field: "audioInput" },
      { label: "Text output", field: "output" },
      { label: "Audio output", field: "audioOutput" },
    ],
  },
  {
    marker: "gemini robotics easy unified input/cache/output",
    columns: [
      { label: "Text/image/video/audio input", field: "input" },
      { label: "Cached input", field: "cache" },
      { label: "Output price", field: "output" },
    ],
  },
  {
    marker: "gemini tts easy text cache audio output",
    columns: [
      { label: "Text input", field: "input" },
      { label: "Cached input", field: "cache" },
      { label: "Audio output", field: "audioOutput" },
    ],
  },
  {
    marker: "gemini embedding easy multimodal input",
    columns: [
      { label: "Text input", field: "input" },
      { label: "Image input", field: "image" },
      { label: "Audio input", field: "audioInput" },
      { label: "Video input", field: "videoInput" },
    ],
  },
];

export function publicPriceRowUnit(
  field: PublicPriceRowField,
  blockUnit?: string,
) {
  return field === "audioDuration" ? "秒" : blockUnit || "";
}

const PRICE_ROW_FIELDS: ReadonlyArray<{
  field: PublicPriceRowField;
  label: string;
}> = [
  { field: "input", label: "Input price" },
  { field: "output", label: "Output price" },
  { field: "cache", label: "Cache read price" },
  { field: "createCache", label: "Cache write price" },
  { field: "createCache1h", label: "Cache write (1h) price" },
  { field: "createCache12h", label: "Cache write (12h) price" },
  { field: "image", label: "Image input price" },
  { field: "imageCache", label: "Image cache input price" },
  { field: "imageOutput", label: "Image output price" },
  { field: "audioInput", label: "Audio input price" },
  { field: "audioCache", label: "Audio cache input price" },
  { field: "audioOutput", label: "Audio output price" },
  { field: "audioDuration", label: "Audio duration price" },
  { field: "videoInput", label: "Video input price" },
  { field: "videoOutput", label: "Video output price" },
  { field: "multimodalOutput", label: "Multimodal text output price" },
];

const CACHE_PRICE_VARIABLES = {
  createCache: { key: "cc", label: "Cache create price", shortLabel: "Cache Write" },
  createCache1h: { key: "cc1h", label: "Cache create (1h) price", shortLabel: "Cache Write (1h)" },
  createCache12h: { key: "cc12h", label: "Cache create (12h) price", shortLabel: "Cache Write (12h)" },
} as const;

export function cachePricingModeForBlocks(
  blocks: readonly PriceBlock[],
  modelName?: string,
): CachePricingMode {
  const variables = new Set<string>();
  for (const block of blocks) {
    if (hasNonZeroPrice(block.cache)) variables.add("cr");
    if (hasNonZeroPrice(block.createCache)) variables.add("cc");
    if (hasNonZeroPrice(block.createCache1h)) variables.add("cc1h");
    if (hasNonZeroPrice(block.createCache12h)) variables.add("cc12h");
  }
  return getCachePricingMode(variables, modelName);
}

function publicPriceFieldLabel(
  field: PublicPriceRowField,
  cacheMode: CachePricingMode,
  fallback: string,
) {
  const variable = CACHE_PRICE_VARIABLES[field as keyof typeof CACHE_PRICE_VARIABLES];
  return variable ? getCachePriceLabels(variable, cacheMode).label : fallback;
}

/**
 * Build the price rows used by the public page. The public page never renders
 * expression source, match conditions, or notes; tier labels remain human
 * readable. Cache-write labels follow the active backend pricing mode.
 */
export function publicPriceRows(
  block: PriceBlock,
  requestMode: boolean,
  cacheMode: CachePricingMode = "generic",
): PublicPriceRow[] {
  if (requestMode) {
    return hasNonZeroPrice(block.price)
      ? [{ field: "price", label: "Per request", value: block.price }]
      : [];
  }
  return PRICE_ROW_FIELDS.flatMap(({ field, label }) => {
    const value: number | null | undefined = block[field];
    return hasNonZeroPrice(value)
      ? [{ field, label: publicPriceFieldLabel(field, cacheMode, label), value }]
      : [];
  });
}

type ThinkingPriceVariant = "thinking" | "non-thinking";

export type PublicPriceBlockGroup = {
  key: string;
  label: string;
  blocks: PriceBlock[];
  thinkingBlock?: PriceBlock;
  nonThinkingBlock?: PriceBlock;
};

type OmniOutputPriceSet = {
  pure: PriceBlock;
  multimodal: PriceBlock;
  audio: PriceBlock;
};

type SharedTextImageAudioOutputPriceSet = {
  multimodal: PriceBlock;
  audio: PriceBlock;
};

const omniOutputKind = (block: PriceBlock): keyof OmniOutputPriceSet | null => {
  const label = (block.label || "").toLowerCase();
  if (label.startsWith("pure text output")) return "pure";
  if (label.startsWith("multimodal text output")) return "multimodal";
  if (label.startsWith("text+audio output")) return "audio";
  return null;
};

function omniOutputPriceSet(blocks: PriceBlock[]): OmniOutputPriceSet | null {
  const found: Partial<OmniOutputPriceSet> = {};
  for (const block of blocks) {
    const kind = omniOutputKind(block);
    if (kind && !found[kind]) found[kind] = block;
  }
  return found.pure && found.multimodal && found.audio
    ? found as OmniOutputPriceSet
    : null;
}

const sharedTextImageAudioOutputKind = (
  block: PriceBlock,
): keyof SharedTextImageAudioOutputPriceSet | null => {
  const label = (block.label || "").toLowerCase();
  if (
    !label.includes("shared text/image/video input") &&
    !label.includes("shared text/image input")
  ) return null;
  if (label.startsWith("multimodal text output")) return "multimodal";
  if (label.startsWith("text+audio output")) return "audio";
  return null;
};

function sharedTextImageAudioOutputPriceSet(
  blocks: PriceBlock[],
): SharedTextImageAudioOutputPriceSet | null {
  const found: Partial<SharedTextImageAudioOutputPriceSet> = {};
  for (const block of blocks) {
    const kind = sharedTextImageAudioOutputKind(block);
    if (kind && !found[kind]) found[kind] = block;
  }
  return found.multimodal && found.audio
    ? found as SharedTextImageAudioOutputPriceSet
    : null;
}

const thinkingVariant = (block: PriceBlock): ThinkingPriceVariant | undefined => {
  const label = block.label || "";
  const note = block.note || "";
  if (/\bnon[-\s]?thinking\b/i.test(label)) return "non-thinking";
  if (/\bthinking\b/i.test(label)) return "thinking";

  // Some presets omit the non-thinking suffix, but the parsed branch note can
  // still identify whether it came from the false side of enable_thinking.
  const parameter = /param\(\s*["']?enable_thinking["']?\s*\)\s*==\s*true/;
  if (parameter.test(note)) {
    return /!\s*\(?\s*param\(\s*["']?enable_thinking["']?\s*\)/.test(note)
      ? "non-thinking"
      : "thinking";
  }
  return undefined;
};

const baseTierLabel = (label: string) => {
  const base = label
    .replace(/\s*\(shared\s+input\)\s*/i, " ")
    .replace(/\s*(?:non[-\s]?thinking|thinking)\b\s*/i, " ")
    .replace(/\s+/g, " ")
    .trim();
  return base.toLowerCase() === "output" ? "" : base;
};

/**
 * Group thinking/non-thinking branches that belong to the same pricing tier.
 * The public page then renders one tier row with two output columns instead of
 * two separate cards that repeat the same input price.
 */
export function publicPriceBlockGroups(
  blocks: PriceBlock[],
): PublicPriceBlockGroup[] {
  type WorkingGroup = PublicPriceBlockGroup & { order: number };
  const groups = new Map<string, WorkingGroup>();

  const upsert = (
    key: string,
    order: number,
    label: string,
    block: PriceBlock,
    variant?: ThinkingPriceVariant,
  ) => {
    const existing = groups.get(key);
    if (!existing) {
      const group: WorkingGroup = {
        key,
        label,
        blocks: [block],
        order,
      };
      if (variant === "thinking") group.thinkingBlock = block;
      if (variant === "non-thinking") group.nonThinkingBlock = block;
      groups.set(key, group);
      return;
    }

    if (variant === "thinking" && !existing.thinkingBlock) {
      existing.thinkingBlock = block;
      existing.blocks.push(block);
    } else if (variant === "non-thinking" && !existing.nonThinkingBlock) {
      existing.nonThinkingBlock = block;
      existing.blocks.push(block);
    }
  };

  blocks.forEach((block, index) => {
    const variant = thinkingVariant(block);
    if (!variant) {
      upsert(`single:${block.label || index}`, index, block.label || "", block);
      return;
    }
    const label = baseTierLabel(block.label || "");
    upsert(`pair:${label || "default"}`, index, label, block, variant);
  });

  return Array.from(groups.values())
    .sort((left, right) => left.order - right.order)
    .map(({ order: _order, ...group }) => group);
}

function visualConditionText(condition: VisualCondition): string {
  if (condition.kind === "request-comparison") {
    return `${condition.source}(${condition.path}) ${condition.operator} ${JSON.stringify(condition.value)}`;
  }
  if (condition.kind === "comparison") {
    return `${condition.probe} ${condition.operator} ${condition.value}`;
  }
  if (condition.kind === "holiday") return 'holiday("CN")';
  if (condition.kind === "not") return `!(${visualConditionText(condition.child)})`;
  return condition.children.map(visualConditionText).join(
    condition.kind === "all" ? " && " : " || ",
  );
}

function visualNodeToPriceBlocks(
  node: VisualPricingNode,
  sharedPrices: Array<{ variable: string; value: string }> = [],
  multiplier = 1,
  inheritedCondition = "",
): PriceBlock[] {
  if (node.kind === "branch") {
    const condition = visualConditionText(node.condition);
    const yesCondition = inheritedCondition
      ? `${inheritedCondition} && ${condition}`
      : condition;
    const noCondition = inheritedCondition
      ? `${inheritedCondition} && !(${condition})`
      : `!(${condition})`;
    return [
      ...visualNodeToPriceBlocks(node.yes, sharedPrices, multiplier, yesCondition),
      ...visualNodeToPriceBlocks(node.no, sharedPrices, multiplier, noCondition),
    ];
  }
  if (node.billingUnit === "request") {
    return [{ label: node.label, price: Number(node.fixedPrice) * multiplier, unit: "request", note: inheritedCondition }];
  }
  const values = new Map<string, number>();
  for (const price of sharedPrices) values.set(price.variable, Number(price.value));
  for (const price of node.sharedPrices || []) values.set(price.variable, Number(price.value));
  for (const price of node.prices) values.set(price.variable, Number(price.value));
  const block: PriceBlock = { label: node.label, unit: "1M tokens", note: inheritedCondition };
  for (const [variable, value] of values) {
    const amount = value * multiplier;
    switch (variable) {
      case "p": block.input = amount; break;
      case "c": block.output = amount; break;
      case "cr": block.cache = amount; break;
      case "cc": block.createCache = amount; break;
      case "cc1h": block.createCache1h = amount; break;
      case "cc12h": block.createCache12h = amount; break;
      case "img": block.image = amount; break;
      case "img_cr": block.imageCache = amount; break;
      case "img_o": block.imageOutput = amount; break;
      case "ai": block.audioInput = amount; break;
      case "ai_cr": block.audioCache = amount; break;
      case "ao": block.audioOutput = amount; break;
      case "aud_s": block.audioDuration = amount; break;
      case "vid": block.videoInput = amount; break;
      case "vid_o": block.videoOutput = amount; break;
    }
  }
  return [block];
}

/** Converts any visually parseable expression into list-friendly price blocks. */
export function expressionPriceBlocks(source: string, multiplier = 1): PriceBlock[] | null {
  const document = parseVisualBillingDocument(source);
  return document ? visualNodeToPriceBlocks(document.root, document.shared?.prices, multiplier) : null;
}

function withDerivedPrices(spec?: PriceSpec): PriceSpec | undefined {
  if (!spec?.blocks?.length) return spec;
  const source = spec.blocks[0];
  const baseExpression = source.baseExpression ||
    ((spec.mode === "expression" || spec.mode == null) ? source.note || "" : "");
  if (baseExpression) {
    const billingExpression = splitBillingExprAndRequestRules(baseExpression).billingExpr;
    const config = tryParseVisualConfig(billingExpression);
    const multiplier = source.baseExpression && source.discount
      ? 1 - source.discount / 100
      : 1;
    if (!config) {
      const blocks = expressionPriceBlocks(
        billingExpression,
        multiplier,
      );
      return blocks?.length ? { ...spec, mode: "expression", blocks } : spec;
    }
    return {
      ...spec,
      mode: "expression",
      blocks: config.tiers.map((tier) => ({
        label: tier.label,
        input: tier.input_unit_cost * multiplier,
        output: tier.output_unit_cost * multiplier,
        cache: tier.cache_read_unit_cost == null ? null : tier.cache_read_unit_cost * multiplier,
        createCache: tier.cache_create_unit_cost == null ? null : tier.cache_create_unit_cost * multiplier,
        createCache1h: tier.cache_create_1h_unit_cost == null ? null : Number(tier.cache_create_1h_unit_cost) * multiplier,
        createCache12h: tier.cache_create_12h_unit_cost == null ? null : Number(tier.cache_create_12h_unit_cost) * multiplier,
        image: tier.image_unit_cost == null ? null : tier.image_unit_cost * multiplier,
        imageCache: tier.image_cache_unit_cost == null ? null : Number(tier.image_cache_unit_cost) * multiplier,
        imageOutput: tier.image_output_unit_cost == null ? null : tier.image_output_unit_cost * multiplier,
        audioInput: tier.audio_input_unit_cost == null ? null : tier.audio_input_unit_cost * multiplier,
        audioCache: tier.audio_cache_unit_cost == null ? null : Number(tier.audio_cache_unit_cost) * multiplier,
        audioOutput: tier.audio_output_unit_cost == null ? null : tier.audio_output_unit_cost * multiplier,
        audioDuration: tier.audio_duration_unit_cost == null ? null : Number(tier.audio_duration_unit_cost) * multiplier,
        videoInput: tier.video_input_unit_cost == null ? null : Number(tier.video_input_unit_cost) * multiplier,
        videoOutput: tier.video_output_unit_cost == null ? null : Number(tier.video_output_unit_cost) * multiplier,
        multimodalOutput: tier.multimodal_output_enabled
          ? Number(tier.multimodal_output_unit_cost ?? 0) * multiplier
          : null,
        unit: "1M tokens",
        discount: source.discount,
        note: pricesOnlyExpressionNote(tier.conditions),
      })),
    };
  }
  return {
    ...spec,
    blocks: spec.blocks.map((block) => {
      if (
        block.input != null ||
        block.output != null ||
        block.price != null ||
        !block.table?.rows?.length
      ) {
        return block;
      }
      const fields = Object.fromEntries(block.table.rows);
      const finite = (key: string) => {
        const value = Number(fields[key]);
        return Number.isFinite(value) ? value : undefined;
      };
      const requestPrice = finite("model_price");
      if (requestPrice != null) return { ...block, price: requestPrice };
      const ratio = finite("model_ratio");
      if (ratio == null) return block;
      const input = ratio * 2;
      const completion = finite("completion_ratio");
      return {
        ...block,
        input,
        output: completion == null ? undefined : input * completion,
        unit: block.unit || "1M tokens",
      };
    }),
  };
}

function pricesOnlyExpressionNote(
  conditions: Array<{ var: string; op: string; value: string | number }>,
) {
  return conditions.map((condition) => `${condition.var} ${condition.op} ${condition.value}`).join(" && ");
}
const activeWindow = (b: PriceBlock, timezone: string) => {
  if (!b.start || !b.end) return false;
  const now = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date());
  return b.start <= b.end
    ? now >= b.start && now < b.end
    : now >= b.start || now < b.end;
};

export type UsageRulePresentationKind =
  | "image-resolution-quality"
  | "media-input-video-output"
  | "seedance-video-tokens"
  | "seedream-pixel-scene"
  | "three-d-artifact"
  | null;

/**
 * Detect structured advanced-media rules by their persisted billing semantics,
 * not by the selected template label. This keeps old database rows and renamed
 * administrator-facing templates renderable after an upstream synchronization.
 */
export function usageRulePresentationKind(
  ruleSet?: UsageRuleSet,
): UsageRulePresentationKind {
  const fields = new Set(
    ruleSet?.rules.flatMap((rule) =>
      rule.conditions.map((condition) => condition.field),
    ) || [],
  );
  const meters = new Set(
    ruleSet?.rules.flatMap((rule) =>
      rule.charges.map((charge) => charge.meter),
    ) || [],
  );
  if (
    fields.has("quality") &&
    fields.has("resolution_tier") &&
    meters.has("input_images") &&
    meters.has("output_images")
  ) return "image-resolution-quality";
  if (
    fields.has("resolution") &&
    meters.has("input_images") &&
    meters.has("input_video_seconds") &&
    meters.has("seconds")
  ) return "media-input-video-output";
  if (
    meters.has("tokens") &&
    fields.has("resolution") &&
    fields.has("video_input")
  ) return "seedance-video-tokens";
  if (
    meters.has("images_up_to_1_5k") ||
    meters.has("images_above_1_5k")
  ) return "seedream-pixel-scene";
  if (meters.has("request") && fields.has("output_spec")) {
    return "three-d-artifact";
  }
  return null;
}

const usageCondition = (
  rule: UsageRuleSet["rules"][number],
  field: string,
) => rule.conditions.find((condition) => condition.field === field)?.value;

const usageRuleSignature = (rule: UsageRuleSet["rules"][number]) =>
  JSON.stringify(
    [...rule.conditions]
      .map(({ field, operator, value }) => [field, operator, value])
      .sort((left, right) => String(left[0]).localeCompare(String(right[0]))),
  );

const matchingUsageCharge = (
  comparison: UsageRuleSet | undefined,
  rule: UsageRuleSet["rules"][number],
  meter: string,
) => {
  if (!comparison) return undefined;
  const signature = usageRuleSignature(rule);
  const exactRule = comparison.rules.find(
    (candidate) => usageRuleSignature(candidate) === signature,
  );
  const exactCharge = exactRule?.charges.find(
    (charge) => charge.meter === meter,
  );
  if (exactCharge) return exactCharge;
  const labelRule = comparison.rules.find(
    (candidate) => candidate.label === rule.label,
  );
  return labelRule?.charges.find((charge) => charge.meter === meter);
};

function UsageRuleSetRenderer({
  ruleSet,
  compareRuleSet,
  currency,
  discount = 0,
  showMarkup = false,
  compact = false,
}: {
  ruleSet: UsageRuleSet;
  compareRuleSet?: UsageRuleSet;
  currency: PricingCurrency;
  discount?: number;
  showMarkup?: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const operator = { eq: "=", ne: "!=", lt: "<", lte: "≤", gt: ">", gte: "≥" } as const;
  const factor = 1 - discount / 100;
  const audioDurationRuleSet = isAudioDurationUsageRuleSet(ruleSet);
  // A single usage rule does not need the extra "tiered pricing" heading.
  // Keep the rule and its charges visible; only hide the redundant mode label.
  const showPricingMode = ruleSet.rules.length > 1;
  const showRuleDetails = ruleSet.rules.length > 1 || ruleSet.rules.some((rule) => rule.conditions.length > 0);
  const showDiscount = discount > 0;
  const showMarkupBadge = showMarkup && discount < 0;
  const showPricingSummary = showPricingMode || showDiscount || showMarkupBadge;
  const presentationKind = usageRulePresentationKind(ruleSet);
  const conditionLabel = (condition: UsageRuleSet["rules"][number]["conditions"][number]) => {
    const field = t(({
      output_images: "Generated image quantity",
      image_count: "Generated image quantity",
      input_images: "Input image count",
      seconds: "Output video duration",
      input_video_seconds: "Input video duration",
      live_session_seconds: "GPT-Live session connection duration",
      characters: "Character count",
      tts_input_characters: "TTS input price",
      tts_output_characters: "TTS output price",
    } as Record<string, string>)[condition.field] || condition.field);
    return `${field} ${operator[condition.operator]} ${String(condition.value)}`;
  };
  const meterLabel = (meter: string) => {
    if (["request", "count"].includes(meter)) return "";
    if (meter === "seconds" && audioDurationRuleSet) {
      return t("Audio duration");
    }
    return t(({
      input_images: "Input image count",
      output_images: "Output image count",
      input_video_seconds: "Input video duration",
      image_count: "Output image count",
      seconds: "Output video duration",
      live_session_seconds: "GPT-Live session connection duration",
      characters: "Character count",
      tts_input_characters: "TTS input price",
      tts_output_characters: "TTS output price",
    } as Record<string, string>)[meter] || meter);
  };
  const charges = (rule: UsageRuleSet["rules"][number]) => (
    <div className="space-y-1">
      {rule.charges.filter((charge) => charge.price !== 0).map((charge, chargeIndex) => {
        const label = meterLabel(charge.meter);
        return (
          <div className="break-words" key={`${charge.meter}-${chargeIndex}`}>
            {label && <span className="mr-1 text-muted-foreground">{label}:</span>}
            <b>{money(
              charge.price * factor,
              currency,
              priceFractionDigits(
                (audioDurationRuleSet && charge.meter === "seconds")
                  || charge.meter === "input_video_seconds"
                  || charge.meter === "live_session_seconds",
              ),
            )}</b>
            <span className="ml-1 text-muted-foreground">/ {charge.unit}</span>
          </div>
        );
      })}
      {rule.charges.some((charge) => charge.meter === "tts_output_characters" && charge.price === 0) && (
        <div className="break-words">
          <span className="mr-1 text-muted-foreground">{t("Output price")}:</span>
          <b>{t("Free")}</b>
        </div>
      )}
      {!rule.charges.some((charge) => charge.price !== 0) && <span className="text-muted-foreground">{t("Free")}</span>}
    </div>
  );
  const matrixCharge = (
    rule: UsageRuleSet["rules"][number] | undefined,
    meter: string,
  ) => {
    const charge = rule?.charges.find((item) => item.meter === meter);
    if (!rule || !charge || charge.price === 0) {
      return <span className="text-muted-foreground">-</span>;
    }
    const actualPrice = charge.price * factor;
    const compared = matchingUsageCharge(compareRuleSet, rule, meter);
    const fractionDigits = priceFractionDigits(
      (audioDurationRuleSet && meter === "seconds") ||
        meter === "input_video_seconds" ||
        meter === "live_session_seconds",
    );
    const difference = compared ? actualPrice - compared.price : null;
    return (
      <div className="whitespace-nowrap">
        <div>
          <b>{money(actualPrice, currency, fractionDigits)}</b>
          <span className="ml-1 text-muted-foreground">/ {charge.unit}</span>
        </div>
        {compared && (
          <div className="mt-0.5 text-[11px] text-muted-foreground">
            {t("Vendor price")}: {money(compared.price, currency, fractionDigits)}
            {difference != null && Math.abs(difference) > 10 ** -(fractionDigits + 1) && (
              <span className={`ml-1 font-medium ${difference > 0 ? "text-rose-500" : "text-emerald-500"}`}>
                {difference > 0 ? "+" : ""}{money(difference, currency, fractionDigits)}
              </span>
            )}
          </div>
        )}
      </div>
    );
  };
  const matrix = (() => {
    if (presentationKind === "image-resolution-quality") {
      const firstRule = ruleSet.rules[0];
      return (
        <div className="space-y-2">
          <div className="rounded-md border bg-muted/25 p-2.5 text-xs">
            <span className="mr-2 font-medium text-muted-foreground">{t("Shared reference image price")}:</span>
            {matrixCharge(firstRule, "input_images")}
          </div>
          <div className="overflow-x-auto rounded-md border bg-muted/25">
            <table className="min-w-[620px] w-full text-left text-xs">
              <thead className="bg-muted/60 text-muted-foreground"><tr>
                <th className="border-r p-2 font-medium">{t("Output resolution")}</th>
                <th className="border-r p-2 font-medium">{t("Quality")}</th>
                <th className="p-2 font-medium">{t("Output image price")}</th>
              </tr></thead>
              <tbody>{ruleSet.rules.map((rule, index) => (
                <tr className="border-t align-top" key={rule.id || index}>
                  <td className="border-r p-2.5 font-medium">{String(usageCondition(rule, "resolution_tier") || rule.label)}</td>
                  <td className="border-r p-2.5">{String(usageCondition(rule, "quality") || "-")}</td>
                  <td className="p-2.5">{matrixCharge(rule, "output_images")}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      );
    }
    if (presentationKind === "media-input-video-output") {
      const firstRule = ruleSet.rules[0];
      return (
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="rounded-md border bg-muted/25 p-2.5 text-xs">
              <span className="mr-2 font-medium text-muted-foreground">{t("Input image price")}:</span>
              {matrixCharge(firstRule, "input_images")}
            </div>
            <div className="rounded-md border bg-muted/25 p-2.5 text-xs">
              <span className="mr-2 font-medium text-muted-foreground">{t("Input video price")}:</span>
              {matrixCharge(firstRule, "input_video_seconds")}
            </div>
          </div>
          <div className="overflow-x-auto rounded-md border bg-muted/25">
            <table className="min-w-[520px] w-full text-left text-xs">
              <thead className="bg-muted/60 text-muted-foreground"><tr>
                <th className="border-r p-2 font-medium">{t("Output resolution")}</th>
                <th className="p-2 font-medium">{t("Output video price")}</th>
              </tr></thead>
              <tbody>{ruleSet.rules.map((rule, index) => (
                <tr className="border-t align-top" key={rule.id || index}>
                  <td className="border-r p-2.5 font-medium">{String(usageCondition(rule, "resolution") || rule.label)}</td>
                  <td className="p-2.5">{matrixCharge(rule, "seconds")}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      );
    }
    if (presentationKind === "seedream-pixel-scene") {
      return (
        <div className="overflow-x-auto rounded-md border bg-muted/25">
          <table className="min-w-[760px] w-full text-left text-xs">
            <thead className="bg-muted/60 text-muted-foreground"><tr>
              <th className="border-r p-2 font-medium">{t("Generation scene")}</th>
              <th className="border-r p-2 font-medium">{t("Input image price")}</th>
              <th className="border-r p-2 font-medium">{t("Output image price (≤ 2.61M pixels)")}</th>
              <th className="p-2 font-medium">{t("Output image price (> 2.61M pixels)")}</th>
            </tr></thead>
            <tbody>{ruleSet.rules.map((rule, index) => (
              <tr className="border-t align-top" key={rule.id || index}>
                <td className="border-r p-2.5 font-medium">{rule.label}</td>
                <td className="border-r p-2.5">{matrixCharge(rule, "input_images")}</td>
                <td className="border-r p-2.5">{matrixCharge(rule, "images_up_to_1_5k")}</td>
                <td className="p-2.5">{matrixCharge(rule, "images_above_1_5k")}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      );
    }
    if (presentationKind === "seedance-video-tokens") {
      const resolutionRules = ruleSet.rules.filter((rule) =>
        usageCondition(rule, "resolution") != null,
      );
      const resolutions = [...new Set(
        resolutionRules.map((rule) => String(usageCondition(rule, "resolution"))),
      )];
      const fallback = ruleSet.unmatchedPolicy === "reject"
        ? undefined
        : ruleSet.rules.find((rule) => usageCondition(rule, "resolution") == null);
      return (
        <div className="overflow-x-auto rounded-md border bg-muted/25">
          <table className="min-w-[620px] w-full text-left text-xs">
            <thead className="bg-muted/60 text-muted-foreground"><tr>
              <th className="border-r p-2 font-medium">{t("Output resolution")}</th>
              <th className="border-r p-2 font-medium">{t("No reference video")}</th>
              <th className="p-2 font-medium">{t("With reference video")}</th>
            </tr></thead>
            <tbody>
              {resolutions.map((resolution) => {
                const withoutVideo = resolutionRules.find((rule) =>
                  String(usageCondition(rule, "resolution")) === resolution &&
                  String(usageCondition(rule, "video_input")) === "none",
                );
                const withVideo = resolutionRules.find((rule) =>
                  String(usageCondition(rule, "resolution")) === resolution &&
                  String(usageCondition(rule, "video_input")) === "video",
                );
                return <tr className="border-t align-top" key={resolution}>
                  <td className="border-r p-2.5 font-medium">{resolution}</td>
                  <td className="border-r p-2.5">{matrixCharge(withoutVideo, "tokens")}</td>
                  <td className="p-2.5">{matrixCharge(withVideo, "tokens")}</td>
                </tr>;
              })}
              {fallback && <tr className="border-t align-top">
                <td className="border-r p-2.5 font-medium">{fallback.label}</td>
                <td className="p-2.5" colSpan={2}>{matrixCharge(fallback, "tokens")}</td>
              </tr>}
            </tbody>
          </table>
        </div>
      );
    }
    if (presentationKind === "three-d-artifact") {
      const artifactDetails = (rule: UsageRuleSet["rules"][number]) => {
        const specification = String(usageCondition(rule, "output_spec") || "");
        const hd = /^hd-/i.test(specification) || /高清/.test(rule.label);
        const textured = /texture/i.test(specification) || /纹理/.test(rule.label);
        return {
          generation: hd ? t("High definition") : t("Standard"),
          texture: textured ? t("Textured model") : t("Untextured model"),
        };
      };
      return (
        <div className="overflow-x-auto rounded-md border bg-muted/25">
          <table className="min-w-[620px] w-full text-left text-xs">
            <thead className="bg-muted/60 text-muted-foreground"><tr>
              <th className="border-r p-2 font-medium">{t("3D artifact")}</th>
              <th className="border-r p-2 font-medium">{t("Generation type")}</th>
              <th className="border-r p-2 font-medium">{t("Texture type")}</th>
              <th className="p-2 font-medium">{t("Unit price")}</th>
            </tr></thead>
            <tbody>{ruleSet.rules.map((rule, index) => {
              const detail = artifactDetails(rule);
              return <tr className="border-t align-top" key={rule.id || index}>
                <td className="border-r p-2.5 font-medium">{rule.label}</td>
                <td className="border-r p-2.5">{detail.generation}</td>
                <td className="border-r p-2.5">{detail.texture}</td>
                <td className="p-2.5">{matrixCharge(rule, "request")}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      );
    }
    return null;
  })();
  return (
    <div className="space-y-2">
      {showPricingSummary && (
        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
          {showPricingMode && <span>{t("Pricing mode")}: {t("Usage rule pricing")}</span>}
          {showDiscount && <span className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">{t("Discount")} {discount}%</span>}
          {showMarkupBadge && <span className="inline-flex items-center rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">{t("Markup")} {Math.abs(discount)}%</span>}
        </div>
      )}
      {matrix || (!showRuleDetails ? (
        <div className="rounded-md border bg-muted/25 p-3 text-sm">
          {charges(ruleSet.rules[0])}
        </div>
      ) : compact ? (
        <div className="space-y-2">
          {ruleSet.rules.map((rule, index) => (
            <div className="min-w-0 rounded-md border bg-muted/25 p-2.5" key={rule.id || index}>
              <div className="mb-1 break-words text-xs font-medium">{rule.label}</div>
              {charges(rule)}
              {rule.conditions.length > 0 && (
                <div className="mt-1 break-words text-xs text-muted-foreground">
                  {rule.conditions.map(conditionLabel).join(" · ")}
                </div>
              )}
            </div>
          ))}
        </div>
      ) : <div className="overflow-x-auto rounded-md border">
        <table className="w-full table-fixed text-sm">
          <colgroup><col className="w-[36%]" /><col className="w-[64%]" /></colgroup>
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr><th className="p-2 text-left">{t("Pricing tier")}</th><th className="p-2 text-left">{t("Unit price")}</th></tr>
          </thead>
          <tbody>
            {ruleSet.rules.map((rule, index) => (
              <tr className="border-t align-top" key={rule.id || index}>
                <td className="p-2 font-medium">{rule.label}</td>
                <td className="p-2">{charges(rule)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>)}
    </div>
  );
}
export function PriceRenderer({
  spec,
  timezone,
  modelName,
  compareSpec,
  pricesOnly = false,
  displayCurrency = "CNY",
  showMarkup = false,
  compact = false,
  tableLayout = false,
}: {
  spec?: PriceSpec;
  timezone: string;
  /** Resolve legacy cache-write labels when the stored spec only has `cc`. */
  modelName?: string;
  compareSpec?: PriceSpec;
  pricesOnly?: boolean;
  displayCurrency?: string;
  showMarkup?: boolean;
  compact?: boolean;
  /** Public page layout: one compact table per pricing tier, without raw expression text. */
  tableLayout?: boolean;
}) {
  const { t } = useTranslation();
  const currencyConfig = useSystemConfigStore((state) => state.config.currency);
  const currency: PricingCurrency = displayCurrency.toUpperCase() === "USD"
    ? { label: "USD", symbol: "$", exchangeRate: 1 }
    : {
        label: "CNY",
        symbol: "¥",
        exchangeRate:
          Number.isFinite(currencyConfig.usdExchangeRate) &&
          currencyConfig.usdExchangeRate > 0
            ? currencyConfig.usdExchangeRate
            : 1,
      };
  const displayedSpec = withDerivedPrices(spec);
  const displayedCompareSpec = withDerivedPrices(compareSpec);
  const requestMode = displayedSpec?.mode === "request";
  const usageRuleSet = matchingUsageRuleSet(spec);
  const compareUsageRuleSet = matchingUsageRuleSet(compareSpec);
  const blocks = (displayedSpec?.blocks || []).filter(
    (block) =>
      displayedSpec?.mode === "table" ||
      blockHasVisiblePrice(block, requestMode),
  );
  const cachePricingMode = cachePricingModeForBlocks(blocks, modelName);
  const expression =
    displayedSpec?.mode === "expression"
      ? spec?.blocks?.[0]?.baseExpression || spec?.blocks?.[0]?.note || ""
      : "";
  const expressionUsesTime =
    /\b(?:hour|minute|weekday|month|day)\s*\(/.test(expression);
  const tierCount = publicPriceBlockGroups(blocks).length;
  const tieredMode = displayedSpec?.mode === "tiered" || (displayedSpec?.mode === "expression" && !expressionUsesTime);
  const showTieredPricingMode = !(tieredMode && tierCount <= 1);
  const discount = blocks[0]?.discount ?? 0;
  const showDiscount = discount > 0;
  const showMarkupBadge = showMarkup && discount < 0;
  const showPricingSummary = showTieredPricingMode || showDiscount || showMarkupBadge;
  const modeLabel = t(
    ({
      token: "Token pricing",
      request: "Per request",
      expression: expressionUsesTime ? "Time-based pricing" : "Tiered pricing",
      time: "Time windows",
      tiered: "Tiered pricing",
      table: "Custom table",
    } as Record<string, string>)[displayedSpec?.mode || spec?.mode || "token"] || "Token pricing",
  );
  const comparisonDelta = (
    value: number | null | undefined,
    other: number | null | undefined,
    fractionDigits = DEFAULT_PRICE_FRACTION_DIGITS,
  ) => {
    if (value == null || other == null) return null;
    const difference = value - other;
    if (
      Math.abs(difference * currency.exchangeRate) <
      0.5 * 10 ** -fractionDigits
    ) return null;
    return (
      <small
        className={`ml-1 text-[11px] font-medium ${difference > 0 ? "text-rose-500" : "text-emerald-500"}`}
      >
        {difference > 0 ? "+" : ""}
        {money(difference, currency, fractionDigits)}
      </small>
    );
  };
  if (usageRuleSet?.rules?.length) {
    return <UsageRuleSetRenderer ruleSet={usageRuleSet} compareRuleSet={compareUsageRuleSet} currency={currency} discount={spec?.blocks?.[0]?.discount ?? 0} showMarkup={showMarkup} compact={compact} />;
  }
  if (!blocks.length) return <span className="text-muted-foreground">-</span>;
  if (tableLayout) {
    return (
      <div className="min-w-0 space-y-2">
        {showPricingSummary && <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
          {showTieredPricingMode && <span>{t("Pricing mode")}: {modeLabel}</span>}
          {showDiscount && (
            <span className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
              {t("Discount")} {discount}%
            </span>
          )}
          {showMarkupBadge && (
            <span className="inline-flex items-center rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
              {t("Markup")} {Math.abs(discount)}%
            </span>
          )}
        </div>}
        {(() => {
          const omniPrices = omniOutputPriceSet(blocks);
          const comparedOmniPrices = omniOutputPriceSet(displayedCompareSpec?.blocks || []);
          const omniBlocks = new Set(omniPrices ? Object.values(omniPrices) : []);
          const sharedTextImageAudioPrices = sharedTextImageAudioOutputPriceSet(blocks);
          const comparedSharedTextImageAudioPrices = sharedTextImageAudioOutputPriceSet(
            displayedCompareSpec?.blocks || [],
          );
          const sharedTextImageAudioBlocks = new Set(
            sharedTextImageAudioPrices ? Object.values(sharedTextImageAudioPrices) : [],
          );
          const audioImageBlocks = new Set(
            blocks.filter((block) =>
              /^audio\/image input \+ text\/audio output/i.test(block.label || ""),
            ),
          );
          const textAudioBlocks = new Set(
            blocks.filter((block) =>
              /^text\/audio input \+ text\/audio output/i.test(block.label || ""),
            ),
          );
          const audioTokenOutputBlocks = new Set(
            blocks.filter((block) =>
              /^audio input \+ (audio|text) output token pricing/i.test(
                block.label || "",
              ),
            ),
          );
          const geminiEasyUnifiedBlock = blocks.find((block) =>
            /gemini flash lite easy unified input\/output/i.test(block.label || ""),
          );
          const geminiEasyAudioBlock = blocks.find((block) =>
            /gemini flash lite easy audio split/i.test(block.label || ""),
          );
          const geminiEasyBlocks = new Set(
            [geminiEasyUnifiedBlock, geminiEasyAudioBlock].filter(Boolean),
          );
          const simpleModalityTable = SIMPLE_MODALITY_PRICE_TABLES.map(
            (config) => ({
              config,
              block: blocks.find((block) =>
                (block.label || "").toLowerCase().startsWith(config.marker),
              ),
            }),
          ).find(({ block }) => block);
          const simpleModalityBlocks = new Set(
            simpleModalityTable?.block ? [simpleModalityTable.block] : [],
          );
          const batchMultimodalBlocks = blocks.filter((block) =>
            /^batch multimodal\b/i.test(block.label || ""),
          );
          const batchMultimodalBlockSet = new Set(batchMultimodalBlocks);
          const groups = publicPriceBlockGroups(
            blocks.filter(
              (block) =>
                !omniBlocks.has(block) &&
                !sharedTextImageAudioBlocks.has(block) &&
                !audioImageBlocks.has(block) &&
                !textAudioBlocks.has(block) &&
                !audioTokenOutputBlocks.has(block) &&
                !geminiEasyBlocks.has(block) &&
                !simpleModalityBlocks.has(block) &&
                !batchMultimodalBlockSet.has(block),
            ),
          );
          const comparedOmniBlocks = new Set(
            comparedOmniPrices ? Object.values(comparedOmniPrices) : [],
          );
          const comparedSharedTextImageAudioBlocks = new Set(
            comparedSharedTextImageAudioPrices
              ? Object.values(comparedSharedTextImageAudioPrices)
              : [],
          );
          const comparedAudioImageBlocks = new Set(
            (displayedCompareSpec?.blocks || []).filter((block) =>
              /^audio\/image input \+ text\/audio output/i.test(block.label || ""),
            ),
          );
          const comparedTextAudioBlocks = new Set(
            (displayedCompareSpec?.blocks || []).filter((block) =>
              /^text\/audio input \+ text\/audio output/i.test(block.label || ""),
            ),
          );
          const comparedAudioTokenOutputBlocks = new Set(
            (displayedCompareSpec?.blocks || []).filter((block) =>
              /^audio input \+ (audio|text) output token pricing/i.test(
                block.label || "",
              ),
            ),
          );
          const comparedSimpleModalityBlocks = new Set(
            (displayedCompareSpec?.blocks || []).filter((block) =>
              SIMPLE_MODALITY_PRICE_TABLES.some((config) =>
                (block.label || "").toLowerCase().startsWith(config.marker),
              ),
            ),
          );
          const comparedBatchMultimodalBlocks = new Set(
            (displayedCompareSpec?.blocks || []).filter((block) =>
              /^batch multimodal\b/i.test(block.label || ""),
            ),
          );
          const compareGroups = publicPriceBlockGroups(
            (displayedCompareSpec?.blocks || []).filter(
              (block) =>
                !comparedOmniBlocks.has(block) &&
                !comparedSharedTextImageAudioBlocks.has(block) &&
                !comparedAudioImageBlocks.has(block) &&
                !comparedTextAudioBlocks.has(block) &&
                !comparedAudioTokenOutputBlocks.has(block) &&
                !comparedSimpleModalityBlocks.has(block) &&
                !comparedBatchMultimodalBlocks.has(block),
            ),
          );
          const compareGroupFor = (group: PublicPriceBlockGroup) =>
            compareGroups.find((candidate) => candidate.key === group.key) ||
            compareGroups.find((candidate) => candidate.label === group.label);
          const pairedGroups = groups.filter(
            (group) => group.thinkingBlock && group.nonThinkingBlock,
          );
          const regularGroups = groups.filter(
            (group) => !(group.thinkingBlock && group.nonThinkingBlock),
          );
          const priceValue = (
            block: PriceBlock | undefined,
            field: PublicPriceRowField,
          ) => block
            ? publicPriceRows(block, requestMode, cachePricingMode).find((row) => row.field === field)?.value
            : undefined;
          const renderPrice = (
            value: number | undefined,
            unit: string,
            comparedValue?: number,
          ) => value == null ? (
            <span className="text-muted-foreground">-</span>
          ) : (
            <>
              <b>{money(value, currency)}</b>
              {showMarkup && comparisonDelta(value, comparedValue)}
              {unit && <span className="ml-1 text-xs text-muted-foreground">/ {unit}</span>}
            </>
          );
          const textAudioBlock = blocks.find((block) =>
            /^text\/audio input \+ text\/audio output/i.test(block.label || ""),
          );
          const comparedTextAudioBlock = displayedCompareSpec?.blocks?.find((block) =>
            /^text\/audio input \+ text\/audio output/i.test(block.label || ""),
          );
          const audioImageBlock = blocks.find((block) =>
            /^audio\/image input \+ text\/audio output/i.test(block.label || ""),
          );
          const comparedAudioImageBlock = displayedCompareSpec?.blocks?.find((block) =>
            /^audio\/image input \+ text\/audio output/i.test(block.label || ""),
          );
          const audioTokenOutputTables = [
            {
              key: "audio-output",
              matcher: /^audio input \+ audio output token pricing/i,
              outputField: "audioOutput" as const,
              outputLabel: "Audio output price",
            },
            {
              key: "text-output",
              matcher: /^audio input \+ text output token pricing/i,
              outputField: "output" as const,
              outputLabel: "Text output price",
            },
          ].flatMap((definition) => {
            const block = blocks.find((candidate) =>
              definition.matcher.test(candidate.label || ""),
            );
            if (!block) return [];
            const comparedBlock = displayedCompareSpec?.blocks?.find((candidate) =>
              definition.matcher.test(candidate.label || ""),
            );
            return [{ ...definition, block, comparedBlock }];
          });
          const audioImageFields = [
            { field: "audioInput" as const, label: "Audio input price", kind: "input" as const },
            { field: "image" as const, label: "Image input price", kind: "input" as const },
            { field: "output" as const, label: "Text output price", kind: "output" as const },
            { field: "audioOutput" as const, label: "Audio output price", kind: "output" as const },
          ].filter(({ field }) => hasNonZeroPrice(audioImageBlock?.[field]));
          return (
            <>
              {batchMultimodalBlocks.length > 0 && (
                <div className="overflow-x-auto rounded-md border bg-muted/25">
                  <table className="min-w-[920px] w-full text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground"><tr>
                      <th className="border-r p-2 font-medium">{t("Token range")}</th>
                      <th className="border-r p-2 font-medium">{t("Text input")}</th>
                      <th className="border-r p-2 font-medium">{t("Audio input")}</th>
                      <th className="border-r p-2 font-medium">{t("Text cached input")}</th>
                      <th className="border-r p-2 font-medium">{t("Audio cached input")}</th>
                      <th className="p-2 font-medium">{t("Output price")}</th>
                    </tr></thead>
                    <tbody>{batchMultimodalBlocks.map((block, index) => {
                      const compared = displayedCompareSpec?.blocks?.find(
                        (candidate) => candidate.label === block.label,
                      );
                      const unit = block.unit || "1M tokens";
                      return <tr className="border-t align-top" key={block.label || index}>
                        <td className="border-r p-2.5 font-medium">
                          {(block.label || t("Pricing tier")).replace(/^batch multimodal\s*/i, "")}
                        </td>
                        <td className="border-r p-2.5">{renderPrice(priceValue(block, "input"), unit, priceValue(compared, "input"))}</td>
                        <td className="border-r p-2.5">{renderPrice(priceValue(block, "audioInput"), unit, priceValue(compared, "audioInput"))}</td>
                        <td className="border-r p-2.5">{renderPrice(priceValue(block, "cache"), unit, priceValue(compared, "cache"))}</td>
                        <td className="border-r p-2.5">{renderPrice(priceValue(block, "audioCache"), unit, priceValue(compared, "audioCache"))}</td>
                        <td className="p-2.5">{renderPrice(priceValue(block, "output"), unit, priceValue(compared, "output"))}</td>
                      </tr>;
                    })}</tbody>
                  </table>
                </div>
              )}
              {audioTokenOutputTables.map((table) => {
                const unit = table.block.unit || "1M tokens";
                return (
                  <div
                    className="overflow-x-auto rounded-md border bg-muted/25"
                    key={table.key}
                  >
                    <table className="min-w-[420px] w-full table-fixed text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th className="border-b border-r p-2 text-center font-medium">
                            {t("Input unit price")}
                          </th>
                          <th className="border-b p-2 text-center font-medium">
                            {t("Output unit price")}
                          </th>
                        </tr>
                        <tr>
                          <th className="border-r p-2 font-medium">
                            {t("Audio input price")}
                          </th>
                          <th className="p-2 font-medium">
                            {t(table.outputLabel)}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t align-top">
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(table.block, "audioInput"),
                              unit,
                              priceValue(table.comparedBlock, "audioInput"),
                            )}
                          </td>
                          <td className="break-words p-2.5">
                            {renderPrice(
                              priceValue(table.block, table.outputField),
                              unit,
                              priceValue(table.comparedBlock, table.outputField),
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })}
              {sharedTextImageAudioPrices && (() => {
                const unit =
                  sharedTextImageAudioPrices.multimodal.unit ||
                  sharedTextImageAudioPrices.audio.unit ||
                  "";
                const inputBlock = sharedTextImageAudioPrices.multimodal;
                const comparedInputBlock = comparedSharedTextImageAudioPrices?.multimodal;
                const imagePrice = priceValue(inputBlock, "image");
                const videoPrice = priceValue(inputBlock, "videoInput");
                const inputPrice = priceValue(inputBlock, "input");
                const comparedImagePrice = priceValue(comparedInputBlock, "image");
                const comparedVideoPrice = priceValue(comparedInputBlock, "videoInput");
                const comparedInputPrice = priceValue(comparedInputBlock, "input");
                const mediaPrices = [imagePrice, videoPrice].filter(
                  (value): value is number => value != null,
                );
                const comparedMediaPrices = [comparedImagePrice, comparedVideoPrice].filter(
                  (value): value is number => value != null,
                );
                const sameMediaPrice =
                  mediaPrices.length === 0 ||
                  mediaPrices.every((value) => value === mediaPrices[0]);
                const sharedInput = inputPrice ?? mediaPrices[0];
                const comparedSharedInput = comparedInputPrice ?? comparedMediaPrices[0];
                const hasVideoInput = videoPrice != null;
                const sharedInputLabel = hasVideoInput
                  ? "Text/image/video input"
                  : "Text/image input";
                return (
                  <div className="overflow-x-auto rounded-md border bg-muted/25">
                    <table className="min-w-[760px] table-fixed text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th colSpan={2} className="border-b border-r p-2 text-center font-medium">
                            {t("Input unit price")}
                          </th>
                          <th colSpan={2} className="border-b p-2 text-center font-medium">
                            {t("Output unit price")}
                          </th>
                        </tr>
                        <tr>
                          <th className="border-r p-2 font-medium">{t(sharedInputLabel)}</th>
                          <th className="border-r p-2 font-medium">{t("Audio input")}</th>
                          <th className="border-r p-2 font-medium">
                            {t("Text output")}
                            <span className="ml-1 font-normal">({t("Multimodal input")})</span>
                          </th>
                          <th className="p-2 font-medium">
                            {t("Text + audio output")}
                            <span className="ml-1 font-normal">({t("Audio only billed")})</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t align-top">
                          <td className="break-words border-r p-2.5">
                            {sameMediaPrice ? renderPrice(sharedInput, unit, comparedSharedInput) : (
                              <div className="space-y-1">
                                {renderPrice(inputPrice, unit, comparedInputPrice)}
                                {hasNonZeroPrice(imagePrice) && (
                                  <div>{t("Image input")}: {renderPrice(imagePrice, unit, comparedImagePrice)}</div>
                                )}
                                {hasNonZeroPrice(videoPrice) && (
                                  <div>{t("Video input")}: {renderPrice(videoPrice, unit, comparedVideoPrice)}</div>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(inputBlock, "audioInput"),
                              unit,
                              priceValue(comparedInputBlock, "audioInput"),
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(sharedTextImageAudioPrices.multimodal, "output"),
                              unit,
                              priceValue(comparedSharedTextImageAudioPrices?.multimodal, "output"),
                            )}
                          </td>
                          <td className="break-words p-2.5">
                            {renderPrice(
                              priceValue(sharedTextImageAudioPrices.audio, "audioOutput"),
                              unit,
                              priceValue(comparedSharedTextImageAudioPrices?.audio, "audioOutput"),
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              {textAudioBlock && (() => {
                const unit = textAudioBlock.unit || "";
                const fields = [
                  ["input" as const, "Text input price", "input"],
                  ["audioInput" as const, "Audio input price", "input"],
                  ["output" as const, "Text output price", "output"],
                  ["audioOutput" as const, "Audio output price", "output"],
                ] as const;
                return (
                  <div className="overflow-x-auto rounded-md border bg-muted/25">
                    <table className="min-w-[760px] w-full table-fixed text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th colSpan={2} className="border-b border-r p-2 text-center font-medium">
                            {t("Input unit price")}
                          </th>
                          <th colSpan={2} className="border-b p-2 text-center font-medium">
                            {t("Output unit price")}
                          </th>
                        </tr>
                        <tr>
                          {fields.map(([field, label], index) => (
                            <th
                              className={`p-2 font-medium ${index < fields.length - 1 ? "border-r" : ""}`}
                              key={field}
                            >
                              {t(label)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t align-top">
                          {fields.map(([field], index) => (
                            <td
                              className={`break-words p-2.5 ${index < fields.length - 1 ? "border-r" : ""}`}
                              key={field}
                            >
                              {renderPrice(
                                priceValue(textAudioBlock, field),
                                unit,
                                priceValue(comparedTextAudioBlock, field),
                              )}
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              {audioImageBlock && audioImageFields.length > 0 && (() => {
                const inputFields = audioImageFields.filter(({ kind }) => kind === "input");
                const outputFields = audioImageFields.filter(({ kind }) => kind === "output");
                const unit = audioImageBlock.unit || "";
                return (
                  <div className="overflow-x-auto rounded-md border bg-muted/25">
                    <table className="min-w-[680px] w-full table-fixed text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          {inputFields.length > 0 && (
                            <th colSpan={inputFields.length} className="border-b border-r p-2 text-center font-medium">
                              {t("Input unit price")}
                            </th>
                          )}
                          {outputFields.length > 0 && (
                            <th colSpan={outputFields.length} className="border-b p-2 text-center font-medium">
                              {t("Output unit price")}
                            </th>
                          )}
                        </tr>
                        <tr>
                          {audioImageFields.map(({ field, label }, index) => (
                            <th
                              className={`p-2 font-medium ${index < audioImageFields.length - 1 ? "border-r" : ""}`}
                              key={field}
                            >
                              {t(label)}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t align-top">
                          {audioImageFields.map(({ field }, index) => (
                            <td
                              className={`break-words p-2.5 ${index < audioImageFields.length - 1 ? "border-r" : ""}`}
                              key={field}
                            >
                              {renderPrice(
                                audioImageBlock[field] ?? undefined,
                                unit,
                                comparedAudioImageBlock?.[field] ?? undefined,
                              )}
                            </td>
                          ))}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              {omniPrices && (() => {
                const unit = omniPrices.pure.unit || omniPrices.multimodal.unit || omniPrices.audio.unit || "";
                const inputBlock = omniPrices.pure;
                const comparedInputBlock = comparedOmniPrices?.pure;
                const imagePrice = priceValue(inputBlock, "image");
                const videoPrice = priceValue(inputBlock, "videoInput");
                const comparedImagePrice = priceValue(comparedInputBlock, "image");
                const comparedVideoPrice = priceValue(comparedInputBlock, "videoInput");
                const sameMediaPrice = imagePrice === videoPrice;
                return (
                  <div className="overflow-x-auto rounded-md border bg-muted/25">
                    <table className="min-w-[900px] table-fixed text-left text-xs">
                      <thead className="bg-muted/60 text-muted-foreground">
                        <tr>
                          <th colSpan={3} className="border-b border-r p-2 text-center font-medium">
                            {t("Input unit price")}
                          </th>
                          <th colSpan={3} className="border-b p-2 text-center font-medium">
                            {t("Output unit price")}
                          </th>
                        </tr>
                        <tr>
                          <th className="border-r p-2 font-medium">{t("Text input")}</th>
                          <th className="border-r p-2 font-medium">{t("Audio input")}</th>
                          <th className="border-r p-2 font-medium">{t("Image / video input")}</th>
                          <th className="border-r p-2 font-medium">{t("Pure text output")}</th>
                          <th className="border-r p-2 font-medium">{t("Multimodal text output")}</th>
                          <th className="p-2 font-medium">
                            {t("Text + audio output")}
                            <span className="ml-1 font-normal">({t("Audio only billed")})</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr className="border-t align-top">
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(inputBlock, "input"),
                              unit,
                              priceValue(comparedInputBlock, "input"),
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(inputBlock, "audioInput"),
                              unit,
                              priceValue(comparedInputBlock, "audioInput"),
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {sameMediaPrice ? renderPrice(
                              imagePrice ?? videoPrice,
                              unit,
                              comparedImagePrice ?? comparedVideoPrice,
                            ) : (
                              <div className="space-y-1">
                                <div>
                                  <span className="mr-1 text-muted-foreground">{t("Image input")}:</span>
                                  {renderPrice(imagePrice, unit, comparedImagePrice)}
                                </div>
                                <div>
                                  <span className="mr-1 text-muted-foreground">{t("Video input")}:</span>
                                  {renderPrice(videoPrice, unit, comparedVideoPrice)}
                                </div>
                              </div>
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(omniPrices.pure, "output"),
                              unit,
                              priceValue(comparedOmniPrices?.pure, "output"),
                            )}
                          </td>
                          <td className="break-words border-r p-2.5">
                            {renderPrice(
                              priceValue(omniPrices.multimodal, "output"),
                              unit,
                              priceValue(comparedOmniPrices?.multimodal, "output"),
                            )}
                          </td>
                          <td className="break-words p-2.5">
                            {renderPrice(
                              priceValue(omniPrices.audio, "audioOutput"),
                              unit,
                              priceValue(comparedOmniPrices?.audio, "audioOutput"),
                            )}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                );
              })()}
              {(geminiEasyUnifiedBlock || geminiEasyAudioBlock) && (() => {
                const unit = (geminiEasyUnifiedBlock || geminiEasyAudioBlock)?.unit || "";
                const comparedUnified = displayedCompareSpec?.blocks?.find((block) => /gemini flash lite easy unified input\/output/i.test(block.label || ""));
                const comparedAudio = displayedCompareSpec?.blocks?.find((block) => /gemini flash lite easy audio split/i.test(block.label || ""));
                const cell = (block: PriceBlock | undefined, field: PublicPriceRowField, compared?: PriceBlock) =>
                  renderPrice(block ? priceValue(block, field) : undefined, unit, compared ? priceValue(compared, field) : undefined);
                return <div className="overflow-x-auto rounded-md border bg-muted/25">
                  <table className="min-w-[760px] table-fixed text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground"><tr>
                      <th className="border-r p-2 font-medium">{t(geminiEasyAudioBlock ? "Text/image/video input" : "Text/image/video/audio input")}</th>
                      {geminiEasyAudioBlock && <><th className="border-r p-2 font-medium">{t("Audio input")}</th><th className="border-r p-2 font-medium">{t("Cache read price")}</th><th className="border-r p-2 font-medium">{t("Audio cached input")}</th></>}
                      {!geminiEasyAudioBlock && <th className="border-r p-2 font-medium">{t("Cache read price")}</th>}
                      <th className="p-2 font-medium">{t("Output price")}</th>
                    </tr></thead>
                    <tbody><tr className="border-t align-top">
                      <td className="border-r p-2.5">{cell(geminiEasyAudioBlock || geminiEasyUnifiedBlock, "input", comparedAudio || comparedUnified)}</td>
                      {geminiEasyAudioBlock && <><td className="border-r p-2.5">{cell(geminiEasyAudioBlock, "audioInput", comparedAudio)}</td><td className="border-r p-2.5">{cell(geminiEasyAudioBlock, "cache", comparedAudio)}</td><td className="border-r p-2.5">{cell(geminiEasyAudioBlock, "audioCache", comparedAudio)}</td></>}
                      {!geminiEasyAudioBlock && <td className="border-r p-2.5">{cell(geminiEasyUnifiedBlock, "cache", comparedUnified)}</td>}
                      <td className="p-2.5">{cell(geminiEasyAudioBlock || geminiEasyUnifiedBlock, "output", comparedAudio || comparedUnified)}</td>
                    </tr></tbody>
                  </table>
                </div>;
              })()}
              {simpleModalityTable?.block && (() => {
                const { block, config } = simpleModalityTable;
                const compared = displayedCompareSpec?.blocks?.find((candidate) =>
                  (candidate.label || "").toLowerCase().startsWith(config.marker),
                );
                return <div className="overflow-x-auto rounded-md border bg-muted/25">
                  <table className="min-w-[680px] table-fixed text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground"><tr>
                      {config.columns.map((column) => (
                        <th key={column.field} className="border-r p-2 font-medium last:border-r-0">
                          {t(column.label)}
                        </th>
                      ))}
                    </tr></thead>
                    <tbody><tr className="border-t align-top">
                      {config.columns.map((column) => (
                        <td key={column.field} className="border-r p-2.5 last:border-r-0">
                          {renderPrice(
                            priceValue(block, column.field),
                            block.unit || "",
                            compared ? priceValue(compared, column.field) : undefined,
                          )}
                        </td>
                      ))}
                    </tr></tbody>
                  </table>
                </div>;
              })()}
              {pairedGroups.length > 0 && (
                <div className="overflow-x-auto rounded-md border bg-muted/25">
                  <table className={`w-full ${compact ? "min-w-0 text-xs" : "min-w-[720px] text-sm"} table-fixed text-left`}>
                    <colgroup>
                      <col className="w-[28%]" />
                      <col className="w-[24%]" />
                      <col className="w-[24%]" />
                      <col className="w-[24%]" />
                    </colgroup>
                    <thead className="bg-muted/60 text-xs text-muted-foreground">
                      <tr>
                        <th rowSpan={2} className="border-r p-2 text-left font-medium">
                          {t("Token range")}
                        </th>
                        <th rowSpan={2} className="border-r p-2 text-left font-medium">
                          {t("Input price")}
                        </th>
                        <th colSpan={2} className="p-2 text-center font-medium">
                          {t("Output price")}
                        </th>
                      </tr>
                      <tr className="border-t">
                        <th className="border-r p-2 text-left font-medium">
                          {t("Non-thinking mode")}
                        </th>
                        <th className="p-2 text-left font-medium">
                          {t("Thinking mode")}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {pairedGroups.map((group, groupIndex) => {
                        const primary = group.nonThinkingBlock || group.thinkingBlock || group.blocks[0];
                        const comparedGroup = compareGroupFor(group);
                        const unit = primary.unit === "request" ? t("Per request") : primary.unit || "";
                        const current = displayedSpec?.mode === "time" && group.blocks.some((block) => activeWindow(block, timezone));
                        const fallbackRange = primary.min != null || primary.max != null
                          ? `${primary.min ?? 0} - ${primary.max ?? "∞"}`
                          : t("Default tier");
                        return (
                          <tr className="border-t align-top" key={group.key || groupIndex}>
                            <td className="break-words border-r p-2.5 font-medium">
                              <div>{group.label || fallbackRange}</div>
                              {primary.start && (
                                <div className="mt-1 flex items-center gap-1 text-xs font-normal text-muted-foreground">
                                  <Clock3 className="size-3" />
                                  {primary.start}-{primary.end}
                                </div>
                              )}
                              {current && (
                                <span className="mt-1 inline-flex rounded bg-emerald-600 px-1.5 py-0.5 text-xs font-normal text-white">
                                  {t("Current")}
                                </span>
                              )}
                            </td>
                            <td className="break-words border-r p-2.5">
                              {renderPrice(
                                priceValue(group.thinkingBlock, "input") ?? priceValue(group.nonThinkingBlock, "input"),
                                unit,
                                priceValue(comparedGroup?.thinkingBlock, "input") ?? priceValue(comparedGroup?.nonThinkingBlock, "input"),
                              )}
                            </td>
                            <td className="break-words border-r p-2.5">
                              {renderPrice(
                                priceValue(group.nonThinkingBlock, "output"),
                                unit,
                                priceValue(comparedGroup?.nonThinkingBlock, "output"),
                              )}
                            </td>
                            <td className="break-words p-2.5">
                              {renderPrice(
                                priceValue(group.thinkingBlock, "output"),
                                unit,
                                priceValue(comparedGroup?.thinkingBlock, "output"),
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {regularGroups.map((group, groupIndex) => {
                const primary = group.blocks[0];
                const rows = publicPriceRows(primary, requestMode, cachePricingMode);
                if (!rows.length) return null;
                const comparedRows = publicPriceRows(
                  compareGroupFor(group)?.blocks[0] || {},
                  requestMode,
                  cachePricingMode,
                );
                const current = displayedSpec?.mode === "time" && group.blocks.some((block) => activeWindow(block, timezone));
                const unit = primary.unit === "request" ? t("Per request") : primary.unit || "";
                const groupLabel = groups.length === 1 && group.label.trim().toLowerCase() === "base"
                  ? ""
                  : group.label;
                return (
                  <div
                    key={group.key || groupIndex}
                    className={`overflow-hidden rounded-md border ${current ? "border-emerald-500/50 bg-emerald-500/10" : "bg-muted/25"}`}
                  >
                    {(groupLabel || primary.start || primary.end || primary.min != null || primary.max != null || current) && (
                      <div className="flex flex-wrap items-center gap-1.5 border-b bg-background/60 px-3 py-2 text-xs font-medium">
                        {groupLabel && <span>{groupLabel}</span>}
                        {primary.start && (
                          <span className="inline-flex items-center gap-1 text-muted-foreground">
                            <Clock3 className="size-3" />
                            {primary.start}-{primary.end}
                          </span>
                        )}
                        {(primary.min != null || primary.max != null) && (
                          <span className="text-muted-foreground">
                            {primary.min ?? 0} - {primary.max ?? "∞"}
                          </span>
                        )}
                        {current && <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-white">{t("Current")}</span>}
                      </div>
                    )}
                    <table className="w-full table-fixed text-left text-sm">
                      <tbody>
                        {rows.map((row) => (
                          <tr className="border-b last:border-b-0" key={row.field}>
                            <td className="break-words p-2.5 text-xs text-muted-foreground">{t(row.label)}</td>
                            <td className="break-words p-2.5">
                              <b>{money(
                                row.value,
                                currency,
                                priceFractionDigits(
                                  isAudioDurationPriceField(row.field),
                                ),
                              )}</b>
                              {showMarkup && comparisonDelta(
                                row.value,
                                comparedRows.find((candidate) => candidate.field === row.field)?.value,
                                priceFractionDigits(
                                  isAudioDurationPriceField(row.field),
                                ),
                              )}
                              {publicPriceRowUnit(row.field, unit) && <span className="ml-1 text-xs text-muted-foreground">/ {publicPriceRowUnit(row.field, unit)}</span>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </>
          );
        })()}
      </div>
    );
  }
  return (
    <div className="space-y-2">
      {showPricingSummary && <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-muted-foreground">
        {showTieredPricingMode && <span>{t("Pricing mode")}: {modeLabel}</span>}
        {showDiscount && (
          <span className="inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-amber-700 dark:text-amber-300">
            {t("Discount")} {discount}%
          </span>
        )}
        {showMarkupBadge && (
          <span className="inline-flex items-center rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
            {t("Markup")} {Math.abs(discount)}%
          </span>
        )}
      </div>}
      {blocks.map((b, i) => {
        const showRequestPrice = displayedSpec?.mode === "request";
        const showTokenPrices = !showRequestPrice && displayedSpec?.mode !== "table";
        const compared = displayedCompareSpec?.blocks?.[i];
        const current =
          displayedSpec?.mode === "time" && activeWindow(b, timezone);
        const unit = b.unit === "request" ? t("Per request") : b.unit;
        const blockLabel = blocks.length === 1 && (b.label || "").trim().toLowerCase() === "base"
          ? ""
          : b.label;
        const showBlockHeader = ((!pricesOnly || spec?.mode === "expression") && blockLabel)
          || b.start
          || b.end
          || b.min != null
          || b.max != null
          || current;
        return (
          <div
            key={i}
            className={`rounded-md border p-2.5 ${current ? "border-emerald-500/50 bg-emerald-500/10" : "bg-muted/25"}`}
          >
            {showBlockHeader && <div className="mb-2 flex flex-wrap items-center gap-1.5 text-xs font-medium">
              {(!pricesOnly || spec?.mode === "expression") && blockLabel && <span>{blockLabel}</span>}
              {b.start && (
                <span className="inline-flex items-center gap-1 text-muted-foreground">
                  <Clock3 className="size-3" />
                  {b.start}-{b.end}
                </span>
              )}
              {(b.min != null || b.max != null) && (
                <span className="text-muted-foreground">
                  {b.min ?? 0} - {b.max ?? "∞"}
                </span>
              )}
              {current && (
                <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-white">
                  {t("Current")}
                </span>
              )}
            </div>}
            {((showTokenPrices && (b.input != null || b.output != null || b.cache != null || b.createCache != null || b.createCache1h != null || b.createCache12h != null || b.image != null || b.imageCache != null || b.imageOutput != null || b.audioInput != null || b.audioCache != null || b.audioOutput != null || b.audioDuration != null || b.videoInput != null || b.videoOutput != null || b.multimodalOutput != null)) || (showRequestPrice && b.price != null)) && (
              <div className="space-y-1.5 text-sm">
                {showTokenPrices && hasNonZeroPrice(b.input) && (
                  <div>
                    {t("Input price")}: <b>{money(b.input, currency)}</b>
                    {comparisonDelta(b.input, compared?.input)}
                    {unit && <span className="ml-1 text-muted-foreground">/ {unit}</span>}
                  </div>
                )}
                {showTokenPrices && hasNonZeroPrice(b.output) && (
                  <div>
                    {t(b.multimodalOutput != null ? "Pure text output price" : "Output price")}: <b>{money(b.output, currency)}</b>
                    {comparisonDelta(b.output, compared?.output)}
                    {unit && <span className="ml-1 text-muted-foreground">/ {unit}</span>}
                  </div>
                )}
                {showRequestPrice && hasNonZeroPrice(b.price) && (
                  <div>
                    <b>{money(b.price, currency)}</b>
                    {comparisonDelta(b.price, compared?.price)}
                    <span className="ml-1 text-muted-foreground">/ {unit || t("Per request")}</span>
                  </div>
                )}
                {showTokenPrices && ([
                  ["cache", "Cache read price"],
                  ["createCache", "Cache write price"],
                  ["createCache1h", "Cache write (1h) price"],
                  ["createCache12h", "Cache write (12h) price"],
                  ["image", "Image input price"],
                  ["imageCache", "Image cache input price"],
                  ["imageOutput", "Image output price"],
                  ["audioInput", "Audio input price"],
                  ["audioCache", "Audio cache input price"],
                  ["audioOutput", "Audio output price"],
                  ["audioDuration", "Audio duration price"],
                  ["videoInput", "Video input price"],
                  ["videoOutput", "Video output price"],
                  ["multimodalOutput", "Multimodal text output price"],
                ] as const).map(([field, label]) => {
                  const fieldUnit = publicPriceRowUnit(field, unit);
                  return hasNonZeroPrice(b[field]) ? <div key={field}>{t(publicPriceFieldLabel(field, cachePricingMode, label))}: <b>{money(b[field], currency, priceFractionDigits(isAudioDurationPriceField(field)))}</b>{comparisonDelta(b[field], compared?.[field], priceFractionDigits(isAudioDurationPriceField(field)))}{fieldUnit && <span className="ml-1 text-muted-foreground">/ {fieldUnit}</span>}</div> : null;
                })}
              </div>
            )}
            {!pricesOnly && displayedSpec?.mode === "table" && b.table?.headers?.length && (
              <div className={compact ? "min-w-0" : "overflow-x-auto"}>
                <table className={`w-full text-xs ${compact ? "table-fixed" : ""}`}>
                  <thead>
                    <tr>
                      {b.table.headers.map((h, j) => (
                        <th className="break-words border-b p-1 text-left" key={j}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {(b.table.rows || []).map((r, j) => (
                      <tr key={j}>
                        {r.map((v, k) => (
                          <td className="break-words border-b/50 p-1" key={k}>
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {(!pricesOnly || spec?.mode === "expression") && b.note && (
              <div className="mt-1 text-xs text-muted-foreground">{b.note}</div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function numericDifference(v?: PriceSpec, o?: PriceSpec) {
  const a = v?.blocks?.[0],
    b = o?.blocks?.[0];
  const av = a?.price ?? a?.input,
    bv = b?.price ?? b?.input;
  return typeof av === "number" && typeof bv === "number" ? bv - av : null;
}
