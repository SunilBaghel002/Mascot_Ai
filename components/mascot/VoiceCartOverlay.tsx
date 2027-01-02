"use client";

import { ArrowRight, Minus, Plus, ShoppingBag, Trash2, X } from "lucide-react";
import type { MascotCartItemSnapshot } from "@/types/mascot";

interface VoiceCartOverlayProps {
  items: MascotCartItemSnapshot[];
  revision: number;
  highlightLatest?: boolean;
  disabled?: boolean;
  onUpdateQty: (cartItemId: string, nextQty: number) => void;
  onRemoveItem: (cartItemId: string) => void;
  onClearCart?: () => void;
  onProceedToCheckout?: () => void;
  onClose: () => void;
}

/**
 * Clean, airy white editorial Cart Sheet:
 * - Zero heavy dark header, zero nested box-in-box clutter, crisp hairline rows.
 * - Prominent emerald add-on chips and explicit Base + Add-ons price breakdown.
 */
export default function VoiceCartOverlay({
  items,
  revision,
  highlightLatest = false,
  disabled = false,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onProceedToCheckout,
  onClose,
}: VoiceCartOverlayProps) {
  const subtotal = Math.round(items.reduce((sum, i) => sum + i.totalPrice, 0) * 100) / 100;
  const itemCount = items.reduce((sum, i) => sum + i.quantity, 0);

  return (
    <div
      role="dialog"
      aria-label="Your Cart"
      data-cart-revision={revision}
      data-testid="voice-cart-overlay"
      className="pointer-events-auto w-full rounded-3xl bg-white border border-[#e9e0d2] shadow-[0_22px_56px_-14px_rgba(28,25,23,0.22)] overflow-hidden transition-all duration-200"
    >
      {/* Airy Header */}
      <div className="px-5 py-4 border-b border-[#f1ebe0] flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-[17px] font-extrabold text-warm-900 leading-tight">
              Your Cart
            </h3>
            <span className="px-2 py-0.5 rounded-full bg-[#f6f1e8] text-warm-700 text-[11px] font-bold tabular-nums">
              {itemCount} {itemCount === 1 ? "item" : "items"}
            </span>
          </div>
          <p className="text-[12px] font-medium text-warm-500 mt-0.5">
            {itemCount === 0
              ? "Empty — tell Bunny what you'd like to order"
              : `Subtotal ₹${subtotal} · excl. GST`}
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close cart"
          className="w-8 h-8 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-700 flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      {items.length === 0 ? (
        <div className="px-6 py-10 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-[#f6f1e8] flex items-center justify-center mx-auto">
            <ShoppingBag className="w-5 h-5 text-warm-500" />
          </div>
          <p className="text-sm font-bold text-warm-900">Your cart is empty</p>
          <p className="text-xs text-warm-500">
            Speak or tap any item from the menu to add it.
          </p>
        </div>
      ) : (
        <>
          <div className="max-h-[46vh] overflow-y-auto px-5 divide-y divide-[#f1ebe0]">
            {items.map((item, idx) => {
              const isLatest = highlightLatest && idx === items.length - 1;
              const addOnsUnitSum =
                Math.round(
                  item.addOns.reduce(
                    (s, a) => s + a.price * Math.max(1, a.quantity || 1),
                    0
                  ) * 100
                ) / 100;
              return (
                <div key={item.cartItemId} className="py-3.5 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-[13.5px] font-bold text-warm-900 leading-snug">
                          {item.name}
                        </p>
                        {item.variantName && (
                          <span className="px-2 py-0.5 rounded-md bg-[#f6f1e8] text-[10.5px] font-semibold text-warm-700">
                            {item.variantName}
                          </span>
                        )}
                        {isLatest && (
                          <span className="px-1.5 py-0.5 rounded-md bg-emerald-50 text-emerald-700 text-[10px] font-bold">
                            New
                          </span>
                        )}
                      </div>

                      {item.addOns.length > 0 ? (
                        <p className="text-[11px] font-medium text-warm-500 tabular-nums mt-0.5">
                          Base ₹{item.unitPrice} + Add-ons ₹{addOnsUnitSum}
                          {item.quantity > 1 ? ` × ${item.quantity}` : ""}
                        </p>
                      ) : (
                        <p className="text-[11px] font-medium text-warm-400 mt-0.5">
                          No add-ons
                        </p>
                      )}
                    </div>

                    <span className="text-[14px] font-extrabold text-warm-900 tabular-nums shrink-0">
                      ₹{item.totalPrice}
                    </span>
                  </div>

                  {/* Prominent Add-Ons Chip Row */}
                  {item.addOns.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {item.addOns.map((a) => {
                        const q = Math.max(1, a.quantity || 1);
                        const lt = Math.round(a.price * q * 100) / 100;
                        const label =
                          q === 2
                            ? `Double ${a.name} ×2`
                            : q > 2
                              ? `${a.name} ×${q}`
                              : a.name;
                        return (
                          <span
                            key={`${item.cartItemId}-${a.id}-${a.name}`}
                            className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10.5px] font-bold text-emerald-800"
                          >
                            <span>+ {label}</span>
                            <span className="text-emerald-600 tabular-nums">₹{lt}</span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/* Qty & Remove Controls */}
                  <div className="flex items-center justify-end gap-1.5">
                    <div className="inline-flex items-center gap-1 bg-[#f6f1e8] rounded-full p-0.5">
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Decrease ${item.name} quantity`}
                        onClick={() => onUpdateQty(item.cartItemId, item.quantity - 1)}
                        className="w-6 h-6 rounded-full hover:bg-white text-warm-800 flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center text-xs font-extrabold tabular-nums text-warm-900">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Increase ${item.name} quantity`}
                        onClick={() => onUpdateQty(item.cartItemId, item.quantity + 1)}
                        className="w-6 h-6 rounded-full bg-warm-900 hover:bg-black text-white flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={disabled}
                      aria-label={`Remove ${item.name}`}
                      onClick={() => onRemoveItem(item.cartItemId)}
                      className="w-7 h-7 rounded-full hover:bg-red-50 text-warm-400 hover:text-primary flex items-center justify-center cursor-pointer disabled:opacity-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <div className="px-5 py-4 border-t border-[#f1ebe0] bg-[#fcfaf7] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-warm-600">Subtotal (excl. GST)</span>
              <span className="text-lg font-extrabold text-warm-900 tabular-nums">
                ₹{subtotal}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {onClearCart && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onClearCart}
                  className="h-11 px-4 rounded-2xl bg-[#f6f1e8] hover:bg-red-50 text-warm-700 hover:text-primary text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                >
                  Clear Cart
                </button>
              )}
              {onProceedToCheckout && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onProceedToCheckout}
                  className="flex-1 h-11 px-4 rounded-2xl bg-primary hover:bg-[#c8142f] text-white text-[13px] font-bold shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                >
                  <span>Proceed to Checkout</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
