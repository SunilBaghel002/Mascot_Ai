"use client";

import { useCartStore, type CartItem } from "@/store/cart";
import { cartEditSchema } from "@/lib/mascot/cartPlanSchema";
import { MascotCartItemSnapshotSchema } from "@/lib/mascot/schemas";
import { useLocationStore } from "@/store/location";
import type { DeliveryFeeResult } from "@/lib/delivery";
import type {
  MascotCartItemSnapshot,
  MascotOrderType,
  MascotToolCall,
} from "@/types/mascot";
import { useMascotStore } from "./useMascotStore";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;
export const MASCOT_OPEN_ITEM_EVENT = "mascot:open-item-options";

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

// Check the entire application-level operation before touching the cart.
export function applyCartEdit(id: string, before: CartItem[], edit: unknown, summary: unknown) {
  const parsed = cartEditSchema.safeParse(edit);
  const lines = MascotCartItemSnapshotSchema.array().safeParse(summary);
  if (!parsed.success || !lines.success || parsed.data.turnId !== id) return false;
  const { lineId, action, categoryId, isVeg, imageUrl } = parsed.data;
  const target = action !== "add" ? before.findIndex(i => i.id === lineId) : before.length;
  if (target < 0 || lines.data.length !== before.length + Number(action === "add") ||
      lines.data[target]?.cartItemId !== lineId || (action === "add" && lineId !== id)) return false;
  if (action === "removeExtras") {
    const old = before[target];
    const line = lines.data[target];
    const extras = old.addOns ?? [];
    // This edit can only shrink the applied option set. Even a malformed
    // proposal cannot change the base product or reduce its quantity.
    if (old.menuItemId !== line.menuItemId || old.variant?.id !== line.variantId ||
        old.quantity !== line.quantity || line.addOns.length >= extras.length ||
        new Set(line.addOns.map(a => a.id)).size !== line.addOns.length ||
        line.addOns.some(a => !extras.some(b => b.id === a.id && b.quantity === a.quantity))) return false;
  }
  if (action === "updateAddonQty") {
    const old = before[target];
    const line = lines.data[target];
    const extras = old.addOns ?? [];
    // Same base item, variant, quantity, and exact same set of applied add-ons.
    // Every add-on must be either doubled (within 1..20) or set to 1.
    if (old.menuItemId !== line.menuItemId || old.variant?.id !== line.variantId ||
        old.quantity !== line.quantity || !extras.length || line.addOns.length !== extras.length ||
        new Set(line.addOns.map(a => a.id)).size !== extras.length) return false;
    const oldById = new Map(extras.map(a => [a.id, a]));
    if (line.addOns.some(a => !oldById.has(a.id) || a.quantity < 1 || a.quantity > 20)) return false;
    const allDoubled = line.addOns.every(a => a.quantity === oldById.get(a.id)!.quantity * 2);
    const allOne = line.addOns.every(a => a.quantity === 1);
    if (!allDoubled && !allOne) return false;
  }
  if (lines.data.some((line, i) => {
    if (i === target) return false;
    const old = before[i];
    const extras = old.addOns ?? [];
    return line.cartItemId !== old.id || line.menuItemId !== old.menuItemId ||
      line.variantId !== old.variant?.id || line.quantity !== old.quantity ||
      line.addOns.length !== extras.length ||
      line.addOns.some((a, j) => a.id !== extras[j].id || a.quantity !== extras[j].quantity);
  })) return false;
  const items = lines.data.map((line, i) => ({
    ...(i === target ? { categoryId, isVeg, imageUrl: imageUrl ?? undefined } : before[i]),
    id: line.cartItemId, menuItemId: line.menuItemId, name: line.name, price: line.unitPrice,
    quantity: line.quantity, totalPrice: line.totalPrice, addOns: line.addOns,
    variant: line.variantId ? {
      id: line.variantId, name: line.variantName ?? "", price: line.unitPrice,
    } : undefined,
  }));
  return useCartStore.getState().commitEdit(id, before, items);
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
    if (mascot.sessionId !== useMascotStore.getState().sessionId ||
        useMascotStore.getState().orderType !== "DELIVERY" ||
        useCartStore.getState().getCartTotal() !== orderTotal ||
        useLocationStore.getState().coordinates !== coords) return null;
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

export async function executeMascotToolCalls(
  toolCalls: MascotToolCall[],
  ctx: MascotBridgeContext
): Promise<{
  detectedLocation?: boolean;
}> {
  const mascot = useMascotStore.getState();
  const cartStore = useCartStore.getState();
  const locationStore = useLocationStore.getState();

  let detectedLocation = false;

  for (const tc of toolCalls) {
    switch (tc.name) {
      case "filterMenu": {
        if (ctx.onFilterMenuInline?.(tc.args)) {
          break;
        }
        const params = new URLSearchParams();
        if (tc.args.categorySlug) params.set("category", tc.args.categorySlug);
        else if (tc.args.categoryName) params.set("category", tc.args.categoryName);
        if (tc.args.categorySlug && tc.args.categoryName) {
          params.set("categoryName", tc.args.categoryName.trim());
        }
        if (tc.args.searchQuery) params.set("q", tc.args.searchQuery);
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
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "updateCartItem": {
        if (tc.args.quantity <= 0) {
          cartStore.removeItem(tc.args.cartItemId);
        } else {
          cartStore.updateQuantity(tc.args.cartItemId, tc.args.quantity);
        }
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "removeFromCart": {
        cartStore.removeItem(tc.args.cartItemId);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "setOrderType": {
        mascot.setOrderType(tc.args.orderType);
        void refreshDeliveryFeeFromLocation(tc.args.orderType);
        break;
      }

      case "showOrderSummary": {
        mascot.setShowSummaryCard(true);
        mascot.setHasSeenSummary(true);
        void refreshDeliveryFeeFromLocation();
        break;
      }

      case "setCustomerInfo": {
        if (tc.args.name) mascot.setCustomerName(tc.args.name, true);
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

      case "submitOrderToPOS":
        throw new Error("Unexpected order instruction. Please review your cart.");

      default:
        break;
    }
  }

  return { detectedLocation };
}
