"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, RefreshCw, RotateCcw, ShoppingBag, X } from "lucide-react";
import Header from "@/components/layout/Header";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import {
  cartItemsToMascotSnapshot,
  refreshDeliveryFeeFromLocation,
} from "@/lib/mascot-bridge/MascotActionBridge";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import { useMascotSession } from "@/lib/mascot-bridge/useMascotSession";
import { buildGreetingForLanguage } from "@/components/landing/copy";
import VoiceMenuBrowser, {
  matchGroupFromText,
  type InlineFilterState,
  type LiveMenuItem,
} from "@/components/landing/VoiceMenuBrowser";
import DraggableMascotHost from "@/components/mascot/DraggableMascotHost";
import MascotMicControls from "@/components/mascot/MascotMicControls";
import MascotCustomerForm from "@/components/mascot/MascotCustomerForm";
import MascotSummaryCard from "@/components/mascot/MascotSummaryCard";

function VoiceOrderContent() {
  const searchParams = useSearchParams();
  const initRanRef = useRef(false);

  const [inlineFilter, setInlineFilter] = useState<InlineFilterState>({
    groupId: null,
    subCategoryId: null,
  });
  const [customizingItemId, setCustomizingItemId] = useState<string | null>(null);
  const [startInTextMode, setStartInTextMode] = useState(
    () => searchParams.get("mode") === "text" || Boolean(searchParams.get("prompt"))
  );
  const [checkoutOpen, setCheckoutOpen] = useState(false);

  const cartItems = useCartStore((s) => s.items);
  const cartCount = useCartStore((s) => s.getCartCount());
  const cartTotal = useCartStore((s) => s.getCartTotal());
  const removeCartItem = useCartStore((s) => s.removeItem);
  const locationCoords = useLocationStore((s) => s.coordinates);

  const mood = useMascotStore((s) => s.mood);
  const isRecording = useMascotStore((s) => s.isRecording);
  const isUserSpeaking = useMascotStore((s) => s.isUserSpeaking);
  const isSpeaking = useMascotStore((s) => s.isSpeaking);
  const isBusy = useMascotStore((s) => s.isBusy);
  const isMuted = useMascotStore((s) => s.isMuted);
  const userTranscript = useMascotStore((s) => s.userTranscript);
  const mascotReply = useMascotStore((s) => s.mascotReply);
  const orderType = useMascotStore((s) => s.orderType);
  const customerName = useMascotStore((s) => s.customerName);
  const customerPhone = useMascotStore((s) => s.customerPhone);
  const deliveryAddress = useMascotStore((s) => s.deliveryAddress);
  const showCustomerForm = useMascotStore((s) => s.showCustomerForm);
  const showSummaryCard = useMascotStore((s) => s.showSummaryCard);
  const needsConfirmation = useMascotStore((s) => s.needsConfirmation);
  const isDryRun = useMascotStore((s) => s.isDryRun);
  const isSubmittingOrder = useMascotStore((s) => s.isSubmittingOrder);
  const deliveryFee = useMascotStore((s) => s.deliveryFee);
  const deliveryFeeMessage = useMascotStore((s) => s.deliveryFeeMessage);
  const isDeliverable = useMascotStore((s) => s.isDeliverable);
  const errorMessage = useMascotStore((s) => s.errorMessage);
  const retryId = useMascotStore((s) => s.retryId);
  const inactivityPaused = useMascotStore((s) => s.inactivityPaused);

  const setOrderType = useMascotStore((s) => s.setOrderType);
  const setCustomerName = useMascotStore((s) => s.setCustomerName);
  const setCustomerPhone = useMascotStore((s) => s.setCustomerPhone);
  const setDeliveryAddress = useMascotStore((s) => s.setDeliveryAddress);
  const setError = useMascotStore((s) => s.setError);
  const resetSession = useMascotStore((s) => s.resetSession);
  const setMood = useMascotStore((s) => s.setMood);
  const setMascotReply = useMascotStore((s) => s.setMascotReply);

  const handleFilterMenuInline = useCallback(
    (args: {
      categorySlug?: string;
      categoryName?: string;
      searchQuery?: string;
      isVeg?: boolean;
      maxPrice?: number;
    }) => {
      const hint = `${args.categoryName ?? ""} ${args.categorySlug ?? ""} ${args.searchQuery ?? ""}`;
      const groupId = matchGroupFromText(hint);
      setCustomizingItemId(null);
      setInlineFilter({
        groupId,
        subCategoryId: null,
        searchQuery: args.searchQuery?.trim() || undefined,
        isVeg: args.isVeg,
        maxPrice: args.maxPrice,
      });
      return true;
    },
    []
  );

  const handleOpenItemInline = useCallback(
    (args: { menuItemId: string; itemName: string }) => {
      setCustomizingItemId(args.menuItemId);
      setMood("speaking");
      setMascotReply(`Great choice! Pick your size and extras for ${args.itemName}.`);
      return true;
    },
    [setMascotReply, setMood]
  );

  const {
    audioRef,
    mouthOpen,
    viseme,
    jawScale,
    openMascot,
    closeMascot,
    toggleRecord,
    toggleMute,
    handleSubmitText,
    handleDetectLocation,
    handleSubmitCustomerDetails,
    handleConfirmOrder,
    handleRetryLastTurn,
  } = useMascotSession({
    onFilterMenuInline: handleFilterMenuInline,
    onOpenItemInline: handleOpenItemInline,
  });

  useEffect(() => {
    if (initRanRef.current) return;
    initRanRef.current = true;
    const mode = searchParams.get("mode");
    const prompt = searchParams.get("prompt");

    const greeting = buildGreetingForLanguage("en", useMascotStore.getState().savedName);
    setMascotReply(greeting);
    openMascot({ skipGreetingSpeech: true });
    setMood("greeting");

    if (prompt) {
      setStartInTextMode(true);
      const matched = matchGroupFromText(prompt);
      if (matched) setInlineFilter({ groupId: matched, subCategoryId: null });
      handleSubmitText(prompt);
    } else if (mode === "voice") {
      void toggleRecord();
    }
  }, [handleSubmitText, openMascot, searchParams, setMascotReply, setMood, toggleRecord]);

  useEffect(() => {
    if (!userTranscript) return;
    const matchedGroup = matchGroupFromText(userTranscript);
    if (matchedGroup) {
      setInlineFilter((prev) =>
        prev.groupId === matchedGroup && !prev.searchQuery
          ? prev
          : { groupId: matchedGroup, subCategoryId: null }
      );
      setCustomizingItemId(null);
    }
  }, [userTranscript]);

  // Show checkout cards in a clean modal overlay instead of a Chat tab
  useEffect(() => {
    if (showCustomerForm || showSummaryCard || needsConfirmation) {
      setCheckoutOpen(true);
    }
  }, [showCustomerForm, showSummaryCard, needsConfirmation]);

  useEffect(() => {
    if (orderType !== "DELIVERY" || !locationCoords) return;
    void refreshDeliveryFeeFromLocation("DELIVERY");
  }, [orderType, locationCoords, cartItems]);

  const handleOpenCustomize = (item: LiveMenuItem | null) => {
    setCustomizingItemId(item ? item.id : null);
    if (item) {
      setMood("speaking");
      setMascotReply(`Great choice! Which size would you like for ${item.name.trim()}?`);
    } else {
      setMood("idle");
    }
  };

  const handleItemAdded = (itemName: string, totalPrice: number) => {
    setMood("happy_cart");
    setMascotReply(`Added ${itemName} (₹${Math.round(totalPrice)})! Want drinks or sides with it?`);
  };

  const handleSmartSubmitText = (text: string) => {
    const matchedGroup = matchGroupFromText(text);
    if (matchedGroup) {
      setInlineFilter({ groupId: matchedGroup, subCategoryId: null });
      setCustomizingItemId(null);
    }
    handleSubmitText(text);
  };

  const cartSnapshot = cartItemsToMascotSnapshot(cartItems);
  const hasCheckoutContent =
    showCustomerForm || showSummaryCard || needsConfirmation || inactivityPaused || Boolean(errorMessage);

  return (
    <div
      className="h-[100dvh] w-full overflow-hidden flex flex-col relative"
      style={{
        background:
          "radial-gradient(circle at 18% 45%, #fff8ec 0%, #fbf7f0 42%, #f5ece0 100%)",
      }}
    >
      <audio ref={audioRef} playsInline className="hidden" />

      {/* Normal Site Navbar */}
      <Header />

      {/* Full-Screen Menu Only (no Chat tab or chat section!) */}
      <main className="flex-1 min-h-0 overflow-hidden relative focus:outline-none">
        <div
          className="h-full overflow-y-auto px-4 sm:px-6 lg:px-8 pt-3 pb-28 sm:pb-8 focus:outline-none"
          style={{ scrollbarGutter: "stable" }}
        >
          <div className="max-w-[1440px] mx-auto w-full">
            <VoiceMenuBrowser
              fullScreen
              filter={inlineFilter}
              customizingItemId={customizingItemId}
              onFilterChange={setInlineFilter}
              onOpenCustomize={handleOpenCustomize}
              onItemAdded={handleItemAdded}
            />
          </div>
        </div>
      </main>

      {/* Clean Compact Bottom Voice Dock (no Menu/Chat toggle) */}
      <footer className="shrink-0 bg-[#f5ede0]/95 backdrop-blur-md border-t border-[#e8dfd1] px-4 sm:px-6 pt-2.5 pb-[calc(0.85rem+var(--safe-area-bottom))] z-30">
        <div className="max-w-4xl mx-auto flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <MascotMicControls
              key={startInTextMode ? "text-mode" : "voice-mode"}
              defaultShowTextInput={startInTextMode}
              placeholder="Say or type: Pizza, Burgers, Cold drinks…"
              idleButtonLabel="Tap to speak"
              isRecording={isRecording}
              isUserSpeaking={isUserSpeaking}
              isSpeaking={isSpeaking}
              isBusy={isBusy || isSubmittingOrder}
              isMuted={isMuted}
              onToggleRecord={() => {
                void toggleRecord();
              }}
              onToggleMute={toggleMute}
              onSubmitText={handleSmartSubmitText}
            />
          </div>

          <div className="flex items-center gap-1.5 pb-1 shrink-0">
            {cartCount > 0 && (
              <Link
                href="/cart"
                className="inline-flex items-center gap-1.5 h-11 px-3.5 rounded-xl bg-primary hover:bg-[#cc1530] text-white text-xs font-extrabold shadow-xs transition-colors whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>
                  {cartCount} · ₹{Math.round(cartTotal)}
                </span>
              </Link>
            )}
            <button
              type="button"
              aria-label="Reset order session"
              disabled={isBusy}
              onClick={() => {
                if (window.confirm("Clear your current voice session and cart?")) {
                  closeMascot();
                  resetSession();
                  setInlineFilter({ groupId: null, subCategoryId: null });
                  setCustomizingItemId(null);
                  setCheckoutOpen(false);
                  openMascot({ skipGreetingSpeech: false });
                }
              }}
              className="w-11 h-11 rounded-xl bg-white/90 hover:bg-white border border-[#e8dfd1] text-warm-700 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-45"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </footer>

      {/* Checkout / Summary Modal (only pops up when AI asks for details or confirmation) */}
      <AnimatePresence>
        {checkoutOpen && hasCheckoutContent && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setCheckoutOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 12 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 12 }}
              transition={{ duration: 0.2 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-md max-h-[82vh] overflow-y-auto rounded-3xl bg-white border border-[#ebe1d1] shadow-2xl p-5 space-y-3"
            >
              <button
                type="button"
                aria-label="Close checkout popup"
                onClick={() => setCheckoutOpen(false)}
                className="absolute top-4 right-4 w-8 h-8 rounded-full bg-warm-100 hover:bg-warm-200 text-warm-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
              <h2 className="text-base font-extrabold text-warm-900 pr-8">Complete your order</h2>

              {errorMessage && (
                <div className="flex items-start gap-2 rounded-xl bg-nonveg/10 border border-nonveg/25 px-3 py-2 text-[11px] font-semibold text-nonveg">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span className="flex-1">{errorMessage}</span>
                  {retryId && (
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

              {inactivityPaused && !isBusy && (
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm("Clear your current voice session and cart?")) {
                      resetSession();
                      setCheckoutOpen(false);
                      openMascot({ skipGreetingSpeech: false });
                    }
                  }}
                  className="w-full py-2 rounded-xl bg-[#f3eadc] hover:bg-[#e8dcc8] text-warm-800 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Restart Session
                </button>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Crisp Floating Draggable Bunny (no text pills; bubble shows strictly while speaking!) */}
      <DraggableMascotHost
        mood={mood}
        mouthOpen={mouthOpen}
        viseme={viseme}
        jawScale={jawScale}
        isMicActive={isRecording}
        isSpeaking={isSpeaking}
        bubbleText={mascotReply}
      />
    </div>
  );
}

export default function VoiceOrderPage() {
  return (
    <Suspense
      fallback={
        <div className="h-[100dvh] w-full flex items-center justify-center bg-[#fbf7f0] text-sm font-bold text-warm-600">
          Opening Hello Pizza AI Host…
        </div>
      }
    >
      <VoiceOrderContent />
    </Suspense>
  );
}
