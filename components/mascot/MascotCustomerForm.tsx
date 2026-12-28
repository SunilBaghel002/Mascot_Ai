"use client";

import { MapPin, Store, Truck, Utensils } from "lucide-react";
import type { MascotOrderType } from "@/types/mascot";

interface MascotCustomerFormProps {
  orderType: MascotOrderType;
  name: string;
  phone: string;
  deliveryAddress?: string;
  onOrderTypeChange: (type: MascotOrderType) => void;
  onNameChange: (name: string) => void;
  onPhoneChange: (phone: string) => void;
  onAddressChange?: (addr: string) => void;
  onDetectLocation?: () => void;
}

const ORDER_TYPES: Array<{
  value: MascotOrderType;
  label: string;
  icon: typeof Utensils;
}> = [
  { value: "DINE_IN", label: "Dine In", icon: Utensils },
  { value: "PICKUP", label: "Pickup", icon: Store },
  { value: "DELIVERY", label: "Delivery", icon: Truck },
];

export default function MascotCustomerForm({
  orderType,
  name,
  phone,
  deliveryAddress = "",
  onOrderTypeChange,
  onNameChange,
  onPhoneChange,
  onAddressChange,
  onDetectLocation,
}: MascotCustomerFormProps) {
  const digits = phone.replace(/\D/g, "");
  const isPhoneValid = digits.length === 0 || /^[6-9]\d{9}$/.test(digits);
  const isPhoneRequired = orderType !== "DINE_IN";

  return (
    <div className="rounded-2xl bg-warm-50 border border-warm-200 p-3.5 space-y-3">
      <div className="grid grid-cols-3 gap-1.5">
        {ORDER_TYPES.map((opt) => {
          const Icon = opt.icon;
          const active = orderType === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => onOrderTypeChange(opt.value)}
              className={`flex items-center justify-center gap-1 py-2 px-2 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                active
                  ? "bg-primary text-white border-primary shadow-sm"
                  : "bg-white text-warm-700 border-warm-200 hover:border-primary/40"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{opt.label}</span>
            </button>
          );
        })}
      </div>

      <div className="space-y-1">
        <label className="text-[10px] font-bold uppercase tracking-wider text-warm-500">
          Your Name <span className="normal-case font-medium">(आपका नाम)</span>
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder="e.g. Rahul"
          className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-warm-200 text-sm font-semibold text-warm-900 focus:outline-none focus:ring-2 focus:ring-primary/25"
        />
      </div>

      <div className="space-y-1">
        <label className="text-[10px] font-bold uppercase tracking-wider text-warm-500">
          Mobile Number {isPhoneRequired ? "*" : "(optional for Dine-In)"}
        </label>
        <div className="flex">
          <span className="inline-flex items-center px-3 rounded-l-xl bg-warm-200 text-xs font-bold text-warm-700 border border-r-0 border-warm-200">
            +91
          </span>
          <input
            type="tel"
            inputMode="numeric"
            value={phone}
            onChange={(e) => {
              let cleaned = e.target.value.replace(/\D/g, "");
              if (cleaned.startsWith("91") && cleaned.length === 12) cleaned = cleaned.slice(2);
              if (cleaned.startsWith("0") && cleaned.length === 11) cleaned = cleaned.slice(1);
              onPhoneChange(cleaned.slice(0, 10));
            }}
            placeholder="98765 43210"
            className={`flex-1 px-3.5 py-2.5 rounded-r-xl bg-white border text-base font-mono font-bold tracking-wider text-warm-900 focus:outline-none focus:ring-2 focus:ring-primary/25 ${
              !isPhoneValid ? "border-nonveg ring-1 ring-nonveg/40" : "border-warm-200"
            }`}
          />
        </div>
        {!isPhoneValid && (
          <p className="text-[11px] font-bold text-nonveg">
            Enter a valid 10-digit Indian number (starts with 6–9).
          </p>
        )}
      </div>

      {orderType === "DELIVERY" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <label className="text-[10px] font-bold uppercase tracking-wider text-warm-500">
              Delivery Address *
            </label>
            {onDetectLocation && (
              <button
                type="button"
                onClick={onDetectLocation}
                className="flex items-center gap-1 text-[10px] font-extrabold text-primary hover:underline cursor-pointer"
              >
                <MapPin className="w-3 h-3" />
                Detect GPS
              </button>
            )}
          </div>
          <textarea
            rows={2}
            value={deliveryAddress}
            onChange={(e) => onAddressChange?.(e.target.value)}
            placeholder="House no., street, landmark..."
            className="w-full px-3.5 py-2 rounded-xl bg-white border border-warm-200 text-xs font-semibold text-warm-900 resize-none focus:outline-none focus:ring-2 focus:ring-primary/25"
          />
        </div>
      )}
    </div>
  );
}
