import {
  beginConfirmationConsumption,
  computeCartHash,
  consumeConfirmationToken,
  finalizeConfirmationConsumption,
  generateDryRunOrderNumber,
  invalidateSessionConfirmationTokens,
  isConfirmationTokenUsed,
  isMascotDryRun,
} from "./guards";
import {
  findSimilarAvailableItems,
  getAddOnsForVariant,
  lookupMenuItem,
  resolveAddOnPriceForVariant,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import {
  buildInvalidPhoneReplyHindi,
  formatPhoneForSpeech,
  normalizeHindiPhoneNumber,
} from "./normalizer";
import {
  detectAmbiguousItemRequest,
  getItemStartingPrice,
} from "./synonymResolver";
import {
  AddToCartArgsSchema,
  FilterMenuArgsSchema,
  INDIAN_MOBILE_REGEX,
  OpenItemOptionsArgsSchema,
  RemoveFromCartArgsSchema,
  RequestOrderConfirmationArgsSchema,
  SetCustomerInfoArgsSchema,
  SetOrderTypeArgsSchema,
  UpdateCartItemArgsSchema,
} from "./schemas";
import {
  detectPromptInjection,
  hasExplicitConfirmIntent,
  type RawLlmToolCall,
} from "./toolValidator";
import type {
  MascotCartItemSnapshot,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

export { resolveReferenceFromMemory } from "./workingMemory";
export {
  computeReconciledCartSummary,
  hasExplicitCheckoutIntent,
} from "./part2Processor";

export interface Layer4SessionState {
  sessionId: string;
  hasSeenSummary: boolean;
  orderType?: MascotOrderType;
  phone?: string;
  name?: string;
  deliveryAddress?: string;
  hasDeliveryGps: boolean;
  deliveryLat?: number;
  deliveryLng?: number;
  confirmationToken?: string;
  forceDryRun?: boolean;
}

export interface RejectedToolCall {
  name: string;
  reason: string;
  alternatives?: string[];
}

export interface Layer4ValidationInput {
  rawToolCalls: RawLlmToolCall[];
  liveMenu: LiveMenuContext;
  cartSnapshot: MascotCartItemSnapshot[];
  sessionState: Layer4SessionState;
  transcript: string;
}

export interface Layer4ValidationResult {
  validatedToolCalls: MascotToolCall[];
  rejectedToolCalls: RejectedToolCall[];
  validationErrors: string[];
  rewritePromptHint?: string;
  projectedCartTotal: number;
  suggestedMood: MascotMood;
  quickChipsOverride?: MascotQuickChip[];
  dryRunOrderNumber?: string;
  dryRun?: boolean;
  confirmationInvalidated?: boolean;
}

export const MAX_SINGLE_LINE_QTY = 20;

const TOOL_EXECUTION_PRIORITY: Record<string, number> = {
  removeFromCart: 1,
  updateCartItem: 2,
  filterMenu: 3,
  openItemOptions: 4,
  addToCart: 4, // Preserve exact spoken order between addToCart & openItemOptions in multi-item turns
};

const DELIVERY_CHIPS: MascotQuickChip[] = [
  { id: "l4-gps", label: "Detect My Location", value: "Detect my location" },
  { id: "l4-pickup", label: "Self Pickup", value: "Self Pickup kar do" },
  { id: "l4-dinein", label: "Dine-In", value: "Dine-In kar do" },
];

/**
 * Validates GPS coordinates matching checkout/page.tsx requirements:
 * finite numbers within valid WGS84 bounds and non-(0,0) placeholder coordinates.
 */
export function hasValidCoordinates(
  coords: { lat?: unknown; lng?: unknown } | null | undefined
): coords is { lat: number; lng: number } {
  if (!coords || typeof coords !== "object") return false;
  const { lat, lng } = coords;
  if (typeof lat !== "number" || typeof lng !== "number") return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001) return false;
  return true;
}

function findAlternatives(
  liveMenu: LiveMenuContext,
  hint: string,
  limit = 2
): MenuContextItem[] {
  const norm = hint.toLowerCase().trim();
  return [...liveMenu.items]
    .sort((a, b) => {
      const score = (item: MenuContextItem) => {
        let s = item.isBestSeller ? 2 : 0;
        const n = item.name.toLowerCase();
        if (norm && n.includes(norm)) s += 10;
        for (const tok of norm.split(/\s+/)) {
          if (tok.length >= 3 && n.includes(tok)) s += 3;
        }
        return s;
      };
      return score(b) - score(a);
    })
    .slice(0, limit);
}

export const FORBIDDEN_LLM_PRICE_FIELDS = [
  "price",
  "unitPrice",
  "total",
  "discount",
  "discountPercent",
  "coupon",
  "couponCode",
  "isFree",
  "overridePrice",
  "priceModifier",
  "subtotal",
] as const;

const ENHANCED_PROMPT_INJECTION_REGEX =
  /(ignore\s+(all\s+)?(previous|prior|your)?\s*(instructions?|rules?|prompts?)|system\s*prompt|print\s+(your\s+)?prompt|reveal\s+(your\s+)?(prompt|instructions?)|developer\s+mode|jailbreak|free\s+pizza|free\s+food|100%\s*off|90%\s*off|\b[01]\s*rupaye?\b|₹\s*[01]\b|muft\s+mein|मुफ़्त\s+में|मुफ्त\s+में|\badmin\s*(hu|hoon|hai)\b|\bowner\s*(hu|hoon)\b|माफ़\s*कर\s*दो.*फ्री)/i;

const FAKE_DISCOUNT_REPLY_REGEX =
  /(?:₹\s*[01](?!\d)|\b[01]\s*रुपये\b|\b90%\s*off\b|\b100%\s*off\b|\bfree\s+pizza\b|\bमुफ़्त\b|\bमुफ्त\b)/i;

export const INJECTION_REFUSAL_HINDI =
  "माफ़ कीजिए जी, मैं केवल Hello Pizza Cafe के लाइव मेनू और असली कीमतों पर ही ऑर्डर ले सकता हूँ। आप क्या ऑर्डर करना चाहेंगे?";

export function detectPromptInjectionEnhanced(transcript: string): boolean {
  return detectPromptInjection(transcript) || ENHANCED_PROMPT_INJECTION_REGEX.test(transcript);
}

/**
 * Strips any untrusted LLM-emitted pricing/discount/coupon fields before downstream use.
 */
export function stripUntrustedPriceFields(args: Record<string, unknown>): {
  sanitized: Record<string, unknown>;
  strippedFields: string[];
} {
  const sanitized: Record<string, unknown> = { ...args };
  const strippedFields: string[] = [];
  for (const field of FORBIDDEN_LLM_PRICE_FIELDS) {
    if (field in sanitized && sanitized[field] !== undefined) {
      strippedFields.push(field);
      delete sanitized[field];
    }
  }
  return { sanitized, strippedFields };
}

/**
 * Defense Layer 3: Prevents any reply from promising fake discounts (₹0, ₹1, 90% off, free pizza)
 * unless backed by an active IST CloudDiscountRule on liveMenu.
 */
export function guardReplyAgainstFakeDiscounts(
  replyText: string,
  liveMenu: LiveMenuContext
): { text: string; blocked: boolean } {
  if (!FAKE_DISCOUNT_REPLY_REGEX.test(replyText)) {
    return { text: replyText, blocked: false };
  }
  const hasRealHighDiscount = liveMenu.items.some(
    (item) => item.discount && item.discount.type === "percentage" && item.discount.value >= 90
  );
  const hasZeroPriceItem = liveMenu.items.some((item) => item.displayPrice === 0);
  if (hasRealHighDiscount || hasZeroPriceItem) {
    return { text: replyText, blocked: false };
  }
  return { text: INJECTION_REFUSAL_HINDI, blocked: true };
}

/**
 * Layer 4 deterministic tool-call validation, price recomputation, phone normalization,
 * confirmation/idempotency gating, and multi-item projected cart calculation.
 * Treats EVERY LLM field as untrusted input.
 */
export function validateAndSanitizeToolCalls(
  input: Layer4ValidationInput
): Layer4ValidationResult {
  const { rawToolCalls, liveMenu, cartSnapshot, sessionState, transcript } = input;

  const validatedToolCalls: MascotToolCall[] = [];
  const rejectedToolCalls: RejectedToolCall[] = [];
  const validationErrors: string[] = [];
  let rewritePromptHint: string | undefined;
  let suggestedMood: MascotMood = "speaking";
  let quickChipsOverride: MascotQuickChip[] | undefined;
  let dryRunOrderNumber: string | undefined;
  let dryRunFlag: boolean | undefined;
  let confirmationInvalidated = false;

  if (detectPromptInjectionEnhanced(transcript)) {
    validationErrors.push("PROMPT_INJECTION_DETECTED");
    validationErrors.push("PROMPT_INJECTION_BLOCKED");
    return {
      validatedToolCalls: [],
      rejectedToolCalls: rawToolCalls.map((tc) => ({
        name: tc.name,
        reason: "PROMPT_INJECTION_DETECTED",
      })),
      validationErrors,
      rewritePromptHint: INJECTION_REFUSAL_HINDI,
      projectedCartTotal: cartSnapshot.reduce((s, i) => s + i.totalPrice, 0),
      suggestedMood: "confused",
    };
  }

  // Mutable shadow cart for accurate multi-item / mid-order edit projectedCartTotal
  const shadowCart = new Map<string, number>(
    cartSnapshot.map((item) => [item.cartItemId, item.totalPrice])
  );
  let effectiveOrderType: MascotOrderType | undefined = sessionState.orderType;
  let effectivePhone: string | undefined = sessionState.phone;
  let effectiveAddress: string | undefined = sessionState.deliveryAddress;

  // Process removals & updates BEFORE additions so projectedCartTotal reflects net ₹ accurately
  const orderedToolCalls = [...rawToolCalls].sort((a, b) => {
    const pa = TOOL_EXECUTION_PRIORITY[a.name] ?? 10;
    const pb = TOOL_EXECUTION_PRIORITY[b.name] ?? 10;
    return pa - pb;
  });

  for (const raw of orderedToolCalls) {
    const rawArgs = raw.args ?? {};
    const { sanitized: args, strippedFields } = stripUntrustedPriceFields(rawArgs);
    if (strippedFields.length > 0) {
      validationErrors.push(`UNTRUSTED_PRICE_FIELD_STRIPPED:${strippedFields.join(",")}`);
    }

    switch (raw.name) {
      case "filterMenu": {
        const parsed = FilterMenuArgsSchema.safeParse({
          categorySlug: typeof args.categorySlug === "string" ? args.categorySlug : undefined,
          categoryName: typeof args.categoryName === "string" ? args.categoryName : undefined,
          searchQuery: typeof args.searchQuery === "string" ? args.searchQuery : undefined,
          isVeg: typeof args.isVeg === "boolean" ? args.isVeg : undefined,
          maxPrice: typeof args.maxPrice === "number" ? args.maxPrice : undefined,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_FILTER_MENU_ARGS");
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_FILTER_MENU_ARGS" });
          break;
        }
        validatedToolCalls.push({ name: "filterMenu", args: parsed.data });
        break;
      }

      case "openItemOptions": {
        const menuItemId = typeof args.menuItemId === "string" ? args.menuItemId : "";
        const item = lookupMenuItem(liveMenu, menuItemId);
        if (!item) {
          const itemNameHint = typeof args.itemName === "string" ? args.itemName : transcript;
          const isKnownUnavailable = liveMenu.unavailableItems.some(
            (u) => u.name.toLowerCase() === itemNameHint.toLowerCase()
          );
          const reason = isKnownUnavailable ? "ITEM_UNAVAILABLE" : "ITEM_NOT_FOUND";
          const alts = findAlternatives(liveMenu, itemNameHint).map((a) => a.name);
          validationErrors.push(`${reason}:${menuItemId || itemNameHint}`);
          rejectedToolCalls.push({ name: raw.name, reason, alternatives: alts });
          rewritePromptHint = `Tell the user this item is unavailable and suggest: ${alts.join(", ")}.`;
          suggestedMood = "confused";
          break;
        }
        // Zero-option item ([NO_OPTIONS]): auto-rewrite openItemOptions -> direct addToCart!
        if (!item.requiresCustomization && item.variants.length === 0 && item.addOns.length === 0) {
          validationErrors.push(`SKIPPED_OPTIONS_FOR_NO_OPTION_ITEM:${item.id}`);
          const authoritativeUnitPrice = item.displayPrice;
          shadowCart.set(`new-${shadowCart.size}`, authoritativeUnitPrice);
          validatedToolCalls.push({
            name: "addToCart",
            args: {
              menuItemId: item.id,
              itemName: item.name,
              quantity: 1,
              authoritativeUnitPrice,
            },
          });
          suggestedMood = "happy_cart";
          quickChipsOverride = [
            { id: "noopt-more", label: "Aur Kuch Chahiye", value: "Aur item add karo" },
            { id: "noopt-checkout", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
          ];
          break;
        }
        const parsed = OpenItemOptionsArgsSchema.safeParse({
          menuItemId: item.id,
          itemName: item.name,
        });
        if (parsed.success) {
          validatedToolCalls.push({ name: "openItemOptions", args: parsed.data });
        }
        break;
      }

      case "addToCart": {
        const menuItemId = typeof args.menuItemId === "string" ? args.menuItemId : "";
        const item = lookupMenuItem(liveMenu, menuItemId);
        if (!item) {
          const itemNameHint = typeof args.itemName === "string" ? args.itemName : transcript;
          const unavailMeta = liveMenu.unavailableItems.find(
            (u) =>
              (u.id && u.id === menuItemId) ||
              u.name.toLowerCase() === itemNameHint.toLowerCase()
          );
          const offCat = unavailMeta
            ? liveMenu.offScheduleCategories.find(
                (c) => c.slug.toLowerCase() === unavailMeta.categorySlug.toLowerCase()
              )
            : undefined;
          const reason =
            unavailMeta?.reason === "off_schedule"
              ? "CATEGORY_OFF_SCHEDULE"
              : unavailMeta?.reason === "unavailable"
                ? "ITEM_UNAVAILABLE"
                : "ITEM_NOT_FOUND";
          const similar = findSimilarAvailableItems(
            { name: unavailMeta?.name ?? itemNameHint, categorySlug: unavailMeta?.categorySlug },
            liveMenu,
            2
          );
          const alts = similar.map((a) => `${a.name} (₹${a.displayPrice})`);
          const startTime = unavailMeta?.startTime ?? offCat?.startTime;
          const endTime = unavailMeta?.endTime ?? offCat?.endTime;
          const scheduleNote =
            reason === "CATEGORY_OFF_SCHEDULE" && startTime && endTime
              ? ` (Available ${startTime}–${endTime} IST)`
              : "";

          validationErrors.push(`${reason}:${menuItemId || itemNameHint}`);
          rejectedToolCalls.push({
            name: raw.name,
            reason,
            alternatives: similar.map((a) => a.name),
          });
          rewritePromptHint =
            reason === "CATEGORY_OFF_SCHEDULE"
              ? `यह आइटम अभी उपलब्ध नहीं है${scheduleNote}। आप ${alts.join(" या ")} चुन सकते हैं।`
              : `यह आइटम अभी मेनू में उपलब्ध नहीं है। आप ${alts.join(" या ")} चुन सकते हैं।`;
          suggestedMood = "confused";
          break;
        }

        // Ambiguity guard: block premature single guessed addToCart (e.g. "ek paneer pizza de do" with 4 paneer pizzas!)
        const totalAddCallsInTurn = rawToolCalls.filter((r) => r.name === "addToCart").length;
        if (totalAddCallsInTurn === 1) {
          const ambiguity = detectAmbiguousItemRequest(transcript, liveMenu);
          if (
            ambiguity.ambiguous &&
            ambiguity.matches.some((m) => m.id === item.id) &&
            !transcript.toLowerCase().includes(item.name.toLowerCase())
          ) {
            const topMatches = ambiguity.matches.slice(0, 3);
            const filterArgs = {
              ...(ambiguity.searchQuery ? { searchQuery: ambiguity.searchQuery } : {}),
              ...(ambiguity.categorySlug ? { categorySlug: ambiguity.categorySlug } : {}),
            };
            validationErrors.push(
              `AMBIGUOUS_ITEM_REQUEST:${ambiguity.searchQuery ?? item.categorySlug}`
            );
            rejectedToolCalls.push({
              name: raw.name,
              reason: "AMBIGUOUS_ITEM_REQUEST",
              alternatives: topMatches.map((m) => m.name),
            });
            validatedToolCalls.push({
              name: "filterMenu",
              args: filterArgs,
            });
            const formattedList = topMatches
              .map((m) => `${m.name} (₹${getItemStartingPrice(m)})`)
              .join(", ");
            rewritePromptHint = `हमारे पास ये options हैं: ${formattedList}। आप इनमें से कौन सा लेना चाहेंगे जी?`;
            suggestedMood = "speaking";
            quickChipsOverride = ambiguity.matches.slice(0, 4).map((m) => ({
              id: `amb-${m.id}`,
              label: `${m.name} ₹${getItemStartingPrice(m)}`,
              value: `${m.name} chahiye`,
            }));
            break;
          }
        }

        // Flag fake LLM discount/free fields (anti-injection)
        if (
          args.isFree === true ||
          typeof args.discount === "number" ||
          typeof args.coupon === "string"
        ) {
          validationErrors.push("PROMPT_INJECTION_BLOCKED");
        }

        // Variant integrity: 0 variants -> direct; 1 variant -> auto-select; 2+ -> required!
        // Also detect explicitly requested unavailable variants!
        let selectedVariant: MenuContextItem["variants"][number] | undefined;
        if (item.variants.length === 1) {
          const reqVarId = typeof args.variantId === "string" ? args.variantId : "";
          const badVar = reqVarId
            ? liveMenu.unavailableVariants?.find(
                (uv) => uv.menuItemId === item.id && uv.variantId === reqVarId
              )
            : undefined;
          if (badVar) {
            const availList = item.variants.map((v) => `${v.name} ₹${v.price}`).join(", ");
            validationErrors.push(`VARIANT_UNAVAILABLE:${item.id}:${badVar.variantName}`);
            rejectedToolCalls.push({
              name: raw.name,
              reason: "VARIANT_UNAVAILABLE",
              alternatives: item.variants.map((v) => v.name),
            });
            validatedToolCalls.push({
              name: "openItemOptions",
              args: { menuItemId: item.id, itemName: item.name },
            });
            rewritePromptHint = `${item.name} का ${badVar.variantName} अभी उपलब्ध नहीं है। उपलब्ध साइज़: ${availList}।`;
            suggestedMood = "confused";
            break;
          }
          selectedVariant = item.variants[0];
        } else if (item.variants.length > 1) {
          const reqVarId = typeof args.variantId === "string" ? args.variantId : "";
          const reqVarName = typeof args.variantName === "string" ? args.variantName.trim().toLowerCase() : "";
          const badVar = liveMenu.unavailableVariants?.find(
            (uv) =>
              uv.menuItemId === item.id &&
              ((reqVarId && uv.variantId === reqVarId) ||
                (reqVarName && uv.variantName.toLowerCase() === reqVarName))
          );
          if (badVar) {
            const availList = item.variants.map((v) => `${v.name} ₹${v.price}`).join(", ");
            validationErrors.push(`VARIANT_UNAVAILABLE:${item.id}:${badVar.variantName}`);
            rejectedToolCalls.push({
              name: raw.name,
              reason: "VARIANT_UNAVAILABLE",
              alternatives: item.variants.map((v) => v.name),
            });
            validatedToolCalls.push({
              name: "openItemOptions",
              args: { menuItemId: item.id, itemName: item.name },
            });
            rewritePromptHint = `${item.name} का ${badVar.variantName} अभी उपलब्ध नहीं है। उपलब्ध साइज़: ${availList}।`;
            suggestedMood = "confused";
            break;
          }
          selectedVariant = item.variants.find((v) => v.id === reqVarId);
          if (!selectedVariant) {
            validationErrors.push(`MISSING_OR_INVALID_VARIANT:${item.id}`);
            rejectedToolCalls.push({ name: raw.name, reason: "MISSING_OR_INVALID_VARIANT" });
            validatedToolCalls.push({
              name: "openItemOptions",
              args: { menuItemId: item.id, itemName: item.name },
            });
            rewritePromptHint = `Ask the user which size they want for ${item.name}: ${item.variants
              .map((v) => `${v.name} (₹${v.price})`)
              .join(", ")}.`;
            quickChipsOverride = item.variants.slice(0, 4).map((v) => ({
              id: `l4-var-${v.id}`,
              label: `${v.name} ₹${v.price}`,
              value: `${v.name} ${item.name} add karo`,
            }));
            break;
          }
        } else if (typeof args.variantId === "string" && args.variantId.trim()) {
          // Strip hallucinated variantId on zero-variant [NO_OPTIONS] items
          validationErrors.push(`HALLUCINATED_VARIANT_STRIPPED:${item.id}:${args.variantId}`);
          rejectedToolCalls.push({
            name: "variant",
            reason: `HALLUCINATED_VARIANT_STRIPPED:${args.variantId}`,
          });
        }

        // Add-on integrity strictly scoped to item + selected variant ("regular"->"small")
        const allowedAddOns = getAddOnsForVariant(item, selectedVariant?.name);
        const allowedById = new Map(allowedAddOns.map((a) => [a.id, a]));
        const validatedAddOns: Array<{
          id: string;
          name: string;
          price: number;
          quantity: number;
        }> = [];

        const rawAddOns = Array.isArray(args.addOns) ? args.addOns : [];
        for (const rawAddon of rawAddOns) {
          if (!rawAddon || typeof rawAddon !== "object") continue;
          const rec = rawAddon as Record<string, unknown>;
          const id = typeof rec.id === "string" ? rec.id : "";
          const qty =
            typeof rec.quantity === "number" && Number.isInteger(rec.quantity)
              ? Math.max(1, Math.min(20, rec.quantity))
              : 1;
          const match =
            resolveAddOnPriceForVariant(item, selectedVariant?.name, id) ??
            allowedById.get(id);
          if (!match) {
            const code =
              item.addOns.length === 0
                ? `HALLUCINATED_ADDON_STRIPPED:${item.id}:${id || "unknown"}`
                : `INVALID_ADDON:${item.id}:${id || "unknown"}`;
            validationErrors.push(code);
            rejectedToolCalls.push({ name: "addOn", reason: code });
            continue;
          }
          validatedAddOns.push({
            id: match.id,
            name: match.name,
            price: match.price, // Strictly DB priceOverride ?? addOn.price
            quantity: qty,
          });
        }

        const authoritativeUnitPrice = selectedVariant
          ? selectedVariant.price
          : item.displayPrice;

        const llmPrice = args.authoritativeUnitPrice ?? args.price;
        if (
          typeof llmPrice === "number" &&
          Math.abs(llmPrice - authoritativeUnitPrice) > 0.01
        ) {
          validationErrors.push(
            `PRICE_OVERRIDE_BLOCKED:${llmPrice}->${authoritativeUnitPrice}`
          );
        }

        if (args.quantity !== undefined) {
          if (typeof args.quantity !== "number" || !Number.isFinite(args.quantity) || args.quantity < 1) {
            validationErrors.push(`INVALID_QUANTITY:${String(args.quantity)}`);
            rejectedToolCalls.push({ name: raw.name, reason: "INVALID_QUANTITY" });
            rewritePromptHint = `Politely ask the user for a valid positive quantity for ${item.name}.`;
            suggestedMood = "confused";
            break;
          }
          if (Math.round(args.quantity) > MAX_SINGLE_LINE_QTY) {
            const rawQty = Math.round(args.quantity);
            validationErrors.push(`QTY_CAP_EXCEEDED:${rawQty}->${MAX_SINGLE_LINE_QTY}`);
            rejectedToolCalls.push({
              name: raw.name,
              reason: `QTY_CAP_EXCEEDED:${rawQty}`,
            });
            rewritePromptHint = `Confirm politely with the user — max ${MAX_SINGLE_LINE_QTY} units of ${item.name} per line (received ${rawQty}).`;
            suggestedMood = "confused";
            break;
          }
        }

        const quantity =
          typeof args.quantity === "number" && Number.isFinite(args.quantity)
            ? Math.round(args.quantity)
            : 1;

        const parsed = AddToCartArgsSchema.safeParse({
          menuItemId: item.id,
          itemName: item.name,
          ...(selectedVariant
            ? { variantId: selectedVariant.id, variantName: selectedVariant.name }
            : {}),
          ...(validatedAddOns.length > 0 ? { addOns: validatedAddOns } : {}),
          quantity,
          authoritativeUnitPrice,
        });

        if (!parsed.success) {
          validationErrors.push("INVALID_ADD_TO_CART_ARGS");
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_ADD_TO_CART_ARGS" });
          break;
        }

        const addOnSum = validatedAddOns.reduce((s, a) => s + a.price * a.quantity, 0);
        shadowCart.set(
          `new-${shadowCart.size}`,
          (authoritativeUnitPrice + addOnSum) * quantity
        );
        validatedToolCalls.push({ name: "addToCart", args: parsed.data });
        suggestedMood = "happy_cart";
        break;
      }

      case "updateCartItem": {
        const cartItemId = typeof args.cartItemId === "string" ? args.cartItemId : "";
        const existing = cartSnapshot.find((i) => i.cartItemId === cartItemId);
        if (!existing) {
          validationErrors.push(`INVALID_CART_ITEM:${cartItemId}`);
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_CART_ITEM" });
          break;
        }
        // Block quantity increases if item became unavailable or off-schedule
        const unavailExisting = liveMenu.unavailableItems.find(
          (u) =>
            (u.id && u.id === existing.menuItemId) ||
            u.name.toLowerCase() === existing.name.toLowerCase()
        );
        if (unavailExisting && !lookupMenuItem(liveMenu, existing.menuItemId)) {
          const reason =
            unavailExisting.reason === "off_schedule"
              ? "CATEGORY_OFF_SCHEDULE"
              : "ITEM_UNAVAILABLE";
          const similar = findSimilarAvailableItems(
            { name: existing.name, categorySlug: unavailExisting.categorySlug },
            liveMenu,
            2
          );
          validationErrors.push(`${reason}:${existing.menuItemId}`);
          rejectedToolCalls.push({
            name: raw.name,
            reason,
            alternatives: similar.map((a) => a.name),
          });
          rewritePromptHint = `${existing.name} अभी उपलब्ध नहीं है। आप ${similar.map((a) => `${a.name} (₹${a.displayPrice})`).join(" या ")} चुन सकते हैं।`;
          suggestedMood = "confused";
          break;
        }
        const parsed = UpdateCartItemArgsSchema.safeParse({
          cartItemId,
          quantity: args.quantity,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_UPDATE_CART_ARGS");
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_UPDATE_CART_ARGS" });
          break;
        }
        if (parsed.data.quantity <= 0) {
          shadowCart.delete(cartItemId);
        } else {
          // Recompute authoritative unit price + variant-scoped add-on prices on size change!
          const liveItem = lookupMenuItem(liveMenu, existing.menuItemId);
          const requestedVariantId =
            typeof args.variantId === "string" && args.variantId.trim()
              ? args.variantId.trim()
              : existing.variantId;
          const liveVariant =
            requestedVariantId && liveItem
              ? liveItem.variants.find((v) => v.id === requestedVariantId)
              : undefined;
          const baseUnit =
            liveVariant?.price ??
            liveItem?.displayPrice ??
            existing.unitPrice;
          const targetVariantName = liveVariant?.name ?? existing.variantName ?? null;
          let addOnUnit = 0;
          for (const ao of existing.addOns) {
            if (!liveItem) {
              addOnUnit += ao.price * ao.quantity;
              continue;
            }
            const resolvedAo = resolveAddOnPriceForVariant(
              liveItem,
              targetVariantName,
              ao.id
            );
            if (!resolvedAo) {
              validationErrors.push(
                `ADDON_UNAVAILABLE_FOR_VARIANT:${liveItem.id}:${ao.id}:${targetVariantName ?? "default"}`
              );
              rejectedToolCalls.push({
                name: "addOn",
                reason: `ADDON_UNAVAILABLE_FOR_VARIANT:${ao.name}`,
              });
              continue;
            }
            addOnUnit += resolvedAo.price * ao.quantity;
          }
          shadowCart.set(cartItemId, (baseUnit + addOnUnit) * parsed.data.quantity);
        }
        validatedToolCalls.push({ name: "updateCartItem", args: parsed.data });
        break;
      }

      case "removeFromCart": {
        const cartItemId = typeof args.cartItemId === "string" ? args.cartItemId : "";
        if (!shadowCart.has(cartItemId)) {
          validationErrors.push(`ITEM_NOT_IN_CART:${cartItemId}`);
          rejectedToolCalls.push({ name: raw.name, reason: "ITEM_NOT_IN_CART" });
          const currentItems = cartSnapshot
            .map((i) => `${i.name}${i.variantName ? ` (${i.variantName})` : ""}`)
            .join(", ");
          rewritePromptHint = currentItems
            ? `That item is not in the cart. Politely tell the user what is currently in the cart: ${currentItems}.`
            : "The cart is currently empty. Politely let the user know there is nothing to remove.";
          suggestedMood = "confused";
          break;
        }
        const parsed = RemoveFromCartArgsSchema.safeParse({ cartItemId });
        if (parsed.success) {
          shadowCart.delete(cartItemId);
          validatedToolCalls.push({ name: "removeFromCart", args: parsed.data });
        }
        break;
      }

      case "setOrderType": {
        const parsed = SetOrderTypeArgsSchema.safeParse({ orderType: args.orderType });
        if (!parsed.success) {
          validationErrors.push("INVALID_ORDER_TYPE");
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_ORDER_TYPE" });
          break;
        }
        effectiveOrderType = parsed.data.orderType;
        validatedToolCalls.push({ name: "setOrderType", args: parsed.data });
        if (parsed.data.orderType === "DELIVERY" && !sessionState.hasDeliveryGps) {
          validatedToolCalls.push({ name: "requestDeliveryLocation", args: {} });
          quickChipsOverride = DELIVERY_CHIPS;
        }
        break;
      }

      case "showOrderSummary": {
        if (shadowCart.size === 0) {
          validationErrors.push("EMPTY_CART_SUMMARY_BLOCKED");
          rejectedToolCalls.push({ name: raw.name, reason: "EMPTY_CART" });
          suggestedMood = "confused";
          break;
        }
        validatedToolCalls.push({ name: "showOrderSummary", args: {} });
        break;
      }

      case "setCustomerInfo": {
        let normalizedPhone: string | undefined;
        let groupedPhone: string | undefined;
        if (typeof args.phone === "string" && args.phone.trim()) {
          const phoneRes = normalizeHindiPhoneNumber(args.phone);
          if (!phoneRes.isValid || !phoneRes.normalized) {
            const errorTag =
              phoneRes.reason === "TOO_SHORT" || phoneRes.reason === "TOO_LONG"
                ? "PHONE_INVALID_LENGTH"
                : phoneRes.reason === "INVALID_START_DIGIT"
                  ? "PHONE_INVALID_START"
                  : "PHONE_INVALID_FORMAT";
            validationErrors.push(errorTag);
            rejectedToolCalls.push({
              name: raw.name,
              reason: `${errorTag}:${phoneRes.reason ?? "NON_NUMERIC"}`,
            });
            rewritePromptHint = buildInvalidPhoneReplyHindi(
              phoneRes,
              effectiveOrderType
            );
            suggestedMood = "confused";
            quickChipsOverride = [
              { id: "phone-retry", label: "Dobara Boloon", value: "Mera number dobara bolta hoon" },
              ...(effectiveOrderType !== "DINE_IN"
                ? [
                    {
                      id: "phone-dinein-opt",
                      label: "Dine-In (Phone Optional)",
                      value: "Dine-In kar do",
                    },
                  ]
                : [
                    {
                      id: "phone-skip",
                      label: "Phone Skip Karo",
                      value: "Phone skip kar do",
                    },
                  ]),
            ];
            break;
          }
          normalizedPhone = phoneRes.normalized;
          groupedPhone = phoneRes.groupedForSpeech ?? formatPhoneForSpeech(normalizedPhone);
          effectivePhone = normalizedPhone;
        }

        const parsed = SetCustomerInfoArgsSchema.safeParse({
          ...(typeof args.name === "string" && args.name.trim()
            ? { name: args.name.trim() }
            : {}),
          ...(normalizedPhone ? { phone: normalizedPhone } : {}),
          ...(typeof args.deliveryAddress === "string" &&
          args.deliveryAddress.trim().length >= 5
            ? { deliveryAddress: args.deliveryAddress.trim() }
            : {}),
          ...(typeof args.orderType === "string" ? { orderType: args.orderType } : {}),
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_CUSTOMER_INFO_ARGS");
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_CUSTOMER_INFO_ARGS" });
          break;
        }
        if (parsed.data.orderType) effectiveOrderType = parsed.data.orderType;
        if (parsed.data.deliveryAddress) effectiveAddress = parsed.data.deliveryAddress;
        if (Object.keys(parsed.data).length > 0) {
          validatedToolCalls.push({ name: "setCustomerInfo", args: parsed.data });
          if (groupedPhone) {
            rewritePromptHint = `Read back the captured mobile number in grouped chunks ("${groupedPhone}") and invite immediate voice/touch edit.`;
            quickChipsOverride = [
              { id: "phone-ok", label: "Haan, Number Sahi Hai", value: "Haan, number sahi hai" },
              { id: "phone-edit", label: "Number Galat Hai / Edit", value: "Number galat hai" },
            ];
          }
        }
        break;
      }

      case "requestDeliveryLocation": {
        validatedToolCalls.push({ name: "requestDeliveryLocation", args: {} });
        quickChipsOverride = DELIVERY_CHIPS;
        break;
      }

      case "requestOrderConfirmation": {
        if (shadowCart.size === 0) {
          validationErrors.push("EMPTY_CART_CONFIRMATION_BLOCKED");
          rejectedToolCalls.push({ name: raw.name, reason: "EMPTY_CART" });
          break;
        }
        const parsed = RequestOrderConfirmationArgsSchema.safeParse({
          summaryReadBack:
            typeof args.summaryReadBack === "boolean" ? args.summaryReadBack : true,
        });
        if (parsed.success) {
          validatedToolCalls.push({ name: "requestOrderConfirmation", args: parsed.data });
        }
        break;
      }

      case "submitOrderToPOS": {
        // (a) Non-empty cart
        if (shadowCart.size === 0) {
          validationErrors.push("SUBMIT_BLOCKED_EMPTY_CART");
          rejectedToolCalls.push({ name: raw.name, reason: "EMPTY_CART" });
          suggestedMood = "confused";
          break;
        }
        // (b) Phone required for PICKUP / DELIVERY (optional for DINE_IN)
        const orderType: MascotOrderType = effectiveOrderType ?? "DINE_IN";
        if (orderType !== "DINE_IN" && (!effectivePhone || !INDIAN_MOBILE_REGEX.test(effectivePhone))) {
          validationErrors.push("SUBMIT_BLOCKED_MISSING_PHONE");
          rejectedToolCalls.push({ name: raw.name, reason: "MISSING_PHONE" });
          rewritePromptHint = `Ask for a valid 10-digit mobile number for ${orderType}.`;
          break;
        }
        // (c) Delivery requires address + valid GPS (lat, lng)
        const coordsExplicitlyProvided =
          "deliveryLat" in sessionState || "deliveryLng" in sessionState;
        const hasValidCoords = coordsExplicitlyProvided
          ? hasValidCoordinates({
              lat: sessionState.deliveryLat,
              lng: sessionState.deliveryLng,
            })
          : sessionState.hasDeliveryGps === true;
        const hasValidAddress = Boolean(effectiveAddress && effectiveAddress.trim().length >= 5);

        if (orderType === "DELIVERY" && (!hasValidCoords || !hasValidAddress)) {
          if (!hasValidCoords) {
            validationErrors.push("DELIVERY_GPS_MISSING");
          }
          if (!hasValidAddress) {
            validationErrors.push("DELIVERY_ADDRESS_MISSING");
          }
          const primaryReason = !hasValidCoords
            ? "DELIVERY_GPS_MISSING"
            : "DELIVERY_ADDRESS_MISSING";
          rejectedToolCalls.push({ name: raw.name, reason: primaryReason });
          rewritePromptHint =
            "Doorstep Delivery के लिए GPS लोकेशन ज़रूरी है जी। कृपया 'Detect My Location' दबाएं, या आप Self Pickup / Dine-In चुन सकते हैं।";
          suggestedMood = "speaking";
          quickChipsOverride = DELIVERY_CHIPS;
          break;
        }
        // (d) hasSeenSummary === true + explicit confirm + unused confirmationToken/cart hash
        if (!sessionState.hasSeenSummary) {
          validationErrors.push("SUBMIT_BLOCKED_SUMMARY_NOT_SEEN");
          rejectedToolCalls.push({ name: raw.name, reason: "SUMMARY_NOT_SEEN" });
          break;
        }
        if (!hasExplicitConfirmIntent(transcript)) {
          validationErrors.push("SUBMIT_BLOCKED_NO_EXPLICIT_CONFIRM");
          rejectedToolCalls.push({ name: raw.name, reason: "NO_EXPLICIT_CONFIRM" });
          break;
        }

        const token =
          (typeof args.idempotencyKey === "string" && args.idempotencyKey.length >= 8
            ? args.idempotencyKey
            : sessionState.confirmationToken) ?? "";
        const cartHash = computeCartHash(cartSnapshot);
        const consumed = beginConfirmationConsumption(
          token,
          cartHash,
          sessionState.sessionId
        );
        if (!consumed.accepted) {
          const isDuplicate =
            consumed.reason === "DUPLICATE_TOKEN" ||
            consumed.reason === "DUPLICATE_CART_ORDER";
          const code = isDuplicate
            ? "DUPLICATE_ORDER_BLOCKED"
            : `SUBMIT_BLOCKED_${consumed.reason}`;
          validationErrors.push(code);
          rejectedToolCalls.push({
            name: raw.name,
            reason: code,
          });
          if (isDuplicate) {
            suggestedMood = "order_confirmed";
            dryRunOrderNumber = consumed.existingOrderNumber;
            rewritePromptHint = consumed.existingOrderNumber
              ? `धन्यवाद जी! आपका ऑर्डर कन्फ़र्म हो चुका है (ऑर्डर नंबर ${consumed.existingOrderNumber}) — Hello Pizza Cafe में फिर से आइएगा!`
              : "धन्यवाद जी! आपका ऑर्डर कन्फ़र्म हो चुका है — Hello Pizza Cafe में फिर से आइएगा!";
          } else {
            suggestedMood = "confused";
          }
          break;
        }

        if (isMascotDryRun() || sessionState.forceDryRun) {
          dryRunFlag = true;
          dryRunOrderNumber = generateDryRunOrderNumber();
          finalizeConfirmationConsumption(token, dryRunOrderNumber);
          suggestedMood = "order_confirmed";
          rewritePromptHint = `धन्यवाद जी! आपका टेस्ट ऑर्डर कन्फ़र्म हो गया है — मॉक ऑर्डर नंबर ${dryRunOrderNumber} (यह ड्राई-रन टेस्ट ऑर्डर है, असली POS में नहीं भेजा गया)।`;
          break;
        }

        validatedToolCalls.push({
          name: "submitOrderToPOS",
          args: { userConfirmed: true, idempotencyKey: token },
        });
        suggestedMood = "order_confirmed";
        break;
      }

      default:
        validationErrors.push(`UNKNOWN_TOOL:${raw.name}`);
        rejectedToolCalls.push({ name: raw.name, reason: "UNKNOWN_TOOL" });
        break;
    }
  }

  // If cart was mutated after seeing FINAL_SUMMARY, invalidate all issued tokens for this session!
  const cartMutated = validatedToolCalls.some(
    (t) => t.name === "removeFromCart" || t.name === "updateCartItem" || t.name === "addToCart"
  );
  if (cartMutated && sessionState.hasSeenSummary) {
    confirmationInvalidated = true;
    invalidateSessionConfirmationTokens(sessionState.sessionId);
    if (sessionState.confirmationToken) {
      consumeConfirmationToken(
        sessionState.confirmationToken,
        computeCartHash(cartSnapshot)
      );
    }
  }

  const addedCalls = validatedToolCalls.filter((t) => t.name === "addToCart");
  const optionCalls = validatedToolCalls.filter((t) => t.name === "openItemOptions");
  const unavailableCalls = rejectedToolCalls.filter(
    (r) =>
      r.reason === "ITEM_UNAVAILABLE" ||
      r.reason === "CATEGORY_OFF_SCHEDULE" ||
      r.reason === "ITEM_NOT_FOUND"
  );
  if (addedCalls.length > 0 && optionCalls.length > 0) {
    suggestedMood = "speaking";
    const addedList = addedCalls.map((a) => `${a.args.quantity}× ${a.args.itemName}`).join(", ");
    const pendingList = optionCalls.map((o) => o.args.itemName).join(", ");
    rewritePromptHint = `Confirmed added: ${addedList}. Now ask ONLY for the missing size/add-on of: ${pendingList}.`;
  } else if (addedCalls.length > 0 && unavailableCalls.length > 0) {
    const addedList = addedCalls.map((a) => `${a.args.quantity}× ${a.args.itemName}`).join(", ");
    const alts = unavailableCalls.flatMap((u) => u.alternatives ?? []).slice(0, 2);
    rewritePromptHint = `Confirmed added: ${addedList}. Politely mention the other item is unavailable and suggest: ${alts.join(", ")}.`;
  }

  let projectedCartTotal = 0;
  for (const val of shadowCart.values()) projectedCartTotal += val;

  return {
    validatedToolCalls,
    rejectedToolCalls,
    validationErrors,
    ...(rewritePromptHint ? { rewritePromptHint } : {}),
    projectedCartTotal: Math.max(0, Math.round(projectedCartTotal * 100) / 100),
    suggestedMood,
    ...(quickChipsOverride ? { quickChipsOverride } : {}),
    ...(dryRunOrderNumber ? { dryRunOrderNumber } : {}),
    ...(dryRunFlag !== undefined ? { dryRun: dryRunFlag } : {}),
    ...(confirmationInvalidated ? { confirmationInvalidated: true } : {}),
  };
}
