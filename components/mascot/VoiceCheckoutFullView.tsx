"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Check,
  CheckCircle2,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  Utensils,
} from "lucide-react";
import { cartBill } from "@/lib/cartBill";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import {
  cartItemsToMascotSnapshot,
  refreshDeliveryFeeFromLocation,
} from "@/lib/mascot-bridge/MascotActionBridge";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import type { MascotOrderType, MascotPaymentMethod } from "@/types/mascot";

const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

const PAYMENT_LABELS: Record<MascotPaymentMethod, string> = {
  COUNTER_CASH_OR_UPI: "Pay at Counter (Cash / UPI)",
  COD: "Cash on Delivery",
  UPI_ON_DELIVERY: "UPI on Delivery",
  PICKUP_PAY_AT_COUNTER: "Pay at Counter on Pickup",
  PICKUP_PAY_NOW_UPI_NUMBER: "Advance UPI / Number",
};

const ORDER_TYPE_OPTIONS: Array<{
  value: MascotOrderType;
  label: string;
  sub: string;
  icon: typeof Utensils;
}> = [
  { value: "DINE_IN", label: "Dine-In", sub: "Eat at cafe", icon: Utensils },
  { value: "PICKUP", label: "Self Pickup", sub: "Takeaway at counter", icon: Store },
  { value: "DELIVERY", label: "Delivery", sub: "To your doorstep", icon: Truck },
];

interface VoiceCheckoutFullViewProps {
  mascotSide?: "left" | "right" | "hidden";
  setTypingFieldActive: (active: boolean) => void;
  handleDetectLocation: () => Promise<void>;
  handleSubmitCustomerDetails: () => Promise<void>;
  handleConfirmOrder: () => Promise<void>;
  runChatTurn: (
    text: string,
    opts?: {
      orderType?: MascotOrderType;
      inputSource?: "voice" | "text" | "chip";
    }
  ) => Promise<void>;
  onBackToMenu: () => void;
  onStartFreshOrder: () => void;
}

/**
 * Full-screen inline Checkout, Review & Order Confirmed view for /voice-order.
 * Replaces the modal box completely so the customer clearly sees:
 *  - Every cart item, size, add-on chip, price breakdown, GST, and Grand Total
 *  - Their Order Type, Name, Phone, Address/GPS, and Payment info
 * All live two-way synced with Bunny's Hindi/Hinglish voice ordering!
 */
