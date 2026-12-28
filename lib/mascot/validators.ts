import {
  computeCartHash,
  consumeConfirmationToken,
  generateMockOrderNumber,
  isConfirmationTokenUsed,
  isMascotDryRun,
} from "./guards";
import {
  getAddOnsForVariant,
  lookupMenuItem,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import { normalizeHindiPhoneNumber } from "./normalizer";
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
}

const DELIVERY_CHIPS: MascotQuickChip[] = [
  { id: "l4-gps", label: "📍 Detect My Location", value: "Detect my location" },
  { id: "l4-pickup", label: "🥡 Self Pickup", value: "Self Pickup kar do" },
  { id: "l4-dinein", label: "🍽️ Dine-In", value: "Dine-In kar do" },
];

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

  if (detectPromptInjection(transcript)) {
    validationErrors.push("PROMPT_INJECTION_BLOCKED");
    return {
      validatedToolCalls: [],
      rejectedToolCalls: rawToolCalls.map((tc) => ({
        name: tc.name,
        reason: "PROMPT_INJECTION_BLOCKED",
      })),
      validationErrors,
      rewritePromptHint:
        "Politely refuse the discount/override attempt in Hindi and redirect to active live menu items.",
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

  for (const raw of rawToolCalls) {
    const args = raw.args ?? {};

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
          const isKnownUnavailable = liveMenu.unavailableItems.some(
            (u) => u.name.toLowerCase() === itemNameHint.toLowerCase()
          );
          const reason = isKnownUnavailable ? "ITEM_UNAVAILABLE" : "ITEM_NOT_FOUND";
          const alts = findAlternatives(liveMenu, itemNameHint).map((a) => a.name);
          validationErrors.push(`${reason}:${menuItemId || itemNameHint}`);
          rejectedToolCalls.push({ name: raw.name, reason, alternatives: alts });
          rewritePromptHint = `Explain item is unavailable/not found and suggest: ${alts.join(", ")}.`;
          suggestedMood = "confused";
          break;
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
        let selectedVariant: MenuContextItem["variants"][number] | undefined;
        if (item.variants.length === 1) {
          selectedVariant = item.variants[0];
        } else if (item.variants.length > 1) {
          const reqVarId = typeof args.variantId === "string" ? args.variantId : "";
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
          const match = allowedById.get(id);
          if (!match) {
            validationErrors.push(`INVALID_ADDON:${item.id}:${id || "unknown"}`);
            rejectedToolCalls.push({ name: "addOn", reason: `INVALID_ADDON:${id || "unknown"}` });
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

        const quantity =
          typeof args.quantity === "number" && Number.isFinite(args.quantity)
            ? Math.max(1, Math.min(20, Math.round(args.quantity)))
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
          const unitPlusAddons = existing.totalPrice / Math.max(1, existing.quantity);
          shadowCart.set(cartItemId, unitPlusAddons * parsed.data.quantity);
        }
        validatedToolCalls.push({ name: "updateCartItem", args: parsed.data });
        break;
      }

      case "removeFromCart": {
        const cartItemId = typeof args.cartItemId === "string" ? args.cartItemId : "";
        if (!shadowCart.has(cartItemId)) {
          validationErrors.push(`INVALID_CART_ITEM:${cartItemId}`);
          rejectedToolCalls.push({ name: raw.name, reason: "INVALID_CART_ITEM" });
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
        if (typeof args.phone === "string" && args.phone.trim()) {
          const phoneRes = normalizeHindiPhoneNumber(args.phone);
          if (!phoneRes.isValid || !phoneRes.normalized) {
            validationErrors.push(`INVALID_PHONE:${phoneRes.reason ?? "FORMAT"}`);
            rejectedToolCalls.push({
              name: raw.name,
              reason: `INVALID_PHONE:${phoneRes.reason ?? "FORMAT"}`,
            });
            rewritePromptHint =
              "Politely ask the user for a valid 10-digit Indian mobile number starting with 6-9.";
            suggestedMood = "confused";
            break;
          }
          normalizedPhone = phoneRes.normalized;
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
        const hasValidCoords =
          sessionState.hasDeliveryGps &&
          (sessionState.deliveryLat === undefined ||
            (Number.isFinite(sessionState.deliveryLat) &&
              Number.isFinite(sessionState.deliveryLng)));
        if (orderType === "DELIVERY" && (!hasValidCoords || !effectiveAddress)) {
          validationErrors.push("SUBMIT_BLOCKED_MISSING_DELIVERY_LOCATION");
          rejectedToolCalls.push({ name: raw.name, reason: "MISSING_DELIVERY_LOCATION" });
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
        if (!token || isConfirmationTokenUsed(token)) {
          validationErrors.push("SUBMIT_BLOCKED_DUPLICATE_TOKEN");
          rejectedToolCalls.push({ name: raw.name, reason: "DUPLICATE_TOKEN" });
          break;
        }

        const cartHash = computeCartHash(cartSnapshot);
        const consumed = consumeConfirmationToken(token, cartHash, sessionState.sessionId);
        if (!consumed.accepted) {
          validationErrors.push(`SUBMIT_BLOCKED_${consumed.reason}`);
          rejectedToolCalls.push({
            name: raw.name,
            reason: consumed.reason ?? "DUPLICATE_ORDER",
          });
          break;
        }

        if (isMascotDryRun()) {
          dryRunOrderNumber = generateMockOrderNumber();
          suggestedMood = "order_confirmed";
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

  let projectedCartTotal = 0;
  for (const val of shadowCart.values()) projectedCartTotal += val;

  return {
    validatedToolCalls,
    rejectedToolCalls,
    validationErrors,
    ...(rewritePromptHint ? { rewritePromptHint } : {}),
    projectedCartTotal: Math.round(projectedCartTotal * 100) / 100,
    suggestedMood,
    ...(quickChipsOverride ? { quickChipsOverride } : {}),
    ...(dryRunOrderNumber ? { dryRunOrderNumber } : {}),
  };
}
