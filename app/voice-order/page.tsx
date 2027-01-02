"use client";

import { Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { AlertCircle, RefreshCw, RotateCcw, ShoppingBag } from "lucide-react";
import Header from "@/components/layout/Header";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import { refreshDeliveryFeeFromLocation } from "@/lib/mascot-bridge/MascotActionBridge";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import { useMascotSession } from "@/lib/mascot-bridge/useMascotSession";
import VoiceMenuBrowser, {
  matchGroupFromText,
  type InlineFilterState,
  type LiveMenuItem,
} from "@/components/landing/VoiceMenuBrowser";
import DraggableMascotHost from "@/components/mascot/DraggableMascotHost";
import MascotMicControls from "@/components/mascot/MascotMicControls";
import MascotVoiceModals from "@/components/mascot/MascotVoiceModals";
import VoiceCheckoutFullView from "@/components/mascot/VoiceCheckoutFullView";
import { buildPostAddSuggestionHindi } from "@/lib/mascot/postAddSuggestion";
import type { MascotActiveStage } from "@/lib/mascot/stageManager";

const subscribeNoop = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

function VoiceOrderContent() {
  const searchParams = useSearchParams();
  const initRanRef = useRef(false);
  const mounted = useSyncExternalStore(
    subscribeNoop,
    getClientSnapshot,
    getServerSnapshot
  );

  const [inlineFilter, setInlineFilter] = useState<InlineFilterState>({
    groupId: null,
    subCategoryId: null,
  });
  const [customizingItemId, setCustomizingItemId] = useState<string | null>(null);
  const [startInTextMode, setStartInTextMode] = useState(
    () => searchParams.get("mode") === "text" || Boolean(searchParams.get("prompt"))
  );
  const [mascotSide, setMascotSide] = useState<"left" | "right" | "hidden">("left");
  const [activeStageType, setActiveStageType] = useState<MascotActiveStage["type"]>("none");

  const cartItems = useCartStore((s) => s.items);
  const cartCount = useCartStore((s) => s.getCartCount());
  const cartTotal = useCartStore((s) => s.getCartTotal());
  const clearCart = useCartStore((s) => s.clearCart);
  const locationCoords = useLocationStore((s) => s.coordinates);

  const mood = useMascotStore((s) => s.mood);
  const isRecording = useMascotStore((s) => s.isRecording);
  const isUserSpeaking = useMascotStore((s) => s.isUserSpeaking);
  const isSpeaking = useMascotStore((s) => s.isSpeaking);
  const isBusy = useMascotStore((s) => s.isBusy);
  const isMuted = useMascotStore((s) => s.isMuted);
  const userTranscript = useMascotStore((s) => s.userTranscript);
  const lastUserTranscript = useMascotStore((s) => s.lastUserTranscript);
  const mascotReply = useMascotStore((s) => s.mascotReply);
  const orderType = useMascotStore((s) => s.orderType);
  const isSubmittingOrder = useMascotStore((s) => s.isSubmittingOrder);
  const errorMessage = useMascotStore((s) => s.errorMessage);
  const inactivityPaused = useMascotStore((s) => s.inactivityPaused);

  const setError = useMascotStore((s) => s.setError);
  const resetSession = useMascotStore((s) => s.resetSession);
  const setMood = useMascotStore((s) => s.setMood);
  const setMascotReply = useMascotStore((s) => s.setMascotReply);
  const setShowCustomerForm = useMascotStore((s) => s.setShowCustomerForm);
  const setShowSummaryCard = useMascotStore((s) => s.setShowSummaryCard);
  const setDryRunOrderNumber = useMascotStore((s) => s.setDryRunOrderNumber);
  const setCheckoutFlow = useMascotStore((s) => s.setCheckoutFlow);
  const checkoutFlow = useMascotStore((s) => s.checkoutFlow);

  const handleActiveStageChange = useCallback((stage: MascotActiveStage) => {
    setActiveStageType(stage.type);
  }, []);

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
      const st = useMascotStore.getState();
      st.closeCartView();
      st.setShowCustomerForm(false);
      st.setShowSummaryCard(false);
      st.setDryRunOrderNumber(null);
      if (st.checkoutFlow?.inCheckout || st.checkoutFlow?.hasSeenSummary) {
        st.setCheckoutFlow({ ...st.checkoutFlow, inCheckout: false, hasSeenSummary: false });
      }
      if (st.machineState.startsWith("CHECKOUT") || st.machineState === "FINAL_SUMMARY" || st.machineState === "ORDER_SUBMITTED") {
        st.setMachineState("BROWSING");
      }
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
      setMascotReply(`बढ़िया पसंद! ${args.itemName} के लिए साइज़ और एक्स्ट्रा चुन लीजिए।`);
      return true;
    },
    [setMascotReply, setMood]
  );

  const {
    audioRef,
    mouthOpen,
    viseme,
    jawScale,
    setExpectedInputMode,
    setTypingFieldActive,
    openMascot,
    wakeAndListen,
    closeMascot,
    toggleRecord,
    toggleMute,
    handleSubmitText,
    handleDetectLocation,
    handleSubmitCustomerDetails,
    handleConfirmOrder,
    handleRetryLastTurn,
    runChatTurn,
    speakHindi,
  } = useMascotSession({
    onFilterMenuInline: handleFilterMenuInline,
    onOpenItemInline: handleOpenItemInline,
  });

  const handleBackToMenuFromCheckout = useCallback(() => {
    setTypingFieldActive(false);
    setShowCustomerForm(false);
    setShowSummaryCard(false);
    setDryRunOrderNumber(null);
    if (checkoutFlow) {
      setCheckoutFlow({ ...checkoutFlow, inCheckout: false, hasSeenSummary: false });
    }
  }, [checkoutFlow, setCheckoutFlow, setDryRunOrderNumber, setShowCustomerForm, setShowSummaryCard, setTypingFieldActive]);

  useEffect(() => {
    if (initRanRef.current) return;
    initRanRef.current = true;
    const mode = searchParams.get("mode");
    const prompt = searchParams.get("prompt");

    if (prompt) {
      setStartInTextMode(true);
      openMascot({ skipGreetingSpeech: true });
      const matched = matchGroupFromText(prompt);
      if (matched) setInlineFilter({ groupId: matched, subCategoryId: null });
      handleSubmitText(prompt);
    } else if (mode === "voice") {
      void wakeAndListen();
    } else {
      openMascot();
    }
  }, [handleSubmitText, openMascot, searchParams, wakeAndListen]);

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

  useEffect(() => {
    if (orderType !== "DELIVERY" || !locationCoords) return;
    void refreshDeliveryFeeFromLocation("DELIVERY");
  }, [orderType, locationCoords, cartItems]);

  const handleOpenCustomize = (item: LiveMenuItem | null) => {
    setCustomizingItemId(item ? item.id : null);
    if (item) {
      setMood("speaking");
      setMascotReply(`बढ़िया पसंद! ${item.name.trim()} के लिए कौन-सा साइज़ चाहिए?`);
    } else {
      setMood("idle");
    }
  };

  const handleItemAdded = (itemName: string, _totalPrice: number) => {
    setMood("happy_cart");
    const liveCart = useCartStore.getState().items.map((i) => i.name);
    const sug = buildPostAddSuggestionHindi(itemName, liveCart);
    setMascotReply(sug.replyHindi);
    useMascotStore.getState().setQuickChips(sug.quickChips);
    const st = useMascotStore.getState();
    if (!st.isSpeaking && !st.isBusy && !st.isMuted) {
      void speakHindi(sug.replyHindi);
    }
  };

  const handleSmartSubmitText = (text: string) => {
    const matchedGroup = matchGroupFromText(text);
    if (matchedGroup) {
      setInlineFilter({ groupId: matchedGroup, subCategoryId: null });
      setCustomizingItemId(null);
    }
    handleSubmitText(text);
  };

  const handleResetAll = () => {
    closeMascot();
    clearCart();
    resetSession();
    setInlineFilter({ groupId: null, subCategoryId: null });
    setCustomizingItemId(null);
    openMascot();
  };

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

      {/* Full-Screen Menu or Full-Screen Checkout */}
      <main className="flex-1 min-h-0 overflow-hidden relative focus:outline-none">
        <div
          className={`h-full px-4 sm:px-6 lg:px-8 pt-3 focus:outline-none ${
            activeStageType === "checkout_details" || activeStageType === "order_summary"
              ? "overflow-y-auto lg:overflow-hidden pb-6 lg:pb-3"
              : "overflow-y-auto pb-28 sm:pb-8"
          }`}
          style={{ scrollbarGutter: "stable" }}
        >
          <div
            className={`max-w-[1440px] mx-auto w-full ${
              activeStageType === "checkout_details" || activeStageType === "order_summary"
                ? "lg:h-full lg:min-h-0"
                : ""
            }`}
          >
            {activeStageType === "checkout_details" || activeStageType === "order_summary" ? (
              <VoiceCheckoutFullView
                mascotSide={mascotSide}
                setTypingFieldActive={setTypingFieldActive}
                handleDetectLocation={handleDetectLocation}
                handleSubmitCustomerDetails={handleSubmitCustomerDetails}
                handleConfirmOrder={handleConfirmOrder}
                runChatTurn={runChatTurn}
                onBackToMenu={handleBackToMenuFromCheckout}
                onStartFreshOrder={handleResetAll}
              />
            ) : (
              <VoiceMenuBrowser
                fullScreen
                filter={inlineFilter}
                customizingItemId={customizingItemId}
                onFilterChange={setInlineFilter}
                onOpenCustomize={handleOpenCustomize}
                onItemAdded={handleItemAdded}
              />
            )}
          </div>
        </div>
      </main>

      {/* Non-blocking status toast above the footer for errors or inactivity pause */}
      {(errorMessage || (inactivityPaused && !isBusy)) && (
        <div className="fixed left-4 right-4 sm:left-1/2 sm:right-auto sm:-translate-x-1/2 bottom-[92px] z-[85] max-w-md w-auto sm:w-full space-y-2 pointer-events-auto">
          {errorMessage && (
            <div className="flex items-start gap-2 rounded-2xl bg-white border border-nonveg/30 shadow-lg px-3.5 py-2.5 text-xs font-semibold text-nonveg">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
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

          {inactivityPaused && !isBusy && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Clear your current voice session and cart?")) {
                  handleResetAll();
                }
              }}
              className="w-full py-2.5 rounded-2xl bg-warm-900 hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-lg cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Restart Session
            </button>
          )}
        </div>
      )}

      {/* Clean Compact Bottom Voice Dock */}
      <footer className="shrink-0 bg-[#f5ede0]/95 backdrop-blur-md border-t border-[#e8dfd1] px-4 sm:px-6 pt-2.5 pb-[calc(0.85rem+var(--safe-area-bottom))] z-[82]">
        <div className="max-w-4xl mx-auto flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <MascotMicControls
              key={startInTextMode ? "text-mode" : "voice-mode"}
              defaultShowTextInput={startInTextMode}
              placeholder="बोलें या टाइप करें: Pizza, Burger, Cold drinks…"
              idleButtonLabel="Start Live Voice • बोलिए"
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
              onInputFocusChange={setTypingFieldActive}
            />
          </div>

          <div className="flex items-center gap-1.5 pb-1 shrink-0">
            {mounted && cartCount > 0 && (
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
                  handleResetAll();
                }
              }}
              className="w-11 h-11 rounded-xl bg-white/90 hover:bg-white border border-[#e8dfd1] text-warm-700 flex items-center justify-center cursor-pointer transition-colors disabled:opacity-45"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          </div>
        </div>
      </footer>

      {/* Shared 5-Mode Voice Stage Modals (pickers, customization, cart, checkout, summary) */}
      <MascotVoiceModals
        variant="voice-order"
        isActive
        mascotSide={mascotSide}
        suppressInlineCheckout
        setExpectedInputMode={setExpectedInputMode}
        setTypingFieldActive={setTypingFieldActive}
        handleDetectLocation={handleDetectLocation}
        handleSubmitCustomerDetails={handleSubmitCustomerDetails}
        handleConfirmOrder={handleConfirmOrder}
        runChatTurn={runChatTurn}
        speakHindi={speakHindi}
        onActiveStageChange={handleActiveStageChange}
        onStartFreshOrder={handleResetAll}
      />

      {/* Crisp Floating Draggable Bunny kept unblurred above voice modal backdrop */}
      <DraggableMascotHost
        mood={mood}
        mouthOpen={mouthOpen}
        viseme={viseme}
        jawScale={jawScale}
        isMicActive={isRecording}
        isSpeaking={isSpeaking}
        bubbleText={mascotReply}
        zIndexClassName="z-[80]"
        onHostSideChange={setMascotSide}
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
