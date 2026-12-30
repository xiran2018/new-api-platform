import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Pencil,
  RefreshCcw,
  Search,
  Trash2,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  getSitePricingCurrency,
  isValidPricingCurrency,
  USD_PRICING_CURRENCY,
} from "@/features/model-pricing/currency";
import { PricingAmountInput } from "@/features/model-pricing/pricing-amount-input";
import { PricingCurrencySelector } from "@/features/model-pricing/pricing-currency-selector";
import { getModelPricing, previewModelPricingConversion } from "@/features/model-pricing/api";
import { pricingFromDraft } from "@/features/model-pricing/pricing";
import { getVendors } from "@/features/models/api";
import { ModelsDialogs } from "@/features/models/components/models-dialogs";
import { ModelsPrimaryButtons } from "@/features/models/components/models-primary-buttons";
import { ModelsProvider, useModels } from "@/features/models/components/models-provider";
import { splitBillingExprAndRequestRules } from "@/features/pricing/lib/billing-expr";
import type { BillingUsageSchema } from "@/features/pricing/types";
import { TieredPricingEditor } from "@/features/system-settings/models/tiered-pricing-editor";
import { api } from "@/lib/api";
import { useSystemConfigStore } from "@/stores/system-config-store";
import { usePricingPreferencesStore } from "@/stores/pricing-preferences-store";
import { PriceRenderer } from "../../model-prices/price-renderer";
import { hasConfiguredPriceSpec } from "../../model-prices/price-setup";
import type { ModelPrice, PriceSpec } from "../../model-prices/types";
import { ModelPriceSyncDialog } from "./sync-dialog";
import {
  createBillingExpressionDraft,
  updateBillingExpressionDraft,
} from "./expression-draft";
import {
  RuntimePricingEditor,
  type RuntimePricingEditorHandle,
} from "./runtime-pricing-editor";
import { specEditorMode, type SpecEditorMode } from "./spec-editor-mode";
import { UsageRuleBuilder, validateUsageRuleSet } from "./usage-rule-builder";

const defaultColumnWidths = [240, 180, 140, 140, 120, 340, 460, 96];
const minimumColumnWidths = [160, 120, 110, 110, 90, 220, 260, 80];
// Column order changed when visibility and API status moved before the wide
// price columns. Use a new key so widths saved for the old order cannot make
// the two status columns unexpectedly huge or the price columns unreadable.
const columnWidthStorageKey = "platform-model-price-column-widths-v2";

function loadColumnWidths() {
  if (typeof window === "undefined") return defaultColumnWidths;
  try {
    const saved = JSON.parse(localStorage.getItem(columnWidthStorageKey) || "");
    if (
      Array.isArray(saved) &&
      saved.length === defaultColumnWidths.length &&
      saved.every((width) => typeof width === "number" && Number.isFinite(width))
    ) {
      return saved.map((width, index) => Math.max(minimumColumnWidths[index], width));
    }
  } catch {
    // Ignore an invalid saved layout and return the defaults.
  }
  return defaultColumnWidths;
}

function ModelManagementActions({ onChanged }: { onChanged: () => void }) {
  const { open } = useModels();
  const previousOpen = useRef(open);

  useEffect(() => {
    if (previousOpen.current !== null && open === null) onChanged();
    previousOpen.current = open;
  }, [open, onChanged]);

  return (
    <>
      <ModelsPrimaryButtons />
      <ModelsDialogs />
    </>
  );
}

function ModelManagementTools({ onChanged }: { onChanged: () => void }) {
  return (
    <ModelsProvider>
      <ModelManagementActions onChanged={onChanged} />
    </ModelsProvider>
  );
}

