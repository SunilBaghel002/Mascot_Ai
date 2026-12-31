"use client";

import { Check, CheckCircle2, Clock, Minus, Plus, Sparkles, X } from "lucide-react";
import type { MascotCustomizationQueueItem } from "@/types/mascot";

interface MascotCustomizationDockProps {
  queue: MascotCustomizationQueueItem[];
  onSelectVariant: (queueItemId: string, variantId: string) => void;
  onChangeAddOnQty: (queueItemId: string, addOnId: string, nextQty: number) => void;
  onConfirmCard: (queueItemId: string) => void;
  onDismiss?: () => void;
  disabled?: boolean;
  /** Optional class override for embedding inside MascotAgentTestPage or floating non-blocking dock */
  className?: string;
}

function formatAddOnBadge(name: string, quantity: number, lineTotal: number): string {
  if (quantity === 2) return `Double ${name} ×2 (+₹${lineTotal})`;
  if (quantity > 2) return `${name} ×${quantity} (+₹${lineTotal})`;
  return `${name} (+₹${lineTotal})`;
}

/**
 * Non-blocking Multi-Card Customization Queue Dock (BUG-005 & Overlay Fix).
 * Renders at z-[50] with NO full-screen backdrop/blur so the Voice Mascot (z-[90])
 * stays 100% visible, unblurred, and interactive at all times!
 */
