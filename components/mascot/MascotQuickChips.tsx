"use client";

import type { MascotQuickChip } from "@/types/mascot";

interface MascotQuickChipsProps {
  chips: MascotQuickChip[];
  onSelect: (chip: MascotQuickChip) => void;
  disabled?: boolean;
}

export default function MascotQuickChips({
  chips,
  onSelect,
  disabled = false,
}: MascotQuickChipsProps) {
  if (chips.length === 0) return null;

  return (
    <div className="flex flex-wrap gap-1.5 py-0.5">
      {chips.map((chip) => (
        <button
          key={chip.id}
          type="button"
          disabled={disabled}
          onClick={() => onSelect(chip)}
          className="px-3 py-1 rounded-full bg-white border border-warm-200 text-[11px] font-bold text-warm-800 shadow-xs hover:border-primary/40 hover:bg-primary/5 hover:text-primary active:scale-95 transition-all cursor-pointer disabled:opacity-50"
        >
          {chip.label}
        </button>
      ))}
    </div>
  );
}
