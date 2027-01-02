import type { LiveMenuContext, MenuContextItem } from "./menuContext";
import {
  calculateAuthoritativeLinePrice,
  getPricedCompatibleAddOns,
  normalizeVariantKey,
  type AuthoritativeLinePriceResult,
} from "./pricing";

export interface MenuCriteriaQuery {
  category?: string;
  itemSort?: "most_expensive" | "cheapest";
  variantPreference?: "most_expensive" | "cheapest" | "small" | "medium" | "large";
  requireAddOnsAvailable?: boolean;
  minAddOnCount?: number;
  addOnSelection?: {
    mode: "most_expensive" | "cheapest" | "all" | "named";
    count?: number;
    names?: string[];
    quantity: number;
  };
  itemQuantity?: number;
  action: "recommend" | "add_to_cart" | "queue_customize";
}

export interface ResolvedMenuCriteriaResult {
  menuItem: MenuContextItem;
  variantId: string | null;
  variantName: string | null;
  pricing: AuthoritativeLinePriceResult;
  action: MenuCriteriaQuery["action"];
  summaryHindi: string;
}

function getVariantForPreference(
  item: MenuContextItem,
  pref?: MenuCriteriaQuery["variantPreference"]
): MenuContextItem["variants"][number] | null {
  if (item.variants.length === 0) return null;
  if (item.variants.length === 1) return item.variants[0]!;

  if (pref === "most_expensive") {
    return [...item.variants].sort((a, b) => b.price - a.price)[0]!;
  }
  if (pref === "cheapest") {
    return [...item.variants].sort((a, b) => a.price - b.price)[0]!;
  }
  if (pref === "small" || pref === "medium" || pref === "large") {
    const target = normalizeVariantKey(pref);
    const exact = item.variants.find(
      (v) => normalizeVariantKey(v.name) === target || v.name.toLowerCase().includes(pref)
    );
    if (exact) return exact;
  }

  // Default to highest-priced when comparing "most_expensive" item, otherwise default/lowest
  return item.variants.find((v) => v.isDefault) ?? item.variants[0]!;
}

function getComparableItemPrice(
  item: MenuContextItem,
  variantPref?: MenuCriteriaQuery["variantPreference"]
): number {
  const chosenVariant = getVariantForPreference(item, variantPref);
  if (chosenVariant) return chosenVariant.price;
  return item.displayPrice;
}

/**
 * Deterministic server-side catalog query engine for multi-step & price-based queries
 * (e.g. "most expensive pizza with most expensive add-ons, double quantity").
 * Offloads ALL sorting/filtering/math from the LLM to exact TypeScript over live DB menu.
 */
export function resolveMenuCriteriaOrder(
  menuContext: LiveMenuContext,
  criteria: MenuCriteriaQuery
): ResolvedMenuCriteriaResult | null {
  const catLower = (criteria.category ?? "").trim().toLowerCase();

  let candidates = menuContext.items.filter((item) => {
    if (!catLower) return true;
    const slug = item.categorySlug.toLowerCase();
    const cat = menuContext.categories.find((c) => c.id === item.categoryId);
    const catName = (cat?.name ?? "").toLowerCase();
    return (
      slug === catLower ||
      slug.includes(catLower) ||
      catName.includes(catLower) ||
      (catLower === "drinks" && slug.includes("beverage")) ||
      (catLower === "burger" && slug.includes("burger"))
    );
  });

  if (candidates.length === 0) return null;

  if (criteria.requireAddOnsAvailable) {
    const withAddOns = candidates.filter((i) => i.addOns.length > 0);
    if (withAddOns.length > 0) candidates = withAddOns;
  }

  if (criteria.minAddOnCount && criteria.minAddOnCount > 0) {
    const enough = candidates.filter(
      (i) => getPricedCompatibleAddOns(i).length >= criteria.minAddOnCount!
    );
    if (enough.length > 0) candidates = enough;
  }

  const effectiveVariantPref =
    criteria.variantPreference ??
    (criteria.itemSort === "most_expensive"
      ? "most_expensive"
      : criteria.itemSort === "cheapest"
        ? "cheapest"
        : undefined);

  // Deterministic price sort (tie-break: more add-ons if addOnSelection asked, else alphabetical)
  const sorted = [...candidates].sort((a, b) => {
    const priceA = getComparableItemPrice(a, effectiveVariantPref);
    const priceB = getComparableItemPrice(b, effectiveVariantPref);
    if (priceA !== priceB) {
      return criteria.itemSort === "cheapest" ? priceA - priceB : priceB - priceA;
    }
    if (criteria.addOnSelection) {
      const aoDiff = getPricedCompatibleAddOns(b).length - getPricedCompatibleAddOns(a).length;
      if (aoDiff !== 0) return aoDiff;
    }
    return a.name.localeCompare(b.name);
  });

  const chosenItem = sorted[0];
  if (!chosenItem) return null;

  const chosenVariant = getVariantForPreference(chosenItem, effectiveVariantPref);
  const compatibleAddOns = getPricedCompatibleAddOns(chosenItem, chosenVariant?.name ?? null);
  const addOnQty = Math.max(1, Math.min(5, Math.round(criteria.addOnSelection?.quantity ?? 1)));

  let selectedAddOnInputs: Array<{ addOnId: string; quantity: number }> = [];
  if (criteria.addOnSelection && compatibleAddOns.length > 0) {
    const mode = criteria.addOnSelection.mode;
    if (mode === "most_expensive") {
      const count = Math.max(1, Math.min(compatibleAddOns.length, criteria.addOnSelection.count ?? 1));
      const byPriceDesc = [...compatibleAddOns].sort((a, b) => b.unitPrice - a.unitPrice);
      selectedAddOnInputs = byPriceDesc.slice(0, count).map((a) => ({
        addOnId: a.addOnId,
        quantity: addOnQty,
      }));
    } else if (mode === "cheapest") {
      const count = Math.max(1, Math.min(compatibleAddOns.length, criteria.addOnSelection.count ?? 1));
      const byPriceAsc = [...compatibleAddOns].sort((a, b) => a.unitPrice - b.unitPrice);
      selectedAddOnInputs = byPriceAsc.slice(0, count).map((a) => ({
        addOnId: a.addOnId,
        quantity: addOnQty,
      }));
    } else if (mode === "all") {
      selectedAddOnInputs = compatibleAddOns.map((a) => ({
        addOnId: a.addOnId,
        quantity: addOnQty,
      }));
    } else if (mode === "named" && criteria.addOnSelection.names?.length) {
      const lowerNames = criteria.addOnSelection.names.map((n) => n.toLowerCase());
      selectedAddOnInputs = compatibleAddOns
        .filter((a) =>
          lowerNames.some((n) => a.name.toLowerCase().includes(n) || n.includes(a.name.toLowerCase()))
        )
        .map((a) => ({ addOnId: a.addOnId, quantity: addOnQty }));
    }
  }

  const pricing = calculateAuthoritativeLinePrice({
    menuItem: chosenItem,
    variantId: chosenVariant?.id ?? null,
    selectedAddOns: selectedAddOnInputs,
    itemQuantity: criteria.itemQuantity ?? 1,
  });

  const variantLabel = chosenVariant ? ` (${chosenVariant.name})` : "";
  const addOnLabel =
    pricing.addOns.length > 0
      ? ` + ${pricing.addOns
          .map((a) =>
            a.quantity === 2
              ? `Double ${a.name} ×2 (₹${a.lineTotal})`
              : a.quantity > 2
                ? `${a.name} ×${a.quantity} (₹${a.lineTotal})`
                : `${a.name} (₹${a.lineTotal})`
          )
          .join(", ")}`
      : "";

  const verb =
    criteria.action === "add_to_cart"
      ? "कार्ट में जोड़ दिया गया है"
      : criteria.action === "queue_customize"
        ? "कस्टमाइज़ेशन के लिए खोल दिया गया है"
        : "मेनू पर सबसे अच्छा विकल्प है";

  const summaryHindi = `जी, ${pricing.itemQuantity} ${chosenItem.name}${variantLabel}${addOnLabel} ${verb} (कुल ${pricing.lineTotal} रुपये)।`;

  return {
    menuItem: chosenItem,
    variantId: chosenVariant?.id ?? null,
    variantName: chosenVariant?.name ?? null,
    pricing,
    action: criteria.action,
    summaryHindi,
  };
}

