"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Minus,
  Plus,
  X,
} from "lucide-react";
import { partitionItemAddOns } from "@/lib/mascot/pricing";
import type { MascotCustomizationQueueItem } from "@/types/mascot";

interface VoiceCustomizationOverlayProps {
  queue: MascotCustomizationQueueItem[];
  isVoiceActive?: boolean;
  isSpeaking?: boolean;
  disabled?: boolean;
  onSelectVariant: (queueItemId: string, variantId: string) => void;
  onChangeAddOnQty: (queueItemId: string, addOnId: string, nextQty: number) => void;
  onFocusCard?: (queueItemId: string) => void;
  onConfirmCard: (queueItemId: string) => void;
  onDismiss: () => void;
  onAllDoneDismiss: () => void;
  /** Optional layout overrides when hosted inside MascotVoiceModals beside Bunny or /voice-order footer. */
  hideBackdrop?: boolean;
  positionClassName?: string;
  dockAlignClassName?: string;
}

const FLASH_HIGHLIGHT_MS = 600;

function formatAddOnLabel(name: string, quantity: number): string {
  if (quantity === 2) return `Double ${name} ×2`;
  if (quantity > 2) return `${name} ×${quantity}`;
  return name;
}

/**
 * Clean, airy white editorial Customization Sheet:
 * - No dark header slam, no nested pink boxes, no full-screen blur wall!
 * - Multi-item orders use sleek pill tabs so only ONE calm, spacious item shows at a time.
 * - Shows ALL compatible add-ons with crisp hairline rows and live selected-toppings chips.
 * - Immediately dismisses when all cards complete (no lingering "All Added!" full-screen overlay!).
 */
