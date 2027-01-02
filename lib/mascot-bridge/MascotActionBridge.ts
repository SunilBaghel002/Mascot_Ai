"use client";

import { useCartStore, type CartItem } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import { sanitizeCustomerName } from "@/lib/mascot/normalizer";
import type { DeliveryFeeResult } from "@/lib/delivery";
import type {
  MascotCartItemSnapshot,
  MascotOrderType,
  MascotToolCall,
} from "@/types/mascot";
import { useMascotStore } from "./useMascotStore";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
const submittedIdempotencyKeys = new Set<string>();
let dryRunCounterDate = "";
let dryRunCounter = 500;

export const MASCOT_OPEN_ITEM_EVENT = "mascot:open-item-options";
export const MASCOT_CLOSE_ITEM_EVENT = "mascot:close-item-options";

export interface MascotBridgeContext {
  pathname: string;
  navigate: (url: string) => void;
  onFilterMenuInline?: (args: {
    categorySlug?: string;
    categoryName?: string;
    searchQuery?: string;
    isVeg?: boolean;
    maxPrice?: number;
  }) => boolean;
  onOpenItemInline?: (args: { menuItemId: string; itemName: string }) => boolean;
}

export interface OrderSubmissionResult {
  submitted: boolean;
  dryRun?: boolean;
  orderNumber?: string;
  error?: string;
}

export function cartItemsToMascotSnapshot(items: CartItem[]): MascotCartItemSnapshot[] {
  return items.map((item) => {
    const unitPrice =
      item.variant?.price && item.variant.price > 0 ? item.variant.price : item.price;
    const addOns = (item.addOns ?? []).map((a) => ({
      id: a.id,
      name: a.name,
      price: a.price,
      quantity: a.quantity || 1,
    }));
    return {
      cartItemId: item.id,
      menuItemId: item.menuItemId,
      name: item.name,
      ...(item.variant?.id ? { variantId: item.variant.id } : {}),
      ...(item.variant?.name ? { variantName: item.variant.name } : {}),
      addOns,
      quantity: item.quantity,
      unitPrice,
      totalPrice: item.totalPrice,
    };
  });
}

