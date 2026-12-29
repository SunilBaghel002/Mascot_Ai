"use client";

import { useEffect, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import {
  cartItemsToMascotSnapshot,
  refreshDeliveryFeeFromLocation,
} from "@/lib/mascot-bridge/MascotActionBridge";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import { useMascotSession } from "@/lib/mascot-bridge/useMascotSession";
import TalkToMascotButton from "./TalkToMascotButton";
import MascotOverlay from "./MascotOverlay";
import MascotCustomerForm from "./MascotCustomerForm";
import MascotSummaryCard from "./MascotSummaryCard";

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export default function MascotWidget() {
  const pathname = usePathname();
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot
  );

  const cartItems = useCartStore((s) => s.items);
  const removeCartItem = useCartStore((s) => s.removeItem);
  const clearCart = useCartStore((s) => s.clearCart);
  const locationCoords = useLocationStore((s) => s.coordinates);

  const isOpen = useMascotStore((s) => s.isOpen);
  const mood = useMascotStore((s) => s.mood);
  const isRecording = useMascotStore((s) => s.isRecording);
  const isUserSpeaking = useMascotStore((s) => s.isUserSpeaking);
  const isSpeaking = useMascotStore((s) => s.isSpeaking);
  const isBusy = useMascotStore((s) => s.isBusy);
  const isMuted = useMascotStore((s) => s.isMuted);
  const userTranscript = useMascotStore((s) => s.userTranscript);
  const lastUserTranscript = useMascotStore((s) => s.lastUserTranscript);
  const mascotReply = useMascotStore((s) => s.mascotReply);
  const quickChips = useMascotStore((s) => s.quickChips);
  const orderType = useMascotStore((s) => s.orderType);
  const customerName = useMascotStore((s) => s.customerName);
  const customerPhone = useMascotStore((s) => s.customerPhone);
  const deliveryAddress = useMascotStore((s) => s.deliveryAddress);
  const showCustomerForm = useMascotStore((s) => s.showCustomerForm);
  const showSummaryCard = useMascotStore((s) => s.showSummaryCard);
  const needsConfirmation = useMascotStore((s) => s.needsConfirmation);
  const isDryRun = useMascotStore((s) => s.isDryRun);
  const dryRunOrderNumber = useMascotStore((s) => s.dryRunOrderNumber);
  const isSubmittingOrder = useMascotStore((s) => s.isSubmittingOrder);
  const deliveryFee = useMascotStore((s) => s.deliveryFee);
  const deliveryFeeMessage = useMascotStore((s) => s.deliveryFeeMessage);
  const isDeliverable = useMascotStore((s) => s.isDeliverable);
  const errorMessage = useMascotStore((s) => s.errorMessage);
  const inactivityPaused = useMascotStore((s) => s.inactivityPaused);

  const setOrderType = useMascotStore((s) => s.setOrderType);
  const setCustomerName = useMascotStore((s) => s.setCustomerName);
  const setCustomerPhone = useMascotStore((s) => s.setCustomerPhone);
  const setDeliveryAddress = useMascotStore((s) => s.setDeliveryAddress);
  const setError = useMascotStore((s) => s.setError);
  const resetSession = useMascotStore((s) => s.resetSession);

  const {
    audioRef,
    mouthOpen,
    openMascot,
    closeMascot,
    toggleRecord,
    toggleMute,
    handleSelectChip,
    handleSubmitText,
    handleDetectLocation,
    handleSubmitCustomerDetails,
    handleConfirmOrder,
    handleRetryLastTurn,
  } = useMascotSession();

  // Recompute delivery fee live when cart total or GPS changes while DELIVERY is active
  useEffect(() => {
    if (!mounted || !isOpen || orderType !== "DELIVERY" || !locationCoords) return;
    void refreshDeliveryFeeFromLocation("DELIVERY");
  }, [mounted, isOpen, orderType, locationCoords, cartItems]);

  if (!mounted) return null;

  const hideFloatingButton =
    pathname === "/checkout" || pathname?.startsWith("/order-confirmed");
  const cartSnapshot = cartItemsToMascotSnapshot(cartItems);
  const showExpanded =
    showCustomerForm ||
    showSummaryCard ||
    needsConfirmation ||
    Boolean(dryRunOrderNumber) ||
    Boolean(errorMessage);

  const expandedContent = showExpanded ? (
    <div className="space-y-3">
      {errorMessage && (
        <div className="flex items-start gap-2 rounded-xl bg-nonveg/10 border border-nonveg/25 px-3 py-2 text-[11px] font-semibold text-nonveg">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span className="flex-1">{errorMessage}</span>
          {lastUserTranscript && (
            <button
              type="button"
              disabled={isBusy}
              onClick={handleRetryLastTurn}
              className="underline font-bold cursor-pointer disabled:opacity-50"
            >
              Retry
            </button>
          )}
          <button
            type="button"
            onClick={() => setError(null, null)}
            className="underline font-bold cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {dryRunOrderNumber && (
        <div className="rounded-2xl bg-warning/15 border border-warning/40 p-3 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-extrabold text-warm-900">
            <CheckCircle2 className="w-4 h-4 text-warning" />
            <span>Dry-Run Order Confirmed: {dryRunOrderNumber}</span>
          </div>
          <p className="text-[11px] text-warm-700">
            Preview only — live POS was not called because <code>MASCOT_DRY_RUN</code> is enabled.
          </p>
          <div className="flex gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                clearCart();
                resetSession();
                openMascot();
              }}
              className="px-2.5 py-1 rounded-lg bg-warm-900 text-white text-[10px] font-bold cursor-pointer"
            >
              Start New Test Order
            </button>
          </div>
        </div>
      )}

      {showCustomerForm && (
        <div className="space-y-2">
          <MascotCustomerForm
            orderType={orderType}
            name={customerName}
            phone={customerPhone}
            deliveryAddress={deliveryAddress}
            onOrderTypeChange={(nextType) => {
              setOrderType(nextType);
              void refreshDeliveryFeeFromLocation(nextType);
            }}
            onNameChange={(name) => setCustomerName(name, true)}
            onPhoneChange={setCustomerPhone}
            onAddressChange={setDeliveryAddress}
            onDetectLocation={() => {
              void handleDetectLocation();
            }}
          />
          {orderType === "DELIVERY" && deliveryFeeMessage && (
            <p
              className={`text-[11px] font-semibold px-1 ${
                isDeliverable ? "text-success" : "text-nonveg"
              }`}
            >
              {deliveryFeeMessage}
            </p>
          )}
          {!showSummaryCard && !needsConfirmation && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => {
                void handleSubmitCustomerDetails();
              }}
              className="w-full py-2.5 rounded-xl bg-warm-900 hover:bg-black text-white text-xs font-extrabold transition-colors cursor-pointer disabled:opacity-50"
            >
              Save Details &amp; Show Summary
            </button>
          )}
        </div>
      )}

      {(showSummaryCard || needsConfirmation) && (
        <MascotSummaryCard
          items={cartSnapshot}
          orderType={orderType}
          deliveryFee={deliveryFee}
          isDryRun={isDryRun}
          isSubmitting={isSubmittingOrder}
          confirmDisabled={isBusy || (orderType === "DELIVERY" && !isDeliverable)}
          onRemoveItem={(cartItemId) => {
            removeCartItem(cartItemId);
            void refreshDeliveryFeeFromLocation();
          }}
          onConfirmOrder={() => {
            void handleConfirmOrder();
          }}
        />
      )}

      {inactivityPaused && (
        <button
          type="button"
          onClick={() => {
            resetSession();
            openMascot();
          }}
          className="w-full py-2 rounded-xl bg-warm-100 hover:bg-warm-200 text-warm-700 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Restart Conversation
        </button>
      )}
    </div>
  ) : undefined;

  return (
    <>
      <audio ref={audioRef} playsInline className="hidden" />

      <TalkToMascotButton
        hasCartItems={cartItems.length > 0}
        isOpen={isOpen}
        hidden={hideFloatingButton}
        onClick={openMascot}
      />

      <MascotOverlay
        isOpen={isOpen}
        onClose={closeMascot}
        mood={mood}
        mouthOpen={mouthOpen}
        isMicActive={isRecording}
        isRecording={isRecording}
        isUserSpeaking={isUserSpeaking}
        isSpeaking={isSpeaking}
        isBusy={isBusy || isSubmittingOrder}
        isMuted={isMuted}
        userTranscript={userTranscript || undefined}
        mascotReply={mascotReply}
        quickChips={quickChips}
        expandedContent={expandedContent}
        onToggleRecord={() => {
          void toggleRecord();
        }}
        onToggleMute={toggleMute}
        onSelectChip={handleSelectChip}
        onSubmitText={handleSubmitText}
      />
    </>
  );
}