/**
 * Convenience matcher for direct voice/text superlative queries (e.g. "most expensive pizza with
 * most expensive add-ons and double quantity") — used as a deterministic backup when the LLM
 * misses calling resolveMenuCriteriaOrder.
 */
export function detectPriceCriteriaFromTranscript(
  transcript: string
): MenuCriteriaQuery | null {
  const lower = transcript.toLowerCase();
  const isMostExp =
    /(most\s+expensive|costliest|highest\s+price|sabse\s+mehanga|sabse\s+mehnga|सबसे\s*महंगा|सबसे\s*महँगा)/i.test(
      lower
    );
  const isCheapest =
    /(cheapest|lowest\s+price|sabse\s+sasta|सबसे\s*सस्ता)/i.test(lower);
  if (!isMostExp && !isCheapest) return null;

  const category = /(pizza|पिज़्ज़ा|पिज्जा)/i.test(lower)
    ? "pizza"
    : /(burger|बर्गर)/i.test(lower)
      ? "burgers"
      : /(drink|beverage|coffee|coke|ड्रिंक|कॉफ़ी)/i.test(lower)
        ? "beverages"
        : undefined;

  const mentionsAddOns = /(add[\s-]*ons?|toppings?|extra|ऐड[\s-]*ऑन|टॉपिंग)/i.test(lower);
  const isDouble = /(double|2x|twice|do\s+baar|डबल|दोगुना)/i.test(lower);
  const isTriple = /(triple|3x|teen\s+baar|ट्रिपल)/i.test(lower);
  const addOnQty = isTriple ? 3 : isDouble ? 2 : 1;

  const wantsAdd =
    /(add\s+(it|to\s+cart)|cart\s+mein|de\s+do|order\s+kar|daal\s+do|जोड़\s*दो|ऐड\s*कर|डाल\s*दो|दे\s*दो)/i.test(
      lower
    );

  const countMatch = lower.match(/(?:top\s+|best\s+)?([1-4])\s+(?:most\s+expensive\s+)?add[\s-]*ons?/i);
  const addOnCount = countMatch
    ? Number(countMatch[1])
    : /(?:add[\s-]*ons|toppings)/i.test(lower) && /most\s+expensive/i.test(lower)
      ? 2 // plural "most expensive add-ons"
      : 1;

  return {
    category,
    itemSort: isCheapest ? "cheapest" : "most_expensive",
    variantPreference: isCheapest ? "cheapest" : "most_expensive",
    requireAddOnsAvailable: mentionsAddOns,
    ...(mentionsAddOns
      ? {
          addOnSelection: {
            mode: isCheapest ? "cheapest" : "most_expensive",
            count: addOnCount,
            quantity: addOnQty,
          },
        }
      : {}),
    itemQuantity: 1,
    action: wantsAdd ? "add_to_cart" : "recommend",
  };
}
