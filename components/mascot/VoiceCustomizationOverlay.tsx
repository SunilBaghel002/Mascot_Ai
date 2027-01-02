"use client";

import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Minus,
  Plus,
  Sparkles,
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
}

const AUTO_DISMISS_CELEBRATION_MS = 600;
const AUTO_DISMISS_FADE_MS = 250;
const FLASH_HIGHLIGHT_MS = 600;

function formatAddOnLabel(name: string, quantity: number): string {
  if (quantity === 2) return `Double ${name} ×2`;
  if (quantity > 2) return `${name} ×${quantity}`;
  return name;
}

/**
 * Compact, Non-Blocking Bottom-Left Voice Customization Dock (NO full-screen blur!):
 * - Leaves the entire store website crisp, visible, and unblurred.
 * - Sits neatly at the bottom-left beside the Pizzo Bot panel (z-[70]).
 * - Automatically dismisses 750ms after all cards complete (300ms smooth fade).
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
}: VoiceCustomizationOverlayProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef<Map<string, HTMLElement>>(new Map());
  const prevSelectionsRef = useRef<Map<string, string>>(new Map());
  const [flashKeys, setFlashKeys] = useState<Set<string>>(new Set());
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [expandedExtras, setExpandedExtras] = useState<Set<string>>(new Set());

  const completedCount = queue.filter((q) => q.status === "completed").length;
  const totalCount = queue.length;
  const visibleCards = queue.filter((q) => q.status !== "completed");
  const visibleCount = visibleCards.length;
  const progressPct = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
  const allDone = totalCount > 0 && visibleCount === 0;
  const activeCardId = visibleCards.find((q) => q.status === "active")?.queueItemId ?? null;
  const stageTotal = visibleCards.reduce((sum, c) => sum + c.authoritativeLineTotal, 0);

  // Brief emerald highlight pulse when a size or add-on changes (voice OR touch)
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

  // Auto-scroll active card smoothly into horizontal view
  useEffect(() => {
    if (!activeCardId) return;
    const cardEl = cardRefs.current.get(activeCardId);
    if (!cardEl) return;
    try {
      cardEl.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    } catch {
      // ignore
    }
  }, [activeCardId]);

  // Auto-dismiss 750ms after final card completes (300ms fade-out)
  useEffect(() => {
    if (!allDone) {
      setIsFadingOut(false);
      return;
    }
    const fadeTimer = window.setTimeout(() => {
      setIsFadingOut(true);
    }, AUTO_DISMISS_CELEBRATION_MS);
    const dismissTimer = window.setTimeout(() => {
      onAllDoneDismiss();
    }, AUTO_DISMISS_CELEBRATION_MS + AUTO_DISMISS_FADE_MS);
    return () => {
      window.clearTimeout(fadeTimer);
      window.clearTimeout(dismissTimer);
    };
  }, [allDone, onAllDoneDismiss]);

  if (totalCount === 0) return null;

  const isScrollableRow = visibleCount >= 3;
  const dockMaxWidthClass =
    allDone
      ? "md:max-w-[300px]"
      : visibleCount === 1
        ? "md:max-w-[380px]"
        : visibleCount === 2
          ? "md:max-w-[660px]"
          : "md:max-w-[940px]";

  const scrollByCards = (dir: -1 | 1) => {
    scrollContainerRef.current?.scrollBy({ left: dir * 300, behavior: "smooth" });
  };

  return (
    <>
      {/* Voice-only Glassmorphism blur backdrop (z-[60]) keeping 3D Mascot (z-[70]) crisp & unblurred! */}
      <div
        aria-hidden="true"
        className={`fixed inset-0 z-[60] bg-slate-950/20 backdrop-blur-md pointer-events-none transition-opacity duration-300 ${
          isFadingOut ? "opacity-0" : "opacity-100"
        }`}
      />
      <section
        aria-label="Voice customization cards"
        className={`fixed z-[65] left-3 right-3 bottom-[174px] md:bottom-6 md:left-6 md:right-[236px] pointer-events-none transition-all duration-300 ease-out ${
          isFadingOut ? "opacity-0 translate-y-2" : "opacity-100 translate-y-0"
        }`}
      >
        <div
          className={`pointer-events-auto w-full ${dockMaxWidthClass} rounded-2xl bg-white/90 backdrop-blur-xl border border-white/70 shadow-[0_20px_54px_-14px_rgba(15,23,42,0.34)] overflow-hidden`}
        >
        {/* Compact Sleek Dock Header */}
        <div className="relative px-3.5 py-2.5 border-b border-slate-100 bg-gradient-to-r from-white via-slate-50/80 to-white flex items-center justify-between gap-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-extrabold shrink-0 transition-colors ${
                allDone ? "bg-emerald-600 text-white" : "bg-rose-500 text-white"
              }`}
            >
              {allDone ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              {allDone ? "All Added!" : `${completedCount}/${totalCount}`}
            </span>
            <p className="text-[12.5px] font-extrabold text-slate-900 truncate">
              {allDone ? "Sare items cart me jud gaye" : "Customize your order"}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {totalCount >= 2 && (
              <div className="hidden sm:flex items-center gap-1">
                {queue.map((c, idx) => (
                  <button
                    key={`pill-${c.queueItemId}`}
                    type="button"
                    onClick={() => {
                      if (c.status === "pending") onFocusCard?.(c.queueItemId);
                      cardRefs.current.get(c.queueItemId)?.scrollIntoView({
                        behavior: "smooth",
                        inline: "center",
                        block: "nearest",
                      });
                    }}
                    className={`w-5 h-5 rounded-full text-[9.5px] font-extrabold transition-colors cursor-pointer ${
                      c.status === "completed"
                        ? "bg-emerald-500 text-white"
                        : c.status === "active"
                          ? "bg-rose-500 text-white"
                          : "bg-slate-200/80 text-slate-600 hover:bg-slate-300"
                    }`}
                  >
                    {c.status === "completed" ? "✓" : idx + 1}
                  </button>
                ))}
              </div>
            )}

            {!allDone && (
              <span className="text-[11px] font-black text-slate-900 bg-slate-100 px-2 py-0.5 rounded-lg tabular-nums">
                ₹{stageTotal}
              </span>
            )}

            {isScrollableRow && (
              <div className="hidden sm:flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={() => scrollByCards(-1)}
                  aria-label="Scroll cards left"
                  className="w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => scrollByCards(1)}
                  aria-label="Scroll cards right"
                  className="w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={onDismiss}
              aria-label="Close customization cards"
              className="w-6 h-6 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Slim integrated progress line */}
          <div className="absolute bottom-0 inset-x-0 h-[2.5px] bg-slate-100">
            <div
              className="h-full transition-all duration-300 ease-out"
              style={{
                width: `${progressPct}%`,
                backgroundColor: allDone || completedCount > 0 ? "#10b981" : "#f43f5e",
              }}
            />
          </div>
        </div>

        {/* Completed cards disappear immediately — only incomplete cards are shown! */}
        {!allDone && (
          <div
            ref={scrollContainerRef}
            className={`p-2.5 gap-2.5 items-stretch ${
              visibleCount === 1
                ? "grid grid-cols-1"
                : visibleCount === 2
                  ? "flex overflow-x-auto sm:grid sm:grid-cols-2"
                  : "flex overflow-x-auto snap-x snap-mandatory"
            }`}
          >
            {visibleCards.map((card) => {
              const index = queue.findIndex((q) => q.queueItemId === card.queueItemId);
              const isActive = card.status === "active";
              const isDone = false;
              const baseVariantPrice =
                card.availableVariants.find((v) => v.id === card.selectedVariantId)?.fullPrice ??
                card.authoritativeUnitPrice;

              return (
                <article
                  key={card.queueItemId}
                  ref={(el) => {
                    if (el) cardRefs.current.set(card.queueItemId, el);
                    else cardRefs.current.delete(card.queueItemId);
                  }}
                  data-queue-status={card.status}
                  onClick={() => {
                    if (card.status === "pending") onFocusCard?.(card.queueItemId);
                  }}
                  className={`snap-start flex flex-col rounded-2xl border transition-all duration-200 ${
                    visibleCount === 1
                      ? "w-full"
                      : visibleCount === 2
                        ? "shrink-0 w-[268px] sm:w-auto"
                        : "shrink-0 w-[274px]"
                  } ${
                    isActive
                      ? "bg-white border-rose-400 ring-1 ring-rose-400/40 shadow-md"
                      : "bg-slate-50/90 border-slate-200 hover:border-slate-300 hover:bg-white cursor-pointer"
                  }`}
                >
                {/* Card Header */}
                <div
                  className={`px-3 pt-2.5 pb-2 border-b rounded-t-[15px] flex items-start justify-between gap-2 ${
                    isDone
                      ? "bg-emerald-100/50 border-emerald-200/70"
                      : isActive
                        ? "bg-rose-50/70 border-rose-100"
                        : "bg-slate-100/60 border-slate-200/60"
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <span
                      className={`inline-flex items-center gap-1 text-[9.5px] font-extrabold uppercase tracking-wider px-1.5 py-0.5 rounded-full ${
                        isDone
                          ? "bg-emerald-600 text-white"
                          : isActive
                            ? "bg-rose-500 text-white"
                            : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {isDone ? (
                        <>
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                          Added
                        </>
                      ) : isActive ? (
                        <>
                          <span
                            className={`w-1.5 h-1.5 rounded-full bg-white ${
                              isVoiceActive || isSpeaking ? "animate-ping" : "animate-pulse"
                            }`}
                          />
                          {totalCount === 1 ? "Active" : `${index + 1}/${totalCount} · Active`}
                        </>
                      ) : (
                        <>
                          <Clock className="w-2.5 h-2.5" />
                          Up Next
                        </>
                      )}
                    </span>
                    <h4
                      className={`text-[12.5px] font-extrabold leading-snug line-clamp-2 ${
                        isDone ? "text-emerald-950" : "text-slate-900"
                      }`}
                    >
                      {card.itemQuantity > 1 ? `${card.itemQuantity}× ` : ""}
                      {card.itemName}
                    </h4>
                  </div>

                  {isDone ? (
                    <div className="w-6 h-6 rounded-full bg-emerald-600 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>
                  ) : (
                    <p className="text-[13.5px] font-black text-slate-900 tabular-nums shrink-0 leading-tight">
                      ₹{card.authoritativeLineTotal}
                    </p>
                  )}
                </div>

                {/* Card Body */}
                <div className="p-2.5 flex flex-col gap-2 flex-1">
                  {isDone ? (
                    <div className="flex flex-col gap-1.5 mt-auto">
                      <div className="rounded-xl bg-white/90 border border-emerald-200 px-2.5 py-2 space-y-1">
                        <div className="flex items-center justify-between text-[11px] font-bold text-emerald-950">
                          <span>
                            {card.selectedVariantName
                              ? `${card.selectedVariantName} Size`
                              : "Standard"}
                          </span>
                          <span className="tabular-nums">₹{baseVariantPrice}</span>
                        </div>
                        <p className="text-[10.5px] font-medium text-emerald-700 leading-snug">
                          {card.selectedAddOns.length > 0
                            ? card.selectedAddOns
                                .map((a) => `${formatAddOnLabel(a.name, a.quantity)} (+₹${a.lineTotal})`)
                                .join(" · ")
                            : "Plain — no extra toppings"}
                        </p>
                      </div>
                      <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-emerald-600 text-white text-[10.5px] font-extrabold">
                        <span className="flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" />
                          In Cart
                        </span>
                        <span className="tabular-nums">₹{card.authoritativeLineTotal}</span>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* Size Pills */}
                      {card.availableVariants.length > 0 && (
                        <div
                          className={`grid gap-1.5 ${
                            card.availableVariants.length === 2 ? "grid-cols-2" : "grid-cols-3"
                          }`}
                        >
                          {card.availableVariants.map((v) => {
                            const selected = card.selectedVariantId === v.id;
                            const flashing = flashKeys.has(`v:${card.queueItemId}:${v.id}`);
                            return (
                              <button
                                key={v.id}
                                type="button"
                                disabled={disabled}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectVariant(card.queueItemId, v.id);
                                }}
                                className={`px-1.5 py-1.5 rounded-xl border text-center transition-all cursor-pointer disabled:opacity-50 ${
                                  selected
                                    ? "bg-rose-500 text-white border-rose-500 shadow-xs"
                                    : "bg-slate-50 text-slate-800 border-slate-200 hover:border-rose-300 hover:bg-white"
                                } ${flashing ? "ring-2 ring-emerald-400" : ""}`}
                              >
                                <span className="block text-[10.5px] font-extrabold leading-tight truncate">
                                  {v.name}
                                </span>
                                <span
                                  className={`block text-[10px] font-bold tabular-nums ${
                                    selected ? "text-white/90" : "text-slate-500"
                                  }`}
                                >
                                  ₹{v.fullPrice}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}

                      {/* Real In-Item Customizations ONLY (cross-sell Ice Cream / Oreo / Fries kept separate!) */}
                      {(() => {
                        const { customizations, additionals } = partitionItemAddOns(
                          card.availableAddOnsForCurrentVariant
                        );
                        const extrasOpen = expandedExtras.has(card.queueItemId);
                        const renderAddOnRow = (ao: (typeof card.availableAddOnsForCurrentVariant)[number]) => {
                          const sel = card.selectedAddOns.find((s) => s.addOnId === ao.addOnId);
                          const qty = sel?.quantity ?? 0;
                          const isSelected = qty > 0;
                          const flashing = flashKeys.has(`a:${card.queueItemId}:${ao.addOnId}`);
                          return (
                            <div
                              key={ao.addOnId}
                              className={`flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-xl border transition-all ${
                                isSelected
                                  ? "bg-emerald-50 border-emerald-400 text-emerald-950"
                                  : "bg-slate-50/80 border-slate-200/80 text-slate-800 hover:bg-white"
                              } ${flashing ? "ring-2 ring-emerald-400" : ""}`}
                            >
                              <div className="min-w-0">
                                <p className="text-[10.5px] font-bold leading-tight truncate">
                                  {isSelected && qty === 2 ? `Double ${ao.name}` : ao.name}
                                </p>
                                <p
                                  className={`text-[9.5px] font-semibold tabular-nums ${
                                    isSelected ? "text-emerald-700" : "text-slate-500"
                                  }`}
                                >
                                  {isSelected
                                    ? `+₹${ao.unitPrice * qty} (${qty}×)`
                                    : `+₹${ao.unitPrice}`}
                                </p>
                              </div>

                              {isSelected ? (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    disabled={disabled}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onChangeAddOnQty(card.queueItemId, ao.addOnId, qty - 1);
                                    }}
                                    aria-label={`Remove one ${ao.name}`}
                                    className="w-5 h-5 rounded-md bg-white border border-emerald-300 text-emerald-700 hover:bg-emerald-100 flex items-center justify-center cursor-pointer disabled:opacity-50"
                                  >
                                    <Minus className="w-2.5 h-2.5" />
                                  </button>
                                  <span className="w-3.5 text-center text-[10.5px] font-extrabold tabular-nums">
                                    {qty}
                                  </span>
                                  <button
                                    type="button"
                                    disabled={disabled || qty >= 5}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onChangeAddOnQty(card.queueItemId, ao.addOnId, qty + 1);
                                    }}
                                    aria-label={`Add one more ${ao.name}`}
                                    className="w-5 h-5 rounded-md bg-emerald-600 text-white hover:bg-emerald-700 flex items-center justify-center cursor-pointer disabled:opacity-40"
                                  >
                                    <Plus className="w-2.5 h-2.5" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  disabled={disabled}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onChangeAddOnQty(card.queueItemId, ao.addOnId, 1);
                                  }}
                                  className="shrink-0 px-2 py-0.5 rounded-lg bg-white border border-slate-200 hover:border-rose-400 hover:text-rose-600 text-[10px] font-extrabold text-slate-700 cursor-pointer disabled:opacity-50"
                                >
                                  + Add
                                </button>
                              )}
                            </div>
                          );
                        };

                        if (customizations.length === 0 && additionals.length === 0) {
                          return card.needsVariant ? (
                            <p className="text-[10.5px] font-medium text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-xl px-2.5 py-1.5 text-center">
                              Size चुनते ही options दिखेंगी
                            </p>
                          ) : null;
                        }

                        return (
                          <div className="space-y-1.5">
                            {customizations.length > 0 && (
                              <div className="space-y-1 max-h-[126px] overflow-y-auto pr-0.5">
                                {customizations.slice(0, 8).map(renderAddOnRow)}
                              </div>
                            )}

                            {additionals.length > 0 && (
                              <div className="pt-1 border-t border-dashed border-slate-200">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setExpandedExtras((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(card.queueItemId)) next.delete(card.queueItemId);
                                      else next.add(card.queueItemId);
                                      return next;
                                    });
                                  }}
                                  className="w-full flex items-center justify-between px-2 py-1 rounded-lg bg-slate-50 hover:bg-slate-100 text-[10px] font-bold text-slate-600 cursor-pointer transition-colors"
                                >
                                  <span>Additional / Pairings ({additionals.length})</span>
                                  <span>{extrasOpen ? "Hide" : "Show"}</span>
                                </button>
                                {extrasOpen && (
                                  <div className="mt-1 space-y-1 max-h-[96px] overflow-y-auto pr-0.5">
                                    {additionals.slice(0, 6).map(renderAddOnRow)}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Add to Cart CTA */}
                      <button
                        type="button"
                        disabled={disabled || card.needsVariant}
                        onClick={(e) => {
                          e.stopPropagation();
                          onConfirmCard(card.queueItemId);
                        }}
                        className={`mt-auto w-full py-2 rounded-xl text-[11.5px] font-extrabold flex items-center justify-center gap-1 transition-all cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                          isActive
                            ? "bg-rose-500 hover:bg-rose-600 text-white shadow-sm"
                            : "bg-slate-900 hover:bg-black text-white"
                        }`}
                      >
                        <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                        Add · ₹{card.authoritativeLineTotal}
                      </button>
                    </>
                  )}
                </div>
              </article>
            );
          })}
          </div>
        )}
      </div>
    </section>
    </>
  );
}
