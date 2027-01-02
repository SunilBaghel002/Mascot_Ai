import prisma from "@/lib/prisma";
import { getISTDateTime, isScheduleActive } from "@/lib/utils/timeHelper";
import { isAdditionalUpsellAddOn } from "./pricing";
import synonyms from "./synonyms.json";

export const MENU_FRESH_TTL_MS = 60_000; // <= 60s served instantaneously from RAM (0ms)
export const MENU_STALE_TTL_MS = 5 * 60_000; // 60s-300s served instantaneously + background refresh
export const MENU_CONTEXT_TTL_MS = MENU_STALE_TTL_MS;

/**
 * Exact alias mapping matching components/menu/ItemCustomizationModal.tsx
 */
const VARIANT_ALIASES: Record<string, string> = {
  regular: "small",
};

/**
 * Exact fallback CONFIG matching components/menu/ItemCustomizationModal.tsx (lines 23-115).
 * Used ONLY when a MenuItem has 0 DB variants AND 0 DB add-ons.
 */
const FALLBACK_CONFIG = {
  "veg-pizza": {
    variants: [
      { id: "reg", name: "Regular (Serves 1)", price: 0 },
      { id: "med", name: "Medium (Serves 2)", price: 120 },
      { id: "lrg", name: "Large (Serves 4)", price: 250 },
    ],
    addons: [
      { id: "cheese", name: "Extra Cheese", price: 45 },
      { id: "paneer", name: "Paneer Chunks", price: 40 },
      { id: "mushroom", name: "Fresh Mushroom", price: 35 },
      { id: "jalapeno", name: "Jalapeños", price: 30 },
      { id: "olives", name: "Black Olives", price: 30 },
      { id: "paprika", name: "Red Paprika", price: 30 },
      { id: "corn", name: "Golden Corn", price: 25 },
      { id: "capsicum", name: "Crisp Capsicum", price: 20 },
      { id: "dip", name: "Cheesy Dip", price: 25 },
    ],
  },
  "non-veg-pizza": {
    variants: [
      { id: "reg", name: "Regular (Serves 1)", price: 0 },
      { id: "med", name: "Medium (Serves 2)", price: 140 },
      { id: "lrg", name: "Large (Serves 4)", price: 280 },
    ],
    addons: [
      { id: "cheese", name: "Extra Cheese", price: 45 },
      { id: "tikka", name: "Chicken Tikka", price: 60 },
      { id: "chicken", name: "Extra Chicken Topping", price: 60 },
      { id: "bbq", name: "Barbeque Chicken", price: 55 },
      { id: "sausage", name: "Chicken Sausage", price: 50 },
      { id: "jalapeno", name: "Jalapeños", price: 30 },
      { id: "olives", name: "Black Olives", price: 30 },
      { id: "dip", name: "Cheesy Dip", price: 25 },
    ],
  },
  burgers: {
    variants: [
      { id: "reg", name: "Regular", price: 0 },
      { id: "dbl", name: "Double Patty", price: 75 },
    ],
    addons: [
      { id: "fries", name: "Add Small Fries", price: 69 },
      { id: "patty", name: "Extra Patty", price: 49 },
      { id: "coke", name: "Coke (250ml)", price: 40 },
      { id: "cheese_slice", name: "Cheese Slice", price: 20 },
      { id: "onion", name: "Caramelized Onions", price: 20 },
      { id: "dip", name: "Spicy Mayo Dip", price: 20 },
      { id: "lettuce", name: "Extra Lettuce & Tomato", price: 15 },
    ],
  },
  beverages: {
    variants: [
      { id: "reg", name: "Regular (300ml)", price: 0 },
      { id: "lrg", name: "Large (500ml)", price: 40 },
    ],
    addons: [
      { id: "vanilla", name: "Vanilla Scoop", price: 40 },
      { id: "strawberry", name: "Strawberry Flavor Shot", price: 25 },
      { id: "mint", name: "Mint Leaves", price: 15 },
      { id: "lemon", name: "Lemon Slice", price: 10 },
      { id: "ice", name: "Extra Ice", price: 0 },
    ],
  },
  sides: {
    variants: [
      { id: "reg", name: "Regular", price: 0 },
      { id: "lrg", name: "Large", price: 50 },
    ],
    addons: [
      { id: "tandoori", name: "Tandoori Dip", price: 25 },
      { id: "dip", name: "Cheesy Dip", price: 25 },
      { id: "mayo", name: "Extra Mayo", price: 20 },
      { id: "chilli", name: "Sweet Chilli Sauce", price: 20 },
      { id: "peri", name: "Peri Peri Sprinkle", price: 15 },
    ],
  },
  pasta: {
    variants: [
      { id: "reg", name: "Regular Portion", price: 0 },
      { id: "lrg", name: "Large Portion", price: 80 },
    ],
    addons: [
      { id: "bread", name: "Garlic Bread (2 pcs)", price: 60 },
      { id: "chicken", name: "Roasted Chicken", price: 50 },
      { id: "cheese", name: "Extra Cheese", price: 40 },
      { id: "mushroom", name: "Fresh Mushroom", price: 35 },
      { id: "olives", name: "Black Olives", price: 30 },
    ],
  },
  default: {
    variants: [],
    addons: [],
  },
} as const;

