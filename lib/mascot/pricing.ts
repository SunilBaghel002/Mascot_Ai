import type { LiveMenuContext, MenuContextItem } from "./menuContext";

export interface SelectedAddOnInput {
  addOnId: string;
  quantity?: number;
}

export interface PricedAddOnLine {
  addOnId: string;
  id: string;
  name: string;
  addonGroup: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface AuthoritativeLinePriceResult {
  menuItemId: string;
  itemName: string;
  variantId: string | null;
  variantName: string | null;
  baseVariantPrice: number;
  effectiveVariantPrice: number;
  addOns: PricedAddOnLine[];
  rejectedAddOnIds: string[];
  addOnsUnitTotal: number;
  unitPrice: number;
  itemQuantity: number;
  lineTotal: number;
}

/**
 * Shared variant key normalizer with 100% parity to ItemCustomizationModal.tsx.
 * Maps "regular" -> "small" after trimming and lowercasing.
 */
export function normalizeVariantKey(name?: string | null): string {
  const clean = (name ?? "").trim().toLowerCase();
  if (!clean) return "";
  if (clean === "regular") return "small";
  // Handle labels like "Regular (Serves 1)"
  if (clean.startsWith("regular ")) return "small";
  return clean;
}

/**
 * Resolves the exact authoritative add-on unit price for a given (menuItem, variantName, addOnId).
 * Precedence:
 *   1) Variant-specific MenuItemAddOn row matching normalizeVariantKey(variantName)
 *   2) Generic MenuItemAddOn row (variantName null or "")
 * Price uses strict nullish coalescing (priceOverride ?? base price) — handles 0 properly.
 * Returns null if the add-on is NOT compatible with this item + variant.
 */
export function resolveVariantAddOnPrice(
  menuItem: MenuContextItem,
  variantName: string | null | undefined,
  addOnId: string
): { id: string; name: string; addonGroup: string; unitPrice: number } | null {
  const normalizedTarget = normalizeVariantKey(variantName);
  const matchingById = menuItem.addOns.filter((a) => a.id === addOnId);
  if (matchingById.length === 0) return null;

  if (normalizedTarget) {
    const exactVariantRow = matchingById.find(
      (a) => a.variantName && normalizeVariantKey(a.variantName) === normalizedTarget
    );
    if (exactVariantRow) {
      return {
        id: exactVariantRow.id,
        name: exactVariantRow.name,
        addonGroup: exactVariantRow.addonGroup,
        unitPrice: Math.round((exactVariantRow.price ?? 0) * 100) / 100,
      };
    }
  }

  const genericRow = matchingById.find(
    (a) => !a.variantName || a.variantName.trim() === ""
  );
  if (genericRow) {
    return {
      id: genericRow.id,
      name: genericRow.name,
      addonGroup: genericRow.addonGroup,
      unitPrice: Math.round((genericRow.price ?? 0) * 100) / 100,
    };
  }

  return null;
}

/**
 * Lists all compatible add-ons for (menuItem, variantName) deduplicated by addOnId,
 * with exact variant-specific unit prices.
 */
export function getPricedCompatibleAddOns(
  menuItem: MenuContextItem,
  variantName?: string | null
): Array<{ addOnId: string; name: string; addonGroup: string; unitPrice: number }> {
  const seen = new Set<string>();
  const out: Array<{ addOnId: string; name: string; addonGroup: string; unitPrice: number }> = [];
  for (const ao of menuItem.addOns) {
    if (seen.has(ao.id)) continue;
    const resolved = resolveVariantAddOnPrice(menuItem, variantName, ao.id);
    if (!resolved) continue;
    seen.add(ao.id);
    out.push({
      addOnId: resolved.id,
      name: resolved.name,
      addonGroup: resolved.addonGroup,
      unitPrice: resolved.unitPrice,
    });
  }
  return out;
}

/**
 * Formats an add-on cleanly for UI cards, cart drawer, bill summary, and Hindi/Hinglish readback.
 */
export function formatAddOnDisplayLabel(name: string, quantity: number, unitPrice: number): string {
  const qty = Math.max(1, Math.min(5, Math.round(quantity || 1)));
  const total = Math.round(unitPrice * qty * 100) / 100;
  if (qty === 1) return `${name} (₹${total})`;
  if (qty === 2) return `Double ${name} ×2 (₹${total})`;
  return `${name} ×${qty} (₹${total})`;
}

/**
 * Single-source authoritative line price calculator shared across validators,
 * customizationQueue, menuQuery, cart store, and UI cards.
 * Note: variant.price is ALWAYS the FULL variant price (never a delta).
 */
export function calculateAuthoritativeLinePrice(params: {
  menuItem: MenuContextItem;
  variantId?: string | null;
  selectedAddOns?: SelectedAddOnInput[];
  itemQuantity?: number;
}): AuthoritativeLinePriceResult {
  const { menuItem, variantId, selectedAddOns = [] } = params;
  const itemQuantity = Math.max(1, Math.min(20, Math.round(params.itemQuantity ?? 1)));

  const matchedVariant = variantId
    ? menuItem.variants.find((v) => v.id === variantId) ?? null
    : menuItem.variants.length === 1
      ? menuItem.variants[0] ?? null
      : null;

  const baseVariantPrice = matchedVariant
    ? matchedVariant.originalPrice ?? matchedVariant.price
    : menuItem.originalDisplayPrice ?? menuItem.basePrice;
  const effectiveVariantPrice = matchedVariant
    ? matchedVariant.price
    : menuItem.displayPrice;

  const pricedAddOns: PricedAddOnLine[] = [];
  const rejectedAddOnIds: string[] = [];

  for (const sel of selectedAddOns) {
    const qty = Math.max(1, Math.min(5, Math.round(sel.quantity ?? 1)));
    const resolved = resolveVariantAddOnPrice(
      menuItem,
      matchedVariant?.name ?? null,
      sel.addOnId
    );
    if (!resolved) {
      rejectedAddOnIds.push(sel.addOnId);
      continue;
    }
    const existing = pricedAddOns.find((p) => p.addOnId === resolved.id);
    if (existing) {
      existing.quantity = Math.min(5, existing.quantity + qty);
      existing.lineTotal = Math.round(existing.unitPrice * existing.quantity * 100) / 100;
    } else {
      pricedAddOns.push({
        addOnId: resolved.id,
        id: resolved.id,
        name: resolved.name,
        addonGroup: resolved.addonGroup,
        quantity: qty,
        unitPrice: resolved.unitPrice,
        lineTotal: Math.round(resolved.unitPrice * qty * 100) / 100,
      });
    }
  }

  const addOnsUnitTotal =
    Math.round(pricedAddOns.reduce((sum, a) => sum + a.lineTotal, 0) * 100) / 100;
  const unitPrice = Math.round((effectiveVariantPrice + addOnsUnitTotal) * 100) / 100;
  const lineTotal = Math.round(unitPrice * itemQuantity * 100) / 100;

  return {
    menuItemId: menuItem.id,
    itemName: menuItem.name,
    variantId: matchedVariant?.id ?? null,
    variantName: matchedVariant?.name ?? null,
    baseVariantPrice: Math.round(baseVariantPrice * 100) / 100,
    effectiveVariantPrice: Math.round(effectiveVariantPrice * 100) / 100,
    addOns: pricedAddOns,
    rejectedAddOnIds,
    addOnsUnitTotal,
    unitPrice,
    itemQuantity,
    lineTotal,
  };
}

const ADDITIONAL_UPSELL_NAME_REGEX =
  /\b(?:ice\s*cream|sundae|oreo|kit\s*kat|brownie|lava|cake|pastry|gulab|cold\s*coffee|shake|coke|pepsi|sprite|fanta|thums|masala\s*coke|french\s*fries|small\s*fries|fries|drink|beverage|combo|meal|water|mojito|mocktail|add\s+small)\b/i;

const ADDITIONAL_UPSELL_GROUP_REGEX =
  /\b(?:add\s*on\s*cold|upsell|additional|cross[\s-]*sell|pairing|make\s*it\s*a\s*meal)\b/i;

/**
 * Distinguishes cross-sell/additional items (Ice Cream, Oreo, Kit Kat, Brownie,
 * Fries + Masala Coke, Cold Coffee) from true in-item customizations (toppings,
 * crust, Extra Cheese, Cheese Slice, Butter).
 */
export function isAdditionalUpsellAddOn(addOn: {
  name: string;
  addonGroup?: string | null;
}): boolean {
  const name = addOn.name.trim();
  const group = (addOn.addonGroup ?? "").trim();
  if (ADDITIONAL_UPSELL_NAME_REGEX.test(name)) return true;
  if (ADDITIONAL_UPSELL_GROUP_REGEX.test(group)) return true;
  return false;
}

/**
 * Splits an item's add-ons into true in-item customizations vs optional additional pairings.
 */
export function partitionItemAddOns<T extends { name: string; addonGroup?: string | null }>(
  addOns: T[]
): { customizations: T[]; additionals: T[] } {
  const customizations: T[] = [];
  const additionals: T[] = [];
  for (const ao of addOns) {
    if (isAdditionalUpsellAddOn(ao)) additionals.push(ao);
    else customizations.push(ao);
  }
  return { customizations, additionals };
}

/**
 * Helper to look up a live menu item by UUID.
 */
export function findLiveMenuItem(
  menuContext: LiveMenuContext,
  menuItemId: string
): MenuContextItem | undefined {
  return menuContext.items.find((i) => i.id === menuItemId);
}