export default function MascotCustomizationDock({
  queue,
  onSelectVariant,
  onChangeAddOnQty,
  onConfirmCard,
  onDismiss,
  disabled = false,
  className,
}: MascotCustomizationDockProps) {
  if (!queue || queue.length === 0) return null;

  const completedCount = queue.filter((q) => q.status === "completed").length;
  const progressPct = Math.round((completedCount / queue.length) * 100);
  const allDone = completedCount === queue.length;

  const gridColsClass =
    queue.length === 1
      ? "grid-cols-1 max-w-[440px]"
      : queue.length === 2
        ? "flex md:grid md:grid-cols-2"
        : "flex md:grid md:grid-cols-2 xl:grid-cols-3";

  return (
    <section
      aria-label="Multi-item customization queue"
      className={
        className ??
        "fixed z-[50] left-3 right-3 bottom-[48vh] md:bottom-6 md:left-6 md:right-[416px] pointer-events-auto"
      }
    >
      <div className="bg-white/95 backdrop-blur-lg border border-warm-200/90 rounded-3xl shadow-[0_18px_48px_-12px_rgba(28,25,23,0.18)] overflow-hidden">
        {/* Dock Header + Live Progress Bar */}
        <div className="px-4 pt-3.5 pb-3 border-b border-warm-100 bg-gradient-to-r from-white via-warm-50/70 to-white">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-extrabold tracking-tight shrink-0 ${
                  allDone
                    ? "bg-[#16a34a] text-white shadow-sm"
                    : "bg-primary/10 text-primary"
                }`}
              >
                {allDone ? (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                {allDone
                  ? `All ${queue.length} Added`
                  : `${completedCount}/${queue.length} Done`}
              </span>
              <div className="min-w-0">
                <p className="text-[13px] font-extrabold text-warm-900 leading-tight truncate">
                  {allDone ? "All items ready in your cart!" : "Customize your order"}
                </p>
                <p className="text-[11px] font-medium text-warm-500 truncate">
                  {allDone
                    ? "Say checkout or tap below whenever you're ready"
                    : "Speak naturally or tap options directly"}
                </p>
              </div>
            </div>

            {onDismiss && (
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Close customization cards"
                className="w-8 h-8 rounded-full bg-warm-100 hover:bg-warm-200 text-warm-600 flex items-center justify-center transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Crisp Progress Track */}
          <div className="mt-2.5 h-1.5 w-full rounded-full bg-warm-100 overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-300 ease-out"
              style={{
                width: `${progressPct}%`,
                backgroundColor: allDone || completedCount > 0 ? "#16a34a" : "#e31837",
              }}
            />
          </div>
        </div>

        {/* Cards Container */}
        <div
          className={`p-3.5 gap-3 overflow-x-auto max-h-[58vh] md:max-h-[62vh] overflow-y-auto ${
            queue.length === 1 ? "grid" : ""
          } ${gridColsClass}`}
        >
          {queue.map((card, index) => {
            const isActive = card.status === "active";
            const isDone = card.status === "completed";

            return (
              <article
                key={card.queueItemId}
                data-queue-status={card.status}
                className={`relative shrink-0 w-[290px] md:w-auto rounded-2xl overflow-hidden flex flex-col transition-all duration-200 ${
                  isDone
                    ? "bg-[#f0fdf4] border-2 border-[#16a34a] shadow-[0_8px_24px_-8px_rgba(22,163,74,0.28)]"
                    : isActive
                      ? "bg-white border-2 border-primary shadow-[0_12px_28px_-8px_rgba(227,24,55,0.22)] ring-4 ring-primary/10"
                      : "bg-warm-50/90 border border-warm-200 hover:border-warm-300"
                }`}
              >
                {/* Solid Status Accent Bar at Top */}
                <div
                  className={`h-1 w-full ${
                    isDone
                      ? "bg-[#16a34a]"
                      : isActive
                        ? "bg-primary"
                        : "bg-warm-200"
                  }`}
                />

                <div className="p-3.5 flex flex-col gap-3 flex-1">
                  {/* Card Header */}
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full ${
                            isDone
                              ? "bg-[#16a34a] text-white"
                              : isActive
                                ? "bg-primary text-white"
                                : "bg-warm-200/80 text-warm-600"
                          }`}
                        >
                          {isDone ? (
                            <>
                              <Check className="w-2.5 h-2.5 stroke-[3]" />
                              Item {index + 1} · Added
                            </>
                          ) : isActive ? (
                            `Item ${index + 1}/${queue.length} · Active`
                          ) : (
                            <>
                              <Clock className="w-2.5 h-2.5" />
                              Up Next
                            </>
                          )}
                        </span>
                      </div>

                      <h4
                        className={`text-sm font-extrabold leading-snug line-clamp-2 ${
                          isDone ? "text-[#14532d]" : "text-warm-900"
                        }`}
                      >
                        {card.itemQuantity > 1 ? `${card.itemQuantity}× ` : ""}
                        {card.itemName}
                      </h4>
                    </div>

                    {/* Price / Green Check Circle */}
                    {isDone ? (
                      <div className="w-8 h-8 rounded-full bg-[#16a34a] text-white flex items-center justify-center shadow-sm shrink-0">
                        <Check className="w-4 h-4 stroke-[3]" />
                      </div>
                    ) : (
                      <div className="text-right shrink-0">
                        <p className="text-sm font-black text-warm-900 tabular-nums">
                          ₹{card.authoritativeLineTotal}
                        </p>
                        {card.itemQuantity > 1 && (
                          <p className="text-[10px] font-semibold text-warm-500 tabular-nums">
                            ₹{card.authoritativeUnitPrice} each
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* COMPLETED CLEAN RECEIPT SUMMARY */}
                  {isDone ? (
                    <div className="mt-auto rounded-xl bg-white/90 border border-[#86efac] px-3 py-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-[#166534]">
                          {card.selectedVariantName
                            ? `${card.selectedVariantName} Size`
                            : "Standard"}
                        </span>
                        <span className="font-black text-[#14532d] tabular-nums">
                          ₹{card.authoritativeLineTotal}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-[#15803d] leading-snug">
                        {card.selectedAddOns.length > 0
                          ? card.selectedAddOns
                              .map((a) => formatAddOnBadge(a.name, a.quantity, a.lineTotal))
                              .join(" · ")
                          : "No extra add-ons selected"}
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Size / Variant Segmented Pills */}
                      {card.availableVariants.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold uppercase tracking-wider text-warm-500">
                              Select Size
                            </span>
                            {card.needsVariant && (
                              <span className="text-[10px] font-bold text-primary">
                                Required
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1.5">
                            {card.availableVariants.map((v) => {
                              const selected = card.selectedVariantId === v.id;
                              return (
                                <button
                                  key={v.id}
                                  type="button"
                                  disabled={disabled}
                                  onClick={() => onSelectVariant(card.queueItemId, v.id)}
                                  className={`px-2 py-2 rounded-xl border text-center transition-all cursor-pointer disabled:opacity-50 ${
                                    selected
                                      ? "bg-primary text-white border-primary shadow-[0_4px_12px_-3px_rgba(227,24,55,0.45)]"
                                      : "bg-warm-50 text-warm-800 border-warm-200 hover:border-primary/50 hover:bg-white"
                                  }`}
                                >
                                  <span className="block text-[11px] font-extrabold leading-tight truncate">
                                    {v.name}
                                  </span>
                                  <span
                                    className={`block text-[10px] font-bold tabular-nums mt-0.5 ${
                                      selected ? "text-white/90" : "text-warm-500"
                                    }`}
                                  >
                                    ₹{v.fullPrice}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Add-Ons List with Tactile Stepper Controls */}
                      {card.availableAddOnsForCurrentVariant.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-extrabold uppercase tracking-wider text-warm-500">
                              Extra Add-Ons
                            </span>
                            <span className="text-[10px] font-semibold text-warm-400">
                              Optional · max 5 each
                            </span>
                          </div>

                          <div className="space-y-1.5 max-h-[164px] overflow-y-auto pr-1">
                            {card.availableAddOnsForCurrentVariant.slice(0, 8).map((ao) => {
                              const sel = card.selectedAddOns.find(
                                (s) => s.addOnId === ao.addOnId
                              );
                              const qty = sel?.quantity ?? 0;
                              const isSelected = qty > 0;
                              return (
                                <div
                                  key={ao.addOnId}
                                  className={`flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl border transition-all ${
                                    isSelected
                                      ? "bg-[#f0fdf4] border-[#4ade80] text-[#14532d] shadow-xs"
                                      : "bg-warm-50/70 border-warm-200/80 text-warm-800 hover:bg-white"
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p className="text-[11px] font-bold leading-tight truncate">
                                      {isSelected
                                        ? qty === 2
                                          ? `Double ${ao.name}`
                                          : ao.name
                                        : ao.name}
                                    </p>
                                    <p
                                      className={`text-[10px] font-semibold tabular-nums ${
                                        isSelected ? "text-[#16a34a]" : "text-warm-500"
                                      }`}
                                    >
                                      {isSelected
                                        ? `+₹${ao.unitPrice * qty} (${qty} × ₹${ao.unitPrice})`
                                        : `+₹${ao.unitPrice}`}
                                    </p>
                                  </div>

                                  <div className="flex items-center gap-1 shrink-0">
                                    {isSelected ? (
                                      <div className="inline-flex items-center bg-white border border-[#4ade80] rounded-full p-0.5 shadow-xs">
                                        <button
                                          type="button"
                                          disabled={disabled}
                                          aria-label={`Decrease ${ao.name}`}
                                          onClick={() =>
                                            onChangeAddOnQty(
                                              card.queueItemId,
                                              ao.addOnId,
                                              Math.max(0, qty - 1)
                                            )
                                          }
                                          className="w-6 h-6 rounded-full hover:bg-warm-100 text-warm-700 flex items-center justify-center cursor-pointer transition-colors"
                                        >
                                          <Minus className="w-3 h-3 stroke-[2.5]" />
                                        </button>
                                        <span className="text-[11px] font-black text-[#15803d] w-5 text-center tabular-nums">
                                          {qty}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={disabled || qty >= 5}
                                          aria-label={`Add ${ao.name}`}
                                          onClick={() =>
                                            onChangeAddOnQty(
                                              card.queueItemId,
                                              ao.addOnId,
                                              Math.min(5, qty + 1)
                                            )
                                          }
                                          className="w-6 h-6 rounded-full bg-[#16a34a] hover:bg-[#15803d] text-white flex items-center justify-center cursor-pointer transition-colors disabled:opacity-40"
                                        >
                                          <Plus className="w-3 h-3 stroke-[2.5]" />
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={disabled}
                                        aria-label={`Add ${ao.name}`}
                                        onClick={() =>
                                          onChangeAddOnQty(card.queueItemId, ao.addOnId, 1)
                                        }
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white border border-warm-200 hover:border-[#16a34a] hover:text-[#16a34a] text-[10px] font-extrabold text-warm-700 transition-colors cursor-pointer disabled:opacity-40"
                                      >
                                        <Plus className="w-3 h-3 stroke-[2.5]" />
                                        Add
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Primary Action CTA */}
                      <button
                        type="button"
                        disabled={disabled || card.needsVariant}
                        onClick={() => onConfirmCard(card.queueItemId)}
                        className={`mt-auto w-full py-2.5 px-3 rounded-xl text-xs font-extrabold tracking-tight transition-all cursor-pointer active:scale-[0.98] disabled:opacity-45 disabled:cursor-not-allowed flex items-center justify-center gap-1.5 ${
                          isActive
                            ? "bg-primary hover:brightness-105 text-white shadow-[0_6px_18px_-4px_rgba(227,24,55,0.45)]"
                            : "bg-warm-900 hover:bg-black text-white shadow-sm"
                        }`}
                      >
                        {card.needsVariant ? (
                          "Choose a size first"
                        ) : (
                          <>
                            <Check className="w-3.5 h-3.5 stroke-[3]" />
                            Add to Cart · ₹{card.authoritativeLineTotal}
                          </>
                        )}
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
