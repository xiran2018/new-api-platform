import { useEffect, useMemo, useState } from "react";
import { CopyPlus, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon } from "@/components/ui/input-group";
import { PricingAmountInput } from "@/features/model-pricing/pricing-amount-input";
import type { BillingUsageSchema } from "@/features/pricing/types";
import type {
  UsagePriceCharge,
  UsagePriceRule,
  UsageRuleCondition,
  UsageRuleSet,
} from "../../model-prices/types";
import { usageRuleSetExpression } from "../../model-prices/usage-rule-expression";
import {
  formatPriceDecimal,
  priceFractionDigits,
} from "../../model-prices/price-precision";

export { usageRuleSetExpression } from "../../model-prices/usage-rule-expression";

export type TemplateKey = "image" | "imageResolutionQuality" | "outputImageCount" | "seedreamPixelScene" | "musicPerSong" | "boolean" | "volume" | "video" | "videoAudio" | "seedanceVideoTokens" | "threeDOutputTokens" | "videoMode" | "imageVideo" | "mediaInputVideo" | "audioSeconds" | "liveSessionSeconds" | "ttsCharacters" | "voiceCount" | "taskMatrix" | "threeDArtifact" | "blank";
export const BILLING_TEMPLATE_KEYS: TemplateKey[] = ["image", "imageResolutionQuality", "outputImageCount", "seedreamPixelScene", "musicPerSong", "boolean", "volume", "video", "videoAudio", "seedanceVideoTokens", "threeDOutputTokens", "videoMode", "imageVideo", "mediaInputVideo", "audioSeconds", "liveSessionSeconds", "ttsCharacters", "voiceCount", "taskMatrix", "threeDArtifact", "blank"];

const requestFields = [
  "resolution",
  "resolution_tier",
  "video_input",
  "generate_audio",
  "layer_decomposition",
  "quality",
  "mode",
  "prompt_extend",
  "audio",
  "input_images",
  "input_video_seconds",
  "output_images",
  "image_count",
  "seconds",
  "live_session_seconds",
  "characters",
  "tts_input_characters",
  "tts_output_characters",
  "count",
  "task_type",
  "output_spec",
  "images_up_to_1_5k",
  "images_above_1_5k",
  "tokens",
];

// Keep all historical advanced-media templates available even when a task
// provider advertises only a subset of usage fields.
const knownUsageMeters = [
  "input_images",
  "input_video_seconds",
  "output_images",
  "image_count",
  "seconds",
  "live_session_seconds",
  "characters",
  "tts_input_characters",
  "tts_output_characters",
  "count",
  "images_up_to_1_5k",
  "images_above_1_5k",
  "tokens",
  "request",
];

const fieldLabels: Record<string, string> = {
  resolution: "Output resolution",
  resolution_tier: "Output resolution tier",
  video_input: "Reference video input",
  generate_audio: "Generate audio",
  layer_decomposition: "Layer decomposition",
  quality: "Quality",
  mode: "Mode",
  prompt_extend: "Prompt rewriting",
  audio: "Audio enabled",
  input_images: "Input image count",
  input_video_seconds: "Input video duration",
  output_images: "Output image count",
  image_count: "Generated output image count",
  seconds: "Output video duration",
  live_session_seconds: "GPT-Live session connection duration",
  characters: "Character count",
  tts_input_characters: "TTS input price",
  tts_output_characters: "TTS output price",
  count: "Quantity",
  task_type: "Task type",
  output_spec: "Output specification",
  images_up_to_1_5k: "Output images (≤ 2.61M pixels)",
  images_above_1_5k: "Output images (> 2.61M pixels)",
  tokens: "Billing tokens",
};

export function usageFieldLabel(field: string, templateKey: TemplateKey) {
  if (field === "seconds" && templateKey === "audioSeconds") {
    return "Audio duration";
  }
  return fieldLabels[field] || field;
}

function normalizedRuleText(value: string) {
  return value.trim().replace(/\s+/g, " ");
}

function conditionSignature(conditions: UsageRuleCondition[]) {
  return conditions
    .map((condition) => JSON.stringify([
      normalizedRuleText(condition.field),
      condition.operator,
      typeof condition.value,
      typeof condition.value === "string"
        ? normalizedRuleText(condition.value)
        : condition.value,
    ]))
    .sort()
    .join("|");
}

function uniqueComparisonCharge(
  rules: UsagePriceRule[],
  charge: UsagePriceCharge,
) {
  const candidates = rules.flatMap((rule) => rule.charges).filter(
    (candidate) =>
      normalizedRuleText(candidate.meter) === normalizedRuleText(charge.meter) &&
      normalizedRuleText(candidate.unit) === normalizedRuleText(charge.unit),
  );
  const prices = [...new Set(candidates.map((candidate) => candidate.price))];
  return prices.length === 1 ? candidates[0] : undefined;
}

/**
 * Match an actual-price charge to its vendor-price counterpart by rule meaning,
 * never by array position. This keeps comparisons valid after tiers are
 * reordered, inserted, deleted or renamed. Ambiguous matches deliberately
 * return undefined instead of showing the wrong vendor price.
 */
export function findComparisonUsageCharge(
  comparisonValue: UsageRuleSet | undefined,
  execution: UsageRuleSet["execution"],
  rule: UsagePriceRule,
  charge: UsagePriceCharge,
) {
  if (!comparisonValue || comparisonValue.execution !== execution) return undefined;
  const signature = conditionSignature(rule.conditions);
  const label = normalizedRuleText(rule.label);
  const sameConditions = comparisonValue.rules.filter(
    (candidate) => conditionSignature(candidate.conditions) === signature,
  );
  const sameConditionsAndLabel = sameConditions.filter(
    (candidate) => normalizedRuleText(candidate.label) === label,
  );
  return uniqueComparisonCharge(sameConditionsAndLabel, charge)
    || uniqueComparisonCharge(sameConditions, charge)
    || uniqueComparisonCharge(
      comparisonValue.rules.filter(
        (candidate) => normalizedRuleText(candidate.label) === label,
      ),
      charge,
    )
    || uniqueComparisonCharge(comparisonValue.rules, charge);
}

const id = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

const charge = (meter = "request", unit = "次", price = 0): UsagePriceCharge => ({
  meter,
  unit,
  price,
});

function defaultUnit(meter: string, usageSchema?: BillingUsageSchema) {
  if (meter === "request") return "次";
  const unit = usageSchema?.[meter]?.unit;
  if (unit === "second" || meter === "seconds" || meter === "input_video_seconds" || meter === "live_session_seconds") return "秒";
  if (unit === "token" || meter === "tokens") return "百万 Token";
  if (unit === "credit") return "计费点";
  if (meter.includes("image")) return "张";
  if (["characters", "tts_input_characters", "tts_output_characters"].includes(meter)) return "字符";
  return "个";
}

function defaultConditionValue(field: string, usageSchema?: BillingUsageSchema) {
  const definition = usageSchema?.[field];
  if (definition?.enum?.length) return definition.enum[0];
  if (definition?.type === "boolean" || ["prompt_extend", "audio", "generate_audio", "layer_decomposition"].includes(field)) return true;
  if (["resolution", "resolution_tier"].includes(field)) return "1080P";
  if (field === "quality") return "standard";
  return "";
}

function unitDivisor(unit: string) {
  if (unit === "千字符") return 1_000;
  if (unit === "万字符") return 10_000;
  if (unit === "百万字符") return 1_000_000;
  if (unit === "百万 Token") return 1_000_000;
  if (unit === "分钟") return 60;
  if (unit === "小时") return 3_600;
  return 1;
}

