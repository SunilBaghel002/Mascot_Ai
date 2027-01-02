"use client";

import { useState } from "react";
import { Plus, UtensilsCrossed, X } from "lucide-react";
import type {
  MascotCategoryPickerCard,
  MascotCategoryPickerOption,
} from "@/types/mascot";

interface VoiceCategoryPickerOverlayProps {
  pickers: MascotCategoryPickerCard[];
  disabled?: boolean;
  onSelectOption: (picker: MascotCategoryPickerCard, option: MascotCategoryPickerOption) => void;
  onDismissPicker: (pickerId: string) => void;
  onDismissAll: () => void;
}

/**
 * Unified Frosted Glassmorphism Option Picker Card (matching VoiceCartOverlay &
 * VoiceCheckoutDetailsOverlay design system identically!):
 * - Single crisp rounded-[28px] thought-bubble card right beside the 3D Mascot.
 * - Sleek pill tabs when 2+ categories are open (e.g. "Burgers" | "Fries").
 * - Selecting an option immediately removes ONLY that tab and switches smoothly
 *   to the next remaining category until done!
 */
export default function VoiceCategoryPickerOverlay({
  pickers,
  disabled = false,
  onSelectOption,
  onDismissPicker,
  onDismissAll,
}: VoiceCategoryPickerOverlayProps) {
  const [selectedPickerId, setSelectedPickerId] = useState<string | null>(null);

  if (pickers.length === 0) return null;

  const activePicker =
    pickers.find((p) => p.pickerId === selectedPickerId) ?? pickers[0]!;

  return (
    <div
      role="dialog"
      aria-label="Choose Options"
      data-testid="voice-category-picker-overlay"
      className="pointer-events-auto w-full rounded-[28px] bg-white/92 backdrop-blur-xl border border-white/75 shadow-[0_24px_64px_rgba(15,23,42,0.28)] overflow-hidden transition-all duration-200"
    >
      {/* Header matching VoiceCartOverlay & VoiceCheckoutDetailsOverlay */}
      <div className="px-5 py-3.5 border-b border-slate-200/70 bg-gradient-to-r from-white/80 via-rose-50/45 to-white/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-2xl bg-gradient-to-br from-rose-500 to-rose-600 text-white flex items-center justify-center shadow-sm shrink-0">
              <UtensilsCrossed className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-extrabold text-slate-900 leading-tight">
                  Choose Options
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-rose-100/90 text-rose-700 text-[10.5px] font-extrabold tabular-nums">
                  {pickers.length} {pickers.length === 1 ? "item" : "items"}
                </span>
              </div>
              <p className="text-[11px] font-medium text-slate-500">
                नाम या नंबर बोलें, या सीधे टैप करें
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onDismissAll}
            aria-label="Close option cards"
            className="w-8 h-8 rounded-full bg-slate-100/90 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Sleek Pill Tabs (matching Checkout Details step pills!) */}
        {pickers.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {pickers.map((card, idx) => {
              const isActive = card.pickerId === activePicker.pickerId;
              return (
                <div key={card.pickerId} className="flex items-center shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedPickerId(card.pickerId)}
                    className={`px-3 py-1.5 rounded-full text-[11px] font-extrabold transition-all cursor-pointer ${
                      isActive
                        ? "bg-rose-600 text-white shadow-sm"
                        : "bg-slate-100/90 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    {idx + 1}. {card.title}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Body: Active Category Standalone Items */}
      <div
        data-picker-category={activePicker.categorySlug}
        className="max-h-[42vh] overflow-y-auto p-3.5 space-y-2"
      >
        {activePicker.options.map((opt, optIdx) => (
          <button
            key={opt.menuItemId}
            type="button"
            disabled={disabled}
            onClick={() => onSelectOption(activePicker, opt)}
            className="w-full text-left rounded-2xl border border-slate-200/80 bg-white/85 hover:bg-rose-50/75 hover:border-rose-300 px-3.5 py-2.5 flex items-center justify-between gap-3 transition-all cursor-pointer group disabled:opacity-50"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {/* Option number badge so customer can say "दूसरा वाला" or "number 2" */}
              <span className="w-5 h-5 rounded-md bg-slate-100 group-hover:bg-rose-100 text-slate-600 group-hover:text-rose-700 text-[10px] font-black flex items-center justify-center shrink-0 tabular-nums">
                {optIdx + 1}
              </span>
              {/* Crisp FSSAI Veg/Non-Veg square mark */}
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 ${
                  opt.isVeg ? "border-emerald-600" : "border-rose-600"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    opt.isVeg ? "bg-emerald-600" : "bg-rose-600"
                  }`}
                />
              </span>
              <div className="min-w-0">
                <span className="block text-[12.5px] font-extrabold text-slate-900 leading-snug truncate">
                  {opt.name}
                </span>
                {opt.requiresCustomization && (
                  <span className="text-[9.5px] font-bold text-slate-400">
                    Customizable
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <span className="text-[12.5px] font-black text-slate-900 tabular-nums">
                ₹{opt.startingPrice}
                {opt.requiresCustomization ? "+" : ""}
              </span>
              <span className="w-6 h-6 rounded-lg bg-rose-500 group-hover:bg-rose-600 text-white flex items-center justify-center shadow-sm transition-colors">
                <Plus className="w-3.5 h-3.5" />
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Subtle footer to skip current category if customer changed their mind */}
      <div className="px-5 py-2.5 border-t border-slate-200/70 bg-slate-50/75 flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-500">
          {activePicker.title} · {activePicker.options.length} options
        </span>
        <button
          type="button"
          onClick={() => onDismissPicker(activePicker.pickerId)}
          className="text-[11px] font-bold text-slate-500 hover:text-rose-600 cursor-pointer transition-colors"
        >
          Skip {activePicker.title}
        </button>
      </div>
    </div>
  );
}