function buildClientDryRunOrderNumber(): string {
  const ist = new Date(Date.now() + 5.5 * 60 * 60 * 1000);
  const yy = String(ist.getUTCFullYear()).slice(2);
  const mm = String(ist.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(ist.getUTCDate()).padStart(2, "0");
  const dateKey = `${yy}${mm}${dd}`;
  if (dryRunCounterDate !== dateKey) {
    dryRunCounterDate = dateKey;
    dryRunCounter = 501;
  } else {
    dryRunCounter += 1;
  }
  return `TEST-${dateKey}${dryRunCounter}`;
}

export async function refreshDeliveryFeeFromLocation(
  orderTypeOverride?: MascotOrderType
): Promise<DeliveryFeeResult | null> {
  const mascot = useMascotStore.getState();
  const effectiveOrderType = orderTypeOverride ?? mascot.orderType;
  if (effectiveOrderType !== "DELIVERY") {
    mascot.clearDeliveryInfo();
    return null;
  }

  const coords = useLocationStore.getState().coordinates;
  if (!coords || !Number.isFinite(coords.lat) || !Number.isFinite(coords.lng)) {
    return null;
  }

  const orderTotal = useCartStore.getState().getCartTotal();
  if (orderTotal <= 0) {
    mascot.setDeliveryInfo({
      deliveryFee: 0,
      distanceKm: null,
      minOrderAmount: 0,
      message: null,
      isDeliverable: true,
    });
    return null;
  }

  try {
    const res = await fetch("/api/delivery-fee", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lat: coords.lat,
        lng: coords.lng,
        orderTotal,
      }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as DeliveryFeeResult;
    mascot.setDeliveryInfo({
      deliveryFee: data.deliveryFee ?? 0,
      distanceKm: typeof data.distanceKm === "number" ? data.distanceKm : null,
      minOrderAmount: data.minOrderAmount ?? 0,
      message: data.message ?? null,
      isDeliverable: data.isDeliverable !== false,
    });
    return data;
  } catch {
    return null;
  }
}

export async function submitOrderViaBridge(
  args: { userConfirmed: true; idempotencyKey: string },
  ctx: MascotBridgeContext
): Promise<OrderSubmissionResult> {
  const mascot = useMascotStore.getState();
  const cartStore = useCartStore.getState();
  const locationStore = useLocationStore.getState();

  if (args.userConfirmed !== true) {
    return { submitted: false, error: "Order confirmation is required first." };
  }

  if (mascot.isSubmittingOrder) {
    return { submitted: false, error: "Order submission is already in progress." };
  }

  if (submittedIdempotencyKeys.has(args.idempotencyKey)) {
    return {
      submitted: false,
      error: "This order confirmation has already been submitted.",
    };
  }

  if (cartStore.items.length === 0) {
    return { submitted: false, error: "Your cart is empty." };
  }

  const orderType = mascot.orderType;
  const cleanedPhone = mascot.customerPhone.replace(/\D/g, "");
  if (orderType !== "DINE_IN") {
    if (!INDIAN_MOBILE_REGEX.test(cleanedPhone)) {
      mascot.setShowCustomerForm(true, orderType === "DELIVERY" ? ["name", "phone", "address", "gps"] : ["name", "phone"]);
      return {
        submitted: false,
        error: "Please enter a valid 10-digit Indian mobile number (starts with 6–9).",
      };
    }
  } else if (cleanedPhone && !INDIAN_MOBILE_REGEX.test(cleanedPhone)) {
    mascot.setShowCustomerForm(true, ["name", "phone"]);
    return {
      submitted: false,
      error: "Please enter a valid 10-digit mobile number or leave it blank for Dine-In.",
    };
  }

  const resolvedAddress = (mascot.deliveryAddress || locationStore.address || "").trim();
  if (orderType === "DELIVERY") {
    if (!locationStore.coordinates) {
      mascot.setShowCustomerForm(true, ["phone", "address", "gps"]);
      return {
        submitted: false,
        error: "Please detect your GPS location for delivery.",
      };
    }
    if (!resolvedAddress) {
      mascot.setShowCustomerForm(true, ["phone", "address", "gps"]);
      return {
        submitted: false,
        error: "Please enter your delivery address.",
      };
    }
    const feeCheck = await refreshDeliveryFeeFromLocation("DELIVERY");
    if (feeCheck && !feeCheck.isDeliverable) {
      return {
        submitted: false,
        error: feeCheck.message || "Delivery is not available at this location / order total.",
      };
    }
  }

  submittedIdempotencyKeys.add(args.idempotencyKey);
  mascot.setSubmittingOrder(true);
  mascot.setError(null, null);

  try {
    // Default-safe dry-run interception (never touches production POST /api/orders!)
    if (mascot.isDryRun) {
      const mockOrderNumber = buildClientDryRunOrderNumber();
      cartStore.clearCart();
      mascot.setDryRunOrderNumber(mockOrderNumber);
      mascot.setNeedsConfirmation(false);
      mascot.setConfirmationToken(null);
      mascot.setShowCustomerForm(false);
      mascot.setShowSummaryCard(false);
      mascot.setMood("order_confirmed");
      return { submitted: true, dryRun: true, orderNumber: mockOrderNumber };
    }

    // Exact payload shape used by app/(store)/checkout/page.tsx
    const orderPayload = {
      customerName: mascot.customerName.trim(),
      customerPhone: cleanedPhone,
      customerEmail: null,
      whatsappOptIn: true,
      orderType,
      deliveryAddress: orderType === "DELIVERY" ? resolvedAddress : null,
      deliveryInstructions: "",
      deliveryLat:
        orderType === "DELIVERY" && locationStore.coordinates
          ? locationStore.coordinates.lat
          : null,
      deliveryLng:
        orderType === "DELIVERY" && locationStore.coordinates
          ? locationStore.coordinates.lng
          : null,
      loyaltyPointsRedeemed: 0,
      items: cartStore.items.map((item) => ({
        menuItemId: item.menuItemId,
        itemName: item.name,
        variantName: item.variant?.name,
        basePrice: item.price,
        variantPrice: item.variant?.price || 0,
        addonsPrice:
          item.addOns?.reduce((sum, a) => sum + a.price * (a.quantity || 1), 0) || 0,
        quantity: item.quantity,
        addOns:
          item.addOns?.map((a) => ({
            addonName: a.name,
            addonPrice: a.price,
            quantity: a.quantity || 1,
          })) || [],
      })),
    };

    const res = await fetch("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(orderPayload),
    });

    if (!res.ok) {
      submittedIdempotencyKeys.delete(args.idempotencyKey);
      const errBody = (await res.json().catch(() => ({}))) as { error?: string };
      const msg = errBody.error || `Failed to place order (${res.status}).`;
      mascot.setError("ORDER_FAILED", msg);
      mascot.setMood("error_offline");
      return { submitted: false, error: msg };
    }

    const responseData = (await res.json()) as { orderNumber?: string };
    const orderNumber = responseData.orderNumber || "ORD-00000000";

    cartStore.clearCart();
    mascot.setNeedsConfirmation(false);
    mascot.setConfirmationToken(null);
    mascot.setShowCustomerForm(false);
    mascot.setShowSummaryCard(false);
    mascot.setMood("order_confirmed");
    mascot.setOpen(false);
    ctx.navigate(`/order-confirmed?order=${encodeURIComponent(orderNumber)}`);

    return { submitted: true, dryRun: false, orderNumber };
  } catch (err) {
    submittedIdempotencyKeys.delete(args.idempotencyKey);
    const msg =
      err instanceof Error ? err.message : "Network error while placing order.";
    mascot.setError("ORDER_FAILED", msg);
    mascot.setMood("error_offline");
    return { submitted: false, error: msg };
  } finally {
    useMascotStore.getState().setSubmittingOrder(false);
  }
}