export default function VoiceCustomizationOverlay({
  queue,
  isVoiceActive = false,
  isSpeaking = false,
  disabled = false,
  onSelectVariant,
  onChangeAddOnQty,
  onFocusCard,
  onConfirmCard,
  onDismiss,
  onAllDoneDismiss,
  hideBackdrop = false,
  positionClassName = "fixed z-[65] left-3 right-3 bottom-[174px] md:bottom-6 md:left-6 md:right-[236px]",
  dockAlignClassName = "",
}: VoiceCustomizationOverlayProps) {
  const prevSelectionsRef = useRef<Map<string, string>>(new Map());
  const onAllDoneDismissRef = useRef(onAllDoneDismiss);
  onAllDoneDismissRef.current = onAllDoneDismiss;
  const completedFiredRef = useRef(false);

  const [flashKeys, setFlashKeys] = useState<Set<string>>(new Set());
  const [expandedExtras, setExpandedExtras] = useState<Set<string>>(new Set());

  const completedCount = queue.filter((q) => q.status === "completed").length;
  const totalCount = queue.length;
  const visibleCards = queue.filter((q) => q.status !== "completed");
  const visibleCount = visibleCards.length;
  const allDone = totalCount > 0 && visibleCount === 0;
  const activeCard =
    visibleCards.find((q) => q.status === "active") ?? visibleCards[0] ?? null;

  // Brief subtle highlight when voice or touch updates a size or add-on
  useEffect(() => {
    const newFlashes: string[] = [];
    for (const card of queue) {
      const prevVar = prevSelectionsRef.current.get(`v:${card.queueItemId}`);
      const curVar = card.selectedVariantId ?? "";
      if (prevVar !== undefined && prevVar !== curVar && curVar) {
        newFlashes.push(`v:${card.queueItemId}:${curVar}`);
      }
      prevSelectionsRef.current.set(`v:${card.queueItemId}`, curVar);

      for (const ao of card.selectedAddOns) {
        const key = `a:${card.queueItemId}:${ao.addOnId}`;
        const prevQty = prevSelectionsRef.current.get(key) ?? "0";
        const curQty = String(ao.quantity);
        if (prevQty !== curQty) {
          newFlashes.push(key);
        }
        prevSelectionsRef.current.set(key, curQty);
      }
    }
    if (newFlashes.length === 0) return;
    setFlashKeys((prev) => {
      const next = new Set(prev);
      for (const k of newFlashes) next.add(k);
      return next;
    });
    const timer = window.setTimeout(() => {
      setFlashKeys((prev) => {
        const next = new Set(prev);
        for (const k of newFlashes) next.delete(k);
        return next;
      });
    }, FLASH_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [queue]);

  // Dismiss cleanly once when all cards finish (never resets timer on re-render!)
  useEffect(() => {
    if (!allDone) {
      completedFiredRef.current = false;
      return;
    }
    if (completedFiredRef.current) return;
    completedFiredRef.current = true;
    const t = window.setTimeout(() => {
      onAllDoneDismissRef.current();
    }, 180);
    return () => window.clearTimeout(t);
  }, [allDone]);

  if (totalCount === 0) return null;

  if (allDone) {
    return (
      <div className={`${positionClassName} pointer-events-none`}>
        <div
          className={`pointer-events-auto inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-warm-900 text-white text-xs font-bold shadow-[0_14px_32px_-8px_rgba(28,25,23,0.4)] ${dockAlignClassName}`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>All items added to cart</span>
        </div>
      </div>
    );
  }

  if (!activeCard) return null;

  const baseVariantPrice =
    activeCard.availableVariants.find((v) => v.id === activeCard.selectedVariantId)
      ?.fullPrice ?? activeCard.authoritativeUnitPrice;
  const { customizations, additionals } = partitionItemAddOns(
    activeCard.availableAddOnsForCurrentVariant
  );
  const extrasOpen = expandedExtras.has(activeCard.queueItemId);

  const renderAddOnRow = (
    ao: (typeof activeCard.availableAddOnsForCurrentVariant)[number]
  ) => {
    const sel = activeCard.selectedAddOns.find((s) => s.addOnId === ao.addOnId);
    const qty = sel?.quantity ?? 0;
    const isSelected = qty > 0;
    const flashing = flashKeys.has(`a:${activeCard.queueItemId}:${ao.addOnId}`);
    return (
      <div
        key={ao.addOnId}
        className={`flex items-center justify-between gap-3 py-2.5 border-b border-[#f1ebe0] last:border-b-0 transition-colors ${
          flashing ? "bg-emerald-50/70 -mx-2 px-2 rounded-xl" : ""
        }`}
      >
        <div className="min-w-0 flex-1">
          <p className="text-[13px] font-semibold text-warm-900 leading-tight truncate">
            {isSelected && qty === 2 ? `Double ${ao.name}` : ao.name}
          </p>
          <p
            className={`text-[11px] font-medium tabular-nums mt-0.5 ${
              isSelected ? "text-emerald-700 font-semibold" : "text-warm-500"
            }`}
          >
            {isSelected ? `+₹${ao.unitPrice * qty} (${qty}×)` : `+₹${ao.unitPrice}`}
          </p>
        </div>

        {isSelected ? (
          <div className="flex items-center gap-1.5 bg-emerald-50 border border-emerald-200 rounded-full px-1 py-0.5 shrink-0">
            <button
              type="button"
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                onChangeAddOnQty(activeCard.queueItemId, ao.addOnId, qty - 1);
              }}
              aria-label={`Remove one ${ao.name}`}
              className="w-6 h-6 rounded-full text-emerald-800 hover:bg-emerald-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="w-4 text-center text-xs font-extrabold tabular-nums text-emerald-900">
              {qty}
            </span>
            <button
              type="button"
              disabled={disabled || qty >= 5}
              onClick={(e) => {
                e.stopPropagation();
                onChangeAddOnQty(activeCard.queueItemId, ao.addOnId, qty + 1);
              }}
              aria-label={`Add one more ${ao.name}`}
              className="w-6 h-6 rounded-full bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center cursor-pointer disabled:opacity-40"
            >
              <Plus className="w-3 h-3" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={disabled}
            onClick={(e) => {
              e.stopPropagation();
              onChangeAddOnQty(activeCard.queueItemId, ao.addOnId, 1);
            }}
            className="shrink-0 h-7 px-3 rounded-full bg-[#f6f1e8] hover:bg-warm-900 hover:text-white text-[11px] font-bold text-warm-800 cursor-pointer transition-colors disabled:opacity-50"
          >
            + Add
          </button>
        )}
      </div>
    );
  };

  return (
    <>
      {!hideBackdrop && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[60] bg-warm-950/15 backdrop-blur-[2px] pointer-events-none"
        />
      )}
      <section
        aria-label="Voice customization cards"
        className={`${positionClassName} pointer-events-none transition-all duration-200 ease-out`}
      >
        <div
          data-queue-status={activeCard.status}
          className={`pointer-events-auto w-full md:max-w-[416px] ${dockAlignClassName} rounded-3xl bg-white border border-[#e9e0d2] shadow-[0_22px_56px_-14px_rgba(28,25,23,0.22)] overflow-hidden`}
        >
          {/* Airy White Header */}
          <div className="px-5 pt-4 pb-3 border-b border-[#f1ebe0] space-y-2.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="text-[17px] font-extrabold text-warm-900 leading-tight truncate">
                    {activeCard.itemQuantity > 1 ? `${activeCard.itemQuantity}× ` : ""}
                    {activeCard.itemName}
                  </h3>
                  {(isVoiceActive || isSpeaking) && (
                    <span
                      title="Listening / Speaking"
                      className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0"
                    />
                  )}
                </div>
                <p className="text-[12px] font-medium text-warm-500 mt-0.5 tabular-nums">
                  {activeCard.selectedVariantName
                    ? `${activeCard.selectedVariantName} · ₹${activeCard.authoritativeLineTotal}`
                    : `Pick a size · from ₹${activeCard.authoritativeLineTotal}`}
                  {activeCard.selectedAddOns.length > 0 &&
                    ` (base ₹${baseVariantPrice})`}
                </p>
              </div>

              <button
                type="button"
                onClick={onDismiss}
                aria-label="Close customization"
                className="w-8 h-8 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-700 flex items-center justify-center cursor-pointer transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Clean Item Tabs when 2+ items are queued */}
            {totalCount >= 2 && (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
                {visibleCards.map((card, i) => {
                  const isCurrent = card.queueItemId === activeCard.queueItemId;
                  return (
                    <button
                      key={card.queueItemId}
                      type="button"
                      onClick={() => onFocusCard?.(card.queueItemId)}
                      className={`shrink-0 px-3 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer ${
                        isCurrent
                          ? "bg-warm-900 text-white"
                          : "bg-[#f6f1e8] text-warm-600 hover:bg-[#ebe3d5]"
                      }`}
                    >
                      {completedCount + i + 1}. {card.itemName}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Spacious Clean Body */}
          <div className="px-5 py-4 space-y-4 max-h-[52vh] overflow-y-auto">
            {/* Sizes */}
            {activeCard.availableVariants.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-warm-500">
                  Size
                </p>
                <div
                  className={`grid gap-2 ${
                    activeCard.availableVariants.length === 2
                      ? "grid-cols-2"
                      : "grid-cols-3"
                  }`}
                >
                  {activeCard.availableVariants.map((v) => {
                    const selected = activeCard.selectedVariantId === v.id;
                    const flashing = flashKeys.has(
                      `v:${activeCard.queueItemId}:${v.id}`
                    );
                    return (
                      <button
                        key={v.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => onSelectVariant(activeCard.queueItemId, v.id)}
                        className={`py-2.5 px-2 rounded-2xl text-center transition-all cursor-pointer disabled:opacity-50 ${
                          selected
                            ? "bg-warm-900 text-white shadow-sm"
                            : "bg-[#f6f1e8] text-warm-800 hover:bg-[#ece4d6]"
                        } ${flashing ? "ring-2 ring-emerald-400" : ""}`}
                      >
                        <span className="block text-xs font-bold leading-tight truncate">
                          {v.name}
                        </span>
                        <span
                          className={`block text-[11px] font-semibold tabular-nums mt-0.5 ${
                            selected ? "text-warm-300" : "text-warm-500"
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

            {/* Selected Add-ons Summary Chips */}
            {activeCard.selectedAddOns.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {activeCard.selectedAddOns.map((ao) => (
                  <span
                    key={`sel-${ao.addOnId}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800"
                  >
                    <Check className="w-3 h-3 stroke-[2.5]" />
                    {formatAddOnLabel(ao.name, ao.quantity)} · +₹{ao.lineTotal}
                  </span>
                ))}
              </div>
            )}

            {/* Add-ons (ALL compatible toppings, hairline rows) */}
            {customizations.length === 0 && additionals.length === 0 ? (
              activeCard.needsVariant ? (
                <p className="text-xs font-medium text-warm-500 text-center py-3 bg-[#faf6ef] rounded-2xl">
                  Select a size above to see available toppings &amp; add-ons
                </p>
              ) : null
            ) : (
              <div className="space-y-2">
                {customizations.length > 0 && (
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-warm-500 mb-1">
                      Add-ons &amp; Toppings ({customizations.length})
                    </p>
                    <div className="divide-y divide-[#f1ebe0]">
                      {customizations.map(renderAddOnRow)}
                    </div>
                  </div>
                )}

                {additionals.length > 0 && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedExtras((prev) => {
                          const next = new Set(prev);
                          if (next.has(activeCard.queueItemId))
                            next.delete(activeCard.queueItemId);
                          else next.add(activeCard.queueItemId);
                          return next;
                        });
                      }}
                      className="w-full flex items-center justify-between py-2 text-[11.5px] font-bold text-warm-600 hover:text-warm-900 cursor-pointer transition-colors"
                    >
                      <span>Pairings &amp; Extras ({additionals.length})</span>
                      <span className="text-primary">
                        {extrasOpen ? "Hide" : "Show"}
                      </span>
                    </button>
                    {extrasOpen && (
                      <div className="divide-y divide-[#f1ebe0]">
                        {additionals.map(renderAddOnRow)}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Crisp Single-Action Footer */}
          <div className="px-5 py-3.5 border-t border-[#f1ebe0] bg-[#fcfaf7]">
            <button
              type="button"
              disabled={disabled || activeCard.needsVariant}
              onClick={() => onConfirmCard(activeCard.queueItemId)}
              className={`w-full h-11 rounded-2xl text-[13px] font-bold flex items-center justify-center gap-1.5 transition-all ${
                activeCard.needsVariant
                  ? "bg-[#ede7dc] text-warm-500 cursor-not-allowed"
                  : "bg-primary hover:bg-[#c8142f] text-white shadow-sm cursor-pointer disabled:opacity-60"
              }`}
            >
              {activeCard.needsVariant ? (
                <span>Choose a size to add</span>
              ) : (
                <>
                  <Check className="w-4 h-4 stroke-[2.5]" />
                  <span>Add to Cart · ₹{activeCard.authoritativeLineTotal}</span>
                </>
              )}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