function unitOptions(meter: string, usageSchema?: BillingUsageSchema) {
  if (meter === "request") return ["次"];
  if (meter === "seconds" || meter === "input_video_seconds" || meter === "live_session_seconds" || usageSchema?.[meter]?.unit === "second") return ["秒", "分钟", "小时"];
  if (["characters", "tts_input_characters", "tts_output_characters"].includes(meter)) return ["字符", "千字符", "万字符", "百万字符"];
  if (meter.includes("image")) return ["张"];
  if (usageSchema?.[meter]?.unit === "token" || meter === "tokens") return ["百万 Token"];
  if (usageSchema?.[meter]?.unit === "credit") return ["计费点"];
  return ["个", "张", "音色"];
}

const rule = (
  label: string,
  conditions: UsageRuleCondition[] = [],
  charges: UsagePriceCharge[] = [charge()],
): UsagePriceRule => ({ id: id(), label, conditions, charges });

export function syncExampleTierNames(rules: UsagePriceRule[], oldValue: UsageRuleCondition['value'], newValue: UsageRuleCondition['value']): UsagePriceRule[] {
  if (String(oldValue) === String(newValue) || String(newValue).trim() === "") return rules;
  const oldText = String(oldValue);
  const newText = String(newValue);
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return rules.map((item) => {
    if (typeof oldValue === "number" && typeof newValue === "number" &&
        item.label.startsWith(`${oldValue + 1} - `)) {
      return { ...item, label: `${newValue + 1}${item.label.slice(String(oldValue + 1).length)}` };
    }
    // Keep the displayed resolution when a numeric input is cleared mid-edit.
    // On the next keystroke, its label provides the previous complete value.
    const displayedResolution = item.label.match(/^\d+(?:\.\d+)?(?:DPI|K|P)(?=\s|$)/i)?.[0];
    const prior = displayedResolution && /^\d+(?:\.\d+)?(?:DPI|K|P)$/i.test(newText)
      ? displayedResolution : oldText;
    // A custom name does not start with a price-template threshold.
    if (!prior || !new RegExp(`^(?:[≤>\\s]*${escape(prior)}(?:\\b|\\s|$)|\\d+(?:\\.\\d+)?\\s*-\\s*${escape(prior)}(?:\\b|\\s|$))`, 'i').test(item.label)) return item;
    const oldBound = new RegExp(`(^|[^\\w.])${escape(prior)}(?![\\w.])`, 'gi');
    return { ...item, label: item.label.replace(oldBound, `$1${newText}`) };
  });
}

export function createUsageRuleTemplate(key: TemplateKey, execution: UsageRuleSet["execution"]): UsageRuleSet {
  const wrap = (rules: UsagePriceRule[], unmatchedPolicy: UsageRuleSet["unmatchedPolicy"] = "fallback"): UsageRuleSet => ({ version: 1, execution, rules, ...(unmatchedPolicy === "reject" ? { unmatchedPolicy } : {}) });
  // Task plugins expose the completed output count as image_count; using the
  // same canonical meter across request and task rules keeps Alibaba and other
  // providers compatible while request expressions still use native image_count.
  const generatedImageMeter = "image_count";
  if (key === "image") {
    return wrap([
      rule("1K", [{ field: "resolution_tier", operator: "eq", value: "1K" }], [
        charge("input_images", "张"), charge("output_images", "张"),
      ]),
      rule("2K", [{ field: "resolution_tier", operator: "eq", value: "2K" }], [
        charge("input_images", "张"), charge("output_images", "张"),
      ]),
      rule("其他图片分辨率", [], [charge("input_images", "张"), charge("output_images", "张")]),
    ]);
  }
  if (key === "imageResolutionQuality") {
    const tiers = [
      ["1K", "low", 0.04], ["1.5K", "low", 0.05], ["2K", "low", 0.06],
      ["1K", "medium", 0.06], ["1.5K", "medium", 0.07], ["2K", "medium", 0.08],
    ] as const;
    return wrap(tiers.map(([resolution, quality, outputPrice]) => rule(
      `${resolution} · ${quality}`,
      [
        { field: "resolution_tier", operator: "eq", value: resolution },
        { field: "quality", operator: "eq", value: quality },
      ],
      [charge("input_images", "张", 0.01), charge("output_images", "张", outputPrice)],
    )), "reject");
  }
  if (key === "outputImageCount") {
    return wrap([
      rule("按输出图片张数", [], [charge(generatedImageMeter, "张")]),
    ]);
  }
  if (key === "seedreamPixelScene") {
    return wrap([
      rule("单图生成", [{ field: "layer_decomposition", operator: "eq", value: false }], [
        charge("input_images", "张"),
        charge("images_up_to_1_5k", "张"),
        charge("images_above_1_5k", "张"),
      ]),
      rule("图层拆分", [], [
        charge("input_images", "张"),
        charge("images_up_to_1_5k", "张"),
        charge("images_above_1_5k", "张"),
      ]),
    ]);
  }
  if (key === "musicPerSong") {
    return wrap([
      rule("音乐生成按歌曲/请求计费", [], [charge("request", "次", 0.08)]),
    ]);
  }
  if (key === "boolean") {
    return wrap([
      rule("开启", [{ field: "prompt_extend", operator: "eq", value: true }]),
      rule("关闭", []),
    ]);
  }
  if (key === "volume") {
    return wrap([
      rule("≤ 25 张", [{ field: generatedImageMeter, operator: "lte", value: 25 }], [charge(generatedImageMeter, "张", 0.3)]),
      rule("26 - 125 张", [{ field: generatedImageMeter, operator: "lte", value: 125 }], [charge(generatedImageMeter, "张", 0.275)]),
      rule("126 - 250 张", [{ field: generatedImageMeter, operator: "lte", value: 250 }], [charge(generatedImageMeter, "张", 0.25)]),
      rule("251 - 1250 张", [{ field: generatedImageMeter, operator: "lte", value: 1250 }], [charge(generatedImageMeter, "张", 0.225)]),
      rule("> 1250 张", [], [charge(generatedImageMeter, "张", 0.2)]),
    ]);
  }
  if (key === "video") {
    return wrap([
      rule("720P", [{ field: "resolution", operator: "eq", value: "720P" }], [charge("seconds", "秒")]),
      rule("其他视频分辨率", [], [charge("seconds", "秒")]),
    ]);
  }
  if (key === "videoAudio") {
    return wrap([
      rule("720P with audio", [{ field: "resolution", operator: "eq", value: "720P" }, { field: "audio", operator: "eq", value: true }], [charge("seconds", "秒")]),
      rule("1080P with audio", [{ field: "resolution", operator: "eq", value: "1080P" }, { field: "audio", operator: "eq", value: true }], [charge("seconds", "秒")]),
      rule("720P without audio", [{ field: "resolution", operator: "eq", value: "720P" }], [charge("seconds", "秒")]),
      rule("其他无声视频分辨率", [], [charge("seconds", "秒")]),
    ]);
  }
  if (key === "seedanceVideoTokens") {
    const resolutions = ["480p", "720p", "1080p", "4k"];
    return wrap([
      ...resolutions.flatMap((resolution) => [
        rule(`${resolution} · 无参考视频`, [
          { field: "resolution", operator: "eq", value: resolution },
          { field: "video_input", operator: "eq", value: "none" },
        ], [charge("tokens", "百万 Token")]),
        rule(`${resolution} · 有参考视频`, [
          { field: "resolution", operator: "eq", value: resolution },
          { field: "video_input", operator: "eq", value: "video" },
        ], [charge("tokens", "百万 Token")]),
      ]),
    ], "reject");
  }
  if (key === "threeDOutputTokens") {
    return wrap([
      rule("3D 模型输出", [], [charge("tokens", "百万 Token")]),
    ]);
  }
  if (key === "videoMode") return wrap([rule("Standard mode", [{ field: "mode", operator: "eq", value: "wan-std" }], [charge("seconds", "秒")]), rule("Professional mode", [], [charge("seconds", "秒")])]);
  if (key === "imageVideo") return wrap([rule("Input image", [{ field: "mode", operator: "eq", value: "image-input" }], [charge("input_images", "张")]), rule("480P output video", [{ field: "resolution", operator: "eq", value: "480P" }], [charge("seconds", "秒")]), rule("其他视频分辨率", [], [charge("seconds", "秒")])]);
  if (key === "mediaInputVideo") return wrap([
    rule("480p", [{ field: "resolution", operator: "eq", value: "480p" }], [charge("input_images", "张", 0.01), charge("input_video_seconds", "秒", 0.01), charge("seconds", "秒", 0.08)]),
    rule("720p", [{ field: "resolution", operator: "eq", value: "720p" }], [charge("input_images", "张", 0.01), charge("input_video_seconds", "秒", 0.01), charge("seconds", "秒", 0.14)]),
    rule("1080p", [{ field: "resolution", operator: "eq", value: "1080p" }], [charge("input_images", "张", 0.01), charge("input_video_seconds", "秒", 0.01), charge("seconds", "秒", 0.25)]),
  ], "reject");
  if (key === "audioSeconds") return wrap([rule("Audio duration", [], [charge("seconds", "秒")])]);
  if (key === "liveSessionSeconds") return wrap([rule("GPT-Live session connection duration", [], [charge("live_session_seconds", "分钟", 0.05)])]);
  if (key === "ttsCharacters") {
    return wrap([
      rule("按万字符计费", [], [
        charge("tts_input_characters", "万字符", 0.8),
        charge("tts_output_characters", "万字符", 0),
      ]),
    ]);
  }
  if (key === "voiceCount") return wrap([rule("Voice enrollment", [], [charge("count", "音色")])]);
  if (key === "taskMatrix") {
    return wrap([
      rule("Text-to-3D / standard / no texture", [{ field: "task_type", operator: "eq", value: "text-to-3d" }, { field: "output_spec", operator: "eq", value: "standard-no-texture" }]),
      rule("Text-to-3D / standard / standard texture", [{ field: "task_type", operator: "eq", value: "text-to-3d" }, { field: "output_spec", operator: "eq", value: "standard-standard-texture" }]),
      rule("Text-to-3D / HD / HD texture", [{ field: "task_type", operator: "eq", value: "text-to-3d" }, { field: "output_spec", operator: "eq", value: "hd-hd-texture" }]),
      rule("Other task specification", []),
    ]);
  }
  if (key === "threeDArtifact") {
    return wrap([
      rule("标准白模", [{ field: "output_spec", operator: "eq", value: "standard-no-texture" }], [charge("request", "次")]),
      rule("标准纹理模型", [{ field: "output_spec", operator: "eq", value: "standard-standard-texture" }], [charge("request", "次")]),
      rule("高清白模", [{ field: "output_spec", operator: "eq", value: "hd-no-texture" }], [charge("request", "次")]),
      rule("高清纹理模型", [], [charge("request", "次")]),
    ]);
  }
  return wrap([rule("默认")]);
}

