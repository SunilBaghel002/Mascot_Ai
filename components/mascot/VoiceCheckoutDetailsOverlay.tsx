"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  MapPin,
  Store,
  Truck,
  Utensils,
  X,
} from "lucide-react";
import type { CheckoutDetailsStep } from "@/lib/mascot/stageManager";
import type { MascotOrderType, MascotPaymentMethod } from "@/types/mascot";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

interface VoiceCheckoutDetailsOverlayProps {
  step: CheckoutDetailsStep;
  revision: number;
  orderType: MascotOrderType;
  orderTypeConfirmed: boolean;
  paymentMethod: MascotPaymentMethod | null;
  name: string;
  phone: string;
  deliveryAddress: string;
  hasGpsCoordinates: boolean;
  isDetectingGps?: boolean;
  disabled?: boolean;
  onSelectOrderType: (type: MascotOrderType) => void;
  onNameChange: (name: string) => void;
  onPhoneChange: (phone: string) => void;
  onAddressChange: (addr: string) => void;
  onDetectLocation: () => void;
  onSelectPaymentMethod: (method: MascotPaymentMethod) => void;
  onFieldFocusChange?: (field: "name" | "phone" | "address" | null) => void;
  onContinue: () => void;
  onClose: () => void;
}

const ORDER_TYPE_OPTIONS: Array<{
  value: MascotOrderType;
  label: string;
  sub: string;
  icon: typeof Utensils;
}> = [
  { value: "DINE_IN", label: "Dine-In", sub: "Eat at cafe", icon: Utensils },
  { value: "PICKUP", label: "Self Pickup", sub: "Takeaway", icon: Store },
  { value: "DELIVERY", label: "Delivery", sub: "Home doorstep", icon: Truck },
];

/**
 * Interactive Frosted Glassmorphism Customer Details & Checkout Modal (z-[65]):
 * - Covers ALL 3 checkout steps smoothly in one card with zero backdrop flicker:
 *     1. Order Type (Dine-In | Self Pickup | Delivery)
 *     2. Customer Details (Name, 10-digit Phone, Delivery Address + GPS)
 *     3. Payment Method (branching accurately per Order Type!)
 * - Bi-directional voice <-> typing sync:
 *     • Spoken values populate fields with a crisp 600ms emerald highlight pulse.
 *     • Never clobbers an input while the user is actively typing inside it!
 *     • Notifies `onFieldFocusChange` so mechanical keyboard clacks pause idle VAD.
 */
