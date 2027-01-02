"use client";

import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import { usePathname } from "next/navigation";
import { CheckCircle2, PencilLine, RefreshCw } from "lucide-react";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import {
  cartItemsToMascotSnapshot,
  executeMascotToolCalls,
  refreshDeliveryFeeFromLocation,
} from "@/lib/mascot-bridge/MascotActionBridge";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import {
  resolveNextActiveStage,
  type MascotActiveStage,
} from "@/lib/mascot/stageManager";
import { buildPostAddSuggestionHindi } from "@/lib/mascot/postAddSuggestion";
import type { MascotPaymentMethod } from "@/types/mascot";
import MascotSummaryCard from "./MascotSummaryCard";
import VoiceCartOverlay from "./VoiceCartOverlay";
import VoiceCategoryPickerOverlay from "./VoiceCategoryPickerOverlay";
import VoiceCheckoutDetailsOverlay from "./VoiceCheckoutDetailsOverlay";
import VoiceCustomizationOverlay from "./VoiceCustomizationOverlay";

class StageErrorBoundary extends Component<
  { resetKey: string; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false });
    }
  }

  render() {
    if (this.state.hasError) return null;
    return this.props.children;
  }
}

export interface MascotVoiceModalsProps {
  /**
   * "drawer": Positioned beside the 380px right-side Bunny MascotOverlay (z-[90]).
   * "voice-order": Positioned cleanly above the /voice-order bottom mic footer.
   */
  variant: "drawer" | "voice-order";
  isActive: boolean;
  /** On /voice-order, which horizontal side the draggable Bunny currently occupies so modals appear on the opposite side. */
  mascotSide?: "left" | "right" | "hidden";
  /** When true (e.g., /voice-order full-screen checkout view), omit floating checkout/summary modals. */
  suppressInlineCheckout?: boolean;
  setExpectedInputMode: (mode: "short" | "normal") => void;
  setTypingFieldActive: (active: boolean) => void;
  handleDetectLocation: () => Promise<void>;
  handleSubmitCustomerDetails: () => Promise<void>;
  handleConfirmOrder: () => Promise<void>;
  runChatTurn: (
    text: string,
    opts?: {
      orderType?: "DINE_IN" | "PICKUP" | "DELIVERY";
      inputSource?: "voice" | "text" | "chip";
    }
  ) => Promise<void>;
  speakHindi?: (text: string) => Promise<void>;
  onActiveStageChange?: (stage: MascotActiveStage) => void;
  onStartFreshOrder?: () => void;
}