function detectTemplateKey(value: UsageRuleSet | undefined, fallback: TemplateKey): TemplateKey {
  const rules = value?.rules || [];
  if (!rules.length) return fallback;
  const fields = new Set(rules.flatMap((item) => item.conditions.map((condition) => condition.field)));
  const meters = new Set(rules.flatMap((item) => item.charges.map((part) => part.meter)));
  if (fields.has("quality") && meters.has("input_images") && meters.has("output_images")) return "imageResolutionQuality";
  if (fields.has("resolution") && meters.has("input_video_seconds") && meters.has("seconds")) return "mediaInputVideo";
  if (rules.length === 1 && rules[0].label === "音乐生成按歌曲/请求计费" && meters.has("request")) return "musicPerSong";
  if (meters.has("image_count") && !fields.has("image_count")) return "outputImageCount";
  if (meters.has("tts_input_characters") || meters.has("tts_output_characters")) return "ttsCharacters";
  if (meters.has("live_session_seconds")) return "liveSessionSeconds";
  if (meters.has("tokens") && fields.has("resolution") && fields.has("video_input")) return "seedanceVideoTokens";
  if (rules.length === 1 && meters.has("tokens") && !fields.size) return "threeDOutputTokens";
  if (meters.has("images_up_to_1_5k") || meters.has("images_above_1_5k")) return "seedreamPixelScene";
  if (fields.has("output_spec") && rules.some((item) => /白模|纹理模型/.test(item.label))) return "threeDArtifact";
  if (fields.has("task_type") || fields.has("output_spec")) return "taskMatrix";
  if (meters.has("count") && !fields.has("output_images")) return "voiceCount";
  if (meters.has("seconds") && !fields.has("resolution") && !fields.has("mode")) return "audioSeconds";
  if (fields.has("resolution") && fields.has("audio")) return "videoAudio";
  if (fields.has("mode") && meters.has("input_images")) return "imageVideo";
  if (fields.has("mode") && meters.has("seconds")) return "videoMode";
  if (fields.has("resolution_tier") || (fields.has("resolution") && !meters.has("seconds"))) return "image";
  if (fields.has("resolution") && meters.has("seconds")) return "video";
  if (fields.has("output_images") || fields.has("image_count") || fields.has("count")) return "volume";
  if (fields.has("prompt_extend") || fields.has("audio")) return "boolean";
  return "blank";
}

export function validateUsageRuleSet(ruleSet?: UsageRuleSet) {
  const rules = ruleSet?.rules || [];
  const rejectsUnmatched = ruleSet?.unmatchedPolicy === "reject";
  const hasInvalidFallback = rejectsUnmatched
    ? rules.some((item) => item.conditions.length === 0)
    : !rules.length || rules.at(-1)!.conditions.length || rules.slice(0, -1).some((item) => !item.conditions.length);
  if (!rules.length || hasInvalidFallback) {
    return rejectsUnmatched
      ? "Configure at least one conditional pricing tier; unmatched combinations are rejected"
      : "The last pricing tier must be the condition-free fallback";
  }
  if (rules.some((item) => !item.label.trim() || !item.charges.length || item.conditions.some((condition) => !condition.field.trim()) || item.charges.some((entry) => !entry.meter.trim() || !Number.isFinite(entry.price) || entry.price < 0))) {
    return "Complete every tier, condition, meter and non-negative price";
  }
  return "";
}

/**
 * Remove a pricing tier. Legacy rule sets keep their final condition-free
 * fallback. Explicit no-fallback matrices (currently Seedance) may delete any
 * tier without silently converting another tier into a catch-all price.
 */
export function removeUsagePricingTier(
  rules: UsagePriceRule[],
  index: number,
  unmatchedPolicy: UsageRuleSet["unmatchedPolicy"] = "fallback",
): UsagePriceRule[] {
  if (rules.length <= 1 || index < 0 || index >= rules.length) return rules;

  const nextRules = rules.filter((_, ruleIndex) => ruleIndex !== index);
  if (unmatchedPolicy === "reject" || index !== rules.length - 1) return nextRules;

  const fallbackIndex = nextRules.length - 1;
  nextRules[fallbackIndex] = {
    ...nextRules[fallbackIndex],
    conditions: [],
  };
  return nextRules;
}

