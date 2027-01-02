"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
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
 * Clean, airy white editorial Option Picker Sheet.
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
      className="pointer-events-auto w-full rounded-3xl bg-white border border-[#e9e0d2] shadow-[0_22px_56px_-14px_rgba(28,25,23,0.22)] overflow-hidden transition-all duration-200"
    >
      {/* Airy Header */}
      <div className="px-5 pt-4 pb-3 border-b border-[#f1ebe0] space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[17px] font-extrabold text-warm-900 leading-tight">
              Choose {activePicker.title}
            </h3>
            <p className="text-[12px] font-medium text-warm-500 mt-0.5">
              Speak the name or number, or tap below
            </p>
          </div>

          <button
            type="button"
            onClick={onDismissAll}
            aria-label="Close option cards"
            className="w-8 h-8 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-700 flex items-center justify-center cursor-pointer transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {pickers.length > 1 && (
          <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
            {pickers.map((card, idx) => {
              const isActive = card.pickerId === activePicker.pickerId;
              return (
                <button
                  key={card.pickerId}
                  type="button"
                  onClick={() => setSelectedPickerId(card.pickerId)}
                  className={`px-3 py-1 rounded-full text-[11px] font-bold transition-colors cursor-pointer shrink-0 ${
                    isActive
                      ? "bg-warm-900 text-white"
                      : "bg-[#f6f1e8] text-warm-600 hover:bg-[#ebe3d5]"
                  }`}
                >
                  {idx + 1}. {card.title}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Hairline-separated Clean Option Rows */}
      <div
        data-picker-category={activePicker.categorySlug}
        className="max-h-[46vh] overflow-y-auto px-5 divide-y divide-[#f1ebe0]"
      >
        {activePicker.options.map((opt, optIdx) => (
          <button
            key={opt.menuItemId}
            type="button"
            disabled={disabled}
            onClick={() => onSelectOption(activePicker, opt)}
            className="w-full text-left py-3 flex items-center justify-between gap-3 hover:bg-[#faf6ef] -mx-2 px-2 rounded-xl transition-colors cursor-pointer group disabled:opacity-50"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-6 h-6 rounded-full bg-[#f6f1e8] group-hover:bg-warm-900 group-hover:text-white text-warm-600 text-[10.5px] font-bold flex items-center justify-center shrink-0 tabular-nums transition-colors">
                {optIdx + 1}
              </span>
              <span
                aria-hidden="true"
                className={`w-3.5 h-3.5 rounded-[4px] border flex items-center justify-center shrink-0 ${
                  opt.isVeg ? "border-emerald-600" : "border-primary"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    opt.isVeg ? "bg-emerald-600" : "bg-primary"
                  }`}
                />
              </span>
              <div className="min-w-0">
                <span className="block text-[13px] font-bold text-warm-900 leading-snug truncate">
                  {opt.name}
                </span>
                {opt.requiresCustomization && (
                  <span className="text-[10.5px] font-medium text-warm-500">
                    Customizable
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              <span className="text-[13px] font-extrabold text-warm-900 tabular-nums">
                ₹{opt.startingPrice}
                {opt.requiresCustomization ? "+" : ""}
              </span>
              <span className="w-7 h-7 rounded-full bg-[#f6f1e8] group-hover:bg-primary group-hover:text-white text-warm-800 flex items-center justify-center transition-colors">
                <Plus className="w-3.5 h-3.5" />
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* Footer */}
      <div className="px-5 py-3 border-t border-[#f1ebe0] bg-[#fcfaf7] flex items-center justify-between">
        <span className="text-[11px] font-medium text-warm-500">
          {activePicker.title} · {activePicker.options.length} options
        </span>
        <button
          type="button"
          onClick={() => onDismissPicker(activePicker.pickerId)}
          className="text-[11.5px] font-bold text-warm-600 hover:text-primary cursor-pointer transition-colors"
        >
          Skip {activePicker.title}
        </button>
      </div>
    </div>
  );
}
