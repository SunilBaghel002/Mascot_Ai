"use client";

import dynamic from "next/dynamic";
import {
  Component,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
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
import { useMascotSession } from "@/lib/mascot-bridge/useMascotSession";
import {
  resolveNextActiveStage,
  type MascotActiveStage,
} from "@/lib/mascot/stageManager";
import type { MascotPaymentMethod } from "@/types/mascot";
import MascotSummaryCard from "./MascotSummaryCard";
import VoiceCartOverlay from "./VoiceCartOverlay";
import VoiceCategoryPickerOverlay from "./VoiceCategoryPickerOverlay";
import VoiceCheckoutDetailsOverlay from "./VoiceCheckoutDetailsOverlay";
import VoiceCustomizationOverlay from "./VoiceCustomizationOverlay";
import type { Mascot3DMood, VoicePhase } from "./three/types";

const Mascot3DCanvas = dynamic(() => import("./three/Mascot3DCanvas"), {
  ssr: false,
});

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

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

/**
 * Pure, Buttonless, Chatless Floating 3D Mascot + Unified 5-Mode Glassmorphism Stage Manager:
 * - Layer 1 (z-[60]): Single shared frosted blur backdrop (ZERO flicker across modal transitions!)
 * - Layer 2 (z-[65]): Centered glass modal cleared right of 3D mascot (md:right-[240px])
 *   • voice_cards      -> VoiceCustomizationOverlay
 *   • cart_view        -> VoiceCartOverlay
 *   • checkout_details -> VoiceCheckoutDetailsOverlay (order_type -> customer_info -> payment)
 *   • order_summary    -> MascotSummaryCard / Order Confirmed preview
 * - Layer 3 (z-[70]): Permanently mounted, 100% UNBLURRED floating 3D Mascot glancing left toward open modal!
 */
export default function Mascot3DWidget() {
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot
  );

  const cartItems = useCartStore((s) => s.items);
  const updateCartQuantity = useCartStore((s) => s.updateQuantity);
  const removeCartItem = useCartStore((s) => s.removeItem);
  const clearCart = useCartStore((s) => s.clearCart);
  const locationCoords = useLocationStore((s) => s.coordinates);
  const isDetectingLocation = useLocationStore((s) => s.isDetecting);

  const isOpen = useMascotStore((s) => s.isOpen);
  const mood = useMascotStore((s) => s.mood);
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

  const {
    audioRef,
    getTtsLevel,
    getTtsBands,
    getMicLevel,
    setExpectedInputMode,
    setTypingFieldActive,
    wakeAndListen,
    sleepMascot,
    interruptSpeaking,
    handleDetectLocation,
    handleSubmitCustomerDetails,
    handleConfirmOrder,
    runChatTurn,
  } = useMascotSession();

  const [presentingActive, setPresentingActive] = useState(false);
  const presentingTimerRef = useRef<number | null>(null);
  const prevStageKeyRef = useRef<string>("none");
  const prevResolvedStageRef = useRef<MascotActiveStage>({ type: "none" });

  // Recompute delivery fee live when cart total or GPS changes while DELIVERY is active
  useEffect(() => {
    if (!mounted || !isOpen || orderType !== "DELIVERY" || !locationCoords) return;
    void refreshDeliveryFeeFromLocation("DELIVERY");
  }, [mounted, isOpen, orderType, locationCoords, cartItems]);

  // Unified deterministic 5-mode Stage Manager (completed green cards NEVER shadow Cart or Checkout!)
  const activeStage: MascotActiveStage = useMemo(() => {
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
  }, [activeStage]);

  const stageKey =
    activeStage.type === "cart_view"
      ? `cart_view:${activeStage.revision}`
      : activeStage.type === "checkout_details"
        ? `checkout_details:${activeStage.step}`
        : activeStage.type;

  // Context-aware adaptive VAD endpoint hint (zero re-renders via ref)
  useEffect(() => {
    const expectsShortAnswer =
      activeStage.type === "voice_cards" ||
      activeStage.type === "order_summary" ||
      (activeStage.type === "checkout_details" && activeStage.step !== "customer_info") ||
      needsConfirmation;
    setExpectedInputMode(expectsShortAnswer ? "short" : "normal");
  }, [activeStage, needsConfirmation, setExpectedInputMode]);

  const prewarmMenuOnHoverRef = useRef(false);
  const handleMascotHoverPrewarm = useCallback(() => {
    if (prewarmMenuOnHoverRef.current) return;
    prewarmMenuOnHoverRef.current = true;
    void fetch("/api/mascot/menu-context", { priority: "low" as RequestPriority }).catch(
      () => {}
    );
  }, []);

  // Trigger a smooth 1.4s presenting gesture pointing left whenever a stage opens/switches
  useEffect(() => {
    if (presentingTimerRef.current !== null) {
      window.clearTimeout(presentingTimerRef.current);
      presentingTimerRef.current = null;
    }
    if (stageKey !== "none" && stageKey !== prevStageKeyRef.current) {
      setPresentingActive(true);
      presentingTimerRef.current = window.setTimeout(() => {
        setPresentingActive(false);
        presentingTimerRef.current = null;
      }, 1450);
    } else if (stageKey === "none") {
      setPresentingActive(false);
    }
    prevStageKeyRef.current = stageKey;
    return () => {
      if (presentingTimerRef.current !== null) {
        window.clearTimeout(presentingTimerRef.current);
        presentingTimerRef.current = null;
      }
    };
  }, [stageKey]);

  const audioLevels = useMemo(
    () => ({
      getTtsLevel,
      getTtsBands,
      getMicLevel,
    }),
    [getMicLevel, getTtsBands, getTtsLevel]
  );

  const handleMascotTap = useCallback(() => {
    if (isSpeaking) {
      interruptSpeaking();
      return;
    }
    if (!isRecording) {
      void wakeAndListen();
      return;
    }
    if (isBusy) {
      interruptSpeaking();
    }
  }, [interruptSpeaking, isBusy, isRecording, isSpeaking, wakeAndListen]);

  const handleMascotDoubleTap = useCallback(() => {
    if (!isOpen && !isRecording) return;
    void sleepMascot(true);
  }, [isOpen, isRecording, sleepMascot]);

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
      // Keep voice & backend synced immediately on tap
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

  if (!mounted) return null;

  const hideMascot =
    pathname === "/checkout" || pathname?.startsWith("/order-confirmed");
  if (hideMascot) return null;

  const voicePhase: VoicePhase = isUserSpeaking
    ? "user_speaking"
    : isBusy
      ? "thinking"
      : isSpeaking
        ? "speaking"
        : isRecording
          ? "listening"
          : "idle";

  const visualMood: Mascot3DMood =
    presentingActive &&
    activeStage.type !== "none" &&
    mood !== "happy_cart" &&
    mood !== "order_confirmed" &&
    mood !== "confused"
      ? "presenting"
      : mood;

  const cartSnapshot = cartItemsToMascotSnapshot(cartItems);
  // VoiceCustomizationOverlay manages its own fade-synced z-[60] backdrop; avoid double-blurring!
  const showSharedBackdrop =
    activeStage.type === "category_pickers" ||
    activeStage.type === "cart_view" ||
    activeStage.type === "checkout_details" ||
    activeStage.type === "order_summary";
  const effectiveOrderType = checkoutFlow?.orderType ?? orderType;
  const effectivePaymentMethod =
    checkoutFlow?.paymentMethod ?? (paymentMethod as MascotPaymentMethod | null);

  return (
    <>
      {/* Hidden fallback HTMLAudioElement (primary playback runs via unlocked AudioContext) */}
      <audio ref={audioRef} preload="auto" playsInline className="hidden" />

      {/* Layer 1 — Single Shared Full-Screen Frosted Blur Backdrop (z-[60], NEVER flickers!) */}
      {showSharedBackdrop && (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-[60] bg-slate-950/35 backdrop-blur-md transition-opacity duration-250 ease-out"
        />
      )}

      {/* Layer 2 — Guarded Mutually-Exclusive Glassmorphism Stage (z-[65]) */}
      <StageErrorBoundary resetKey={stageKey}>
        {activeStage.type === "voice_cards" && (
          <VoiceCustomizationOverlay
            queue={customizationQueue}
            isVoiceActive={isRecording}
            isSpeaking={isSpeaking}
            disabled={isBusy}
            onDismiss={() => setCustomizationQueue([])}
            onAllDoneDismiss={() => {
              const st = useMascotStore.getState();
              if (st.cartViewOpen || st.showCustomerForm || st.checkoutFlow?.inCheckout) return;
              setCustomizationQueue([]);
              setMood("happy_cart");
              setMascotReply("सब कार्ट में जुड़ गया! कुछ और चाहिए या checkout करें?");
            }}
            onFocusCard={(queueItemId) => {
              const focused = customizationQueue.map((c) => {
                if (c.status === "completed") return c;
                return {
                  ...c,
                  status:
                    c.queueItemId === queueItemId
                      ? ("active" as const)
                      : ("pending" as const),
                };
              });
              setCustomizationQueue(focused);
            }}
            onSelectVariant={(queueItemId, variantId) => {
              const next = customizationQueue.map((card) => {
                if (card.queueItemId !== queueItemId) return card;
                const picked = card.availableVariants.find((v) => v.id === variantId);
                if (!picked) return card;
                const addOnSum = card.selectedAddOns.reduce((s, a) => s + a.lineTotal, 0);
                const unitPrice = picked.fullPrice + addOnSum;
                return {
                  ...card,
                  selectedVariantId: picked.id,
                  selectedVariantName: picked.name,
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
                  card.availableVariants.find((v) => v.id === card.selectedVariantId)
                    ?.fullPrice ?? card.authoritativeUnitPrice;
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
              const varPrice =
                card.availableVariants.find((v) => v.id === card.selectedVariantId)
                  ?.fullPrice ?? card.authoritativeUnitPrice;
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
            className="fixed inset-x-0 bottom-0 top-0 left-0 right-0 md:right-[240px] z-[65] flex items-end justify-end p-3 pb-[170px] md:p-4 md:pb-[108px] pointer-events-none"
          >
            {/* Thought-bubble anchor wrapper sitting tightly beside the 3D Mascot's head */}
            <div className="relative pointer-events-auto w-full max-w-[420px] origin-bottom-right transition-all duration-200 ease-out">
              {activeStage.type === "category_pickers" && (
                <VoiceCategoryPickerOverlay
                  pickers={categoryPickers}
                  disabled={isBusy}
                  onSelectOption={(picker, option) => {
                    // Send full pickers context cleanly; server removes ONLY this card & prompts next category!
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
                  highlightLatest={true}
                  disabled={isBusy}
                  onUpdateQty={(cartItemId, nextQty) => {
                    if (nextQty <= 0) removeCartItem(cartItemId);
                    else updateCartQuantity(cartItemId, nextQty);
                  }}
                  onRemoveItem={(cartItemId) => removeCartItem(cartItemId)}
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
                <div className="w-full rounded-[28px] bg-white/92 backdrop-blur-xl border border-white/75 shadow-[0_24px_64px_rgba(0,0,0,0.28)] p-4 space-y-3">
                  {dryRunOrderNumber ? (
                    <div className="rounded-2xl bg-amber-50 border border-amber-300/80 p-4 space-y-2.5">
                      <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                        <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                        <span>Dry-Run Order Confirmed: {dryRunOrderNumber}</span>
                      </div>
                      <p className="text-xs text-slate-600">
                        Preview only — live POS was not called (<code>MASCOT_DRY_RUN</code>).
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          clearCart();
                          resetSession();
                          setShowSummaryCard(false);
                          setQuickChips([]);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        Start Fresh Order
                      </button>
                    </div>
                  ) : (
                    <>
                      <MascotSummaryCard
                        items={cartSnapshot}
                        orderType={effectiveOrderType}
                        paymentMethod={effectivePaymentMethod}
                        deliveryFee={deliveryFee}
                        isDryRun={isDryRun}
                        isSubmitting={isSubmittingOrder}
                        onRemoveItem={(cartItemId) => removeCartItem(cartItemId)}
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
                        className="w-full py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <PencilLine className="w-3.5 h-3.5" />
                        Edit Details
                      </button>
                    </>
                  )}
                </div>
              )}

              {/* Subtle floating thought-bubble tail dots leading to the 3D Mascot's head */}
              <div
                aria-hidden="true"
                className="hidden md:flex flex-col items-end pointer-events-none absolute -right-7 bottom-6 gap-1.5"
              >
                <span className="w-4 h-4 rounded-full bg-white/90 backdrop-blur-md border border-white/80 shadow-[0_6px_16px_rgba(15,23,42,0.18)] -translate-x-2" />
                <span className="w-2.5 h-2.5 rounded-full bg-white/85 backdrop-blur-md border border-white/70 shadow-[0_4px_12px_rgba(15,23,42,0.16)] translate-x-0.5 translate-y-1" />
                <span className="w-1.5 h-1.5 rounded-full bg-white/80 border border-white/60 shadow-sm translate-x-3 translate-y-2" />
              </div>
              <div
                aria-hidden="true"
                className="flex md:hidden items-center justify-end gap-1.5 pointer-events-none absolute right-14 -bottom-5"
              >
                <span className="w-3.5 h-3.5 rounded-full bg-white/90 backdrop-blur-md border border-white/80 shadow-md -translate-y-1" />
                <span className="w-2.5 h-2.5 rounded-full bg-white/85 border border-white/70 shadow-sm translate-y-1" />
                <span className="w-1.5 h-1.5 rounded-full bg-white/80 border border-white/60 translate-y-2.5" />
              </div>
            </div>
          </section>
        )}
      </StageErrorBoundary>

      {/* Layer 3 — PURE FLOATING 3D MASCOT (ALWAYS mounted at z-[70], 100% UNBLURRED, ZERO box/buttons) */}
      <div
        className="fixed bottom-3 right-2 md:bottom-3 md:right-3 z-[70] w-[132px] h-[160px] md:w-[210px] md:h-[250px] bg-transparent pointer-events-auto"
        data-testid="mascot-3d-floating"
        onPointerEnter={handleMascotHoverPrewarm}
      >
        <Mascot3DCanvas
          mood={visualMood}
          voicePhase={voicePhase}
          isActive={isOpen || isRecording}
          lookAtX={activeStage.type !== "none" ? -0.88 : 0}
          audioLevels={audioLevels}
          onTap={handleMascotTap}
          onDoubleTap={handleMascotDoubleTap}
        />
      </div>
    </>
  );
}
