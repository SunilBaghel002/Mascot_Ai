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
 * Pure Read-Only Frosted Glassmorphism Cart Modal (rendered inside shared z-[65] stage):
 * - Zero internal backdrop (shared single z-[60] backdrop in Mascot3DWidget prevents flicker!).
 * - Opens instantaneously on "कार्ट शो करो" / "cart dikhao" / "कार्ड दिखाओ"
 *   with ZERO checkout hijacking and ZERO Dine-In/Pickup loop.
 * - Live synced directly with store/cart.ts + authoritative line totals.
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
      className="pointer-events-auto w-full rounded-[28px] bg-white/92 backdrop-blur-xl border border-white/75 shadow-[0_24px_64px_rgba(15,23,42,0.28)] overflow-hidden transition-all duration-200"
    >
      {/* Header */}
      <div className="px-5 py-3.5 border-b border-slate-200/70 bg-gradient-to-r from-white/80 via-rose-50/50 to-white/80 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 rounded-2xl bg-gradient-to-br from-rose-500 to-rose-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <ShoppingBag className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 leading-tight">
                Your Cart
              </h3>
              <span className="px-2 py-0.5 rounded-full bg-rose-100/90 text-rose-700 text-[10.5px] font-extrabold tabular-nums">
                {itemCount} {itemCount === 1 ? "item" : "items"}
              </span>
            </div>
            <p className="text-[11px] font-medium text-slate-500">
              {itemCount === 0
                ? "Empty cart — bolkar order karein"
                : `Subtotal ₹${subtotal} · excl. GST`}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close cart"
          className="w-8 h-8 rounded-full bg-slate-100/90 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      {items.length === 0 ? (
        <div className="px-6 py-10 text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto">
            <ShoppingBag className="w-6 h-6 text-slate-400" />
          </div>
          <p className="text-sm font-extrabold text-slate-800">
            कार्ट खाली है
          </p>
          <p className="text-xs text-slate-500">
            बोलकर कुछ भी ऑर्डर करें — पिज़्ज़ा, बर्गर, ड्रिंक्स या साइड्स!
          </p>
        </div>
      ) : (
        <>
          <div className="max-h-[42vh] overflow-y-auto p-3.5 space-y-2.5">
            {items.map((item, idx) => {
              const isLatest = highlightLatest && idx === items.length - 1;
              return (
                <div
                  key={item.cartItemId}
                  className={`rounded-2xl border px-3.5 py-3 flex items-start justify-between gap-3 transition-colors ${
                    isLatest
                      ? "bg-emerald-50/80 border-emerald-300/90"
                      : "bg-white/75 border-slate-200/80"
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <p className="text-[13px] font-extrabold text-slate-900 leading-snug">
                        {item.name}
                      </p>
                      {item.variantName && (
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-[10px] font-bold text-slate-600">
                          {item.variantName}
                        </span>
                      )}
                    </div>
                    {item.addOns.length > 0 && (
                      <p className="text-[11px] font-semibold text-emerald-700 leading-snug">
                        +{" "}
                        {item.addOns
                          .map((a) => {
                            const q = Math.max(1, a.quantity || 1);
                            const lt = Math.round(a.price * q * 100) / 100;
                            if (q === 2) return `Double ${a.name} ×2 (+₹${lt})`;
                            if (q > 2) return `${a.name} ×${q} (+₹${lt})`;
                            return `${a.name} (+₹${lt})`;
                          })
                          .join(", ")}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-col items-end gap-2 shrink-0">
                    <span className="text-[13px] font-black text-slate-900 tabular-nums">
                      ₹{item.totalPrice}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Decrease ${item.name} quantity`}
                        onClick={() => onUpdateQty(item.cartItemId, item.quantity - 1)}
                        className="w-6 h-6 rounded-lg bg-white border border-slate-200 hover:border-rose-300 text-slate-700 flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-5 text-center text-[11.5px] font-extrabold tabular-nums text-slate-900">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Increase ${item.name} quantity`}
                        onClick={() => onUpdateQty(item.cartItemId, item.quantity + 1)}
                        className="w-6 h-6 rounded-lg bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        aria-label={`Remove ${item.name}`}
                        onClick={() => onRemoveItem(item.cartItemId)}
                        className="ml-1 w-6 h-6 rounded-lg bg-white border border-slate-200 hover:bg-rose-50 hover:text-rose-600 text-slate-400 flex items-center justify-center cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <div className="px-5 py-3.5 border-t border-slate-200/70 bg-slate-50/75 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-600">Subtotal (excl. GST)</span>
              <span className="text-lg font-black text-slate-900 tabular-nums">
                ₹{subtotal}
              </span>
            </div>
            <div className="flex items-center gap-2.5">
              {onClearCart && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onClearCart}
                  className="px-3.5 py-2.5 rounded-xl bg-white/90 hover:bg-rose-50 border border-slate-200 hover:border-rose-200 text-slate-600 hover:text-rose-600 text-xs font-bold cursor-pointer transition-colors disabled:opacity-50"
                >
                  Clear Cart
                </button>
              )}
              {onProceedToCheckout && (
                <button
                  type="button"
                  disabled={disabled}
                  onClick={onProceedToCheckout}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-700 hover:to-rose-600 text-white text-xs font-extrabold shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
                >
                  <span>Proceed to Checkout</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