export async function executeMascotToolCalls(
  toolCalls: MascotToolCall[],
  ctx: MascotBridgeContext
): Promise<{
  detectedLocation?: boolean;
  orderResult?: OrderSubmissionResult;
}> {
  const mascot = useMascotStore.getState();
  const cartStore = useCartStore.getState();
  const locationStore = useLocationStore.getState();

  let detectedLocation = false;
  let orderResult: OrderSubmissionResult | undefined;

  for (const tc of toolCalls) {
    switch (tc.name) {
      case "filterMenu": {
        if (ctx.onFilterMenuInline?.(tc.args)) {
          break;
        }
        const params = new URLSearchParams();
        let slug = tc.args.categorySlug?.trim() || "";
        let catName = tc.args.categoryName?.trim() || "";
        const qTrim = tc.args.searchQuery?.trim() || "";
        // Safety net: collapse generic slugs to broad family tokens so ALL sections render together
        // (and NEVER leave generic category words inside ?q= which filters out real items!)
        const isGenericSearchWord =
          /^(?:all\s+)?(?:pizzas?|burgers?|drinks?|beverages?|cold\s*drinks?|shakes?|thick\s*shakes?|milkshakes?|ice[\s-]*creams?|mocktails?|coolers?|momos?|pastas?|sandwich(?:es)?|fries|french\s*fries|desserts?|sides?)$/i.test(
            qTrim
          );
        if (/^(?:pizza-cat_pizz|pizzas?-[a-z0-9-]+|pizzas?)$/i.test(slug) && (!qTrim || isGenericSearchWord)) {
          slug = "pizza";
          catName = "All Pizzas";
        } else if (/^(?:burgers?-cat|burgers?)$/i.test(slug) && (!qTrim || isGenericSearchWord)) {
          slug = "burger";
          catName = "All Burgers";
        } else if (/^(?:shakes?|milkshakes?|cold[\s-]*coffee)$/i.test(slug) && (!qTrim || isGenericSearchWord)) {
          slug = "shake";
          catName = "Shakes & Cold Coffee";
        } else if (/^(?:drinks?|beverages?|cold[\s-]*drinks?|mocktails?)$/i.test(slug) && (!qTrim || isGenericSearchWord)) {
          slug = "drink";
          catName = "Drinks & Beverages";
        } else if (/^(?:ice[\s-]*creams?|sundae)$/i.test(slug) && (!qTrim || isGenericSearchWord)) {
          slug = "ice-cream";
          catName = "Ice Cream";
        }
        if (slug) params.set("category", slug);
        else if (catName) params.set("category", catName);
        if (slug && catName) {
          params.set("categoryName", catName);
        }
        if (qTrim && !isGenericSearchWord) {
          params.set("q", qTrim);
        }
        if (typeof tc.args.isVeg === "boolean") {
          params.set("veg", String(tc.args.isVeg));
        }
        if (typeof tc.args.maxPrice === "number" && tc.args.maxPrice > 0) {
          params.set("maxPrice", String(Math.round(tc.args.maxPrice)));
        }
        const qs = params.toString();
        ctx.navigate(qs ? `/menu?${qs}` : "/menu");
        break;
      }

      case "openItemOptions": {
        // FIX 1: Never open legacy centered ItemCustomizationModal while multi-card dock is active!
        if (mascot.customizationQueue.length > 0) {
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent(MASCOT_CLOSE_ITEM_EVENT));
          }
          break;
        }
        if (ctx.onOpenItemInline?.(tc.args)) {
          break;
        }
        if (ctx.pathname === "/menu" && typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(MASCOT_OPEN_ITEM_EVENT, {
              detail: {
                menuItemId: tc.args.menuItemId,
                itemName: tc.args.itemName,
              },
            })
          );
        } else {
          const params = new URLSearchParams({
            item: tc.args.menuItemId,
            customize: "true",
          });
          ctx.navigate(`/menu?${params.toString()}`);
        }
        break;
      }

      case "addToCart": {
        const addOns = (tc.args.addOns ?? []).map((a) => ({
          id: a.id,
          name: a.name,
          price: a.price,
          quantity: a.quantity || 1,
        }));
        const addonsTotal = addOns.reduce(
          (sum, a) => sum + a.price * a.quantity,
          0
        );
        const unitPrice = tc.args.authoritativeUnitPrice;
        const newItem: CartItem = {
          id: `${tc.args.menuItemId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          menuItemId: tc.args.menuItemId,
          name: tc.args.itemName,
          price: unitPrice,
          quantity: tc.args.quantity,
          ...(tc.args.variantId
            ? {
                variant: {
                  id: tc.args.variantId,
                  name: tc.args.variantName || "",
                  price: unitPrice,
                },
              }
            : {}),
          addOns,
          totalPrice: (unitPrice + addonsTotal) * tc.args.quantity,
        };
        cartStore.addItem(newItem);
        mascot.setDryRunOrderNumber(null);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "updateCartItem": {
        if (tc.args.quantity <= 0) {
          cartStore.removeItem(tc.args.cartItemId);
        } else {
          cartStore.updateQuantity(tc.args.cartItemId, tc.args.quantity);
        }
        mascot.setDryRunOrderNumber(null);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "removeFromCart": {
        cartStore.removeItem(tc.args.cartItemId);
        mascot.setDryRunOrderNumber(null);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "modifyCartItemAddOns": {
        const targetId =
          tc.args.cartItemId ??
          (tc.args.menuItemId
            ? [...cartStore.items].reverse().find((i) => i.menuItemId === tc.args.menuItemId)?.id
            : undefined);
        if (targetId) {
          cartStore.modifyItemAddOns(
            targetId,
            tc.args.operations.map((op) => ({
              action: op.action,
              addOnId: op.addOnId,
              ...(op.name ? { name: op.name } : {}),
              ...(typeof op.price === "number" ? { price: op.price } : {}),
              quantity: op.quantity,
            }))
          );
          mascot.setDryRunOrderNumber(null);
          void refreshDeliveryFeeFromLocation();
        }
        break;
      }

      case "replaceCartItem": {
        const oldLine =
          (tc.args.oldCartItemId
            ? cartStore.items.find((i) => i.id === tc.args.oldCartItemId)
            : undefined) ??
          (tc.args.oldMenuItemId
            ? cartStore.items.find((i) => i.menuItemId === tc.args.oldMenuItemId)
            : undefined);
        if (oldLine) {
          const addOns = (tc.args.newAddOns ?? [])
            .filter((a): a is typeof a & { name: string; price: number } =>
              Boolean(a.name && typeof a.price === "number")
            )
            .map((a) => ({
              id: a.addOnId ?? a.id ?? "",
              name: a.name,
              price: a.price,
              quantity: Math.max(1, a.quantity || 1),
            }));
          const unitPrice = tc.args.newAuthoritativeUnitPrice ?? 0;
          const addOnSum = addOns.reduce((s, a) => s + a.price * a.quantity, 0);
          const qty = tc.args.newQuantity ?? oldLine.quantity;
          // Single atomic Zustand update — never leaves cart half-mutated!
          cartStore.replaceItem(oldLine.id, {
            id: `${tc.args.newMenuItemId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            menuItemId: tc.args.newMenuItemId,
            name: tc.args.newItemName ?? "Item",
            price: unitPrice,
            quantity: qty,
            ...(tc.args.newVariantId
              ? {
                  variant: {
                    id: tc.args.newVariantId,
                    name: tc.args.newVariantName ?? "",
                    price: unitPrice,
                  },
                }
              : {}),
            addOns,
            totalPrice: (unitPrice + addOnSum) * qty,
          });
          mascot.setDryRunOrderNumber(null);
          mascot.setHasSeenSummary(false);
          mascot.setNeedsConfirmation(false);
          mascot.setConfirmationToken(null);
          void refreshDeliveryFeeFromLocation();
        }
        break;
      }

      case "setOrderType": {
        mascot.setOrderType(tc.args.orderType);
        if (tc.args.paymentMethod) mascot.setPaymentMethod(tc.args.paymentMethod);
        void refreshDeliveryFeeFromLocation(tc.args.orderType);
        break;
      }

      case "clearCart": {
        cartStore.clearCart();
        mascot.setCustomizationQueue([]);
        mascot.setCategoryPickers([]);
        mascot.setWorkingMemory(null);
        mascot.setCheckoutFlow(null);
        mascot.setHasSeenSummary(false);
        mascot.setNeedsConfirmation(false);
        mascot.setConfirmationToken(null);
        mascot.setShowSummaryCard(false);
        mascot.setShowCustomerForm(false);
        mascot.setDryRunOrderNumber(null);
        mascot.clearDeliveryInfo();
        mascot.persistSessionToStorage();
        break;
      }

      case "openCart": {
        mascot.openCartView();
        break;
      }

      case "closeCart": {
        mascot.closeCartView();
        break;
      }

      case "showOrderSummary": {
        mascot.closeCartView();
        mascot.setShowSummaryCard(true);
        mascot.setHasSeenSummary(true);
        mascot.setDryRunOrderNumber(null);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "setCustomerInfo": {
        const cleanName = tc.args.name ? sanitizeCustomerName(tc.args.name) : null;
        if (cleanName) mascot.setCustomerName(cleanName, true);
        if (tc.args.phone && INDIAN_MOBILE_REGEX.test(tc.args.phone)) {
          mascot.setCustomerPhone(tc.args.phone);
        }
        if (tc.args.deliveryAddress) {
          mascot.setDeliveryAddress(tc.args.deliveryAddress);
        }
        if (tc.args.orderType) {
          mascot.setOrderType(tc.args.orderType);
          void refreshDeliveryFeeFromLocation(tc.args.orderType);
        }
        break;
      }

      case "requestDeliveryLocation": {
        await locationStore.detectLocation();
        const updated = useLocationStore.getState();
        if (updated.address) {
          mascot.setDeliveryAddress(updated.address);
        }
        detectedLocation = Boolean(updated.coordinates);
        await refreshDeliveryFeeFromLocation("DELIVERY");
        break;
      }

      case "requestOrderConfirmation": {
        mascot.setShowSummaryCard(true);
        mascot.setNeedsConfirmation(true);
        if (tc.args.summaryReadBack) {
          mascot.setHasSeenSummary(true);
        }
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "submitOrderToPOS": {
        orderResult = await submitOrderViaBridge(tc.args, ctx);
        break;
      }

      default:
        break;
    }
  }

  return { detectedLocation, orderResult };
}