export type MenuContextCategory = {
  id: string;
  name: string;
  slug: string;
  startTime?: string | null;
  endTime?: string | null;
};

export type MenuContextVariant = {
  id: string;
  name: string;
  variantGroup: string;
  price: number;
  originalPrice: number;
  isDefault: boolean;
};

export type MenuContextAddOn = {
  id: string;
  name: string;
  addonGroup: string;
  variantName: string | null;
  price: number;
};

export type MenuContextDiscountInfo = {
  name: string;
  type: "percentage" | "flat";
  value: number;
};

export type MenuContextItem = {
  id: string;
  categoryId: string;
  categorySlug: string;
  name: string;
  isVeg: boolean;
  isBestSeller: boolean;
  basePrice: number;
  displayPrice: number;
  originalDisplayPrice: number;
  hasVariants?: boolean;
  hasAddOns?: boolean;
  hasCustomization: boolean;
  requiresCustomization: boolean;
  optionsSource: "db" | "fallback" | "none";
  discount?: MenuContextDiscountInfo;
  variants: MenuContextVariant[];
  addOns: MenuContextAddOn[];
};

export type UnavailableItemMeta = {
  id?: string;
  name: string;
  categorySlug: string;
  reason: "unavailable" | "off_schedule";
  startTime?: string | null;
  endTime?: string | null;
};

export type UnavailableVariantMeta = {
  menuItemId: string;
  itemName: string;
  variantId: string;
  variantName: string;
};

export type LiveMenuContext = {
  categories: MenuContextCategory[];
  offScheduleCategories: MenuContextCategory[];
  items: MenuContextItem[];
  unavailableItems: UnavailableItemMeta[];
  unavailableVariants?: UnavailableVariantMeta[];
  synonyms: typeof synonyms;
  istTimestamp: {
    dateStr: string;
    timeStr: string;
    day: number;
    hour: number;
    minute: number;
    greeting: "Good Morning" | "Good Afternoon" | "Good Evening";
  };
  estimatedTokens: number;
  cacheHit: boolean;
  cachedAt: string;
  expiresAt: string;
  updatedAt: string;
};

interface DiscountRuleLike {
  name: string;
  type: string;
  value: unknown;
  applicableItems: string[];
  isActive: boolean;
  validFrom: Date | null;
  validUntil: Date | null;
  applicableDays: number[];
  startTime: string | null;
  endTime: string | null;
}

interface CacheState {
  data: LiveMenuContext;
  cachedAtMs: number;
  freshUntilMs: number;
  staleUntilMs: number;
}

let cacheState: CacheState | null = null;
let inFlightPromise: Promise<LiveMenuContext> | null = null;

import { normalizeVariantKey } from "./normalizer";

export { normalizeVariantKey };

/**
 * Normalizes a variant name token identically to ItemCustomizationModal.tsx:
 * lowercase, trim, take first word token before space or "(", and apply "regular" -> "small".
 */
export function normalizeVariantToken(name: string | null | undefined): string {
  return normalizeVariantKey(name);
}

/**
 * Resolves the exact authoritative add-on entry & price for a given item + selected variant.
 * Precedence (matching ItemCustomizationModal.tsx verbatim):
 * 1) Variant-specific MenuItemAddOn matching normalizeVariantKey(selectedVariantName)
 * 2) Generic MenuItemAddOn (variantName == null || "")
 * Uses strict nullish coalescing (`priceOverride ?? addOn.price`) so priceOverride === 0 returns 0.
 */
export function resolveAddOnPriceForVariant(
  item: Pick<MenuContextItem, "addOns">,
  selectedVariantName: string | null | undefined,
  addOnId: string
): MenuContextAddOn | null {
  const selectedKey = normalizeVariantKey(selectedVariantName);
  const candidates = item.addOns.filter((a) => a.id === addOnId);
  if (candidates.length === 0) return null;

  // 1) Variant-specific match first
  if (selectedKey) {
    const specific = candidates.find(
      (a) =>
        a.variantName !== null &&
        a.variantName !== "" &&
        normalizeVariantKey(a.variantName) === selectedKey
    );
    if (specific) return specific;
  }

  // 2) Fallback to generic (variantName == null || "")
  const generic = candidates.find(
    (a) => a.variantName === null || a.variantName === ""
  );
  return generic ?? null;
}