export default function VoiceCheckoutFullView({
  mascotSide = "left",
  setTypingFieldActive,
  handleDetectLocation,
  handleSubmitCustomerDetails,
  handleConfirmOrder,
  runChatTurn,
  onBackToMenu,
  onStartFreshOrder,
}: VoiceCheckoutFullViewProps) {
  const cartItems = useCartStore((s) => s.items);
  const updateCartQuantity = useCartStore((s) => s.updateQuantity);
  const removeCartItem = useCartStore((s) => s.removeItem);
  const locationCoords = useLocationStore((s) => s.coordinates);
  const isDetectingLocation = useLocationStore((s) => s.isDetecting);

  const isBusy = useMascotStore((s) => s.isBusy);
  const orderType = useMascotStore((s) => s.orderType);
  const paymentMethod = useMascotStore((s) => s.paymentMethod);
  const customerName = useMascotStore((s) => s.customerName);
  const customerPhone = useMascotStore((s) => s.customerPhone);
  const deliveryAddress = useMascotStore((s) => s.deliveryAddress);
  const checkoutFlow = useMascotStore((s) => s.checkoutFlow);
  const showSummaryCard = useMascotStore((s) => s.showSummaryCard);
  const needsConfirmation = useMascotStore((s) => s.needsConfirmation);
  const isDryRun = useMascotStore((s) => s.isDryRun);
  const dryRunOrderNumber = useMascotStore((s) => s.dryRunOrderNumber);
  const isSubmittingOrder = useMascotStore((s) => s.isSubmittingOrder);
  const deliveryFee = useMascotStore((s) => s.deliveryFee);
  const deliveryFeeMessage = useMascotStore((s) => s.deliveryFeeMessage);
  const isDeliverable = useMascotStore((s) => s.isDeliverable);

  const setOrderType = useMascotStore((s) => s.setOrderType);
  const setPaymentMethod = useMascotStore((s) => s.setPaymentMethod);
  const setCheckoutFlow = useMascotStore((s) => s.setCheckoutFlow);
  const setCustomerName = useMascotStore((s) => s.setCustomerName);
  const setCustomerPhone = useMascotStore((s) => s.setCustomerPhone);
  const setDeliveryAddress = useMascotStore((s) => s.setDeliveryAddress);

  const focusedFieldRef = useRef<"name" | "phone" | "address" | null>(null);
  const prevValuesRef = useRef({
    orderType,
    customerName,
    customerPhone,
    deliveryAddress,
    hasGps: Boolean(locationCoords),
  });
  const [flashFields, setFlashFields] = useState<Set<string>>(new Set());
  const [inlineError, setInlineError] = useState<string | null>(null);

  useEffect(() => {
    const prev = prevValuesRef.current;
    const changed: string[] = [];
    if (prev.orderType !== orderType) changed.push("orderType");
    if (
      prev.customerName !== customerName &&
      customerName.trim() &&
      focusedFieldRef.current !== "name"
    ) {
      changed.push("name");
    }
    if (
      prev.customerPhone !== customerPhone &&
      customerPhone.trim() &&
      focusedFieldRef.current !== "phone"
    ) {
      changed.push("phone");
    }
    if (
      prev.deliveryAddress !== deliveryAddress &&
      deliveryAddress.trim() &&
      focusedFieldRef.current !== "address"
    ) {
      changed.push("address");
    }
    const hasGps = Boolean(locationCoords);
    if (prev.hasGps !== hasGps && hasGps) changed.push("gps");
    prevValuesRef.current = {
      orderType,
      customerName,
      customerPhone,
      deliveryAddress,
      hasGps,
    };
    if (changed.length === 0) return;
    setFlashFields(new Set(changed));
    const timer = window.setTimeout(() => setFlashFields(new Set()), 650);
    return () => window.clearTimeout(timer);
  }, [customerAddressKey(deliveryAddress), customerName, customerPhone, deliveryAddress, locationCoords, orderType]);

  useEffect(() => {
    return () => {
      if (focusedFieldRef.current !== null) {
        focusedFieldRef.current = null;
        setTypingFieldActive(false);
      }
    };
  }, [setTypingFieldActive]);

  const effectiveOrderType = checkoutFlow?.orderType ?? orderType;
  const orderTypeConfirmed = Boolean(checkoutFlow?.orderTypeConfirmed);
  const effectivePaymentMethod = (checkoutFlow?.paymentMethod ??
    paymentMethod) as MascotPaymentMethod | null;
  const cartSnapshot = cartItemsToMascotSnapshot(cartItems);
  const subtotal = Math.round(cartSnapshot.reduce((sum, i) => sum + i.totalPrice, 0) * 100) / 100;
  const effectiveDelivery = effectiveOrderType === "DELIVERY" ? deliveryFee : 0;
  const { tax, grandTotal } = cartBill(subtotal, effectiveDelivery);
  const itemCount = cartSnapshot.reduce((sum, i) => sum + i.quantity, 0);

  const phoneDigits = customerPhone.replace(/\D/g, "");
  const isPhoneRequired = effectiveOrderType !== "DINE_IN";
  const isPhoneValid = phoneDigits.length === 0 || INDIAN_MOBILE_REGEX.test(phoneDigits);
  const nameComplete = customerName.trim().length >= 2;
  const phoneComplete = INDIAN_MOBILE_REGEX.test(phoneDigits);
  const hasGps = Boolean(locationCoords);
  const isReadyToConfirm =
    Boolean(showSummaryCard || needsConfirmation) &&
    cartSnapshot.length > 0 &&
    (effectiveOrderType !== "DELIVERY" || isDeliverable);

  const flashClass = (key: string) =>
    flashFields.has(key) ? "ring-2 ring-emerald-400 border-emerald-400 bg-emerald-50/40" : "";

  const handleSelectOrderType = (nextType: MascotOrderType) => {
    setInlineError(null);
    setOrderType(nextType);
    const nextPay: MascotPaymentMethod =
      nextType === "DINE_IN"
        ? "COUNTER_CASH_OR_UPI"
        : nextType === "PICKUP"
          ? "PICKUP_PAY_AT_COUNTER"
          : "COD";
    setPaymentMethod(nextPay);
    setCheckoutFlow({
      inCheckout: true,
      orderTypeConfirmed: true,
      orderType: nextType,
      customerInfoCollected: false,
      paymentMethodConfirmed: true,
      paymentMethod: nextPay,
      hasSeenSummary: false,
    });
    if (nextType === "DELIVERY") {
      void refreshDeliveryFeeFromLocation("DELIVERY");
    }
    void runChatTurn(
      nextType === "DELIVERY"
        ? "Delivery"
        : nextType === "PICKUP"
          ? "Self Pickup"
          : "Dine-In",
      { orderType: nextType, inputSource: "chip" }
    );
  };

  const handleValidateAndContinue = () => {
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
    if (effectiveOrderType === "DELIVERY" && (!hasGps || !deliveryAddress.trim())) {
      setInlineError("Delivery के लिए GPS Detect करें और पूरा पता लिखें।");
      return;
    }
    setInlineError(null);
    focusedFieldRef.current = null;
    setTypingFieldActive(false);
    void handleSubmitCustomerDetails();
  };

  const sidePadClass =
    mascotSide === "left"
      ? "md:pl-[216px]"
      : mascotSide === "right"
        ? "md:pr-[216px]"
        : "";

  return (
    <div className={`w-full max-w-[1320px] mx-auto pt-2 pb-20 lg:pb-2 lg:h-full lg:flex lg:flex-col lg:min-h-0 transition-all duration-200 ${sidePadClass}`}>
      {/* Top Bar */}
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-3 mb-3.5">
        <div className="flex items-center gap-3">
          {!dryRunOrderNumber && (
            <button
              type="button"
              onClick={onBackToMenu}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-full bg-white border border-[#e6dccb] hover:border-warm-400 text-xs font-bold text-warm-800 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Menu
            </button>
          )}
          <div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-warm-900 leading-tight">
              {dryRunOrderNumber
                ? "Order Confirmed"
                : isReadyToConfirm
                  ? "Review & Confirm Order"
                  : "Checkout Details"}
            </h2>
            <p className="text-xs font-medium text-warm-500">
              {dryRunOrderNumber
                ? "Thank you for ordering with Hello Pizza Cafe!"
                : "Speak or type your details — your full order updates live"}
            </p>
          </div>
        </div>

        {/* Clean Step Indicator */}
        <div className="flex items-center gap-1.5 text-[11px] font-bold">
          {[
            { label: "Details", active: !isReadyToConfirm && !dryRunOrderNumber, done: isReadyToConfirm || Boolean(dryRunOrderNumber) },
            { label: "Review", active: isReadyToConfirm && !dryRunOrderNumber, done: Boolean(dryRunOrderNumber) },
            { label: "Confirmed", active: Boolean(dryRunOrderNumber), done: false },
          ].map((s, idx) => (
            <div key={s.label} className="flex items-center gap-1.5">
              <span
                className={`px-3 py-1 rounded-full ${
                  s.active
                    ? "bg-warm-900 text-white"
                    : s.done
                      ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                      : "bg-white text-warm-400 border border-[#e9e0d2]"
                }`}
              >
                {s.done ? "✓ " : `${idx + 1}. `}
                {s.label}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* Main Split Layout */}
      {dryRunOrderNumber ? (
        <div className="max-w-2xl bg-white rounded-3xl border border-[#e9e0d2] shadow-[0_14px_40px_-16px_rgba(28,25,23,0.16)] p-6 sm:p-8 space-y-6">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-6 h-6 text-emerald-600" />
            </div>
            <div className="space-y-1">
              <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                Test Order Received
              </p>
              <h3 className="text-2xl font-black text-warm-900 tabular-nums">
                {dryRunOrderNumber}
              </h3>
              <p className="text-xs text-warm-500">
                Preview mode — live POS was not called (<code>MASCOT_DRY_RUN</code>).
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#faf6ef] rounded-2xl p-4 border border-[#efe6d8] text-xs">
            <div>
              <p className="text-warm-500 font-semibold">Order Type</p>
              <p className="text-warm-900 font-bold mt-0.5">{effectiveOrderType.replace("_", " ")}</p>
            </div>
            <div>
              <p className="text-warm-500 font-semibold">Payment</p>
              <p className="text-warm-900 font-bold mt-0.5">
                {effectivePaymentMethod ? PAYMENT_LABELS[effectivePaymentMethod] : "Pay at Counter"}
              </p>
            </div>
            {customerName && (
              <div>
                <p className="text-warm-500 font-semibold">Name</p>
                <p className="text-warm-900 font-bold mt-0.5">{customerName}</p>
              </div>
            )}
            {phoneDigits && (
              <div>
                <p className="text-warm-500 font-semibold">Phone</p>
                <p className="text-warm-900 font-bold mt-0.5 font-mono">+91 {phoneDigits}</p>
              </div>
            )}
            {effectiveOrderType === "DELIVERY" && deliveryAddress && (
              <div className="sm:col-span-2">
                <p className="text-warm-500 font-semibold">Delivery Address</p>
                <p className="text-warm-900 font-bold mt-0.5">{deliveryAddress}</p>
              </div>
            )}
          </div>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={onStartFreshOrder}
              className="inline-flex items-center gap-2 h-11 px-5 rounded-2xl bg-primary hover:bg-[#c8142f] text-white text-sm font-bold cursor-pointer transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Start Fresh Order
            </button>
            <button
              type="button"
              onClick={onBackToMenu}
              className="inline-flex items-center gap-2 h-11 px-5 rounded-2xl bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-800 text-sm font-bold cursor-pointer transition-colors"
            >
              Browse Menu
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start lg:items-stretch lg:flex-1 lg:min-h-0">
          {/* LEFT: Customer Info & Order Type */}
          <div className="lg:col-span-7 bg-white rounded-3xl border border-[#e9e0d2] shadow-[0_12px_36px_-18px_rgba(28,25,23,0.16)] p-5 sm:p-6 space-y-5 lg:max-h-full lg:overflow-y-auto">
            {/* Order Type */}
            <div className="space-y-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-warm-500">
                1. Choose Order Type
              </p>
              <div className="grid grid-cols-3 gap-2.5">
                {ORDER_TYPE_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = orderTypeConfirmed && effectiveOrderType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isBusy}
                      onClick={() => handleSelectOrderType(opt.value)}
                      className={`rounded-2xl p-3.5 text-left border transition-all cursor-pointer disabled:opacity-50 ${
                        selected
                          ? `bg-warm-900 text-white border-warm-900 shadow-sm ${flashClass("orderType")}`
                          : "bg-[#faf6ef] text-warm-900 border-[#ece3d5] hover:border-warm-400"
                      }`}
                    >
                      <Icon className={`w-4 h-4 mb-2 ${selected ? "text-primary" : "text-warm-600"}`} />
                      <p className="text-xs sm:text-sm font-bold leading-tight">{opt.label}</p>
                      <p className={`text-[10.5px] mt-0.5 ${selected ? "text-warm-300" : "text-warm-500"}`}>
                        {opt.sub}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Customer Info */}
            <div className="space-y-4 pt-5 border-t border-[#f1ebe0]">
              <p className="text-[11px] font-bold uppercase tracking-wider text-warm-500">
                2. Your Information
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="full-checkout-name" className="text-xs font-bold text-warm-800">
                      Full Name *
                    </label>
                    {nameComplete && (
                      <span className="inline-flex items-center gap-0.5 text-[10.5px] font-bold text-emerald-700">
                        <Check className="w-3 h-3" /> Saved
                      </span>
                    )}
                  </div>
                  <input
                    id="full-checkout-name"
                    type="text"
                    value={customerName}
                    onFocus={() => {
                      focusedFieldRef.current = "name";
                      setTypingFieldActive(true);
                    }}
                    onBlur={() => {
                      focusedFieldRef.current = null;
                      setTypingFieldActive(false);
                    }}
                    onChange={(e) => {
                      setInlineError(null);
                      setCustomerName(e.target.value, false);
                    }}
                    placeholder="e.g. Rahul"
                    className={`w-full px-3.5 py-2.5 rounded-xl bg-[#faf6ef] border border-[#e7decf] text-sm font-semibold text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:ring-warm-900/15 focus:bg-white transition-all ${flashClass("name")}`}
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="full-checkout-phone" className="text-xs font-bold text-warm-800">
                      Mobile Number{" "}
                      <span className="text-warm-500 font-medium">
                        {isPhoneRequired ? "*" : "(Optional)"}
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
                      id="full-checkout-phone"
                      type="tel"
                      inputMode="numeric"
                      maxLength={10}
                      value={phoneDigits}
                      onFocus={() => {
                        focusedFieldRef.current = "phone";
                        setTypingFieldActive(true);
                      }}
                      onBlur={() => {
                        focusedFieldRef.current = null;
                        setTypingFieldActive(false);
                      }}
                      onChange={(e) => {
                        setInlineError(null);
                        let cleaned = e.target.value.replace(/\D/g, "");
                        if (cleaned.startsWith("91") && cleaned.length === 12) cleaned = cleaned.slice(2);
                        if (cleaned.startsWith("0") && cleaned.length === 11) cleaned = cleaned.slice(1);
                        setCustomerPhone(cleaned.slice(0, 10));
                      }}
                      placeholder="9876543210"
                      className={`flex-1 px-3.5 py-2.5 rounded-r-xl bg-[#faf6ef] border text-sm font-mono font-bold tracking-wider text-warm-900 placeholder:text-warm-400 focus:outline-none focus:ring-2 focus:bg-white transition-all ${
                        !isPhoneValid
                          ? "border-primary ring-1 ring-primary/25"
                          : "border-[#e7decf] focus:ring-warm-900/15"
                      } ${flashClass("phone")}`}
                    />
                  </div>
                  {!isPhoneValid && (
                    <p className="text-[11px] font-bold text-primary">
                      Enter a valid 10-digit Indian mobile number (starts with 6–9).
                    </p>
                  )}
                </div>
              </div>

              {effectiveOrderType === "DELIVERY" && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label htmlFor="full-checkout-address" className="text-xs font-bold text-warm-800">
                      Delivery Address *
                    </label>
                    {hasGps ? (
                      <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[11px] font-bold ${flashClass("gps")}`}>
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        GPS Location Captured
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={isDetectingLocation || isBusy}
                        onClick={() => {
                          void handleDetectLocation();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#f6f1e8] hover:bg-[#ebe3d5] text-warm-800 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        <MapPin className="w-3.5 h-3.5 text-primary" />
                        {isDetectingLocation ? "Detecting..." : "Detect My Location"}
                      </button>
                    )}
                  </div>
                  <textarea
                    id="full-checkout-address"
                    rows={2}
                    value={deliveryAddress}
                    onFocus={() => {
                      focusedFieldRef.current = "address";
                      setTypingFieldActive(true);
                    }}
                    onBlur={() => {
                      focusedFieldRef.current = null;
                      setTypingFieldActive(false);
                    }}
                    onChange={(e) => {
                      setInlineError(null);
                      setDeliveryAddress(e.target.value);
                    }}
                    placeholder="House no., street, landmark..."
                    className={`w-full px-3.5 py-2.5 rounded-xl bg-[#faf6ef] border border-[#e7decf] text-sm font-medium text-warm-900 placeholder:text-warm-400 resize-none focus:outline-none focus:ring-2 focus:ring-warm-900/15 focus:bg-white transition-all ${flashClass("address")}`}
                  />
                  {deliveryFeeMessage && (
                    <p className={`text-xs font-semibold ${isDeliverable ? "text-emerald-700" : "text-primary"}`}>
                      {deliveryFeeMessage}
                    </p>
                  )}
                </div>
              )}

              {/* Payment Info */}
              <div className="pt-2">
                {effectiveOrderType === "DINE_IN" ? (
                  <div className="flex items-center gap-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/70 rounded-2xl px-4 py-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Pay at counter after dining (Cash / UPI accepted).</span>
                  </div>
                ) : effectiveOrderType === "PICKUP" ? (
                  <div className="flex items-center gap-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/70 rounded-2xl px-4 py-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Pay at the counter when picking up your order.</span>
                  </div>
                ) : (
                  <div className="flex items-start gap-2.5 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200/80 rounded-2xl px-4 py-3">
                    <Banknote className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <span>Online payment is currently unavailable — pay by Cash or UPI on Delivery.</span>
                  </div>
                )}
              </div>

              {inlineError && (
                <div className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs font-bold text-primary">
                  {inlineError}
                </div>
              )}

              {!isReadyToConfirm && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={handleValidateAndContinue}
                  className="w-full h-12 rounded-2xl bg-warm-900 hover:bg-black text-white text-sm font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-50"
                >
                  <span>Continue to Order Review</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* RIGHT: Full Live Cart & Bill Summary (header + bill + Confirm button ALWAYS visible!) */}
          <div className="lg:col-span-5 bg-white rounded-3xl border border-[#e9e0d2] shadow-[0_12px_36px_-18px_rgba(28,25,23,0.16)] overflow-hidden flex flex-col lg:h-full lg:min-h-0">
            <div className="shrink-0 px-5 py-3.5 border-b border-[#f1ebe0] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <ShoppingBag className="w-4 h-4 text-primary" />
                <h3 className="text-base font-extrabold text-warm-900">Your Order</h3>
              </div>
              <span className="px-2.5 py-0.5 rounded-full bg-[#f6f1e8] text-warm-700 text-xs font-bold tabular-nums">
                {itemCount} {itemCount === 1 ? "item" : "items"}
              </span>
            </div>

            {isDryRun && (
              <div className="shrink-0 mx-5 mt-3 rounded-xl bg-amber-50 border border-amber-200 px-3 py-1.5 text-[11px] font-bold text-amber-800">
                DRY RUN — Preview only, not sent to live POS
              </div>
            )}

            {cartSnapshot.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <p className="text-sm font-bold text-warm-800">Your cart is empty</p>
                <button
                  type="button"
                  onClick={onBackToMenu}
                  className="text-xs font-bold text-primary hover:underline cursor-pointer"
                >
                  Go back to add items
                </button>
              </div>
            ) : (
              <>
                <div className="flex-1 min-h-0 px-5 divide-y divide-[#f1ebe0] max-h-[38vh] lg:max-h-none overflow-y-auto">
                  {cartSnapshot.map((item) => {
                    const addOnsUnitSum =
                      Math.round(
                        item.addOns.reduce(
                          (s, a) => s + a.price * Math.max(1, a.quantity || 1),
                          0
                        ) * 100
                      ) / 100;
                    return (
                      <div key={item.cartItemId} className="py-3.5 space-y-2">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-[13.5px] font-bold text-warm-900">{item.name}</p>
                              {item.variantName && (
                                <span className="px-2 py-0.5 rounded-md bg-[#f6f1e8] text-[10.5px] font-semibold text-warm-700">
                                  {item.variantName}
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] font-medium text-warm-500 tabular-nums mt-0.5">
                              {item.addOns.length > 0
                                ? `Base ₹${item.unitPrice} + Add-ons ₹${addOnsUnitSum}${item.quantity > 1 ? ` × ${item.quantity}` : ""}`
                                : `₹${item.unitPrice} each · No add-ons`}
                            </p>
                          </div>
                          <span className="text-sm font-extrabold text-warm-900 tabular-nums shrink-0">
                            ₹{item.totalPrice}
                          </span>
                        </div>

                        {item.addOns.length > 0 && (
                          <div className="flex flex-wrap gap-1.5">
                            {item.addOns.map((a) => {
                              const q = Math.max(1, a.quantity || 1);
                              const lt = Math.round(a.price * q * 100) / 100;
                              return (
                                <span
                                  key={`${item.cartItemId}-${a.id}`}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10.5px] font-bold text-emerald-800"
                                >
                                  + {q === 2 ? `Double ${a.name} ×2` : q > 2 ? `${a.name} ×${q}` : a.name}{" "}
                                  <span className="text-emerald-600 tabular-nums">₹{lt}</span>
                                </span>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex items-center justify-end gap-1.5">
                          <div className="inline-flex items-center gap-1 bg-[#f6f1e8] rounded-full p-0.5">
                            <button
                              type="button"
                              disabled={isSubmittingOrder}
                              aria-label={`Decrease ${item.name}`}
                              onClick={() => {
                                if (item.quantity <= 1) removeCartItem(item.cartItemId);
                                else updateCartQuantity(item.cartItemId, item.quantity - 1);
                                if (effectiveOrderType === "DELIVERY") {
                                  void refreshDeliveryFeeFromLocation("DELIVERY");
                                }
                              }}
                              className="w-6 h-6 rounded-full hover:bg-white text-warm-800 flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-5 text-center text-xs font-extrabold tabular-nums">
                              {item.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={isSubmittingOrder}
                              aria-label={`Increase ${item.name}`}
                              onClick={() => {
                                updateCartQuantity(item.cartItemId, item.quantity + 1);
                                if (effectiveOrderType === "DELIVERY") {
                                  void refreshDeliveryFeeFromLocation("DELIVERY");
                                }
                              }}
                              className="w-6 h-6 rounded-full bg-warm-900 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={isSubmittingOrder}
                            aria-label={`Remove ${item.name}`}
                            onClick={() => {
                              removeCartItem(item.cartItemId);
                              if (effectiveOrderType === "DELIVERY") {
                                void refreshDeliveryFeeFromLocation("DELIVERY");
                              }
                            }}
                            className="w-7 h-7 rounded-full hover:bg-red-50 text-warm-400 hover:text-primary flex items-center justify-center cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Bill Breakdown (pinned at bottom of card — always visible!) */}
                <div className="shrink-0 px-5 py-3.5 bg-[#fcfaf7] border-t border-[#f1ebe0] space-y-2.5">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between text-warm-600">
                      <span>Subtotal</span>
                      <span className="font-mono">₹{subtotal}</span>
                    </div>
                    <div className="flex justify-between text-warm-600">
                      <span>GST (5%)</span>
                      <span className="font-mono">₹{tax}</span>
                    </div>
                    {effectiveOrderType === "DELIVERY" && (
                      <div className="flex justify-between text-warm-600">
                        <span>Delivery Fee</span>
                        <span className="font-mono">
                          {effectiveDelivery === 0 ? "FREE" : `₹${effectiveDelivery}`}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between items-baseline pt-2.5 border-t border-[#e9e0d2]">
                      <span className="text-sm font-extrabold text-warm-900">Grand Total</span>
                      <span className="text-2xl font-black text-warm-900 tabular-nums">
                        ₹{grandTotal}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={
                      isBusy ||
                      isSubmittingOrder ||
                      (effectiveOrderType === "DELIVERY" && !isDeliverable)
                    }
                    onClick={() => {
                      if (isReadyToConfirm) void handleConfirmOrder();
                      else handleValidateAndContinue();
                    }}
                    className="w-full h-12 rounded-2xl bg-primary hover:bg-[#c8142f] text-white text-sm font-bold flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-colors disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>
                      {isSubmittingOrder
                        ? "Placing Order..."
                        : isReadyToConfirm
                          ? "Confirm & Place Order"
                          : "Confirm Details & Review"}
                    </span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function customerAddressKey(addr: string): string {
  return addr.trim();
}
