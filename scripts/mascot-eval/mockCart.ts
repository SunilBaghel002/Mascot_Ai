import { getAddOnsForVariant, type LiveMenuContext } from "@/lib/mascot/menuContext";
import type {
  MascotCartItemSnapshot,
  MascotOrderType,
  MascotToolCall,
} from "@/types/mascot";
import type { EvalCartItemSeed } from "./types";

export interface MockCustomerState {
  savedName?: string;
  name?: string;
  phone?: string;
  orderType?: MascotOrderType;
  deliveryAddress?: string;
  hasDeliveryGps: boolean;
  coordinates?: { lat: number; lng: number } | null;
}

export interface MockCartState {
  items: MascotCartItemSnapshot[];
  customer: MockCustomerState;
  subtotal: number;
  gstAmount: number;
  total: number;
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

function recomputeTotals(items: MascotCartItemSnapshot[]): {
  subtotal: number;
  gstAmount: number;
  total: number;
} {
  const subtotal = roundMoney(items.reduce((sum, i) => sum + i.totalPrice, 0));
  const gstAmount = Math.round(subtotal * 0.05);
  return { subtotal, gstAmount, total: subtotal + gstAmount };
}

export function isCartItemSeedArray(
  input: unknown
): input is EvalCartItemSeed[] {
  if (!Array.isArray(input) || input.length === 0) return false;
  const first = input[0] as Record<string, unknown>;
  return typeof first?.itemName === "string" && !("cartItemId" in first);
}

/**
 * Resolves human-readable scenario cart seeds (by item/variant/add-on name) into
 * live DB-grounded MascotCartItemSnapshot rows with zero hardcoded UUIDs.
 */
export function resolveCartSeeds(
  seeds: MascotCartItemSnapshot[] | EvalCartItemSeed[] | undefined,
  liveMenu: LiveMenuContext
): MascotCartItemSnapshot[] {
  if (!seeds || seeds.length === 0) return [];
  if (!isCartItemSeedArray(seeds)) {
    return seeds.map((item) => ({ ...item, addOns: [...item.addOns] }));
  }

  const resolved: MascotCartItemSnapshot[] = [];
  seeds.forEach((seed, idx) => {
    const targetItem = liveMenu.items.find(
      (i) => i.name.toLowerCase() === seed.itemName.toLowerCase()
    );
    if (!targetItem) return;

    const variant = seed.variantName
      ? targetItem.variants.find(
          (v) => v.name.toLowerCase() === seed.variantName!.toLowerCase()
        )
      : targetItem.variants.find((v) => v.isDefault) ?? targetItem.variants[0];

    const availableAddOns = getAddOnsForVariant(targetItem, variant?.name ?? null);
    const addOns = (seed.addOnNames ?? [])
      .map((name) =>
        availableAddOns.find((a) => a.name.toLowerCase() === name.toLowerCase())
      )
      .filter((a): a is NonNullable<typeof a> => Boolean(a))
      .map((a) => ({ id: a.id, name: a.name, price: a.price, quantity: 1 }));

    const basePrice = variant ? variant.price : targetItem.displayPrice;
    const addOnsTotal = addOns.reduce((s, a) => s + a.price * a.quantity, 0);
    const unitPrice = roundMoney(basePrice + addOnsTotal);
    const quantity = Math.max(1, seed.quantity);

    resolved.push({
      cartItemId: `mock-${idx + 1}-${targetItem.id.slice(0, 6)}`,
      menuItemId: targetItem.id,
      name: targetItem.name,
      ...(variant ? { variantId: variant.id, variantName: variant.name } : {}),
      addOns,
      quantity,
      unitPrice,
      totalPrice: roundMoney(unitPrice * quantity),
    });
  });

  return resolved;
}

export function createMockCartState(
  items: MascotCartItemSnapshot[] = [],
  customer: Partial<MockCustomerState> = {}
): MockCartState {
  const totals = recomputeTotals(items);
  return {
    items: items.map((i) => ({ ...i, addOns: [...i.addOns] })),
    customer: {
      hasDeliveryGps: Boolean(customer.coordinates || customer.hasDeliveryGps),
      ...customer,
    },
    ...totals,
  };
}

/**
 * Pure reducer that simulates Track B's cart updates strictly from server-validated
 * tool calls and authoritativeUnitPrice values.
 */
export function applyValidatedToolCallsToCart(
  state: MockCartState,
  toolCalls: MascotToolCall[],
  liveMenu: LiveMenuContext
): MockCartState {
  let items = state.items.map((i) => ({ ...i, addOns: [...i.addOns] }));
  let customer: MockCustomerState = { ...state.customer };

  for (const call of toolCalls) {
    switch (call.name) {
      case "addToCart": {
        const liveItem = liveMenu.items.find((i) => i.id === call.args.menuItemId);
        const addOns = (call.args.addOns ?? []).map((a) => ({ ...a }));
        const unitPrice = roundMoney(call.args.authoritativeUnitPrice);
        const addOnKey = addOns
          .map((a) => `${a.id}:${a.quantity}`)
          .sort()
          .join(",");
        const existingIdx = items.findIndex(
          (i) =>
            i.menuItemId === call.args.menuItemId &&
            (i.variantId ?? "") === (call.args.variantId ?? "") &&
            i.addOns
              .map((a) => `${a.id}:${a.quantity}`)
              .sort()
              .join(",") === addOnKey
        );

        if (existingIdx >= 0) {
          const existing = items[existingIdx]!;
          const nextQty = existing.quantity + call.args.quantity;
          items[existingIdx] = {
            ...existing,
            quantity: nextQty,
            unitPrice,
            totalPrice: roundMoney(unitPrice * nextQty),
          };
        } else {
          items.push({
            cartItemId: `sim-${items.length + 1}-${call.args.menuItemId.slice(0, 6)}`,
            menuItemId: call.args.menuItemId,
            name: liveItem?.name ?? call.args.itemName,
            ...(call.args.variantId ? { variantId: call.args.variantId } : {}),
            ...(call.args.variantName ? { variantName: call.args.variantName } : {}),
            addOns,
            quantity: call.args.quantity,
            unitPrice,
            totalPrice: roundMoney(unitPrice * call.args.quantity),
          });
        }
        break;
      }

      case "updateCartItem": {
        const idx = items.findIndex((i) => i.cartItemId === call.args.cartItemId);
        if (idx >= 0) {
          if (call.args.quantity <= 0) {
            items = items.filter((_, i) => i !== idx);
          } else {
            const target = items[idx]!;
            items[idx] = {
              ...target,
              quantity: call.args.quantity,
              totalPrice: roundMoney(target.unitPrice * call.args.quantity),
            };
          }
        }
        break;
      }

      case "removeFromCart": {
        items = items.filter((i) => i.cartItemId !== call.args.cartItemId);
        break;
      }

      case "setOrderType": {
        customer = { ...customer, orderType: call.args.orderType };
        break;
      }

      case "setCustomerInfo": {
        customer = {
          ...customer,
          ...(call.args.name ? { name: call.args.name } : {}),
          ...(call.args.phone ? { phone: call.args.phone } : {}),
          ...(call.args.deliveryAddress
            ? { deliveryAddress: call.args.deliveryAddress }
            : {}),
          ...(call.args.orderType ? { orderType: call.args.orderType } : {}),
        };
        break;
      }

      default:
        break;
    }
  }

  return {
    items,
    customer,
    ...recomputeTotals(items),
  };
}