export default function MascotVoiceModals({
  variant,
  isActive,
  mascotSide = "left",
  suppressInlineCheckout = false,
  setExpectedInputMode,
  setTypingFieldActive,
  handleDetectLocation,
  handleSubmitCustomerDetails,
  handleConfirmOrder,
  runChatTurn,
  speakHindi,
  onActiveStageChange,
  onStartFreshOrder,
}: MascotVoiceModalsProps) {
  const pathname = usePathname();
  const prevResolvedStageRef = useRef<MascotActiveStage>({ type: "none" });
  const lastConfirmedNameRef = useRef<string>("");

  const cartItems = useCartStore((s) => s.items);
  const updateCartQuantity = useCartStore((s) => s.updateQuantity);
  const removeCartItem = useCartStore((s) => s.removeItem);
  const clearCart = useCartStore((s) => s.clearCart);
  const locationCoords = useLocationStore((s) => s.coordinates);
  const isDetectingLocation = useLocationStore((s) => s.isDetecting);

  const machineState = useMascotStore((s) => s.machineState);
  const isRecording = useMascotStore((s) => s.isRecording);
  const isUserSpeaking = useMascotStore((s) => s.isUserSpeaking);
  const isSpeaking = useMascotStore((s) => s.isSpeaking);
  const isBusy = useMascotStore((s) => s.isBusy);
  const orderType = useMascotStore((s) => s.orderType);
  const paymentMethod = useMascotStore((s) => s.paymentMethod);
  const customerName = useMascotStore((s) => s.customerName);
  const customerPhone = useMascotStore((s) => s.customerPhone);
  const deliveryAddress = useMascotStore((s) => s.deliveryAddress);
  const checkoutFlow = useMascotStore((s) => s.checkoutFlow);
  const showCustomerForm = useMascotStore((s) => s.showCustomerForm);
  const showSummaryCard = useMascotStore((s) => s.showSummaryCard);
  const cartViewOpen = useMascotStore((s) => s.cartViewOpen);
  const cartViewRevision = useMascotStore((s) => s.cartViewRevision);
  const hasSeenSummary = useMascotStore((s) => s.hasSeenSummary);
  const needsConfirmation = useMascotStore((s) => s.needsConfirmation);
  const customizationQueue = useMascotStore((s) => s.customizationQueue);
  const categoryPickers = useMascotStore((s) => s.categoryPickers);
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
  const setShowCustomerForm = useMascotStore((s) => s.setShowCustomerForm);
  const setShowSummaryCard = useMascotStore((s) => s.setShowSummaryCard);
  const closeCartView = useMascotStore((s) => s.closeCartView);
  const setCustomizationQueue = useMascotStore((s) => s.setCustomizationQueue);
  const setCategoryPickers = useMascotStore((s) => s.setCategoryPickers);
  const removeCategoryPicker = useMascotStore((s) => s.removeCategoryPicker);
  const setMood = useMascotStore((s) => s.setMood);
  const setMascotReply = useMascotStore((s) => s.setMascotReply);
  const setQuickChips = useMascotStore((s) => s.setQuickChips);
  const resetSession = useMascotStore((s) => s.resetSession);

  const activeStage: MascotActiveStage = useMemo(() => {
    if (!isActive) return { type: "none" };
    const resolved = resolveNextActiveStage(
      {
        state: cartViewOpen
          ? "VIEWING_CART"
          : showSummaryCard
            ? "FINAL_SUMMARY"
            : machineState,
        toolCalls: cartViewOpen
          ? [{ name: "openCart", args: { highlightLatest: true } }]
          : showSummaryCard
            ? [{ name: "showOrderSummary", args: {} }]
            : [],
        customizationQueue,
        categoryPickers,
        checkoutFlow,
        hasSeenSummary,
        needsConfirmation,
        requestCustomerModal: showCustomerForm,
        dryRunOrderNumber,
      },
      prevResolvedStageRef.current
    );
    if (resolved.type === "cart_view") {
      return { ...resolved, revision: cartViewRevision };
    }
    return resolved;
  }, [
    isActive,
    cartViewOpen,
    cartViewRevision,
    categoryPickers,
    checkoutFlow,
    customizationQueue,
    dryRunOrderNumber,
    hasSeenSummary,
    machineState,
    needsConfirmation,
    showCustomerForm,
    showSummaryCard,
  ]);

  useEffect(() => {
    prevResolvedStageRef.current = activeStage;
    onActiveStageChange?.(activeStage);
  }, [activeStage, onActiveStageChange]);

  useEffect(() => {
    const expectsShortAnswer =
      activeStage.type === "voice_cards" ||
      activeStage.type === "order_summary" ||
      (activeStage.type === "checkout_details" && activeStage.step !== "customer_info") ||
      needsConfirmation;
    setExpectedInputMode(expectsShortAnswer ? "short" : "normal");
  }, [activeStage, needsConfirmation, setExpectedInputMode]);

  const handleCloseCheckoutModal = useCallback(() => {
    setTypingFieldActive(false);
    setShowCustomerForm(false);
    setShowSummaryCard(false);
    if (checkoutFlow) {
      setCheckoutFlow({ ...checkoutFlow, inCheckout: false, hasSeenSummary: false });
    }
  }, [checkoutFlow, setCheckoutFlow, setShowCustomerForm, setShowSummaryCard, setTypingFieldActive]);

  const handleSelectOrderType = useCallback(
    (nextType: "DINE_IN" | "PICKUP" | "DELIVERY") => {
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
    },
    [runChatTurn, setCheckoutFlow, setOrderType, setPaymentMethod]
  );

  const handleSelectPaymentMethod = useCallback(
    (method: MascotPaymentMethod) => {
      setPaymentMethod(method);
      if (checkoutFlow) {
        setCheckoutFlow({
          ...checkoutFlow,
          inCheckout: true,
          paymentMethod: method,
          paymentMethodConfirmed: true,
        });
      }
    },
    [checkoutFlow, setCheckoutFlow, setPaymentMethod]
  );

  const handleAllDoneDismiss = useCallback(() => {
    setCustomizationQueue([]);
    setMood("happy_cart");
    const liveCart = useCartStore.getState().items.map((i) => i.name);
    const lastAdded =
      lastConfirmedNameRef.current || liveCart[liveCart.length - 1] || "आइटम";
    lastConfirmedNameRef.current = "";
    const sug = buildPostAddSuggestionHindi(lastAdded, liveCart);
    setMascotReply(sug.replyHindi);
    setQuickChips(sug.quickChips);
    const st = useMascotStore.getState();
    if (speakHindi && !st.isSpeaking && !st.isBusy && !st.isMuted) {
      void speakHindi(sug.replyHindi);
    }
  }, [setCustomizationQueue, setMascotReply, setMood, setQuickChips, speakHindi]);

  if (!isActive || activeStage.type === "none") return null;

  // On /voice-order, checkout_details and order_summary render full-screen inline inside <main>!
  if (
    suppressInlineCheckout &&
    (activeStage.type === "checkout_details" || activeStage.type === "order_summary")
  ) {
    return null;
  }

  const cartSnapshot = cartItemsToMascotSnapshot(cartItems);
  const effectiveOrderType = checkoutFlow?.orderType ?? orderType;
  const effectivePaymentMethod = (checkoutFlow?.paymentMethod ??
    paymentMethod) as MascotPaymentMethod | null;

  const isDrawer = variant === "drawer";
  const backdropZ = isDrawer ? "z-[80]" : "z-[70]";
  const voiceOrderJustify =
    mascotSide === "left"
      ? "md:left-[236px] md:right-6 md:justify-end"
      : mascotSide === "right"
        ? "md:left-6 md:right-[236px] md:justify-start"
        : "md:left-6 md:right-6 md:justify-center";
  const voiceOrderCardAlign =
    mascotSide === "left"
      ? "md:ml-auto"
      : mascotSide === "right"
        ? "md:mr-auto"
        : "md:mx-auto";
  const stagePosition = isDrawer
    ? "fixed inset-x-0 top-0 bottom-0 md:right-[420px] z-[85] flex items-end justify-center md:justify-end p-3 pb-[calc(46vh+0.75rem)] md:p-4 md:pb-6"
    : `fixed inset-x-0 top-0 bottom-0 left-3 right-3 ${voiceOrderJustify} z-[75] flex items-end justify-center pb-[96px] md:pb-[98px]`;
  const voiceCardsPosition = isDrawer
    ? "fixed z-[85] left-3 right-3 bottom-[calc(46vh+0.75rem)] md:bottom-6 md:left-6 md:right-[420px]"
    : `fixed z-[75] left-3 right-3 bottom-[96px] md:bottom-[98px] ${
        mascotSide === "left"
          ? "md:left-[236px] md:right-6"
          : mascotSide === "right"
            ? "md:left-6 md:right-[236px]"
            : "md:left-6 md:right-6"
      }`;

  const stageResetKey =
    activeStage.type === "cart_view"
      ? `cart_view:${activeStage.revision}`
      : activeStage.type === "checkout_details"
        ? `checkout_details:${activeStage.step}`
        : activeStage.type;

  return (
    <StageErrorBoundary resetKey={stageResetKey}>
      {/* Lightweight non-blocking layer marker — NO full-screen blur wall covering the food! */}
      <div aria-hidden="true" className={`fixed inset-0 ${backdropZ} pointer-events-none`} />

      {activeStage.type === "voice_cards" && (
        <VoiceCustomizationOverlay
          hideBackdrop
          positionClassName={voiceCardsPosition}
          dockAlignClassName={isDrawer ? "md:ml-auto" : voiceOrderCardAlign}
          queue={customizationQueue}
          isVoiceActive={isUserSpeaking || isRecording}
          isSpeaking={isSpeaking}
          disabled={isBusy}
          onDismiss={() => setCustomizationQueue([])}
          onAllDoneDismiss={handleAllDoneDismiss}
          onFocusCard={(queueItemId) => {
            setCustomizationQueue(
              customizationQueue.map((c) =>
                c.status === "completed"
                  ? c
                  : {
                      ...c,
                      status:
                        c.queueItemId === queueItemId
                          ? ("active" as const)
                          : ("pending" as const),
                    }
              )
            );
          }}
          onSelectVariant={(queueItemId, variantId) => {
            const next = customizationQueue.map((card) => {
              if (card.queueItemId !== queueItemId) return card;
              const v = card.availableVariants.find((x) => x.id === variantId);
              if (!v) return card;
              const addOnSum = card.selectedAddOns.reduce((s, a) => s + a.lineTotal, 0);
              const unitPrice = v.fullPrice + addOnSum;
              return {
                ...card,
                selectedVariantId: v.id,
                selectedVariantName: v.name,
                needsVariant: false,
                authoritativeUnitPrice: unitPrice,
                authoritativeLineTotal: unitPrice * card.itemQuantity,
              };
            });
            setCustomizationQueue(next);
          }}
          onChangeAddOnQty={(queueItemId, addOnId, nextQty) => {
            const next = customizationQueue.map((card) => {
              if (card.queueItemId !== queueItemId) return card;
              const meta = card.availableAddOnsForCurrentVariant.find(
                (a) => a.addOnId === addOnId
              );
              const others = card.selectedAddOns.filter((a) => a.addOnId !== addOnId);
              const nextAddOns =
                nextQty > 0 && meta
                  ? [
                      ...others,
                      {
                        addOnId,
                        name: meta.name,
                        quantity: nextQty,
                        unitPrice: meta.unitPrice,
                        lineTotal: meta.unitPrice * nextQty,
                      },
                    ]
                  : others;
              const varPrice =
                card.availableVariants.find((v) => v.id === card.selectedVariantId)?.fullPrice ??
                card.authoritativeUnitPrice;
              const addOnSum = nextAddOns.reduce((s, a) => s + a.lineTotal, 0);
              const unitPrice = varPrice + addOnSum;
              return {
                ...card,
                selectedAddOns: nextAddOns,
                needsAddOnCheck: false,
                authoritativeUnitPrice: unitPrice,
                authoritativeLineTotal: unitPrice * card.itemQuantity,
              };
            });
            setCustomizationQueue(next);
          }}
          onConfirmCard={(queueItemId) => {
            const card = customizationQueue.find((c) => c.queueItemId === queueItemId);
            if (!card || card.needsVariant) return;
            lastConfirmedNameRef.current = card.itemName;
            const varPrice =
              card.availableVariants.find((v) => v.id === card.selectedVariantId)?.fullPrice ??
              card.authoritativeUnitPrice;
            void executeMascotToolCalls(
              [
                {
                  name: "addToCart",
                  args: {
                    menuItemId: card.menuItemId,
                    itemName: card.itemName,
                    ...(card.selectedVariantId ? { variantId: card.selectedVariantId } : {}),
                    ...(card.selectedVariantName
                      ? { variantName: card.selectedVariantName }
                      : {}),
                    ...(card.selectedAddOns.length > 0
                      ? {
                          addOns: card.selectedAddOns.map((a) => ({
                            id: a.addOnId,
                            name: a.name,
                            price: a.unitPrice,
                            quantity: a.quantity,
                          })),
                        }
                      : {}),
                    quantity: card.itemQuantity,
                    authoritativeUnitPrice: varPrice,
                  },
                },
              ],
              { pathname: pathname || "/", navigate: () => {} }
            );
            const completed = customizationQueue.map((c) =>
              c.queueItemId === queueItemId ? { ...c, status: "completed" as const } : c
            );
            const nextPendingIdx = completed.findIndex((c) => c.status === "pending");
            const advanced =
              nextPendingIdx >= 0
                ? completed.map((c, idx) =>
                    idx === nextPendingIdx ? { ...c, status: "active" as const } : c
                  )
                : completed;
            setCustomizationQueue(advanced);
          }}
        />
      )}

      {(activeStage.type === "category_pickers" ||
        activeStage.type === "cart_view" ||
        activeStage.type === "checkout_details" ||
        activeStage.type === "order_summary") && (
        <section
          aria-label="Interactive mascot modal stage"
          className={`${stagePosition} pointer-events-none`}
        >
          <div className="relative pointer-events-auto w-full max-w-[420px] max-h-[calc(100dvh-6rem)] overflow-y-auto origin-bottom-right transition-all duration-200 ease-out">
            {activeStage.type === "category_pickers" && (
              <VoiceCategoryPickerOverlay
                pickers={categoryPickers}
                disabled={isBusy}
                onSelectOption={(picker, option) => {
                  void runChatTurn(`1 ${option.name} add kar do`, {
                    inputSource: "voice",
                  });
                  removeCategoryPicker(picker.pickerId);
                }}
                onDismissPicker={(pickerId) => removeCategoryPicker(pickerId)}
                onDismissAll={() => setCategoryPickers([])}
              />
            )}

            {activeStage.type === "cart_view" && (
              <VoiceCartOverlay
                items={cartSnapshot}
                revision={activeStage.revision}
                highlightLatest
                disabled={isBusy}
                onUpdateQty={(cartItemId, nextQty) => {
                  if (nextQty <= 0) removeCartItem(cartItemId);
                  else updateCartQuantity(cartItemId, nextQty);
                  if (effectiveOrderType === "DELIVERY") {
                    void refreshDeliveryFeeFromLocation("DELIVERY");
                  }
                }}
                onRemoveItem={(cartItemId) => {
                  removeCartItem(cartItemId);
                  if (effectiveOrderType === "DELIVERY") {
                    void refreshDeliveryFeeFromLocation("DELIVERY");
                  }
                }}
                onClearCart={() => {
                  clearCart();
                  closeCartView();
                  void runChatTurn("Cart empty kar do", { inputSource: "chip" });
                }}
                onProceedToCheckout={() => {
                  closeCartView();
                  void runChatTurn("Checkout kar do", { inputSource: "chip" });
                }}
                onClose={closeCartView}
              />
            )}

            {activeStage.type === "checkout_details" && (
              <VoiceCheckoutDetailsOverlay
                step={activeStage.step}
                revision={activeStage.revision}
                orderType={effectiveOrderType}
                orderTypeConfirmed={Boolean(checkoutFlow?.orderTypeConfirmed)}
                paymentMethod={effectivePaymentMethod}
                name={customerName}
                phone={customerPhone}
                deliveryAddress={deliveryAddress}
                hasGpsCoordinates={Boolean(locationCoords)}
                isDetectingGps={isDetectingLocation}
                disabled={isBusy}
                onSelectOrderType={handleSelectOrderType}
                onNameChange={(val) => setCustomerName(val, false)}
                onPhoneChange={setCustomerPhone}
                onAddressChange={setDeliveryAddress}
                onDetectLocation={() => {
                  void handleDetectLocation();
                }}
                onSelectPaymentMethod={handleSelectPaymentMethod}
                onFieldFocusChange={(field) => setTypingFieldActive(field !== null)}
                onContinue={() => {
                  void handleSubmitCustomerDetails();
                }}
                onClose={handleCloseCheckoutModal}
              />
            )}

            {activeStage.type === "order_summary" && (
              <div className="w-full rounded-3xl bg-white border border-[#e9e0d2] shadow-[0_22px_56px_-14px_rgba(28,25,23,0.22)] overflow-hidden">
                <div className="px-5 py-4 border-b border-[#f1ebe0] flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-primary shrink-0" />
                  <h3 className="text-[17px] font-extrabold text-warm-900">
                    {dryRunOrderNumber ? "Order Confirmed" : "Review & Confirm"}
                  </h3>
                </div>
                <div className="p-4 space-y-3">
                  {dryRunOrderNumber ? (
                    <div className="rounded-2xl bg-amber-50 border border-amber-300/80 p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-sm font-extrabold text-warm-900">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>Dry-Run Order Confirmed: {dryRunOrderNumber}</span>
                      </div>
                      <p className="text-xs text-warm-600">
                        Preview only — live POS was not called (<code>MASCOT_DRY_RUN</code>).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (onStartFreshOrder) {
                            onStartFreshOrder();
                            return;
                          }
                          clearCart();
                          resetSession();
                          setShowSummaryCard(false);
                          setQuickChips([]);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-warm-900 hover:bg-black text-white text-xs font-bold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Start Fresh Order
                      </button>
                    </div>
                  ) : (
                    <>
                      {effectiveOrderType === "DELIVERY" &&
                        !isDeliverable &&
                        deliveryFeeMessage && (
                          <p className="text-[11px] font-semibold text-nonveg bg-nonveg/10 border border-nonveg/20 rounded-xl px-3 py-1.5">
                            {deliveryFeeMessage}
                          </p>
                        )}
                      <MascotSummaryCard
                        items={cartSnapshot}
                        orderType={effectiveOrderType}
                        paymentMethod={effectivePaymentMethod}
                        deliveryFee={deliveryFee}
                        isDryRun={isDryRun}
                        isSubmitting={isSubmittingOrder}
                        onRemoveItem={(cartItemId) => {
                          removeCartItem(cartItemId);
                          if (effectiveOrderType === "DELIVERY") {
                            void refreshDeliveryFeeFromLocation("DELIVERY");
                          }
                        }}
                        onConfirmOrder={
                          effectiveOrderType === "DELIVERY" && !isDeliverable
                            ? undefined
                            : () => {
                                void handleConfirmOrder();
                              }
                        }
                        confirmDisabled={isBusy || isSubmittingOrder}
                      />
                      <button
                        type="button"
                        disabled={isBusy || isSubmittingOrder}
                        onClick={() => {
                          setShowSummaryCard(false);
                          setShowCustomerForm(true);
                          if (checkoutFlow) {
                            setCheckoutFlow({
                              ...checkoutFlow,
                              inCheckout: true,
                              hasSeenSummary: false,
                            });
                          }
                        }}
                        className="w-full py-2.5 rounded-xl bg-white hover:bg-[#f2e9da] border border-[#e6dccb] text-warm-800 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <PencilLine className="w-3.5 h-3.5" />
                        Edit Details
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Subtle thought-bubble tail pointing right toward Bunny chat drawer */}
            {isDrawer && (
              <div
                aria-hidden="true"
                className="hidden md:flex flex-col items-end pointer-events-none absolute -right-7 bottom-6 gap-1.5"
              >
                <span className="w-4 h-4 rounded-full bg-white/90 backdrop-blur-md border border-white/80 shadow-[0_6px_16px_rgba(15,23,42,0.18)] -translate-x-2" />
                <span className="w-2.5 h-2.5 rounded-full bg-white/85 backdrop-blur-md border border-white/70 shadow-[0_4px_12px_rgba(15,23,42,0.16)] translate-x-0.5 translate-y-1" />
                <span className="w-1.5 h-1.5 rounded-full bg-white/80 border border-white/60 shadow-sm translate-x-3 translate-y-2" />
              </div>
            )}
          </div>
        </section>
      )}
    </StageErrorBoundary>
  );
}