function SpecEditor({
  value,
  onChange,
  source,
  modelKey,
}: {
  value: PriceSpec;
  onChange: (v: PriceSpec) => void;
  source?: string;
  modelKey: string;
}) {
  const { t } = useTranslation();
  const [usageSchema, setUsageSchema] = useState<BillingUsageSchema | undefined>();
  const [convertingLegacy, setConvertingLegacy] = useState(false);
  useEffect(() => {
    if (!modelKey) {
      setUsageSchema(undefined);
      return;
    }
    void getModelPricing([modelKey])
      .then((data) => setUsageSchema(data.entries.find((entry) => entry.model_name === modelKey)?.usage_schema))
      .catch(() => setUsageSchema(undefined));
  }, [modelKey]);
  const currencyConfig = useSystemConfigStore(
    (state) => state.config.currency,
  );
  const currencyPreference = usePricingPreferencesStore(
    (state) => state.currency,
  );
  const siteCurrency = useMemo(
    () => getSitePricingCurrency(currencyConfig),
    [currencyConfig],
  );
  const pricingCurrency =
    currencyPreference === "site" && isValidPricingCurrency(siteCurrency)
      ? siteCurrency
      : USD_PRICING_CURRENCY;
  const cnyExchangeRate = currencyConfig.usdExchangeRate;
  const showCnyHint = pricingCurrency.label === "USD";
  const cnyHint = (usd: number | null | undefined) => {
    const amount = Number(usd);
    const rate = Number(cnyExchangeRate);
    if (!Number.isFinite(amount) || !Number.isFinite(rate) || rate <= 0) {
      return t("CNY conversion unavailable");
    }
    return `${t("Approximate CNY")}: ${new Intl.NumberFormat("zh-CN", {
      style: "currency",
      currency: "CNY",
      minimumFractionDigits: 3,
      maximumFractionDigits: 3,
    }).format(amount * rate)}`;
  };
  const blocks = (value.blocks?.length ? value.blocks : [{}]).map((block) => {
    if (block.input != null || !block.table?.rows?.length) return block;
    const fields = Object.fromEntries(block.table.rows);
    const number = (key: string) => {
      const parsed = Number(fields[key]);
      return Number.isFinite(parsed) ? parsed : undefined;
    };
    const input = (number("model_ratio") ?? 0) * 2 || undefined;
    if (input == null) return block;
    const scaled = (key: string) => {
      const ratio = number(key);
      return ratio == null ? null : input * ratio;
    };
    const audioInput = scaled("audio_ratio");
    const audioOutputRatio = number("audio_completion_ratio");
    return {
      ...block,
      input,
      output: scaled("completion_ratio"),
      cache: scaled("cache_ratio"),
      createCache: scaled("create_cache_ratio"),
      image: scaled("image_ratio"),
      audioInput,
      audioOutput:
        audioInput == null || audioOutputRatio == null
          ? null
          : audioInput * audioOutputRatio,
    };
  });
  const [mode, setMode] = useState<SpecEditorMode>(() => specEditorMode(value));
  const lanes = [
    ["output", "Completion price"],
    ["cache", "Cache read price"],
    ["createCache", "Cache write price"],
    ["image", "Image input price"],
    ["audioInput", "Audio input price"],
    ["audioOutput", "Audio output price"],
  ] as const;
  const set = (i: number, key: string, v: unknown) =>
    onChange({
      ...value,
      blocks: blocks.map((b, j) => (j === i ? { ...b, [key]: v } : b)),
    });
  const setExpression = (i: number, expression: string) =>
    onChange({
      ...value,
      mode: "expression",
      blocks: blocks.map((b, j) =>
        j === i ? { ...b, note: expression, baseExpression: expression } : b,
      ),
    });
  const legacyDraft = () => {
    const block = blocks[0];
    if (!block) return null;
    if (value.mode === "request" && block.price != null) {
      return {
        name: modelKey,
        billingMode: "per-request" as const,
        price: String(block.price),
      };
    }
    if (value.mode !== "token" || block.input == null) return null;
    const input = Number(block.input);
    if (!Number.isFinite(input) || input <= 0) return null;
    const ratio = (price: number | null | undefined) =>
      price == null ? undefined : String(Number(price) / input);
    return {
      name: modelKey,
      billingMode: "per-token" as const,
      ratio: String(input / 2),
      completionRatio: ratio(block.output),
      cacheRatio: ratio(block.cache),
      createCacheRatio: ratio(block.createCache),
      imageRatio: ratio(block.image),
      audioRatio: ratio(block.audioInput),
      audioCompletionRatio:
        block.audioInput == null || block.audioOutput == null
          ? undefined
          : String(Number(block.audioOutput) / Number(block.audioInput)),
    };
  };
  useEffect(() => {
    const restoredMode = specEditorMode(value);
    setMode(restoredMode);
    if (restoredMode === "media") return;
    if (value.mode !== "token" && value.mode !== "request") return;
    const draft = legacyDraft();
    if (!draft) {
      setMode(value.mode);
      return;
    }
    let active = true;
    setConvertingLegacy(true);
    void previewModelPricingConversion({
      model_name: modelKey,
      pricing: pricingFromDraft(draft),
    })
      .then((result) => {
        if (!active) return;
        if (!result.expression) {
          setMode(value.mode as "token" | "request");
          return;
        }
        onChange({
          ...value,
          mode: "expression",
          blocks: [{
            label: "Expression",
            note: result.expression,
            baseExpression: result.expression,
          }],
        });
      })
      .catch(() => {
        if (active) setMode(value.mode as "token" | "request");
      })
      .finally(() => {
        if (active) setConvertingLegacy(false);
      });
    return () => {
      active = false;
    };
    // Opening another model remounts or changes modelKey. The conversion is
    // intentionally a draft-only migration and is persisted only on Save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelKey]);
  return (
    <div className="space-y-3">
      <div className="rounded-md border bg-muted/20 p-3 text-sm">
        <div className="font-medium">{t("Upstream source")}</div>
        <div className="mt-1 text-muted-foreground">
          {source || t("Manually maintained")}
        </div>
        {Array.from(new Set(blocks.map((block) => block.note?.startsWith("http") ? block.note.split("\n")[0] : "").filter(Boolean))).map((url) => (
          <a key={url} href={url} target="_blank" rel="noreferrer" className="mt-1 block break-all text-primary underline">{url}</a>
        ))}
      </div>
      <Tabs
        value={mode}
        onValueChange={(next) => {
          const nextMode = next as SpecEditorMode;
          setMode(nextMode);
          if (next === "media") {
            onChange({
              ...value,
              mode: "expression",
              blocks: [{
                label: "Expression",
                usageRuleSet: { version: 1, execution: usageSchema ? "task" : "request", rules: [] },
              }],
            });
            return;
          }
          const cleanBlocks = blocks.map(({ usageRuleSet: _usageRuleSet, ...block }) => block);
          onChange({ ...value, mode: nextMode as PriceSpec["mode"], blocks: cleanBlocks });
        }}
      >
        <TabsList className="grid h-auto w-full max-w-3xl grid-cols-2 sm:grid-cols-4">
          <TabsTrigger value="token">{t("Per-token (deprecated)")}</TabsTrigger>
          <TabsTrigger value="request">{t("Per-request (deprecated)")}</TabsTrigger>
          <TabsTrigger value="expression">{t("Expression")}</TabsTrigger>
          <TabsTrigger value="media">{t("Advanced media pricing rules")}</TabsTrigger>
        </TabsList>
      </Tabs>
      {(mode === "token" || mode === "request") && (
        <div className="space-y-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-100">
          <p className="font-medium">
            {t("Legacy pricing is deprecated. Convert the current prices to an expression draft, then save to apply it.")}
          </p>
          <Button
            type="button"
            disabled={convertingLegacy}
            onClick={async () => {
              const draft = legacyDraft();
              if (!draft) return;
              setConvertingLegacy(true);
              try {
                const result = await previewModelPricingConversion({
                  model_name: modelKey,
                  pricing: pricingFromDraft(draft),
                });
                if (!result.expression) {
                  toast.error(t(result.unsupported_reason || "Failed to prepare pricing conversion"));
                  return;
                }
                onChange({
                  ...value,
                  mode: "expression",
                  blocks: [{ label: "Expression", note: result.expression, baseExpression: result.expression }],
                });
              } catch (error) {
                toast.error(error instanceof Error ? error.message : t("Failed to prepare pricing conversion"));
              } finally {
                setConvertingLegacy(false);
              }
            }}
          >
            {convertingLegacy ? t("Preparing conversion...") : t("Convert to expression")}
          </Button>
        </div>
      )}
      {mode === "media" && (
        <UsageRuleBuilder
          value={value.blocks?.[0]?.usageRuleSet}
          usageSchema={usageSchema}
          exchangeRate={pricingCurrency.exchangeRate}
          currencySymbol={pricingCurrency.symbol}
          onApply={(usageRuleSet, expression) => onChange({
            ...value,
            mode: "expression",
            blocks: [{ label: "Expression", note: expression, baseExpression: expression, usageRuleSet }],
          })}
        />
      )}
      {mode !== "media" && blocks.map((b, i) => (
        <div
          className="grid gap-3 rounded-md border bg-muted/20 p-4 md:grid-cols-2"
          key={i}
        >
          {blocks.length > 1 && b.label && (
            <div className="rounded-md border bg-muted px-3 py-2 text-sm md:col-span-2">
              <div className="text-xs text-muted-foreground">{t("Price source")}</div>
              <div className="mt-1 font-medium">{b.label}</div>
            </div>
          )}
          {mode === "token" && (
            <label className="space-y-1 text-sm md:col-span-2">
              <span>{t("Input price")}</span>
              <span className="flex flex-wrap items-center gap-2">
                <PricingAmountInput
                  className="min-w-56 flex-1"
                  currency={pricingCurrency}
                  placeholder={t("Input price")}
                  value={b.input ?? ""}
                  onChange={(next) => set(i, "input", Number(next))}
                />
                {showCnyHint && <span className="shrink-0 text-xs font-medium text-foreground/75">{cnyHint(b.input)}</span>}
              </span>
              <span className="block text-xs text-muted-foreground">{pricingCurrency.label} / 1M tokens</span>
            </label>
          )}
          {mode === "request" && (
            <label className="space-y-1 text-sm md:col-span-2">
              <span>{t("Price")}</span>
              <span className="flex flex-wrap items-center gap-2">
                <PricingAmountInput
                  className="min-w-56 flex-1"
                  currency={pricingCurrency}
                  placeholder={t("Price")}
                  value={b.price ?? ""}
                  onChange={(next) => set(i, "price", Number(next))}
                />
                {showCnyHint && <span className="shrink-0 text-xs font-medium text-foreground/75">{cnyHint(b.price)}</span>}
              </span>
              <span className="block text-xs text-muted-foreground">{pricingCurrency.label} / request</span>
            </label>
          )}
          {mode === "expression" && (
            <div className="space-y-2 overflow-visible md:col-span-2 [&_[role=region]]:!overflow-visible [&_[role=region]]:!overscroll-auto [&_aside]:!static">
              <div className="text-sm font-medium">{t("Pricing expression")}</div>
              {(() => {
                const expressionDraft = createBillingExpressionDraft(
                  b.note || b.baseExpression || "",
                );
                return (
                  <TieredPricingEditor
                    currency={pricingCurrency}
                    modelName={value.blocks?.[i]?.label}
                    billingExpr={expressionDraft.billingExpr}
                    requestRuleExpr={expressionDraft.requestRuleExpr}
                    onBillingExprChange={(next) =>
                      setExpression(
                        i,
                        updateBillingExpressionDraft(
                          expressionDraft,
                          "billingExpr",
                          next,
                        ),
                      )
                    }
                    onRequestRuleExprChange={(next) =>
                      setExpression(
                        i,
                        updateBillingExpressionDraft(
                          expressionDraft,
                          "requestRuleExpr",
                          next,
                        ),
                      )
                    }
                  />
                );
              })()}
              <div className="text-xs text-muted-foreground">
                {t("Use the same billing expression syntax as actual pricing.")}
              </div>
            </div>
          )}
          {mode === "token" && lanes.map(([field, title]) => {
            const enabled = b[field] != null;
            return (
              <div className="rounded-md border bg-background p-3" key={field}>
                <label className="mb-3 flex items-center justify-between gap-2 font-medium">
                  {t(title)}
                  <Switch checked={enabled} onCheckedChange={(checked) => set(i, field, checked ? 0 : null)} />
                </label>
                <div className="flex flex-wrap items-center gap-2">
                  <PricingAmountInput className="min-w-40 flex-1" currency={pricingCurrency} disabled={!enabled} value={b[field] ?? ""} onChange={(next) => set(i, field, Number(next))} />
                  {enabled && showCnyHint && <span className="shrink-0 text-xs font-medium text-foreground/75">{cnyHint(b[field])}</span>}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">{pricingCurrency.label} / 1M tokens</div>
              </div>
            );
          })}
          {b.table?.rows?.length ? (
            <textarea
              className="min-h-24 rounded-md border bg-muted p-2 md:col-span-2"
              placeholder={t("One line per item, separated by |")}
              value={[
                b.table?.headers?.join("|"),
                ...(b.table?.rows || []).map((r) => r.join("|")),
              ]
                .filter(Boolean)
                .join("\n")}
              readOnly
            />
          ) : null}
          {mode !== "expression" && <label className="space-y-1 text-sm md:col-span-2">
            <span>{t("Notes")}</span>
            <Input
            placeholder={t("Note")}
            value={b.note || ""}
            onChange={(e) => set(i, "note", e.target.value)}
          />
          </label>}
          <Button
            type="button"
            variant="destructive"
            size="sm" className="md:col-span-2"
            onClick={() =>
              onChange({ ...value, blocks: blocks.filter((_, j) => j !== i) })
            }
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
      ))}
    </div>
  );
}

export function ModelPriceManagementPage() {
  const { t } = useTranslation();
  const runtimePricingEditorRef = useRef<RuntimePricingEditorHandle>(null);
  const currencyConfig = useSystemConfigStore(
    (state) => state.config.currency,
  );
  const siteCurrency = useMemo(
    () => getSitePricingCurrency(currencyConfig),
    [currencyConfig],
  );
  const setPricingCurrency = usePricingPreferencesStore(
    (state) => state.setCurrency,
  );
  const pricingCurrencyPreference = usePricingPreferencesStore(
    (state) => state.currency,
  );
  const [rows, setRows] = useState<ModelPrice[]>([]),
    [q, setQ] = useState(""),
    [filter, setFilter] = useState<"all" | "local" | "unset">("all"),
    [vendorFilter, setVendorFilter] = useState("all"),
    [priceSetupFilter, setPriceSetupFilter] = useState<
      | "all"
      | "vendor-unset"
      | "vendor-set"
      | "actual-unset"
      | "actual-set"
      | "both-unset"
      | "both-set"
    >("all"),
    [squareVisibilityFilter, setSquareVisibilityFilter] = useState<
      "all" | "enabled" | "disabled"
    >("all"),
    [edit, setEdit] = useState<ModelPrice | null>(null),
    [savingEdit, setSavingEdit] = useState(false),
    [vendorNames, setVendorNames] = useState<string[]>([]),
    [tab, setTab] = useState<"vendor" | "ours">("vendor"),
    [syncOpen, setSyncOpen] = useState(false),
    [syncModel, setSyncModel] = useState<string | undefined>(),
    [columnWidths, setColumnWidths] = useState(loadColumnWidths),
    [page, setPage] = useState(1),
    [pageSize, setPageSize] = useState(20);
  const editRef = useRef<ModelPrice | null>(null);
  useEffect(() => {
    editRef.current = edit;
  }, [edit]);
  const openPriceEditor = (row: ModelPrice) => {
    const pricingCurrency =
      row.llmapiPriceSpec?.pricingCurrency ||
      row.vendorPriceSpec?.pricingCurrency ||
      pricingCurrencyPreference;
    setPricingCurrency(pricingCurrency);
    setTab("vendor");
    const nextEdit = {
      ...row,
      vendorPriceSpec: {
        ...row.vendorPriceSpec,
        pricingCurrency,
      },
      llmapiPriceSpec: {
        ...row.llmapiPriceSpec,
        pricingCurrency,
      },
    };
    editRef.current = nextEdit;
    setEdit(nextEdit);
  };
  useEffect(() => {
    localStorage.setItem(columnWidthStorageKey, JSON.stringify(columnWidths));
  }, [columnWidths]);
  const startColumnResize = (
    columnIndex: number,
    event: ReactPointerEvent<HTMLSpanElement>,
  ) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = columnWidths[columnIndex];
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const move = (moveEvent: PointerEvent) => {
      const nextWidth = Math.max(
        minimumColumnWidths[columnIndex],
        startWidth + moveEvent.clientX - startX,
      );
      setColumnWidths((current) =>
        current.map((width, index) => index === columnIndex ? nextWidth : width),
      );
    };
    const stop = () => {
      document.removeEventListener("pointermove", move);
      document.removeEventListener("pointerup", stop);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
    document.addEventListener("pointermove", move);
    document.addEventListener("pointerup", stop, { once: true });
  };
  const resizeHandle = (columnIndex: number, inHeader = false) => (
    <span
      aria-hidden="true"
      className={`absolute -right-1 top-0 h-full w-2 cursor-col-resize touch-none select-none hover:bg-primary/35 ${inHeader ? "z-50" : "z-10"}`}
      onPointerDown={(event) => startColumnResize(columnIndex, event)}
    />
  );
  const load = () =>
    void api
      .get("/api/platform/admin/model-prices", { params: { q } })
      .then((r) => setRows(r.data.data || []));
  useEffect(load, [q]);
  useEffect(() => {
    void getVendors({ page_size: 1000 })
      .then((response) => {
        if (!response.success) throw new Error(response.message || t("Failed to load vendors"));
        setVendorNames(
          [...new Set((response.data?.items || []).map((vendor) => vendor.name.trim()).filter(Boolean))]
            .sort((left, right) => left.localeCompare(right)),
        );
      })
      .catch((error) => toast.error(error instanceof Error ? error.message : t("Failed to load vendors")));
  }, [t]);
  const shown = useMemo(
    () =>
      rows.filter((row) => {
        const local = row.runtimePricingRef?.source === "new-api";
        const vendorSet = hasConfiguredPriceSpec(row.vendorPriceSpec);
        const actualSet = hasConfiguredPriceSpec(row.llmapiPriceSpec);
        const priceSetupMatches =
          priceSetupFilter === "all" ||
          (priceSetupFilter === "vendor-unset" && !vendorSet) ||
          (priceSetupFilter === "vendor-set" && vendorSet) ||
          (priceSetupFilter === "actual-unset" && !actualSet) ||
          (priceSetupFilter === "actual-set" && actualSet) ||
          (priceSetupFilter === "both-unset" && !vendorSet && !actualSet) ||
          (priceSetupFilter === "both-set" && vendorSet && actualSet);
        return (
          (vendorFilter === "all" || row.vendor === vendorFilter) &&
          (squareVisibilityFilter === "all" ||
            (squareVisibilityFilter === "enabled" && row.published) ||
            (squareVisibilityFilter === "disabled" && !row.published)) &&
          priceSetupMatches &&
          (filter === "all" ||
            (filter === "local" && local) ||
            (filter === "unset" && local && !actualSet))
        );
      }),
    [rows, filter, vendorFilter, priceSetupFilter, squareVisibilityFilter],
  );
  const totalPages = Math.max(1, Math.ceil(shown.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => shown.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [shown, currentPage, pageSize],
  );
  useEffect(
    () => setPage(1),
    [q, filter, vendorFilter, priceSetupFilter, squareVisibilityFilter, pageSize],
  );
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const save = async () => {
    const current = editRef.current || edit;
    if (!current) return;
    const vendorRules = current.vendorPriceSpec?.blocks
      ?.map((block) => block.usageRuleSet)
      .find(Boolean);
    if (vendorRules) {
      const validationError = validateUsageRuleSet(vendorRules);
      if (validationError) {
        toast.error(t(validationError));
        return;
      }
    }
    if (current.vendorPriceSpec?.mode === "expression" && !vendorRules) {
      const hasExpression = (current.vendorPriceSpec.blocks || []).some(
        (block) => splitBillingExprAndRequestRules(
          block.baseExpression || block.note || "",
        ).billingExpr.trim().length > 0,
      );
      if (!hasExpression) {
        toast.error(t("Pricing expression cannot be empty"));
        return;
      }
    }
    if (current.id) {
      await api.put(`/api/platform/admin/model-prices/${current.id}`, current);
      editRef.current = { ...current };
      setEdit(editRef.current);
    } else {
      const response = await api.post("/api/platform/admin/model-prices", current);
      editRef.current = {
        ...current,
        id: response.data?.data?.id || 0,
      };
      setEdit(editRef.current);
    }
    toast.success(t("Save"));
    load();
  };
  const handleSave = async () => {
    if (!edit || savingEdit) return;
    setSavingEdit(true);
    const loadingToast = toast.loading(t("Saving..."));
    try {
      if (tab !== "ours") {
        await save();
      } else if (!runtimePricingEditorRef.current) {
        toast.error(t("Pricing editor is still loading"));
      } else {
        await runtimePricingEditorRef.current.save();
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("Save failed"));
    } finally {
      toast.dismiss(loadingToast);
      setSavingEdit(false);
    }
  };
  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-hidden p-5">
      <div className="mb-5 flex shrink-0 flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">
          {t("Model price management")}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={() =>
              window.location.assign("/system-settings/billing/model-pricing")
            }
          >
            <ExternalLink className="mr-2 size-4" />
            {t("Open runtime pricing")}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setSyncModel(undefined);
              setSyncOpen(true);
            }}
          >
            <RefreshCcw className="mr-2 size-4" />
            {t("Upstream price sync")}
          </Button>
          <ModelManagementTools onChanged={load} />
        </div>
      </div>
      <div className="mb-4 flex shrink-0 flex-wrap gap-3">
        <div className="relative w-full max-w-lg">
          <Input
            className="pr-10"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("Search models")}
          />
          <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        </div>
        <select
          className="h-10 rounded-md border bg-background px-3"
          value={filter}
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          <option value="all">{t("All models")}</option>
          <option value="local">{t("Existing local models")}</option>
          <option value="unset">{t("Models without pricing")}</option>
        </select>
        <select
          className="h-10 rounded-md border bg-background px-3"
          value={vendorFilter}
          onChange={(event) => setVendorFilter(event.target.value)}
        >
          <option value="all">{t("All vendors")}</option>
          {[...new Set([...vendorNames, ...rows.map((row) => row.vendor)].filter(Boolean))]
            .sort((left, right) => left.localeCompare(right))
            .map((vendor) => <option value={vendor} key={vendor}>{vendor}</option>)}
        </select>
        <select
          aria-label={t("Price setup status")}
          className="h-10 rounded-md border bg-background px-3"
          value={priceSetupFilter}
          onChange={(event) =>
            setPriceSetupFilter(
              event.target.value as typeof priceSetupFilter,
            )
          }
        >
          <option value="all">{t("All price setup statuses")}</option>
          <option value="vendor-unset">{t("Vendor price unset")}</option>
          <option value="vendor-set">{t("Vendor price set")}</option>
          <option value="actual-unset">{t("Actual price unset")}</option>
          <option value="actual-set">{t("Actual price set")}</option>
          <option value="both-unset">{t("Both prices unset")}</option>
          <option value="both-set">{t("Both prices set")}</option>
        </select>
        <select
          aria-label={t("Model square visibility")}
          className="h-10 rounded-md border bg-background px-3"
          value={squareVisibilityFilter}
          onChange={(event) =>
            setSquareVisibilityFilter(
              event.target.value as typeof squareVisibilityFilter,
            )
          }
        >
          <option value="all">{t("All model square statuses")}</option>
          <option value="enabled">{t("Model square enabled")}</option>
          <option value="disabled">{t("Model square disabled")}</option>
        </select>
        <span className="self-center text-sm text-muted-foreground">
          {shown.length} {t("models")}
        </span>
        <label className="ml-auto flex items-center gap-2 text-sm text-muted-foreground">
          <span>{t("Rows per page")}</span>
          <select
            className="h-10 rounded-md border bg-background px-3 text-foreground"
            value={pageSize}
            onChange={(event) => setPageSize(Number(event.target.value))}
          >
            {[20, 50, 100].map((size) => (
              <option value={size} key={size}>{size}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="min-h-0 w-full min-w-0 flex-1 overflow-auto rounded-t-lg border [scrollbar-gutter:stable]">
        <div
          role="row"
          className="sticky top-0 z-40 grid border-b bg-background text-sm font-semibold shadow-sm"
          style={{
            gridTemplateColumns: columnWidths.map((width) => `${width}px`).join(" "),
            width: `max(100%, ${columnWidths.reduce((sum, width) => sum + width, 0)}px)`,
          }}
        >
          <div role="columnheader" className="relative border-b border-r p-3 text-left">{t("Model name")}{resizeHandle(0, true)}</div>
          <div role="columnheader" className="relative border-b border-r p-3 text-left">{t("Vendor")}{resizeHandle(1, true)}</div>
          <div role="columnheader" className="relative border-b border-r p-3 text-left">{t("Display currency")}{resizeHandle(2, true)}</div>
          <div role="columnheader" className="relative border-b border-r p-3 text-center">
            {t("Model square visibility")}
            {resizeHandle(3, true)}
          </div>
          <div role="columnheader" className="relative border-b border-r p-3 text-center">
            {t("Allow API calls")}
            {resizeHandle(4, true)}
          </div>
          <div role="columnheader" className="relative border-b border-r p-3 text-left">{t("Vendor original price")}{resizeHandle(5, true)}</div>
          <div role="columnheader" className="relative border-b border-r p-3 text-left">
            {t("Actual price")}
            {resizeHandle(6, true)}
          </div>
          <div role="columnheader" className="border-b p-3 text-center">{t("Actions")}</div>
        </div>
        <div role="rowgroup" className="text-sm">
            {pagedRows.map((r) => {
              return (
                <div
                  role="row"
                  key={r.id}
                  className="group grid border-b hover:bg-muted/30"
                  style={{
                    gridTemplateColumns: columnWidths.map((width) => `${width}px`).join(" "),
                    width: `max(100%, ${columnWidths.reduce((sum, width) => sum + width, 0)}px)`,
                  }}
                >
                  <div role="cell" className="relative min-w-0 overflow-hidden border-r p-3 font-medium">
                    <HoverCard>
                      <HoverCardTrigger
                        delay={150}
                        closeDelay={600}
                        render={<div className="min-w-0 cursor-text" />}
                      >
                        <div className="truncate">{r.displayName}</div>
                        <div className="truncate text-xs text-muted-foreground">
                          {r.modelKey}
                        </div>
                      </HoverCardTrigger>
                      <HoverCardContent
                        align="start"
                        side="right"
                        className="w-auto max-w-md select-text break-words"
                      >
                        <div className="font-medium">{r.displayName}</div>
                        <div className="mt-1 font-mono text-xs text-muted-foreground">
                          {r.modelKey}
                        </div>
                      </HoverCardContent>
                    </HoverCard>
                    {r.syncStatus === "changed" && (
                      <span className="text-xs text-amber-600">
                        {t("Upstream price changed")}
                      </span>
                    )}
                    {resizeHandle(0)}
                  </div>
                  <div role="cell" className="relative min-w-0 border-r p-3">
                    {r.vendor}
                    {resizeHandle(1)}
                  </div>
                  <div role="cell" className="relative min-w-0 border-r p-3">
                    <span className="inline-flex rounded border bg-muted px-2 py-1 text-xs font-medium">
                      {r.currency === "USD" ? "USD ($)" : "CNY (¥)"}
                    </span>
                    {resizeHandle(2)}
                  </div>
                  <div role="cell" className="relative min-w-0 border-r p-3 text-center">
                    <span
                      className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                        r.published
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {r.published ? t("Enabled") : t("Disabled")}
                    </span>
                    {resizeHandle(3)}
                  </div>
                  <div role="cell" className="relative min-w-0 border-r p-3 text-center">
                    <span
                      className={`inline-flex rounded-full px-2 py-1 text-xs font-medium ${
                        r.apiEnabled
                          ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                          : "bg-muted text-muted-foreground"
                      }`}
                    >
                      {r.apiEnabled ? t("Enabled") : t("Disabled")}
                    </span>
                    {resizeHandle(4)}
                  </div>
                  <div role="cell" className="relative min-w-0 overflow-hidden border-r p-3">
                    <div className="w-full min-w-0 overflow-hidden [contain:inline-size]">
                      <PriceRenderer
                        spec={r.vendorPriceSpec}
                        timezone={r.timezone}
                        modelName={r.modelKey}
                        pricesOnly
                        displayCurrency={r.currency}
                        showMarkup
                        compact
                        tableLayout
                      />
                    </div>
                    {resizeHandle(5)}
                  </div>
                  <div role="cell" className="relative min-w-0 overflow-hidden border-r p-3">
                    <div className="w-full min-w-0 overflow-hidden [contain:inline-size]">
                      <PriceRenderer
                        spec={r.llmapiPriceSpec}
                        timezone={r.timezone}
                        modelName={r.modelKey}
                        compareSpec={r.vendorPriceSpec}
                        displayCurrency={r.currency}
                        showMarkup
                        compact
                        tableLayout
                      />
                    </div>
                    {resizeHandle(6)}
                  </div>
                  <div role="cell" className="min-w-0 whitespace-nowrap bg-background p-3 text-center group-hover:bg-muted/30">
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => {
                        openPriceEditor(r);
                      }}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (r.runtimePricingRef?.source === "new-api") {
                          toast.error(t("Synchronized models cannot be deleted here. Remove the model in model management, or turn off public visibility."));
                          return;
                        }
                        if (confirm(t("Delete"))) {
                          try {
                            const response = await api.delete(
                              `/api/platform/admin/model-prices/${r.id}`,
                            );
                            if (!response.data?.success) throw new Error(response.data?.message || t("Delete failed"));
                            toast.success(t("Deleted successfully"));
                            load();
                          } catch (error) {
                            const message = (error as { response?: { data?: { message?: string } } })?.response?.data?.message;
                            toast.error(message || (error instanceof Error ? error.message : t("Delete failed")));
                          }
                        }
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-b-lg border-x border-b bg-background px-4 py-3 text-sm text-muted-foreground">
        <span>
          {t("Page {{current}} of {{total}}", {
            current: currentPage,
            total: totalPages,
          })}
        </span>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentPage <= 1}
            onClick={() => setPage((current) => Math.max(1, current - 1))}
          >
            <ChevronLeft className="mr-1 size-4" />
            {t("Previous page")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={currentPage >= totalPages}
            onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
          >
            {t("Next page")}
            <ChevronRight className="ml-1 size-4" />
          </Button>
        </div>
      </div>
      <ModelPriceSyncDialog
        open={syncOpen}
        onClose={() => setSyncOpen(false)}
        onDone={load}
        modelKey={syncModel}
      />
      {edit && (
        <div className="fixed inset-0 z-50 flex min-h-0 justify-center overflow-hidden bg-black/55 p-4 md:p-8">
          <div className="flex max-h-full w-full max-w-6xl min-h-0 flex-col overflow-hidden rounded-lg bg-background shadow-xl">
            <div className="flex shrink-0 items-center justify-between border-b bg-background p-5">
              <h2 className="text-xl font-semibold">
                {edit.id ? edit.displayName : t("Add model")}
              </h2>
              <div className="flex gap-2">
                {edit.id > 0 && (
                  <Button
                    variant="outline"
                    disabled={savingEdit}
                    onClick={() => {
                      setSyncModel(edit.modelKey);
                      setSyncOpen(true);
                    }}
                  >
                    <RefreshCcw className="mr-2 size-4" />
                    {t("Upstream price sync")}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={savingEdit}
                  onClick={() => setEdit(null)}
                >
                  {savingEdit ? t("Saving...") : t("Cancel")}
                </Button>
                <Button
                  disabled={savingEdit}
                  onClick={() => void handleSave()}
                >
                  {savingEdit ? t("Saving...") : t("Save")}
                </Button>
              </div>
            </div>
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-5 [scrollbar-gutter:stable]">
              <div className="grid gap-4 md:grid-cols-3">
                <label className="space-y-1 text-sm"><span>{t("Model key")}</span><Input
                  placeholder={t("Model key")}
                  value={edit.modelKey}
                  disabled={edit.id > 0}
                  onChange={(e) =>
                    setEdit({ ...edit, modelKey: e.target.value })
                  }
                /><span className="block text-xs text-muted-foreground">{t("The model key is used for API requests and cannot be changed after creation.")}</span></label>
                <label className="space-y-1 text-sm"><span>{t("Display name")}</span><Input
                  placeholder={t("Display name")}
                  value={edit.displayName}
                  onChange={(e) =>
                    setEdit({ ...edit, displayName: e.target.value })
                  }
                /></label>
                <label className="space-y-1 text-sm md:col-span-2"><span>{t("Model description")}</span><Input
                  placeholder={t("Displayed below the model name on the public price page")}
                  value={edit.description || ""}
                  onChange={(e) => setEdit({ ...edit, description: e.target.value })}
                /></label>
                <label className="space-y-1 text-sm md:col-span-3">
                  <span>{t("Administrator notes")}</span>
                  <textarea
                    className="min-h-24 w-full resize-y rounded-md border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    maxLength={2000}
                    placeholder={t("Visible to administrators only")}
                    value={edit.adminNote || ""}
                    onChange={(event) => setEdit({ ...edit, adminNote: event.target.value })}
                  />
                  <span className="block text-xs text-muted-foreground">
                    {t("Visible to administrators only")}
                  </span>
                </label>
                <label className="space-y-1 text-sm">
                  <span>{t("Vendor")}</span>
                  <select
                    className="h-10 w-full rounded-md border bg-background px-3"
                    value={edit.vendor}
                    onChange={(event) => setEdit({ ...edit, vendor: event.target.value })}
                  >
                    <option value="" disabled>{t("Select vendor")}</option>
                    {edit.vendor && !vendorNames.includes(edit.vendor) && (
                      <option value={edit.vendor}>{edit.vendor} ({t("Historical value")})</option>
                    )}
                    {vendorNames.map((vendor) => <option value={vendor} key={vendor}>{vendor}</option>)}
                  </select>
                </label>
                <label className="space-y-1 text-sm"><span>{t("Tags")}</span><Input
                  placeholder={t("Tags")}
                  value={(edit.tags || []).join(",")}
                  onChange={(e) =>
                    setEdit({
                      ...edit,
                      tags: e.target.value
                        .split(",")
                        .map((x) => x.trim())
                        .filter(Boolean),
                    })
                  }
                /></label>
                <label className="space-y-1 text-sm">
                  <span>{t("Display currency")}</span>
                  <select
                    className="h-10 w-full rounded-md border bg-background px-3"
                    value={edit.currency || "CNY"}
                    onChange={(event) =>
                      setEdit({ ...edit, currency: event.target.value })
                    }
                  >
                    <option value="CNY">{t("Chinese yuan (CNY)")}</option>
                    <option value="USD">{t("US dollar (USD)")}</option>
                  </select>
                  <span className="block text-xs text-muted-foreground">
                    {t("Controls the currency shown on the public model price page.")}
                  </span>
                </label>
                <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm"><div className="text-xs text-muted-foreground">{t("Pricing timezone")}</div><div className="mt-1 font-medium">{edit.timezone}</div></div>
                <label className="flex items-center gap-2 rounded-md border px-3 py-2">
                  <input
                    type="checkbox"
                    checked={edit.published}
                    onChange={(e) => setEdit({
                      ...edit,
                      published: e.target.checked,
                      apiEnabled: e.target.checked ? edit.apiEnabled : false,
                    })}
                  />
                  {t("Model square visibility")}
                  <span className="text-xs text-muted-foreground">{t("Controls public page visibility only")}</span>
                </label>
                <label className="flex items-center gap-2 rounded-md border px-3 py-2">
                  <input
                    type="checkbox"
                    checked={edit.apiEnabled}
                    disabled={!edit.published}
                    onChange={(e) =>
                      setEdit({ ...edit, apiEnabled: e.target.checked })
                    }
                  />
                  {t("Allow API calls")}
                  <span className="text-xs text-muted-foreground">{t("Disabled by default. Users can call this model only after an administrator enables it.")}</span>
                </label>
              </div>
              <div className="rounded-md border p-3 text-sm text-muted-foreground">
                {t(
                  "Vendor pricing is for comparison. LLMAPI pricing writes to the active runtime billing configuration.",
                )}
                <div className="mt-1">{t("USD is the storage currency; displayed amounts follow the system exchange rate. The timezone is used only for active time-window pricing.")}</div>
              </div>
              <PricingCurrencySelector
                siteCurrency={siteCurrency}
                onValueChange={(pricingCurrency) =>
                  setEdit((current) => current ? {
                    ...current,
                    vendorPriceSpec: {
                      ...current.vendorPriceSpec,
                      pricingCurrency,
                    },
                    llmapiPriceSpec: {
                      ...current.llmapiPriceSpec,
                      pricingCurrency,
                    },
                  } : current)
                }
              />
              <div className="flex gap-2">
                <Button
                  variant={tab === "vendor" ? "default" : "outline"}
                  onClick={() => setTab("vendor")}
                >
                  {t("Vendor original price")}
                </Button>
                <Button
                  variant={tab === "ours" ? "default" : "outline"}
                  onClick={() => setTab("ours")}
                >
                  {t("Actual price")}
                </Button>
              </div>
              <div hidden={tab !== "vendor"}>
                <SpecEditor
                  value={edit.vendorPriceSpec}
                  onChange={(vendorPriceSpec) => {
                    const current = editRef.current || edit;
                    if (!current) return;
                    const next = { ...current, vendorPriceSpec };
                    editRef.current = next;
                    setEdit(next);
                  }}
                  source={edit.upstreamSource}
                  modelKey={edit.modelKey}
                />
              </div>
              <div hidden={tab !== "ours"}>
                <RuntimePricingEditor
                  ref={runtimePricingEditorRef}
                  modelKey={edit.modelKey}
                  vendorPriceSpec={edit.vendorPriceSpec}
                  currentPriceSpec={edit.llmapiPriceSpec}
                  onPricingCurrencyChange={(pricingCurrency) =>
                    setEdit((current) => current ? {
                      ...current,
                      vendorPriceSpec: {
                        ...current.vendorPriceSpec,
                        pricingCurrency,
                      },
                      llmapiPriceSpec: {
                        ...current.llmapiPriceSpec,
                        pricingCurrency,
                      },
                    } : current)
                  }
                  onSaved={async (spec) => {
                    const base = editRef.current || edit;
                    if (!base) return;
                    const next = { ...base, llmapiPriceSpec: spec };
                    if (base.id) {
                      await api.put(
                        `/api/platform/admin/model-prices/${base.id}`,
                        next,
                      );
                      editRef.current = next;
                      setEdit(next);
                    } else {
                      const response = await api.post(
                        "/api/platform/admin/model-prices",
                        next,
                      );
                      const saved = {
                        ...next,
                        id: response.data?.data?.id || 0,
                      };
                      editRef.current = saved;
                      setEdit(saved);
                    }
                    load();
                  }}
                />
              </div>
              {edit.pendingVendorSpec && (
                <div className="rounded-md border border-amber-500 p-4">
                  <div className="mb-3 font-medium">
                    {t("Upstream price changed")}
                  </div>
                  <div className="space-y-3">
                    {(edit.pendingVendorSpec.blocks || []).map((block, blockIndex) => (
                      <div className="rounded-md border bg-background p-3" key={`${block.label || "source"}-${blockIndex}`}>
                        <PriceRenderer
                          spec={{ mode: edit.pendingVendorSpec?.mode, blocks: [block] }}
                          timezone={edit.timezone}
                          modelName={edit.modelKey}
                          displayCurrency={edit.currency}
                        />
                        <Button className="mt-3" onClick={async () => {
                          await api.post(`/api/platform/admin/model-prices/${edit.id}/apply-sync`, { blockIndex });
                          toast.success(t("Save"));
                          const mode = block.price != null
                            ? "request"
                            : block.input != null
                              ? "token"
                              : edit.pendingVendorSpec?.mode;
                          setEdit({
                            ...edit,
                            vendorPriceSpec: { mode, blocks: [block] },
                            pendingVendorSpec: null,
                            upstreamSource: block.label?.trim() || edit.upstreamSource,
                            syncStatus: "applied",
                          });
                          load();
                        }}>
                          {t("Apply this vendor price")}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