/**
 * Task expressions may only reference usage keys declared by the selected
 * task plugin. Keep this check in the extension layer so a template can be
 * shown for every model without allowing an undeclared key to reach the
 * backend (for example resolution_tier on Alibaba qwen-image tasks).
 */
export function unsupportedTaskUsageKeys(
  ruleSet: UsageRuleSet | undefined,
  usageSchema?: BillingUsageSchema,
) {
  if (!ruleSet || ruleSet.execution !== "task" || !usageSchema) return [];
  const keys = new Set([
    ...ruleSet.rules.flatMap((item) => item.conditions.map((condition) => condition.field)),
    // `request` is a fixed per-task charge, not a usage fact. The expression
    // serializer emits it as a literal price, so the task plugin does not need
    // to declare a `request` usage field.
    ...ruleSet.rules.flatMap((item) =>
      item.charges
        .filter((charge) => charge.meter !== "request")
        .map((charge) => charge.meter),
    ),
  ]);
  return [...keys].filter((key) => !usageSchema[key]).sort();
}

/**
 * Request expressions can use the core image_count variable directly. Task
 * expressions are selectable only when the selected plugin declares every
 * usage field required by the template, so per-image pricing cannot silently
 * degrade into per-request pricing.
 */
export function usageRuleTemplateSelectable(
  key: TemplateKey,
  execution: UsageRuleSet["execution"],
  usageSchema?: BillingUsageSchema,
) {
  return execution !== "task"
    || (key !== "liveSessionSeconds" && key !== "musicPerSong"
      && unsupportedTaskUsageKeys(createUsageRuleTemplate(key, execution), usageSchema).length === 0);
}

function parseInputValue(value: string): string | number | boolean {
  if (value === "true") return true;
  if (value === "false") return false;
  const number = Number(value);
  return value.trim() !== "" && Number.isFinite(number) ? number : value;
}

function ConditionValueEditor({
  condition,
  schema,
  onChange,
}: {
  condition: UsageRuleCondition;
  schema?: BillingUsageSchema;
  onChange: (value: string | number | boolean) => void;
}) {
  const { t } = useTranslation();
  const definition = schema?.[condition.field];
  if (definition?.enum?.length) {
    return (
      <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={String(condition.value)} onChange={(event) => onChange(event.target.value)}>
        {definition.enum.map((value) => <option value={value} key={value}>{value}</option>)}
      </select>
    );
  }
  if (definition?.type === "boolean" || ["prompt_extend", "audio"].includes(condition.field)) {
    return (
      <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={String(condition.value)} onChange={(event) => onChange(event.target.value === "true")}>
        <option value="true">{t("Enabled")}</option>
        <option value="false">{t("Disabled")}</option>
      </select>
    );
  }
  if (["resolution", "resolution_tier"].includes(condition.field)) {
    const matched = String(condition.value).trim().match(/^(\d+(?:\.\d+)?)\s*(DPI|K|P)$/i);
    const amount = matched?.[1] || "";
    const unit = (matched?.[2]?.toUpperCase() || "P") as "DPI" | "K" | "P";
    return (
      <div className="grid grid-cols-[minmax(80px,1fr)_76px] gap-2">
        <Input type="number" min={0} step="any" value={amount} placeholder="1080" onChange={(event) => onChange(event.target.value ? `${event.target.value}${unit}` : "")} />
        <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={unit} onChange={(event) => onChange(amount ? `${amount}${event.target.value}` : "")}>
          <option value="DPI">dpi</option><option value="K">K</option><option value="P">P</option>
        </select>
      </div>
    );
  }
  if (condition.field === "quality") {
    return (
      <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={String(condition.value)} onChange={(event) => onChange(event.target.value)}>
        <option value="standard">standard</option><option value="hd">hd</option>
      </select>
    );
  }
  return <Input value={String(condition.value)} placeholder={t("Condition value")} onChange={(event) => onChange(parseInputValue(event.target.value))} />;
}

const friendlyMatrixTemplates: TemplateKey[] = [
  "imageResolutionQuality",
  "mediaInputVideo",
  "seedanceVideoTokens",
  "threeDOutputTokens",
  "seedreamPixelScene",
  "threeDArtifact",
];

