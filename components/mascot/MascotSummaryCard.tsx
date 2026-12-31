"use client";

import { CheckCircle2, ShoppingBag, Trash2 } from "lucide-react";
import type {
  MascotCartItemSnapshot,
  MascotOrderType,
  MascotPaymentMethod,
} from "@/types/mascot";
import { PAYMENT_BADGE_LABELS } from "@/lib/mascot/checkoutFlow";

interface MascotSummaryCardProps {
  items: MascotCartItemSnapshot[];
  orderType?: MascotOrderType;
  paymentMethod?: MascotPaymentMethod | string | null;
  deliveryFee?: number;
  isDryRun?: boolean;
  isSubmitting?: boolean;
  onRemoveItem?: (cartItemId: string) => void;
  onConfirmOrder?: () => void;
  confirmDisabled?: boolean;
}

export default function MascotSummaryCard({
  items,
  orderType = "DINE_IN",
  paymentMethod = null,
  deliveryFee = 0,
  isDryRun = true,
  isSubmitting = false,
  onRemoveItem,
  onConfirmOrder,
  confirmDisabled = false,
}: MascotSummaryCardProps) {
  const subtotal = items.reduce((sum, i) => sum + i.totalPrice, 0);
  const tax = Math.round(subtotal * 0.05);
  const effectiveDelivery = orderType === "DELIVERY" ? deliveryFee : 0;
  const grandTotal = subtotal + tax + effectiveDelivery;

  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-warm-200 bg-warm-50 p-4 text-center">
        <ShoppingBag className="w-6 h-6 text-warm-400 mx-auto mb-1" />
        <p className="text-xs font-semibold text-warm-500">
          अभी कार्ट खाली है — कुछ पिज़्ज़ा या बर्गर जोड़ें!
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl bg-warm-900 text-white p-4 space-y-3 shadow-lg">
      <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
        <div className="flex items-center gap-2">
          <ShoppingBag className="w-4 h-4 text-primary" />
          <h4 className="text-xs font-extrabold uppercase tracking-wider">Order Summary</h4>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-bold">
          {paymentMethod && paymentMethod in PAYMENT_BADGE_LABELS
            ? PAYMENT_BADGE_LABELS[paymentMethod as MascotPaymentMethod]
            : orderType === "DELIVERY"
              ? "Cash / UPI on Delivery"
              : orderType === "PICKUP"
                ? "Pickup Payment"
                : "Pay at Counter (Dine-In)"}
        </span>
      </div>

      {isDryRun && (
        <div className="rounded-xl bg-warning/20 border border-warning/35 px-3 py-1.5 text-[11px] font-bold text-warning">
          DRY RUN — Preview only, not sent to live POS
        </div>
      )}

      <div className="max-h-36 overflow-y-auto pr-1 space-y-2">
        {items.map((item) => (
          <div
            key={item.cartItemId}
            className="flex items-start justify-between gap-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <p className="font-bold text-white leading-snug">
                {item.quantity}x {item.name}
              </p>
              {item.variantName && (
                <p className="text-[10px] text-warm-400">{item.variantName}</p>
              )}
              {item.addOns.length > 0 && (
                <p className="text-[10px] text-warm-300">
                  + {item.addOns
                    .map((a) => {
                      const q = Math.max(1, a.quantity || 1);
                      const line = Math.round(a.price * q * 100) / 100;
                      if (q === 2) return `Double ${a.name} ×2 (₹${line})`;
                      if (q > 2) return `${a.name} ×${q} (₹${line})`;
                      return `${a.name} (₹${line})`;
                    })
                    .join(", ")}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono font-bold">₹{item.totalPrice}</span>
              {onRemoveItem && (
                <button
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => onRemoveItem(item.cartItemId)}
                  className="p-1 rounded-lg hover:bg-white/10 text-warm-400 hover:text-white cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="border-t border-white/10 pt-2.5 space-y-1 text-xs">
        <div className="flex justify-between text-warm-300">
          <span>Subtotal</span>
          <span className="font-mono">₹{subtotal}</span>
        </div>
        <div className="flex justify-between text-warm-300">
          <span>GST (5%)</span>
          <span className="font-mono">₹{tax}</span>
        </div>
        {orderType === "DELIVERY" && (
          <div className="flex justify-between text-warm-300">
            <span>Delivery Fee</span>
            <span className="font-mono">{effectiveDelivery === 0 ? "FREE" : `₹${effectiveDelivery}`}</span>
          </div>
        )}
        <div className="flex justify-between items-baseline pt-2 border-t border-white/10">
          <span className="font-bold text-sm">Grand Total</span>
          <span className="font-mono font-black text-xl text-white">₹{grandTotal}</span>
        </div>
      </div>

      {onConfirmOrder && (
        <button
          type="button"
          disabled={confirmDisabled || isSubmitting}
          onClick={onConfirmOrder}
          className="w-full py-3 rounded-xl bg-primary hover:bg-[#cc1530] text-white font-extrabold text-sm flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer disabled:opacity-50"
        >
          <CheckCircle2 className="w-4 h-4" />
          <span>{isSubmitting ? "Sending to Kitchen..." : "Confirm & Send to Kitchen"}</span>
        </button>
      )}
    </div>
  );
}
