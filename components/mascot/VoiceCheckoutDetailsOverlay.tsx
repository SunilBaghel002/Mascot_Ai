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
  { value: "DINE_IN", label: "Dine-In", sub: "At cafe", icon: Utensils },
  { value: "PICKUP", label: "Self Pickup", sub: "Takeaway", icon: Store },
  { value: "DELIVERY", label: "Delivery", sub: "Doorstep", icon: Truck },
];

/**
 * Clean, airy white editorial Checkout Details Sheet (used in drawer mode on store pages).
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
  const prevValuesRef = useRef({
    orderType,
    name,
    phone,
    deliveryAddress,
    paymentMethod,
    hasGpsCoordinates,
  });
  const [flashFields, setFlashFields] = useState<Set<string>>(new Set());
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    const prev = prevValuesRef.current;
    const changed: string[] = [];
    if (prev.orderType !== orderType && orderTypeConfirmed) changed.push("orderType");
    if (prev.name !== name && name.trim() && focusedFieldRef.current !== "name") {
      changed.push("name");
    }
    if (prev.phone !== phone && phone.trim() && focusedFieldRef.current !== "phone") {
      changed.push("phone");
    }
    if (
      prev.deliveryAddress !== deliveryAddress &&
      deliveryAddress.trim() &&
      focusedFieldRef.current !== "address"
    ) {
      changed.push("address");
    }
    if (prev.hasGpsCoordinates !== hasGpsCoordinates && hasGpsCoordinates) changed.push("gps");
    if (prev.paymentMethod !== paymentMethod && paymentMethod) changed.push("payment");
    prevValuesRef.current = {
      orderType,
      name,
      phone,
      deliveryAddress,
      paymentMethod,
      hasGpsCoordinates,
    };

    if (changed.length === 0) return;
    setFlashFields(new Set(changed));
    const timer = window.setTimeout(() => setFlashFields(new Set()), 650);
    return () => window.clearTimeout(timer);
  }, [deliveryAddress, hasGpsCoordinates, name, orderType, orderTypeConfirmed, paymentMethod, phone]);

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

  const flashRing = (key: string) =>
    flashFields.has(key) ? "ring-2 ring-emerald-400 border-emerald-400 bg-emerald-50/40" : "";

  return (
    <div
      role="dialog"
      aria-label="Checkout Details"
      data-checkout-step={step}
      data-checkout-revision={revision}
      data-testid="voice-checkout-details-overlay"
      className="pointer-events-auto w-full rounded-3xl bg-white border border-[#e9e0d2] shadow-[0_22px_56px_-14px_rgba(28,25,23,0.22)] overflow-hidden transition-all duration-200"
    >
      {/* Airy Header */}
      <div className="px-5 py-4 border-b border-[#f1ebe0] flex items-center justify-between gap-2">
        <div>
          <h3 className="text-[17px] font-extrabold text-warm-900 leading-tight">
            Checkout Details
          </h3>
          <p className="text-[12px] font-medium text-warm-500 mt-0.5">
            Speak or type your details below
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            handleBlur();
            onClose();
          }}
          aria-label="Close checkout details"
          className="w-8 h-8 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-700 flex items-center justify-center cursor-pointer transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Body */}
      <div className="max-h-[52vh] overflow-y-auto px-5 py-4 space-y-4">
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-warm-500">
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
                  className={`rounded-2xl py-2.5 px-2 flex flex-col items-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                    selected
                      ? `bg-warm-900 text-white shadow-sm ${flashRing("orderType")}`
                      : "bg-[#f6f1e8] text-warm-800 hover:bg-[#ebe3d5]"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[11.5px] font-bold leading-tight">{opt.label}</span>
                  <span className={`text-[10px] ${selected ? "text-warm-300" : "text-warm-500"}`}>
                    {opt.sub}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {orderTypeConfirmed && (
          <div className="space-y-3 pt-3 border-t border-[#f1ebe0]">
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="voice-checkout-name" className="text-xs font-bold text-warm-800">
                  Full Name *
                </label>
                {nameComplete && (
                  <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700">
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
                className={`w-full px-3.5 py-2.5 rounded-xl bg-[#faf6ef] border border-[#e7decf] text-sm font-semibold text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:ring-warm-900/15 focus:bg-white transition-all ${flashRing("name")}`}
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label htmlFor="voice-checkout-phone" className="text-xs font-bold text-warm-800">
                  Mobile Number{" "}
                  <span className="text-warm-500 font-medium">
                    {isPhoneRequired ? "(10 digits)" : "(Optional)"}
                  </span>
                </label>
                {phoneComplete && (
                  <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700">
                    <Check className="w-3 h-3" /> Valid
                  </span>
                )}
              </div>
              <div className="flex">
                <span className="inline-flex items-center px-3 rounded-l-xl bg-[#f1ebe0] border border-r-0 border-[#e7decf] text-xs font-bold text-warm-700">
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
                  className={`flex-1 px-3.5 py-2.5 rounded-r-xl bg-[#faf6ef] border text-sm font-mono font-bold tracking-wider text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:bg-white transition-all ${
                    !isPhoneValid
                      ? "border-primary ring-1 ring-primary/25"
                      : "border-[#e7decf] focus:ring-warm-900/15"
                  } ${flashRing("phone")}`}
                />
              </div>
            </div>

            {orderType === "DELIVERY" && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="voice-checkout-address" className="text-xs font-bold text-warm-800">
                    Delivery Address *
                  </label>
                  {hasGpsCoordinates ? (
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10.5px] font-bold ${flashRing("gps")}`}>
                      <CheckCircle2 className="w-3 h-3" />
                      GPS Location Captured
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={isDetectingGps || disabled}
                      onClick={onDetectLocation}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-800 text-[10.5px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      <MapPin className="w-3 h-3 text-primary" />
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
                  className={`w-full px-3.5 py-2 rounded-xl bg-[#faf6ef] border border-[#e7decf] text-xs font-medium text-warm-900 placeholder:text-warm-400 resize-none focus:outline-none focus:ring-2 focus:ring-warm-900/15 focus:bg-white transition-all ${flashRing("address")}`}
                />
              </div>
            )}

            <div className="pt-2 border-t border-[#f1ebe0]">
              {orderType === "DINE_IN" ? (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>पेमेंट काउंटर पर कर दीजिएगा (Cash / UPI)</span>
                </div>
              ) : orderType === "PICKUP" ? (
                <div className="flex items-center gap-2 text-xs font-semibold text-emerald-800 bg-emerald-50 rounded-xl px-3 py-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>पिकअप के टाइम पेमेंट काउंटर पर कर दीजिएगा</span>
                </div>
              ) : (
                <div className="flex items-start gap-2 text-xs font-semibold text-amber-900 bg-amber-50 rounded-xl px-3 py-2">
                  <Banknote className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>अभी ऑनलाइन पेमेंट चालू नहीं है — आप डिलीवरी पर पेमेंट कर दीजिएगा।</span>
                </div>
              )}
            </div>
          </div>
        )}

        {inlineError && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-3 py-2 text-xs font-bold text-primary">
            {inlineError}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-5 py-4 border-t border-[#f1ebe0] bg-[#fcfaf7]">
        <button
          type="button"
          disabled={disabled}
          onClick={handleContinueClick}
          className="w-full h-11 rounded-2xl bg-primary hover:bg-[#c8142f] text-white text-[13px] font-bold shadow-sm inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all disabled:opacity-50"
        >
          <span>
            {orderTypeConfirmed &&
            nameComplete &&
            (orderType === "DINE_IN" ||
              (phoneComplete &&
                (orderType === "PICKUP" ||
                  (hasGpsCoordinates && Boolean(deliveryAddress.trim())))))
              ? "Review Order Summary"
              : "Continue"}
          </span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