/**
 * Helper computing effective add-on price strictly via nullish coalescing (`??`)
 * so `priceOverride === 0` yields `0` instead of falling back to `basePrice`.
 */
export function computeEffectiveAddOnPrice(
  priceOverride: number | null | undefined,
  baseAddOnPrice: number
): number {
  const resolved = priceOverride ?? baseAddOnPrice;
  return Number.isFinite(Number(resolved)) ? Number(resolved) : 0;
}

/**
 * Filters an item's add-ons to those valid for the selected variant name.
 * Gives variant-specific rows strict precedence over generic rows when the same add-on ID exists twice.
 */
export function getAddOnsForVariant(
  item: Pick<MenuContextItem, "addOns">,
  selectedVariantName?: string | null
): MenuContextAddOn[] {
  const seenIds = new Set<string>();
  const resolved: MenuContextAddOn[] = [];
  for (const addon of item.addOns) {
    if (seenIds.has(addon.id)) continue;
    const picked = resolveAddOnPriceForVariant(item, selectedVariantName, addon.id);
    if (picked) {
      seenIds.add(addon.id);
      resolved.push(picked);
    }
  }
  return resolved;
}

function getISTGreeting(hour: number): "Good Morning" | "Good Afternoon" | "Good Evening" {
  if (hour < 12) return "Good Morning";
  if (hour < 17) return "Good Afternoon";
  return "Good Evening";
}

function toISODateString(value: Date | null): string | null {
  if (!value) return null;
  return value.toISOString().slice(0, 10);
}

function findActiveDiscountRule(
  itemId: string,
  rules: DiscountRuleLike[],
  ist: ReturnType<typeof getISTDateTime>
): DiscountRuleLike | null {
  const currentMinutes = ist.hour * 60 + ist.minute;

  return (
    rules.find((d) => {
      if (!d.isActive) return false;

      const isApplicable =
        !d.applicableItems ||
        d.applicableItems.length === 0 ||
        d.applicableItems.includes(itemId);
      if (!isApplicable) return false;

      const fromDate = toISODateString(d.validFrom);
      if (fromDate && ist.dateStr < fromDate) return false;

      const untilDate = toISODateString(d.validUntil);
      if (untilDate && ist.dateStr > untilDate) return false;

      if (d.applicableDays && d.applicableDays.length > 0) {
        if (!d.applicableDays.includes(ist.day)) return false;
      }

      if (d.startTime || d.endTime) {
        const [startHour, startMin] = (d.startTime || "00:00")
          .split(":")
          .map(Number);
        const [endHour, endMin] = (d.endTime || "23:59")
          .split(":")
          .map(Number);
        const startMinutes = startHour * 60 + startMin;
        const endMinutes = endHour * 60 + endMin;

        if (startMinutes <= endMinutes) {
          if (currentMinutes < startMinutes || currentMinutes > endMinutes) {
            return false;
          }
        } else if (currentMinutes < startMinutes && currentMinutes > endMinutes) {
          return false;
        }
      }

      return true;
    }) ?? null
  );
}

function applyDiscount(price: number, rule: DiscountRuleLike | null): number {
  if (!rule) return price;
  const val = Number(rule.value);
  const dtype = String(rule.type).toLowerCase();
  if (dtype === "percentage") {
    return Math.max(0, price - Math.round((price * val) / 100));
  }
  return Math.max(0, price - val);
}

function isDummyPickupItem(name: string, basePrice: number): boolean {
  const norm = name.toLowerCase().replace(/[\s_-]+/g, "");
  return norm === "pickup" || (norm.includes("pickup") && basePrice <= 5);
}

