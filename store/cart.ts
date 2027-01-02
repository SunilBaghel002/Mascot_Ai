import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface CartItem {
  id: string; // Unique ID for the cart line item (e.g. uuid)
  menuItemId: string;
  name: string;
  price: number;
  quantity: number;
  imageUrl?: string;
  categoryId?: string;
  isVeg?: boolean;
  variant?: {
    id: string;
    name: string;
    price: number;
  };
  addOns?: Array<{
    id: string;
    name: string;
    price: number;
    quantity: number;
  }>;
  totalPrice: number;
}

export interface CartAddOnOperation {
  action: "add" | "remove" | "set_quantity";
  addOnId: string;
  name?: string;
  price?: number;
  quantity?: number;
}

interface CartStore {
  cartId: string;
  items: CartItem[];
  lastEditId?: string;
  commitEdit: (turnId: string, expected: CartItem[], items: CartItem[]) => boolean;
  addItem: (item: CartItem) => void;
  removeItem: (id: string) => void;
  updateQuantity: (id: string, quantity: number) => void;
  modifyItemAddOns: (id: string, operations: CartAddOnOperation[]) => void;
  replaceItem: (oldCartItemId: string, newItem: CartItem) => void;
  clearCart: () => void;
  getCartTotal: () => number;
  getCartCount: () => number;
}

function normalizeAddOnsForKey(addOns?: CartItem["addOns"]): string {
  if (!addOns || addOns.length === 0) return "[]";
  return JSON.stringify(
    [...addOns]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((a) => ({ id: a.id, q: Math.max(1, a.quantity || 1) }))
  );
}

function recomputeCartLineTotal(item: CartItem): number {
  const unitPrice =
    item.variant?.price && item.variant.price > 0 ? item.variant.price : item.price;
  const addonsPrice =
    item.addOns?.reduce((a, b) => a + b.price * Math.max(1, b.quantity || 1), 0) || 0;
  return Math.round((unitPrice + addonsPrice) * item.quantity * 100) / 100;
}

export const useCartStore = create<CartStore>()(
  persist(
    (set, get) => ({
      cartId: "",
      items: [],
      // One persisted update for the whole priced projection, including its replay marker.
      commitEdit: (turnId, expected, items) => {
        const current = get();
        if (current.lastEditId === turnId || current.items !== expected ||
            new Set(items.map(item => item.id)).size !== items.length) return false;
        set({ items, lastEditId: turnId, cartId: expected.length ? current.cartId : crypto.randomUUID() });
        return get().items === items;
      },
      addItem: (item) => {
        set((state) => {
          const itemKey = normalizeAddOnsForKey(item.addOns);
          // Check if identical item (same variant & sorted addons with quantities) exists
          const existingItemIndex = state.items.findIndex(
            (i) =>
              i.menuItemId === item.menuItemId &&
              i.variant?.id === item.variant?.id &&
              normalizeAddOnsForKey(i.addOns) === itemKey
          );

          if (existingItemIndex > -1) {
            const newItems = [...state.items];
            const updated: CartItem = {
              ...newItems[existingItemIndex]!,
              quantity: newItems[existingItemIndex]!.quantity + item.quantity,
            };
            updated.totalPrice = recomputeCartLineTotal(updated);
            newItems[existingItemIndex] = updated;
            return { items: newItems };
          }
          return {
            cartId: state.items.length ? state.cartId : crypto.randomUUID(),
            items: [...state.items, { ...item, totalPrice: recomputeCartLineTotal(item) }],
          };
        });
      },
      removeItem: (id) =>
        set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
      updateQuantity: (id, quantity) =>
        set((state) => ({
          items: state.items.map((item) => {
            if (item.id === id) {
              const updated: CartItem = { ...item, quantity };
              updated.totalPrice = recomputeCartLineTotal(updated);
              return updated;
            }
            return item;
          }),
        })),
      modifyItemAddOns: (id, operations) =>
        set((state) => ({
          items: state.items.map((item) => {
            if (item.id !== id) return item;
            const addOns = (item.addOns ?? []).map((a) => ({ ...a }));
            for (const op of operations) {
              const idx = addOns.findIndex((a) => a.id === op.addOnId);
              const delta = Math.max(1, Math.min(5, Math.round(op.quantity ?? 1)));
              if (op.action === "add") {
                if (idx >= 0) {
                  addOns[idx]!.quantity = Math.min(5, (addOns[idx]!.quantity || 1) + delta);
                  if (typeof op.price === "number") addOns[idx]!.price = op.price;
                } else if (op.name && typeof op.price === "number") {
                  addOns.push({
                    id: op.addOnId,
                    name: op.name,
                    price: op.price,
                    quantity: delta,
                  });
                }
              } else if (op.action === "remove") {
                if (idx >= 0) {
                  const currentQty = addOns[idx]!.quantity || 1;
                  if (op.quantity !== undefined && currentQty > delta) {
                    addOns[idx]!.quantity = currentQty - delta;
                  } else {
                    addOns.splice(idx, 1);
                  }
                }
              } else if (op.action === "set_quantity") {
                const targetQty = Math.max(0, Math.min(5, Math.round(op.quantity ?? 0)));
                if (targetQty <= 0) {
                  if (idx >= 0) addOns.splice(idx, 1);
                } else if (idx >= 0) {
                  addOns[idx]!.quantity = targetQty;
                  if (typeof op.price === "number") addOns[idx]!.price = op.price;
                } else if (op.name && typeof op.price === "number") {
                  addOns.push({
                    id: op.addOnId,
                    name: op.name,
                    price: op.price,
                    quantity: targetQty,
                  });
                }
              }
            }
            const updated: CartItem = { ...item, addOns };
            updated.totalPrice = recomputeCartLineTotal(updated);
            return updated;
          }),
        })),
      replaceItem: (oldCartItemId, newItem) =>
        set((state) => {
          const remaining = state.items.filter((item) => item.id !== oldCartItemId);
          const itemKey = normalizeAddOnsForKey(newItem.addOns);
          const existingIdx = remaining.findIndex(
            (i) =>
              i.menuItemId === newItem.menuItemId &&
              i.variant?.id === newItem.variant?.id &&
              normalizeAddOnsForKey(i.addOns) === itemKey
          );
          if (existingIdx > -1) {
            const updated: CartItem = {
              ...remaining[existingIdx]!,
              quantity: remaining[existingIdx]!.quantity + newItem.quantity,
            };
            updated.totalPrice = recomputeCartLineTotal(updated);
            remaining[existingIdx] = updated;
            return { items: remaining };
          }
          return {
            items: [...remaining, { ...newItem, totalPrice: recomputeCartLineTotal(newItem) }],
          };
        }),
      clearCart: () => set({ items: [] }),
      getCartTotal: () => {
        return get().items.reduce((total, item) => total + item.totalPrice, 0);
      },
      getCartCount: () => {
        return get().items.reduce((count, item) => count + item.quantity, 0);
      },
    }),
    {
      name: 'hello-pizza-cart',
      storage: createJSONStorage(() => sessionStorage),
    }
  )
);