export default function VoiceCheckoutDetailsOverlay({
  step,
  revision,
  orderType,
  orderTypeConfirmed,
  paymentMethod,
  name,
  phone,
  deliveryAddress,
  hasGpsCoordinates,
  isDetectingGps = false,
  disabled = false,
  onSelectOrderType,
  onNameChange,
  onPhoneChange,
  onAddressChange,
  onDetectLocation,
  onSelectPaymentMethod: _onSelectPaymentMethod,
  onFieldFocusChange,
  onContinue,
  onClose,
}: VoiceCheckoutDetailsOverlayProps) {
  const focusedFieldRef = useRef<"name" | "phone" | "address" | null>(null);
  const prevValuesRef = useRef({ orderType, name, phone, deliveryAddress, paymentMethod, hasGpsCoordinates });
  const [flashFields, setFlashFields] = useState<Set<string>>(new Set());
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Brief 600ms emerald pulse whenever voice or tap updates a field
  useEffect(() => {
    const prev = prevValuesRef.current;
    const changed: string[] = [];
    if (prev.orderType !== orderType && orderTypeConfirmed) changed.push("orderType");
    if (prev.name !== name && name.trim() && focusedFieldRef.current !== "name") changed.push("name");
    if (prev.phone !== phone && phone.trim() && focusedFieldRef.current !== "phone") changed.push("phone");
    if (
      prev.deliveryAddress !== deliveryAddress &&
      deliveryAddress.trim() &&
      focusedFieldRef.current !== "address"
    ) {
      changed.push("address");
    }
    if (prev.hasGpsCoordinates !== hasGpsCoordinates && hasGpsCoordinates) changed.push("gps");
    if (prev.paymentMethod !== paymentMethod && paymentMethod) changed.push("payment");
    prevValuesRef.current = { orderType, name, phone, deliveryAddress, paymentMethod, hasGpsCoordinates };

    if (changed.length === 0) return;
    setFlashFields(new Set(changed));
    const timer = window.setTimeout(() => setFlashFields(new Set()), 650);
    return () => window.clearTimeout(timer);
  }, [deliveryAddress, hasGpsCoordinates, name, orderType, orderTypeConfirmed, paymentMethod, phone]);

  // Clear typing guard on unmount
  useEffect(() => {
    return () => {
      if (focusedFieldRef.current !== null) {
        focusedFieldRef.current = null;
        onFieldFocusChange?.(null);
      }
    };
  }, [onFieldFocusChange]);

  const phoneDigits = phone.replace(/\D/g, "");
  const isPhoneRequired = orderType !== "DINE_IN";
  const isPhoneValid = phoneDigits.length === 0 || INDIAN_MOBILE_REGEX.test(phoneDigits);
  const nameComplete = name.trim().length >= 2;
  const phoneComplete = INDIAN_MOBILE_REGEX.test(phoneDigits);

  const handleFocus = (field: "name" | "phone" | "address") => {
    focusedFieldRef.current = field;
    onFieldFocusChange?.(field);
  };

  const handleBlur = () => {
    focusedFieldRef.current = null;
    onFieldFocusChange?.(null);
  };

  const handleContinueClick = () => {
    if (!orderTypeConfirmed) {
      setInlineError("कृपया पहले Dine-In, Self Pickup या Delivery चुनें।");
      return;
    }
    if (!nameComplete) {
      setInlineError("कृपया अपना नाम लिखें (या बोलें)।");
      return;
    }
    if (isPhoneRequired && !phoneComplete) {
      setInlineError("सही 10 अंकों का मोबाइल नंबर डालें (6–9 से शुरू)।");
      return;
    }
    if (!isPhoneRequired && phoneDigits.length > 0 && !phoneComplete) {
      setInlineError("सही 10 अंकों का नंबर डालें या Dine-In के लिए खाली छोड़ें।");
      return;
    }
    if (orderType === "DELIVERY" && (!hasGpsCoordinates || !deliveryAddress.trim())) {
      setInlineError("Delivery के लिए GPS Detect करें और पूरा पता लिखें।");
      return;
    }
    setInlineError(null);
    focusedFieldRef.current = null;
    onFieldFocusChange?.(null);
    onContinue();
  };

  const stepIndex = step === "order_type" ? 1 : step === "customer_info" ? 2 : 3;
  const flashRing = (key: string) =>
    flashFields.has(key) ? "ring-2 ring-emerald-400 border-emerald-400 bg-emerald-50/40" : "";

  return (
    <div
      role="dialog"
      aria-label="Checkout Details"
      data-checkout-step={step}
      data-checkout-revision={revision}
      data-testid="voice-checkout-details-overlay"
      className="pointer-events-auto w-full rounded-[28px] bg-white/92 backdrop-blur-xl border border-white/75 shadow-[0_24px_64px_rgba(15,23,42,0.28)] overflow-hidden transition-all duration-200"
    >
      {/* Header + 3-Step Progress Indicator */}
      <div className="px-5 py-3.5 border-b border-slate-200/70 bg-gradient-to-r from-white/80 via-rose-50/45 to-white/80 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-900 leading-tight">
            Checkout Details
          </h3>
          <button
            type="button"
            onClick={() => {
              handleBlur();
              onClose();
            }}
            aria-label="Close checkout details"
            className="w-8 h-8 rounded-full bg-slate-100/90 hover:bg-slate-200 text-slate-600 flex items-center justify-center cursor-pointer transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10.5px] font-bold">
          {[
            { idx: 1, label: "1. Order Type" },
            { idx: 2, label: "2. Your Details" },
          ].map((s) => {
            const active = stepIndex === s.idx || (s.idx === 2 && stepIndex === 3);
            const done = stepIndex > s.idx && !(s.idx === 2 && stepIndex === 3);
            return (
              <div
                key={s.idx}
                className={`px-2 py-1 rounded-full text-center transition-colors ${
                  active
                    ? "bg-rose-600 text-white shadow-sm"
                    : done
                      ? "bg-emerald-100 text-emerald-700"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                {done ? "✓ " : ""}
                {s.label}
              </div>
            );
          })}
        </div>
      </div>

      {/* Body */}
      <div className="max-h-[52vh] overflow-y-auto p-4 space-y-4">
        {/* Section 1: Order Type Selector */}
        <div className="space-y-2">
          <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
            Order Type
          </p>
          <div className="grid grid-cols-3 gap-2">
            {ORDER_TYPE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = orderTypeConfirmed && orderType === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  disabled={disabled}
                  onClick={() => {
                    setInlineError(null);
                    onSelectOrderType(opt.value);
                  }}
                  className={`rounded-2xl border p-2.5 flex flex-col items-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                    selected
                      ? `bg-rose-600 text-white border-rose-600 shadow-sm ${flashRing("orderType")}`
                      : step === "order_type"
                        ? "bg-white/90 text-slate-800 border-rose-200 hover:border-rose-400 hover:bg-rose-50/40"
                        : "bg-white/75 text-slate-700 border-slate-200 hover:border-rose-300"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[11.5px] font-extrabold leading-tight">{opt.label}</span>
                  <span
                    className={`text-[9.5px] font-medium ${
                      selected ? "text-rose-100" : "text-slate-400"
                    }`}
                  >
                    {opt.sub}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Section 2: Customer Details Form */}
        {orderTypeConfirmed && (
          <div className="space-y-3 pt-1 border-t border-slate-200/70">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
              Your Details (बोलें या टाइप करें)
            </p>

            {/* Full Name */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="voice-checkout-name"
                  className="text-[11px] font-bold text-slate-700"
                >
                  Full Name *
                </label>
                {nameComplete && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-600">
                    <Check className="w-3 h-3" /> Filled
                  </span>
                )}
              </div>
              <input
                id="voice-checkout-name"
                type="text"
                value={name}
                onFocus={() => handleFocus("name")}
                onBlur={handleBlur}
                onChange={(e) => {
                  setInlineError(null);
                  onNameChange(e.target.value);
                }}
                placeholder="e.g. Rahul"
                className={`w-full px-3.5 py-2.5 rounded-xl bg-white/90 border border-slate-200 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-400 transition-all ${flashRing(
                  "name"
                )}`}
              />
            </div>

            {/* 10-Digit Mobile Phone */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="voice-checkout-phone"
                  className="text-[11px] font-bold text-slate-700"
                >
                  Mobile Number{" "}
                  <span className="text-slate-400 font-semibold">
                    {isPhoneRequired ? "(Required, 10 digits)" : "(Optional for Dine-In)"}
                  </span>
                </label>
                {phoneComplete && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-600">
                    <Check className="w-3 h-3" /> Valid
                  </span>
                )}
              </div>
              <div className="flex">
                <span className="inline-flex items-center px-3 rounded-l-xl bg-slate-100 border border-r-0 border-slate-200 text-xs font-extrabold text-slate-600">
                  +91
                </span>
                <input
                  id="voice-checkout-phone"
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={phoneDigits}
                  onFocus={() => handleFocus("phone")}
                  onBlur={handleBlur}
                  onChange={(e) => {
                    setInlineError(null);
                    let cleaned = e.target.value.replace(/\D/g, "");
                    if (cleaned.startsWith("91") && cleaned.length === 12) cleaned = cleaned.slice(2);
                    if (cleaned.startsWith("0") && cleaned.length === 11) cleaned = cleaned.slice(1);
                    onPhoneChange(cleaned.slice(0, 10));
                  }}
                  placeholder="9876543210"
                  className={`flex-1 px-3.5 py-2.5 rounded-r-xl bg-white/90 border text-sm font-mono font-bold tracking-wider text-slate-900 focus:outline-none focus:ring-2 transition-all ${
                    !isPhoneValid
                      ? "border-rose-500 ring-1 ring-rose-300 focus:ring-rose-400"
                      : "border-slate-200 focus:ring-rose-500/30 focus:border-rose-400"
                  } ${flashRing("phone")}`}
                />
              </div>
              {!isPhoneValid && (
                <p className="text-[11px] font-bold text-rose-600">
                  सही 10 अंकों का भारतीय नंबर डालें (6, 7, 8 या 9 से शुरू)।
                </p>
              )}
            </div>

            {/* Delivery Address & GPS (ONLY when DELIVERY) */}
            {orderType === "DELIVERY" && (
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="voice-checkout-address"
                    className="text-[11px] font-bold text-slate-700"
                  >
                    Delivery Address *
                  </label>
                  {hasGpsCoordinates ? (
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 text-[10px] font-extrabold ${flashRing(
                        "gps"
                      )}`}
                    >
                      <CheckCircle2 className="w-3 h-3" />
                      GPS Location Captured
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isDetectingGps || disabled}
                      onClick={onDetectLocation}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[10.5px] font-extrabold cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <MapPin className="w-3 h-3" />
                      {isDetectingGps ? "Detecting..." : "Detect My Location"}
                    </button>
                  )}
                </div>
                <textarea
                  id="voice-checkout-address"
                  rows={2}
                  value={deliveryAddress}
                  onFocus={() => handleFocus("address")}
                  onBlur={handleBlur}
                  onChange={(e) => {
                    setInlineError(null);
                    onAddressChange(e.target.value);
                  }}
                  placeholder="House no., street, landmark..."
                  className={`w-full px-3.5 py-2 rounded-xl bg-white/90 border border-slate-200 text-xs font-semibold text-slate-900 resize-none focus:outline-none focus:ring-2 focus:ring-rose-500/30 focus:border-rose-400 transition-all ${flashRing(
                    "address"
                  )}`}
                />
              </div>
            )}
          </div>
        )}

        {/* Section 3: Clear Payment Info (No forced Cash vs UPI question!) */}
        {orderTypeConfirmed && (
          <div className="space-y-2 pt-1 border-t border-slate-200/70">
            <p className="text-[10.5px] font-extrabold uppercase tracking-wider text-slate-500">
              Payment Info
            </p>

            {orderType === "DINE_IN" ? (
              <div className="rounded-2xl bg-emerald-50/85 border border-emerald-200 px-3.5 py-2.5 flex items-center gap-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>पेमेंट काउंटर पर कर दीजिएगा (Cash / UPI)</span>
              </div>
            ) : orderType === "PICKUP" ? (
              <div className="rounded-2xl bg-emerald-50/85 border border-emerald-200 px-3.5 py-2.5 flex items-center gap-2 text-xs font-bold text-emerald-800">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                <span>पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा</span>
              </div>
            ) : (
              <div className="rounded-2xl bg-amber-50/90 border border-amber-200 px-3.5 py-2.5 flex items-start gap-2 text-xs font-bold text-amber-900">
                <Banknote className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>अभी ऑनलाइन पेमेंट चालू नहीं है — आप डिलीवरी पर पेमेंट कर दीजिएगा।</span>
              </div>
            )}
          </div>
        )}

        {inlineError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11.5px] font-bold text-rose-700">
            {inlineError}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-5 py-3.5 border-t border-slate-200/70 bg-slate-50/75">
        <button
          type="button"
          disabled={disabled}
          onClick={handleContinueClick}
          className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-700 hover:to-rose-600 text-white text-xs font-extrabold shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
        >
          <span>
            {orderTypeConfirmed &&
            nameComplete &&
            (orderType === "DINE_IN" ||
              (phoneComplete &&
                (orderType === "PICKUP" || (hasGpsCoordinates && Boolean(deliveryAddress.trim())))))
              ? "Review Order Summary"
              : "Continue"}
          </span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