async function fetchLiveMenuFromDB(): Promise<LiveMenuContext> {
  const ist = getISTDateTime();

  const [categories, rawItems, rawUnavailableItems, discountRules] = await Promise.all([
    prisma.category.findMany({
      where: { isActive: true },
      orderBy: { displayOrder: "asc" },
      select: {
        id: true,
        name: true,
        slug: true,
        applicableDays: true,
        timeSlots: true,
        startTime: true,
        endTime: true,
      },
    }),
    prisma.menuItem.findMany({
      where: {
        isAvailable: true,
        NOT: [
          { name: { equals: "pickup", mode: "insensitive" } },
          { name: { equals: "pick up", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        categoryId: true,
        name: true,
        basePrice: true,
        itemType: true,
        isBestSeller: true,
        category: {
          select: {
            id: true,
            name: true,
            slug: true,
          },
        },
        variants: {
          orderBy: { displayOrder: "asc" },
          select: {
            id: true,
            name: true,
            variantGroup: true,
            priceModifier: true,
            isDefault: true,
            isAvailable: true,
          },
        },
        addOns: {
          select: {
            addonGroup: true,
            variantName: true,
            priceOverride: true,
            addOn: {
              select: {
                id: true,
                name: true,
                price: true,
                isAvailable: true,
              },
            },
          },
        },
      },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
    }),
    prisma.menuItem.findMany({
      where: {
        isAvailable: false,
        NOT: [
          { name: { equals: "pickup", mode: "insensitive" } },
          { name: { equals: "pick up", mode: "insensitive" } },
        ],
      },
      select: {
        id: true,
        name: true,
        basePrice: true,
        category: { select: { slug: true } },
      },
      orderBy: { name: "asc" },
    }),
    prisma.cloudDiscountRule.findMany({
      where: { isActive: true },
      select: {
        name: true,
        type: true,
        value: true,
        applicableItems: true,
        isActive: true,
        validFrom: true,
        validUntil: true,
        applicableDays: true,
        startTime: true,
        endTime: true,
      },
    }),
  ]);

  // 1. Split active categories into on-schedule vs off-schedule (IST)
  const activeCategories: MenuContextCategory[] = [];
  const offScheduleCategories: MenuContextCategory[] = [];
  const offScheduleById = new Map<string, MenuContextCategory>();
  for (const c of categories) {
    const entry: MenuContextCategory = {
      id: c.id,
      name: c.name,
      slug: c.slug,
      ...(c.startTime ? { startTime: c.startTime } : {}),
      ...(c.endTime ? { endTime: c.endTime } : {}),
    };
    if (isScheduleActive(c.applicableDays, c.timeSlots, c.startTime, c.endTime)) {
      activeCategories.push(entry);
    } else {
      offScheduleCategories.push(entry);
      offScheduleById.set(c.id, entry);
    }
  }

  const activeCategoryIds = new Set(activeCategories.map((c) => c.id));
  const offScheduleCategoryIds = new Set(offScheduleCategories.map((c) => c.id));
  const unavailableItems: UnavailableItemMeta[] = rawUnavailableItems
    .filter((i) => !isDummyPickupItem(i.name, Number(i.basePrice)))
    .map((i) => ({
      id: i.id,
      name: i.name,
      categorySlug: i.category.slug,
      reason: "unavailable" as const,
    }));
  const unavailableVariants: UnavailableVariantMeta[] = [];

  // 2. Transform items, exclude dummy "pickup" items and track off-schedule items
  const transformedItems: MenuContextItem[] = [];
  for (const item of rawItems) {
    const basePriceNum = Number(item.basePrice);
    if (isDummyPickupItem(item.name, basePriceNum)) continue;

    if (!activeCategoryIds.has(item.categoryId)) {
      if (offScheduleCategoryIds.has(item.categoryId)) {
        const catMeta = offScheduleById.get(item.categoryId);
        unavailableItems.push({
          id: item.id,
          name: item.name,
          categorySlug: item.category.slug,
          reason: "off_schedule",
          ...(catMeta?.startTime ? { startTime: catMeta.startTime } : {}),
          ...(catMeta?.endTime ? { endTime: catMeta.endTime } : {}),
        });
      }
      continue;
    }

    const discountRule = findActiveDiscountRule(item.id, discountRules, ist);
    const discountInfo: MenuContextDiscountInfo | undefined = discountRule
      ? {
          name: discountRule.name,
          type:
            String(discountRule.type).toLowerCase() === "percentage"
              ? "percentage"
              : "flat",
          value: Number(discountRule.value),
        }
      : undefined;

    // Split variants into available vs unavailable (zero extra DB query).
    // Treat ItemVariant.priceModifier as the FULL variant price (never a delta).
    const dbVariants: MenuContextVariant[] = [];
    for (const v of item.variants) {
      if (!v.isAvailable) {
        unavailableVariants.push({
          menuItemId: item.id,
          itemName: item.name,
          variantId: v.id,
          variantName: v.name,
        });
        continue;
      }
      const originalPrice = Number(v.priceModifier);
      dbVariants.push({
        id: v.id,
        name: v.name,
        variantGroup: v.variantGroup,
        originalPrice,
        price: applyDiscount(originalPrice, discountRule),
        isDefault: v.isDefault,
      });
    }

    const dbAddOns: MenuContextAddOn[] = item.addOns
      .filter((a) => a.addOn && a.addOn.isAvailable)
      .map((a) => ({
        id: a.addOn.id,
        name: a.addOn.name,
        addonGroup: a.addonGroup || "Extras",
        variantName: a.variantName ?? null,
        price: computeEffectiveAddOnPrice(
          a.priceOverride !== null && a.priceOverride !== undefined
            ? Number(a.priceOverride)
            : null,
          Number(a.addOn.price)
        ),
      }));

    let variants: MenuContextVariant[];
    let addOns: MenuContextAddOn[];
    let optionsSource: "db" | "fallback" | "none";

    if (dbVariants.length > 0 || dbAddOns.length > 0) {
      variants = dbVariants;
      addOns = dbAddOns;
      optionsSource = "db";
    } else {
      // Exact fallback lookup parity with ItemCustomizationModal.tsx
      const fallback =
        FALLBACK_CONFIG[item.categoryId as keyof typeof FALLBACK_CONFIG] ??
        FALLBACK_CONFIG.default;

      if (fallback.variants.length > 0 || fallback.addons.length > 0) {
        variants = fallback.variants.map((v, idx) => ({
          id: v.id,
          name: v.name,
          variantGroup: "Size",
          originalPrice: v.price,
          price: applyDiscount(v.price, discountRule),
          isDefault: idx === 0,
        }));
        addOns = fallback.addons.map((a) => ({
          id: a.id,
          name: a.name,
          addonGroup: "Extras",
          variantName: null,
          price: a.price,
        }));
        optionsSource = "fallback";
      } else {
        variants = [];
        addOns = [];
        optionsSource = "none";
      }
    }

    const defaultVariant = variants.find((v) => v.isDefault) ?? variants[0];
    const originalDisplayPrice = defaultVariant
      ? defaultVariant.originalPrice
      : basePriceNum;
    const displayPrice = defaultVariant
      ? defaultVariant.price
      : applyDiscount(basePriceNum, discountRule);

    // Cross-sell / additional items (Ice Cream, Oreo, Kit Kat, Brownie, Add Small Fries + Masala Coke)
    // remain orderable in `addOns`, but do NOT force a fake customization card!
    const hasRealCustomizationAddOns = addOns.some((a) => !isAdditionalUpsellAddOn(a));
    const requiresCustomization = variants.length > 1 || hasRealCustomizationAddOns;

    transformedItems.push({
      id: item.id,
      categoryId: item.categoryId,
      categorySlug: item.category.slug,
      name: item.name,
      isVeg: item.itemType === "VEG",
      isBestSeller: item.isBestSeller,
      basePrice: basePriceNum,
      displayPrice,
      originalDisplayPrice,
      hasVariants: variants.length > 0,
      hasAddOns: addOns.length > 0,
      hasCustomization: requiresCustomization,
      requiresCustomization,
      optionsSource,
      ...(discountInfo ? { discount: discountInfo } : {}),
      variants,
      addOns,
    });
  }

  // 3. De-duplicate items by name within the same category (keep higher price, matching menu/page.tsx)
  const uniqueItemsMap = new Map<string, MenuContextItem>();
  for (const item of transformedItems) {
    const key = `${item.name.toLowerCase().trim()}-${item.categoryId}`;
    const existing = uniqueItemsMap.get(key);
    if (!existing || item.displayPrice > existing.displayPrice) {
      uniqueItemsMap.set(key, item);
    }
  }

  const finalItems = Array.from(uniqueItemsMap.values());
  // Keep only categories that contain at least 1 live available item so Gemini
  // and quick chips never point to empty/legacy categories ("Test Category", "General", etc.)
  const populatedCategoryIds = new Set(finalItems.map((i) => i.categoryId));
  const populatedCategories = activeCategories
    .filter((c) => populatedCategoryIds.has(c.id))
    .map((c) => ({ ...c, name: c.name.trim() }));
  const now = new Date();
  const cachedAt = now.toISOString();
  const expiresAt = new Date(now.getTime() + MENU_FRESH_TTL_MS).toISOString();

  const ctx: LiveMenuContext = {
    categories: populatedCategories,
    offScheduleCategories,
    items: finalItems,
    unavailableItems,
    unavailableVariants,
    synonyms,
    istTimestamp: {
      dateStr: ist.dateStr,
      timeStr: ist.timeStr,
      day: ist.day,
      hour: ist.hour,
      minute: ist.minute,
      greeting: getISTGreeting(ist.hour),
    },
    estimatedTokens: 0,
    cacheHit: false,
    cachedAt,
    expiresAt,
    updatedAt: cachedAt,
  };

  ctx.estimatedTokens = Math.ceil(formatMenuForPrompt(ctx).length / 4);
  return ctx;
}

/**
 * Fast item lookup helper for Layer 4 deterministic validation.
 */
export function lookupMenuItem(
  ctx: LiveMenuContext,
  menuItemId: string
): MenuContextItem | undefined {
  return ctx.items.find((item) => item.id === menuItemId);
}

/**
 * Finds up to `count` strictly available, on-schedule similar menu items.
 * Prefers same-category & keyword-matching items first, then falls back to popular active items.
 */
export function findSimilarAvailableItems(
  target: string | { name: string; categorySlug?: string },
  ctx: LiveMenuContext,
  count = 2
): MenuContextItem[] {
  const targetName = typeof target === "string" ? target : target.name;
  const targetCat = typeof target === "string" ? undefined : target.categorySlug?.toLowerCase();
  const activeCatSlugs = new Set(ctx.categories.map((c) => c.slug.toLowerCase()));
  const unavailNames = new Set(ctx.unavailableItems.map((u) => u.name.toLowerCase()));

  const keywords = targetName
    .toLowerCase()
    .split(/[^a-z0-9\u0900-\u097F]+/u)
    .filter((t) => t.length >= 3);

  const eligible = ctx.items.filter(
    (item) =>
      activeCatSlugs.has(item.categorySlug.toLowerCase()) &&
      !unavailNames.has(item.name.toLowerCase()) &&
      item.name.toLowerCase() !== targetName.toLowerCase()
  );

  const scored = eligible.map((item) => {
    let score = 0;
    const lowerName = item.name.toLowerCase();
    if (targetCat && item.categorySlug.toLowerCase() === targetCat) score += 10;
    for (const kw of keywords) {
      if (lowerName.includes(kw)) score += 6;
      if (item.categorySlug.toLowerCase().includes(kw)) score += 4;
    }
    if (item.isBestSeller) score += 2;
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score || a.item.displayPrice - b.item.displayPrice);
  return scored.slice(0, count).map((s) => s.item);
}

function triggerBackgroundMenuRefresh(): void {
  if (inFlightPromise || !cacheState) return;
  const staleFallback = cacheState.data;
  inFlightPromise = fetchLiveMenuFromDB()
    .then((data) => {
      const finishedAt = Date.now();
      cacheState = {
        data,
        cachedAtMs: finishedAt,
        freshUntilMs: finishedAt + MENU_FRESH_TTL_MS,
        staleUntilMs: finishedAt + MENU_STALE_TTL_MS,
      };
      return { ...data, cacheHit: false };
    })
    .catch(() => {
      // Keep serving previous stale snapshot on transient background refresh failures
      return cacheState ? cacheState.data : staleFallback;
    })
    .finally(() => {
      inFlightPromise = null;
    });
}

/**
 * Loads the live PostgreSQL menu context with Stale-While-Revalidate (SWR):
 * - <= 60s: instant fresh RAM hit (0ms)
 * - 60s..300s: instant stale RAM hit (0ms) + non-blocking background DB refresh
 * - empty or > 300s: blocking DB fetch with single-flight stampede protection
 */
export async function getLiveMenuContext(
  forceRefresh = false
): Promise<LiveMenuContext> {
  const now = Date.now();
  const currentIst = getISTDateTime();

  const sameIstHour =
    cacheState !== null &&
    cacheState.data.istTimestamp.dateStr === currentIst.dateStr &&
    cacheState.data.istTimestamp.hour === currentIst.hour;

  if (!forceRefresh && cacheState && sameIstHour) {
    if (now < cacheState.freshUntilMs) {
      return { ...cacheState.data, cacheHit: true };
    }
    if (now < cacheState.staleUntilMs) {
      // Serve immediately in 0ms while refreshing silently in background!
      triggerBackgroundMenuRefresh();
      return { ...cacheState.data, cacheHit: true };
    }
  }

  if (!forceRefresh && inFlightPromise) {
    return inFlightPromise;
  }

  inFlightPromise = fetchLiveMenuFromDB()
    .then((data) => {
      const finishedAt = Date.now();
      cacheState = {
        data,
        cachedAtMs: finishedAt,
        freshUntilMs: finishedAt + MENU_FRESH_TTL_MS,
        staleUntilMs: finishedAt + MENU_STALE_TTL_MS,
      };
      return { ...data, cacheHit: false };
    })
    .finally(() => {
      inFlightPromise = null;
    });

  return inFlightPromise;
}

/**
 * Clears the in-memory menu context cache (useful for tests or manual refresh).
 */
export function invalidateMenuContextCache(): void {
  cacheState = null;
  inFlightPromise = null;
}

export interface MenuPromptAliasMap {
  catSlugToAlias: Map<string, string>;
  aliasToCatSlug: Map<string, string>;
  itemIdToAlias: Map<string, string>;
  aliasToItemId: Map<string, string>;
  variantIdToAlias: Map<string, string>;
  aliasToVariantId: Map<string, string>;
  addOnIdToAlias: Map<string, string>;
  aliasToAddOnId: Map<string, string>;
  addOnIdToName: Map<string, string>;
}

/**
 * Deterministic short-alias map (c1, i1, v1, a1) derived purely from LiveMenuContext.
 * Eliminates repeated 36-char hex UUIDs from the Gemini prompt (~25x token reduction!)
 * while rehydrating tool calls back to exact DB UUIDs before server-side validation.
 */
export function buildMenuPromptAliasMap(menuContext: LiveMenuContext): MenuPromptAliasMap {
  const catSlugToAlias = new Map<string, string>();
  const aliasToCatSlug = new Map<string, string>();
  const itemIdToAlias = new Map<string, string>();
  const aliasToItemId = new Map<string, string>();
  const variantIdToAlias = new Map<string, string>();
  const aliasToVariantId = new Map<string, string>();
  const addOnIdToAlias = new Map<string, string>();
  const aliasToAddOnId = new Map<string, string>();
  const addOnIdToName = new Map<string, string>();

  let catSeq = 1;
  for (const c of menuContext.categories) {
    if (!catSlugToAlias.has(c.slug)) {
      const alias = `c${catSeq++}`;
      catSlugToAlias.set(c.slug, alias);
      aliasToCatSlug.set(alias, c.slug);
    }
  }

  let itemSeq = 1;
  let variantSeq = 1;
  let addOnSeq = 1;
  for (const item of menuContext.items) {
    if (!itemIdToAlias.has(item.id)) {
      const alias = `i${itemSeq++}`;
      itemIdToAlias.set(item.id, alias);
      aliasToItemId.set(alias, item.id);
    }
    for (const v of item.variants) {
      if (!variantIdToAlias.has(v.id)) {
        const alias = `v${variantSeq++}`;
        variantIdToAlias.set(v.id, alias);
        aliasToVariantId.set(alias, v.id);
      }
    }
    for (const a of item.addOns) {
      if (!addOnIdToAlias.has(a.id)) {
        const alias = `a${addOnSeq++}`;
        addOnIdToAlias.set(a.id, alias);
        aliasToAddOnId.set(alias, a.id);
        addOnIdToName.set(a.id, a.name);
      }
    }
  }

  return {
    catSlugToAlias,
    aliasToCatSlug,
    itemIdToAlias,
    aliasToItemId,
    variantIdToAlias,
    aliasToVariantId,
    addOnIdToAlias,
    aliasToAddOnId,
    addOnIdToName,
  };
}

/**
 * Rehydrates compact prompt aliases (c1, i1, v1, a1) back to authoritative DB IDs/slugs.
 * Leaves any already-real UUIDs/slugs untouched for backward compatibility.
 */
export function rehydrateToolCallAliases(
  toolCalls: Array<{ name: string; args?: Record<string, unknown> }>,
  menuContext: LiveMenuContext
): Array<{ name: string; args: Record<string, unknown> }> {
  const aliases = buildMenuPromptAliasMap(menuContext);
  return toolCalls.map((tc) => {
    const args = { ...(tc.args ?? {}) };
    if (tc.name === "filterMenu" && typeof args.categorySlug === "string") {
      args.categorySlug = aliases.aliasToCatSlug.get(args.categorySlug) ?? args.categorySlug;
    }
    if (
      (tc.name === "openItemOptions" || tc.name === "addToCart") &&
      typeof args.menuItemId === "string"
    ) {
      args.menuItemId = aliases.aliasToItemId.get(args.menuItemId) ?? args.menuItemId;
    }
    if (tc.name === "addToCart") {
      if (typeof args.variantId === "string") {
        args.variantId = aliases.aliasToVariantId.get(args.variantId) ?? args.variantId;
      }
      if (Array.isArray(args.addOns)) {
        args.addOns = args.addOns.map((entry) => {
          if (!entry || typeof entry !== "object") return entry;
          const rec = { ...(entry as Record<string, unknown>) };
          if (typeof rec.id === "string") {
            rec.id = aliases.aliasToAddOnId.get(rec.id) ?? rec.id;
          }
          return rec;
        });
      }
    }
    return { ...tc, args };
  });
}

/**
 * Produces an ultra-compact token-efficient menu string (~3,000-6,000 tokens instead of ~133,000!)
 * using deterministic short aliases (c1/i1/v1/a1) and deduplicated add-on templates (G1, G2...),
 * preserving [NO_OPTIONS] flags, active discounts, variant pricing, and unavailable names.
 */
export function formatMenuForPrompt(menuContext: LiveMenuContext): string {
  const aliases = buildMenuPromptAliasMap(menuContext);

  const catLine = menuContext.categories
    .map((c) => `${aliases.catSlugToAlias.get(c.slug) ?? c.slug}:${c.name}`)
    .join(" | ");

  const addOnDictLine =
    aliases.addOnIdToAlias.size > 0
      ? `\nADDONS: ${Array.from(aliases.addOnIdToAlias.entries())
          .map(([id, alias]) => `${alias}:${aliases.addOnIdToName.get(id) ?? id}`)
          .join(" | ")}`
      : "";

  const addOnIdToReadableName = new Map<string, string>();
  for (const [id] of aliases.addOnIdToAlias.entries()) {
    addOnIdToReadableName.set(id, aliases.addOnIdToName.get(id) ?? id);
  }

  const groupSigToKey = new Map<string, string>();
  const groupDefs: string[] = [];
  let groupSeq = 1;

  const getAddOnGroupKey = (item: MenuContextItem): string => {
    if (item.addOns.length === 0) return "";
    const sig = item.addOns
      .map(
        (a) =>
          `${aliases.addOnIdToAlias.get(a.id) ?? a.id}${
            a.variantName ? `@${a.variantName}` : ""
          }:${a.price}`
      )
      .join(",");
    let key = groupSigToKey.get(sig);
    if (!key) {
      key = `G${groupSeq++}`;
      groupSigToKey.set(sig, key);
      const readableList = item.addOns
        .slice(0, 12)
        .map(
          (a) =>
            `${aliases.addOnIdToAlias.get(a.id) ?? a.id} ${a.name}${
              a.variantName ? ` (${a.variantName})` : ""
            } ₹${a.price}`
        )
        .join(", ");
      const overflow = item.addOns.length > 12 ? ` (+${item.addOns.length - 12} more)` : "";
      groupDefs.push(`Add-on Group ${key}: ${readableList}${overflow}`);
    }
    return key;
  };

  // Group items cleanly under readable CATEGORY headers while preserving static-prefix caching
  const itemsByCatSlug = new Map<string, MenuContextItem[]>();
  for (const item of menuContext.items) {
    const arr = itemsByCatSlug.get(item.categorySlug) ?? [];
    arr.push(item);
    itemsByCatSlug.set(item.categorySlug, arr);
  }

  const catSections: string[] = [];
  for (const cat of menuContext.categories) {
    const catItems = itemsByCatSlug.get(cat.slug);
    if (!catItems || catItems.length === 0) continue;
    const catAlias = aliases.catSlugToAlias.get(cat.slug) ?? cat.slug;
    const lines = catItems.map((item) => {
      const itemAlias = aliases.itemIdToAlias.get(item.id) ?? item.id;
      const tag = `${item.isVeg ? "Veg" : "Non-Veg"}${item.isBestSeller ? ", BestSeller" : ""}`;
      const disc = item.discount
        ? ` (was ₹${item.originalDisplayPrice}, ${
            item.discount.type === "percentage"
              ? `${item.discount.value}% OFF`
              : `₹${item.discount.value} OFF`
          })`
        : "";
      if (!item.requiresCustomization && item.variants.length === 0) {
        return `- [${itemAlias}] ${item.name} | ${tag} | Price: ₹${item.displayPrice}${disc} [NO_OPTIONS]`;
      }
      const vPart =
        item.variants.length > 0
          ? ` | Sizes: ${item.variants
              .map((v) => `${v.name} [${aliases.variantIdToAlias.get(v.id) ?? v.id}] ₹${v.price}`)
              .join(", ")}`
          : ` | Price: ₹${item.displayPrice}`;
      const gKey = getAddOnGroupKey(item);
      const aPart = gKey ? ` | Add-ons: Group ${gKey}` : "";
      const optFlag = !item.requiresCustomization ? " [NO_OPTIONS]" : "";
      return `- [${itemAlias}] ${item.name} | ${tag}${disc}${vPart}${aPart}${optFlag}`;
    });
    catSections.push(`=== CATEGORY [${catAlias}]: ${cat.name} ===\n${lines.join("\n")}`);
  }
  const itemLines = catSections;

  const groupSection =
    groupDefs.length > 0 ? `\nADDON_GROUPS:\n${groupDefs.join("\n")}` : "";

  const unavailLine =
    menuContext.unavailableItems.length > 0
      ? `\nUNAVAILABLE_OR_OFF_SCHEDULE: ${menuContext.unavailableItems
          .map((u) => `${u.name}(${u.reason})`)
          .join(", ")}`
      : "";

  const offCatLine =
    menuContext.offScheduleCategories.length > 0
      ? `\nOFF_SCHEDULE_CATEGORIES: ${menuContext.offScheduleCategories
          .map((c) => c.name)
          .join(", ")}`
      : "";

  // Volatile IST date/time MUST stay OUT of the static menu prefix so Gemini's
  // implicit prefix cache hits identically across minutes!
  return `ID_FORMAT: Use exact short IDs (c1, i1, v1, a1) from below in tool calls; server maps them to DB IDs automatically.
CATS: ${catLine}${addOnDictLine}${groupSection}
ITEMS:
${itemLines.join("\n")}${offCatLine}${unavailLine}`;
}