function FriendlyUsageRuleMatrix({
  templateKey,
  rules,
  comparisonValue,
  showVendorComparison,
  execution,
  priceMultiplier,
  pricingCurrency,
  exchangeRate,
  currencySymbol,
  commitRules,
  unmatchedPolicy,
}: {
  templateKey: TemplateKey;
  rules: UsagePriceRule[];
  comparisonValue?: UsageRuleSet;
  showVendorComparison: boolean;
  execution: UsageRuleSet["execution"];
  priceMultiplier: number;
  pricingCurrency: { label: string; symbol: string; exchangeRate: number };
  exchangeRate: number;
  currencySymbol: string;
  commitRules: (rules: UsagePriceRule[]) => void;
  unmatchedPolicy?: UsageRuleSet["unmatchedPolicy"];
}) {
  const { t } = useTranslation();
  const updateRule = (ruleIndex: number, next: UsagePriceRule) => {
    const copy = [...rules];
    copy[ruleIndex] = next;
    commitRules(copy);
  };
  const priceInput = (item: UsagePriceRule, ruleIndex: number, meter: string, displayUnit?: string) => {
    const chargeIndex = item.charges.findIndex((part) => part.meter === meter);
    if (chargeIndex < 0) return null;
    const part = item.charges[chargeIndex];
    const vendorPart = findComparisonUsageCharge(comparisonValue, execution, item, part);
    const fractionDigits = priceFractionDigits(false);
    const actualPrice = part.price * priceMultiplier;
    const difference = vendorPart == null ? undefined : actualPrice - vendorPart.price;
    return (
      <div className="min-w-[132px] space-y-1">
        {displayUnit ? (
          <InputGroup className="h-9">
            <PricingAmountInput
              grouped
              currency={pricingCurrency}
              fractionDigits={fractionDigits}
              value={part.price}
              onChange={(next) => {
                const charges = [...item.charges];
                charges[chargeIndex] = { ...part, price: Math.max(0, Number(next) || 0) };
                updateRule(ruleIndex, { ...item, charges });
              }}
            />
            <InputGroupAddon align="inline-end">/ {t(displayUnit)}</InputGroupAddon>
          </InputGroup>
        ) : (
          <PricingAmountInput
            className="h-9"
            currency={pricingCurrency}
            fractionDigits={fractionDigits}
            value={part.price}
            onChange={(next) => {
              const charges = [...item.charges];
              charges[chargeIndex] = { ...part, price: Math.max(0, Number(next) || 0) };
              updateRule(ruleIndex, { ...item, charges });
            }}
          />
        )}
        {showVendorComparison && (vendorPart ? (
          <div className="whitespace-nowrap text-[11px] text-muted-foreground">
            {t("Vendor price")}: {currencySymbol}{formatPriceDecimal(vendorPart.price * exchangeRate, fractionDigits)}
            {difference !== 0 && (
              <span className={difference! > 0 ? "ml-1 text-rose-500" : "ml-1 text-emerald-500"}>
                {difference! > 0 ? "+" : ""}{currencySymbol}{formatPriceDecimal(difference! * exchangeRate, fractionDigits)}
              </span>
            )}
          </div>
        ) : <div className="text-[11px] text-muted-foreground">{t("Vendor price is not set")}</div>)}
      </div>
    );
  };
  const ruleLabel = (item: UsagePriceRule, ruleIndex: number) => (
    <Input className="h-9 min-w-[130px] font-medium" value={item.label} aria-label={t("Tier name")} onChange={(event) => updateRule(ruleIndex, { ...item, label: event.target.value })} />
  );
  const removeButton = (ruleIndex: number) => (
    <Button type="button" variant="ghost" size="icon" title={t("Delete tier")} disabled={rules.length === 1} onClick={() => commitRules(removeUsagePricingTier(rules, ruleIndex, unmatchedPolicy))}>
      <Trash2 className="size-4" />
    </Button>
  );
  const conditionValue = (item: UsagePriceRule, ruleIndex: number, field: string, values?: Array<{ value: string; label: string }>) => {
    const conditionIndex = item.conditions.findIndex((condition) => condition.field === field);
    if (conditionIndex < 0) return <span className="text-xs text-muted-foreground">{t("Fallback tier")}</span>;
    const condition = item.conditions[conditionIndex];
    const onChange = (next: string) => {
      const conditions = [...item.conditions];
      conditions[conditionIndex] = { ...condition, value: next };
      updateRule(ruleIndex, { ...item, conditions });
    };
    return values ? (
      <select className="flex h-9 min-w-[130px] rounded-md border bg-background px-2 text-sm" value={String(condition.value)} onChange={(event) => onChange(event.target.value)}>
        {values.map((option) => <option value={option.value} key={option.value}>{t(option.label)}</option>)}
      </select>
    ) : <Input className="h-9 min-w-[130px]" value={String(condition.value)} onChange={(event) => onChange(event.target.value)} />;
  };

  const sharedPriceInput = (meter: string, displayUnit?: string) => {
    const firstPart = rules.flatMap((item) => item.charges).find((part) => part.meter === meter);
    if (!firstPart) return null;
    const vendorPart = comparisonValue ? uniqueComparisonCharge(comparisonValue.rules, firstPart) : undefined;
    const fractionDigits = priceFractionDigits(meter === "seconds" || meter === "input_video_seconds");
    const actualPrice = firstPart.price * priceMultiplier;
    const difference = vendorPart == null ? undefined : actualPrice - vendorPart.price;
    return (
      <div className="min-w-[148px] space-y-1">
        {displayUnit ? (
          <InputGroup className="h-9">
            <PricingAmountInput
              grouped
              currency={pricingCurrency}
              fractionDigits={fractionDigits}
              value={firstPart.price}
              onChange={(next) => {
                const price = Math.max(0, Number(next) || 0);
                commitRules(rules.map((item) => ({
                  ...item,
                  charges: item.charges.map((part) => part.meter === meter ? { ...part, price } : part),
                })));
              }}
            />
            <InputGroupAddon align="inline-end">/ {t(displayUnit)}</InputGroupAddon>
          </InputGroup>
        ) : (
          <PricingAmountInput
            className="h-9"
            currency={pricingCurrency}
            fractionDigits={fractionDigits}
            value={firstPart.price}
            onChange={(next) => {
              const price = Math.max(0, Number(next) || 0);
              commitRules(rules.map((item) => ({
                ...item,
                charges: item.charges.map((part) => part.meter === meter ? { ...part, price } : part),
              })));
            }}
          />
        )}
        {showVendorComparison && (vendorPart ? (
          <div className="whitespace-nowrap text-[11px] text-muted-foreground">
            {t("Vendor price")}: {currencySymbol}{formatPriceDecimal(vendorPart.price * exchangeRate, fractionDigits)}
            {difference !== 0 && (
              <span className={difference! > 0 ? "ml-1 text-rose-500" : "ml-1 text-emerald-500"}>
                {difference! > 0 ? "+" : ""}{currencySymbol}{formatPriceDecimal(difference! * exchangeRate, fractionDigits)}
              </span>
            )}
          </div>
        ) : <div className="text-[11px] text-muted-foreground">{t("Vendor price is not set")}</div>)}
      </div>
    );
  };

  if (templateKey === "imageResolutionQuality") {
    const sharedInput = rules.flatMap((item) => item.charges).find((part) => part.meter === "input_images")?.price || 0;
    return (
      <div className="space-y-3">
        <div className="rounded-lg border bg-background p-3">
          <div className="mb-1 text-xs font-medium text-muted-foreground">{t("Shared reference image price")}</div>
          {sharedPriceInput("input_images")}
        </div>
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="min-w-[760px] w-full text-left text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
              <th className="p-2.5">{t("Display name")}</th>
              <th className="p-2.5">{t("Output resolution")}</th>
              <th className="p-2.5">{t("Quality")}</th>
              <th className="p-2.5">{t("Output image price")}</th>
              <th className="w-12 p-2.5" />
            </tr></thead>
            <tbody>{rules.map((item, ruleIndex) => (
              <tr className="border-t align-top" key={item.id}>
                <td className="p-2.5">{ruleLabel(item, ruleIndex)}</td>
                <td className="p-2.5">{conditionValue(item, ruleIndex, "resolution_tier")}</td>
                <td className="p-2.5">{conditionValue(item, ruleIndex, "quality")}</td>
                <td className="p-2.5">{priceInput(item, ruleIndex, "output_images")}</td>
                <td className="p-2.5">{removeButton(ruleIndex)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <Button type="button" variant="outline" onClick={() => commitRules([...rules, rule(
          t("New resolution and quality tier"),
          [{ field: "resolution_tier", operator: "eq", value: "1K" }, { field: "quality", operator: "eq", value: "low" }],
          [charge("input_images", "张", sharedInput), charge("output_images", "张")],
        )])}><Plus className="mr-2 size-4" />{t("Add resolution and quality tier")}</Button>
      </div>
    );
  }

  if (templateKey === "mediaInputVideo") {
    const sharedImage = rules.flatMap((item) => item.charges).find((part) => part.meter === "input_images")?.price || 0;
    const sharedVideo = rules.flatMap((item) => item.charges).find((part) => part.meter === "input_video_seconds")?.price || 0;
    return (
      <div className="space-y-3">
        <div className="grid gap-3 rounded-lg border bg-background p-3 sm:grid-cols-2">
          <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t("Input image price")}</div>{sharedPriceInput("input_images", "image")}</div>
          <div><div className="mb-1 text-xs font-medium text-muted-foreground">{t("Input video price")}</div>{sharedPriceInput("input_video_seconds", "second")}</div>
        </div>
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="min-w-[620px] w-full text-left text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
              <th className="p-2.5">{t("Display name")}</th>
              <th className="p-2.5">{t("Output resolution")}</th>
              <th className="p-2.5">{t("Output video price")}</th>
              <th className="w-12 p-2.5" />
            </tr></thead>
            <tbody>{rules.map((item, ruleIndex) => (
              <tr className="border-t align-top" key={item.id}>
                <td className="p-2.5">{ruleLabel(item, ruleIndex)}</td>
                <td className="p-2.5">{conditionValue(item, ruleIndex, "resolution")}</td>
                <td className="p-2.5">{priceInput(item, ruleIndex, "seconds", "second")}</td>
                <td className="p-2.5">{removeButton(ruleIndex)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <Button type="button" variant="outline" onClick={() => commitRules([...rules, rule(
          t("New video resolution tier"),
          [{ field: "resolution", operator: "eq", value: "1080p" }],
          [charge("input_images", "张", sharedImage), charge("input_video_seconds", "秒", sharedVideo), charge("seconds", "秒")],
        )])}><Plus className="mr-2 size-4" />{t("Add resolution tier")}</Button>
      </div>
    );
  }

  if (templateKey === "seedreamPixelScene") {
    return (
      <div className="overflow-x-auto rounded-lg border bg-background">
        <table className="min-w-[760px] w-full text-left text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
            <th className="p-2.5">{t("Generation scene")}</th>
            <th className="p-2.5">{t("Input image price")}</th>
            <th className="p-2.5">{t("Output image price (≤ 2.61M pixels)")}</th>
            <th className="p-2.5">{t("Output image price (> 2.61M pixels)")}</th>
          </tr></thead>
          <tbody>{rules.map((item, ruleIndex) => (
            <tr className="border-t align-top" key={item.id}>
              <td className="p-2.5">{ruleLabel(item, ruleIndex)}</td>
              <td className="p-2.5">{priceInput(item, ruleIndex, "input_images")}</td>
              <td className="p-2.5">{priceInput(item, ruleIndex, "images_up_to_1_5k")}</td>
              <td className="p-2.5">{priceInput(item, ruleIndex, "images_above_1_5k")}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    );
  }

  if (templateKey === "seedanceVideoTokens") {
    return (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-lg border bg-background">
          <table className="min-w-[760px] w-full text-left text-sm">
            <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
              <th className="p-2.5">{t("Display name")}</th>
              <th className="p-2.5">{t("Output resolution")}</th>
              <th className="p-2.5">{t("Reference video input")}</th>
              <th className="p-2.5">{t("Price per 1M billing tokens")}</th>
              <th className="w-12 p-2.5" />
            </tr></thead>
            <tbody>{rules.map((item, ruleIndex) => (
              <tr className="border-t align-top" key={item.id}>
                <td className="p-2.5">{ruleLabel(item, ruleIndex)}</td>
                <td className="p-2.5">{conditionValue(item, ruleIndex, "resolution")}</td>
                <td className="p-2.5">{conditionValue(item, ruleIndex, "video_input", [{ value: "none", label: "No reference video" }, { value: "video", label: "With reference video" }])}</td>
                <td className="p-2.5">{priceInput(item, ruleIndex, "tokens")}</td>
                <td className="p-2.5">{removeButton(ruleIndex)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
        <Button type="button" variant="outline" onClick={() => {
          const next = rule(t("New resolution and input-video tier"), [{ field: "resolution", operator: "eq", value: "720p" }, { field: "video_input", operator: "eq", value: "none" }], [charge("tokens", "百万 Token")]);
          commitRules(unmatchedPolicy === "reject" ? [...rules, next] : [...rules.slice(0, -1), next, rules.at(-1)!]);
        }}><Plus className="mr-2 size-4" />{t("Add resolution tier")}</Button>
      </div>
    );
  }

  if (templateKey === "threeDOutputTokens") {
    const item = rules[0];
    return (
      <div className="overflow-x-auto rounded-lg border bg-background">
        <table className="min-w-[520px] w-full text-left text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
            <th className="p-2.5">{t("Billing item")}</th>
            <th className="p-2.5">{t("Price per 1M completion tokens")}</th>
          </tr></thead>
          <tbody><tr className="border-t align-top">
            <td className="p-2.5 font-medium">{t("3D model output")}</td>
            <td className="p-2.5">{item ? priceInput(item, 0, "tokens") : null}</td>
          </tr></tbody>
        </table>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border bg-background">
        <table className="min-w-[660px] w-full text-left text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground"><tr>
            <th className="p-2.5">{t("3D artifact")}</th>
            <th className="p-2.5">{t("Output specification")}</th>
            <th className="p-2.5">{t("Price per successful output")}</th>
            <th className="w-12 p-2.5" />
          </tr></thead>
          <tbody>{rules.map((item, ruleIndex) => (
            <tr className="border-t align-top" key={item.id}>
              <td className="p-2.5">{ruleLabel(item, ruleIndex)}</td>
              <td className="p-2.5">{conditionValue(item, ruleIndex, "output_spec")}</td>
              <td className="p-2.5">{priceInput(item, ruleIndex, "request")}</td>
              <td className="p-2.5">{removeButton(ruleIndex)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Button type="button" variant="outline" onClick={() => {
        const next = rule(t("New 3D artifact"), [{ field: "output_spec", operator: "eq", value: "custom" }], [charge("request", "次")]);
        commitRules([...rules.slice(0, -1), next, rules.at(-1)!]);
      }}><Plus className="mr-2 size-4" />{t("Add 3D artifact")}</Button>
    </div>
  );
}

function inferUnmatchedPolicy(value: UsageRuleSet | undefined, templateKey: TemplateKey): UsageRuleSet["unmatchedPolicy"] {
  if (value?.unmatchedPolicy) return value.unmatchedPolicy;
  if (["seedanceVideoTokens", "imageResolutionQuality", "mediaInputVideo"].includes(templateKey) && value?.rules?.length && value.rules.every((rule) => rule.conditions.length > 0)) {
    return "reject";
  }
  return "fallback";
}

export function UsageRuleBuilder({
  value,
  comparisonValue,
  showVendorComparison = false,
  priceMultiplier = 1,
  usageSchema,
  exchangeRate,
  currencySymbol,
  onApply,
}: {
  value?: UsageRuleSet;
  comparisonValue?: UsageRuleSet;
  showVendorComparison?: boolean;
  priceMultiplier?: number;
  usageSchema?: BillingUsageSchema;
  exchangeRate: number;
  currencySymbol: string;
  onApply: (ruleSet: UsageRuleSet, expression: string) => void;
}) {
  const { t } = useTranslation();
  const pricingCurrency = useMemo(() => ({
    label: currencySymbol,
    symbol: currencySymbol,
    exchangeRate,
  }), [currencySymbol, exchangeRate]);
  const execution: UsageRuleSet["execution"] = usageSchema && Object.keys(usageSchema).length ? "task" : "request";
  const defaultTemplate: TemplateKey = execution === "task" ? "blank" : "image";
  const [rules, setRules] = useState<UsagePriceRule[]>(() => value?.rules || createUsageRuleTemplate(defaultTemplate, execution).rules);
  const [templateKey, setTemplateKey] = useState<TemplateKey>(() => detectTemplateKey(value, defaultTemplate));
  const [unmatchedPolicy, setUnmatchedPolicy] = useState<UsageRuleSet["unmatchedPolicy"]>(() => inferUnmatchedPolicy(value, detectTemplateKey(value, defaultTemplate)));
  const templateHelp: Record<TemplateKey, string> = {
    image: "Prices generated images by output resolution; input image count refers only to uploaded reference images.",
    imageResolutionQuality: "Enter the shared reference-image price once, then add any output resolution and quality combinations. Unconfigured combinations are rejected instead of using the wrong price.",
    outputImageCount: "Prices every generated output image at one configurable unit price.",
    seedreamPixelScene: "Seedream-friendly matrix for input images, single-image generation or layer decomposition, and output images on either side of the 2.61M-pixel threshold.",
    musicPerSong: "Use for music APIs that return one song per request. The configured price is charged once per request; if a provider can return multiple songs, use a measured song-count field instead.",
    boolean: "Prices the request according to whether the selected request option is enabled.",
    volume: "Prices each generated output image according to the output quantity tier.",
    video: "Prices generated video by output resolution and output duration.",
    videoAudio: "Prices generated video by output resolution, output duration and whether audio is enabled.",
    seedanceVideoTokens: "Seedance-friendly matrix that selects a billing-token price by output resolution and whether the request contains reference video.",
    threeDOutputTokens: "Use for doubao-seed3d-2.0 and Hyper3d-Gen2. Enter only the output price per 1M completion tokens; each successful task is estimated at 30,000 tokens and settled using the actual returned usage.",
    mediaInputVideo: "Enter shared input-image and input-video prices once, then configure output video prices by resolution and duration. Unconfigured resolutions are rejected.",
    videoMode: "Prices generated video by output mode and duration.",
    imageVideo: "Prices uploaded images and generated video separately.",
    audioSeconds: "Use for generated audio or media tasks that provide seconds. For uploaded ASR or transcription audio, choose Uploaded audio transcription per second instead.",
    liveSessionSeconds: "Prices GPT-Live by the exact WebSocket connection duration. The final charge uses fractional seconds and is not rounded up to a whole minute.",
    ttsCharacters: "Prices text-to-speech input per ten thousand Unicode characters; generated audio output is free.",
    voiceCount: "Prices voice enrollment by the number of voices.",
    taskMatrix: "Prices combinations of task type and output specification.",
    threeDArtifact: "Administrator-friendly 3D artifact matrix for standard/HD geometry and texture output specifications.",
    blank: "Build a custom rule from request attributes and measured output usage.",
  };
  useEffect(() => {
    setRules(value?.rules?.length ? value.rules : createUsageRuleTemplate(defaultTemplate, execution).rules);
    const nextTemplate = detectTemplateKey(value, defaultTemplate);
    setTemplateKey(nextTemplate);
    setUnmatchedPolicy(inferUnmatchedPolicy(value, nextTemplate));
  }, [value, execution, defaultTemplate]);
  const fields = useMemo(
    () => execution === "task"
      ? [...new Set([...requestFields, ...Object.keys(usageSchema || {})])]
      : requestFields,
    [usageSchema],
  );
  const meters = useMemo(
    () => [...new Set([
      ...knownUsageMeters,
      ...fields.filter((field) => execution === "request"
        ? knownUsageMeters.includes(field)
        : usageSchema?.[field]?.type === "number"),
    ])],
    [execution, fields, usageSchema],
  );
  const templateSupported = (key: TemplateKey) => usageRuleTemplateSelectable(key, execution, usageSchema);
  const unsupportedKeys = unsupportedTaskUsageKeys(
    { version: 1, execution, rules },
    usageSchema,
  );
  const commitRules = (nextRules: UsagePriceRule[], nextPolicy = unmatchedPolicy) => {
    setRules(nextRules);
    setUnmatchedPolicy(nextPolicy);
    const next = {
      version: 1 as const,
      execution,
      ...(nextPolicy === "reject" ? { unmatchedPolicy: nextPolicy } : {}),
      rules: nextRules.map((item) => ({
        ...item,
        charges: item.charges.map((part) => ({
          ...part,
          priceBasis: execution === "task" && usageSchema?.[part.meter]?.unit === "token"
            ? "million" as const
            : "unit" as const,
          divisor: unitDivisor(part.unit),
        })),
      })),
    };
    onApply(next, usageRuleSetExpression(next));
  };
  const updateRule = (index: number, next: UsagePriceRule) => {
    const copy = [...rules]; copy[index] = next; commitRules(copy);
  };
  return (
    <div className="space-y-4 rounded-lg border bg-muted/20 p-4">
      <div>
        <div>
          <div className="font-semibold">{t("Advanced media pricing rules")}</div>
          <p className="mt-1 text-sm text-muted-foreground">{t(unmatchedPolicy === "reject" ? "Only explicitly configured resolution/reference-video combinations are priced. Unmatched combinations are rejected." : "Build dynamic prices from request attributes and measured usage. Rules are checked from top to bottom; the final tier is the fallback.")}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="font-medium">{t("Pricing template")}</span>
          <select className="flex h-9 min-w-52 rounded-md border bg-background px-3 text-sm" value={templateKey} onChange={(event) => {
            const nextTemplate = event.target.value as TemplateKey;
            const nextRuleSet = createUsageRuleTemplate(nextTemplate, execution);
            setTemplateKey(nextTemplate);
            commitRules(nextRuleSet.rules, nextRuleSet.unmatchedPolicy);
          }}>
            <option value="image" disabled={!templateSupported("image")}>{t("Output image resolution (1K/2K)")}</option>
            <option value="imageResolutionQuality" disabled={!templateSupported("imageResolutionQuality")}>{t("Image input plus resolution and quality output matrix")}</option>
            <option value="outputImageCount" disabled={!templateSupported("outputImageCount")}>{t("Generated output images per image")}</option>
            <option value="seedreamPixelScene" disabled={!templateSupported("seedreamPixelScene")}>{t("Seedream input/output image and pixel scene pricing")}</option>
            <option value="musicPerSong" disabled={!templateSupported("musicPerSong")}>{t("Music generation per song/request")}</option>
            <option value="boolean" disabled={!templateSupported("boolean")}>{t("Boolean request option")}</option>
            <option value="volume" disabled={!templateSupported("volume")}>{t("Generated image quantity tiers")}</option>
            <option value="video" disabled={!templateSupported("video")}>{t("Output video resolution and duration")}</option>
            <option value="mediaInputVideo" disabled={!templateSupported("mediaInputVideo")}>{t("Image/video input plus video resolution output")}</option>
            <option value="videoAudio" disabled={!templateSupported("videoAudio")}>{t("Video resolution, duration and audio switch")}</option>
            <option value="seedanceVideoTokens" disabled={!templateSupported("seedanceVideoTokens")}>{t("Seedance resolution and reference-video token pricing")}</option>
            <option value="threeDOutputTokens" disabled={!templateSupported("threeDOutputTokens")}>{t("3D generation output token pricing")}</option>
            <option value="videoMode" disabled={!templateSupported("videoMode")}>{t("Video output mode and duration")}</option>
            <option value="imageVideo" disabled={!templateSupported("imageVideo")}>{t("Input image and output video")}</option>
            <option value="audioSeconds" disabled={!templateSupported("audioSeconds")}>{t("Generated audio/media task duration pricing")}</option>
            <option value="liveSessionSeconds" disabled={!templateSupported("liveSessionSeconds")}>{t("GPT-Live session connection duration pricing")}</option>
            <option value="ttsCharacters" disabled={!templateSupported("ttsCharacters")}>{t("Text-to-speech per 10K characters")}</option>
            <option value="voiceCount" disabled={!templateSupported("voiceCount")}>{t("Voice enrollment count")}</option>
            <option value="taskMatrix" disabled={!templateSupported("taskMatrix")}>{t("Task type and output specification matrix")}</option>
            <option value="threeDArtifact" disabled={!templateSupported("threeDArtifact")}>{t("3D artifact specification pricing")}</option>
            <option value="blank">{t("Blank rule")}</option>
          </select>
        </label>
        <span className="text-xs text-muted-foreground">{execution === "task" ? t("Task usage settlement") : t("Synchronous request settlement")}</span>
      </div>
      {unsupportedKeys.length > 0 && (
        <p className="text-xs text-amber-600">
          {t("The current task plugin does not declare these usage fields: {{fields}}. Choose a compatible template or update the plugin usage schema before saving.", { fields: unsupportedKeys.join(", ") })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t(templateHelp[templateKey])}</p>
      {friendlyMatrixTemplates.includes(templateKey) ? (
        <FriendlyUsageRuleMatrix
          templateKey={templateKey}
          rules={rules}
          comparisonValue={comparisonValue}
          showVendorComparison={showVendorComparison}
          execution={execution}
          priceMultiplier={priceMultiplier}
          pricingCurrency={pricingCurrency}
          exchangeRate={exchangeRate}
          currencySymbol={currencySymbol}
          commitRules={commitRules}
          unmatchedPolicy={unmatchedPolicy}
        />
      ) : <>
      <div className="space-y-3">
        {rules.map((item, ruleIndex) => (
          <div className="space-y-3 rounded-md border bg-background p-3" key={item.id}>
            <div className="flex items-center gap-2">
              <Input className="max-w-xs font-medium" value={item.label} placeholder={t("Tier name")} onChange={(event) => updateRule(ruleIndex, { ...item, label: event.target.value })} />
              <span className="text-xs text-muted-foreground">{unmatchedPolicy !== "reject" && ruleIndex === rules.length - 1 ? t("Fallback tier") : t("Tier {{number}}", { number: ruleIndex + 1 })}</span>
              <Button className="ml-auto" type="button" variant="ghost" size="icon" title={t("Delete tier")} disabled={rules.length === 1} onClick={() => commitRules(removeUsagePricingTier(rules, ruleIndex, unmatchedPolicy))}><Trash2 className="size-4" /></Button>
            </div>
            {(ruleIndex < rules.length - 1 || unmatchedPolicy === "reject") && (
              <div className="space-y-2">
                <div className="text-xs font-medium text-muted-foreground">{t("Match all conditions")}</div>
                {item.conditions.map((condition, conditionIndex) => (
                  <div className="grid gap-2 sm:grid-cols-[minmax(120px,1fr)_110px_minmax(120px,1fr)_36px]" key={conditionIndex}>
                    <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={condition.field} onChange={(event) => { const field = event.target.value; const conditions = [...item.conditions]; conditions[conditionIndex] = { field, operator: "eq", value: defaultConditionValue(field, usageSchema) }; updateRule(ruleIndex, { ...item, conditions }); }}>{fields.map((field) => <option value={field} key={field}>{fieldLabels[field] ? `${t(usageFieldLabel(field, templateKey))} (${field})` : field}</option>)}</select>
                    <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={condition.operator} onChange={(event) => { const conditions = [...item.conditions]; conditions[conditionIndex] = { ...condition, operator: event.target.value as UsageRuleCondition["operator"] }; updateRule(ruleIndex, { ...item, conditions }); }}>
                      <option value="eq">=</option><option value="ne">!=</option>
                      {(usageSchema?.[condition.field]?.type === "number" || ["input_images", "output_images", "count", "characters", "tts_input_characters", "tts_output_characters", "seconds"].includes(condition.field)) && <><option value="lte">≤</option><option value="lt">&lt;</option><option value="gte">≥</option><option value="gt">&gt;</option></>}
                    </select>
                    <ConditionValueEditor condition={condition} schema={usageSchema} onChange={(value) => {
                      const conditions = [...item.conditions];
                      conditions[conditionIndex] = { ...condition, value };
                      const nextRules = [...rules];
                      nextRules[ruleIndex] = { ...item, conditions };
                      commitRules(syncExampleTierNames(nextRules, condition.value, value));
                    }} />
                    <Button type="button" variant="ghost" size="icon" title={t("Delete condition")} onClick={() => updateRule(ruleIndex, { ...item, conditions: item.conditions.filter((_, index) => index !== conditionIndex) })}><Trash2 className="size-4" /></Button>
                  </div>
                ))}
                <Button type="button" size="sm" variant="ghost" disabled={!fields.length} onClick={() => updateRule(ruleIndex, { ...item, conditions: [...item.conditions, { field: fields[0] || "", operator: "eq", value: defaultConditionValue(fields[0] || "", usageSchema) }] })}><Plus className="mr-1 size-4" />{t("Add condition")}</Button>
              </div>
            )}
            <div className="space-y-2">
              <div className="text-xs font-medium text-muted-foreground">{t("Charges in this tier")}</div>
              {item.charges.map((part, chargeIndex) => {
                const vendorPart = findComparisonUsageCharge(
                  comparisonValue,
                  execution,
                  item,
                  part,
                );
                const actualPrice = part.price * priceMultiplier;
                const difference = vendorPart == null ? undefined : actualPrice - vendorPart.price;
                const fractionDigits = priceFractionDigits(
                  (templateKey === "audioSeconds" && part.meter === "seconds") || part.meter === "live_session_seconds",
                );
                return (
                <div className="grid gap-2 sm:grid-cols-[minmax(130px,1fr)_minmax(100px,1fr)_minmax(120px,1fr)_36px]" key={chargeIndex}>
                  <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={part.meter} onChange={(event) => { const meter = event.target.value; const charges = [...item.charges]; charges[chargeIndex] = { ...part, meter, unit: defaultUnit(meter, usageSchema) }; updateRule(ruleIndex, { ...item, charges }); }}>{meters.map((meter) => <option value={meter} key={meter}>{meter === "request" ? t("Per request") : t(usageFieldLabel(meter, templateKey))}</option>)}</select>
                  <select className="flex h-9 rounded-md border bg-background px-2 text-sm" value={part.unit} onChange={(event) => { const charges = [...item.charges]; charges[chargeIndex] = { ...part, unit: event.target.value }; updateRule(ruleIndex, { ...item, charges }); }}>
                    {unitOptions(part.meter, usageSchema).map((unit) => <option value={unit} key={unit}>{unit}</option>)}
                  </select>
                  <div className="space-y-1">
                    <PricingAmountInput
                      className="h-9"
                      currency={pricingCurrency}
                      fractionDigits={fractionDigits}
                      value={part.price}
                      onChange={(next) => {
                        const charges = [...item.charges];
                        charges[chargeIndex] = {
                          ...part,
                          price: Math.max(0, Number(next) || 0),
                        };
                        updateRule(ruleIndex, { ...item, charges });
                      }}
                    />
                    {showVendorComparison && (vendorPart ? (
                      <div className="text-xs text-muted-foreground">
                        {t("Vendor price")}: {currencySymbol}{formatPriceDecimal(vendorPart.price * exchangeRate, fractionDigits)}
                        <span className={difference! > 0 ? "ml-2 text-rose-500" : difference! < 0 ? "ml-2 text-emerald-500" : "ml-2"}>
                          {t("Difference")}: {difference! > 0 ? "+" : ""}{currencySymbol}{formatPriceDecimal(difference! * exchangeRate, fractionDigits)}
                        </span>
                      </div>
                    ) : <div className="text-xs text-muted-foreground">{t("Vendor price is not set")}</div>)}
                  </div>
                  <Button type="button" variant="ghost" size="icon" title={t("Delete charge")} disabled={item.charges.length === 1} onClick={() => updateRule(ruleIndex, { ...item, charges: item.charges.filter((_, index) => index !== chargeIndex) })}><Trash2 className="size-4" /></Button>
                </div>
                );
              })}
              <Button type="button" size="sm" variant="ghost" onClick={() => updateRule(ruleIndex, { ...item, charges: [...item.charges, charge()] })}><Plus className="mr-1 size-4" />{t("Add charge")}</Button>
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={!fields.length} onClick={() => {
          const next = rule(t("New pricing tier"), [{ field: fields[0] || "", operator: "eq", value: defaultConditionValue(fields[0] || "", usageSchema) }]);
          commitRules(unmatchedPolicy === "reject" ? [...rules, next] : [...rules.slice(0, -1), next, rules.at(-1)!]);
        }}><CopyPlus className="mr-2 size-4" />{t("Add pricing tier")}</Button>
      </div>
      </>}
    </div>
  );
}
