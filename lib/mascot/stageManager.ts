import type {
  CheckoutFlowState,
  MascotCategoryPickerCard,
  MascotChatResponse,
  MascotCustomizationQueueItem,
  MascotToolCall,
} from "@/types/mascot";

export type CheckoutDetailsStep = "order_type" | "customer_info" | "payment";

export type MascotActiveStage =
  | { type: "none" }
  | { type: "voice_cards"; openedAt: number }
  | { type: "category_pickers"; openedAt: number; revision: number }
  | { type: "cart_view"; openedAt: number; revision: number }
  | {
      type: "checkout_details";
      step: CheckoutDetailsStep;
      openedAt: number;
      revision: number;
    }
  | { type: "order_summary"; openedAt: number; revision: number };

export interface StageResolutionInput {
  state?: string | null;
  toolCalls?: MascotToolCall[];
  customizationQueue?: MascotCustomizationQueueItem[];
  categoryPickers?: MascotCategoryPickerCard[];
  checkoutFlow?: CheckoutFlowState | null;
  hasSeenSummary?: boolean;
  needsConfirmation?: boolean;
  requestCustomerModal?: boolean;
  dryRunOrderNumber?: string | null;
}

const CHECKOUT_STATES = new Set([
  "CHECKOUT_TYPE",
  "CHECKOUT_ORDER_TYPE",
  "COLLECT_CUSTOMER_INFO",
  "CHECKOUT_DETAILS",
  "CHECKOUT_PAYMENT",
]);

function nextRevision(
  current: MascotActiveStage,
  targetType: MascotActiveStage["type"]
): number {
  if (
    current.type === targetType &&
    "revision" in current &&
    typeof current.revision === "number"
  ) {
    return current.revision + 1;
  }
  if ("revision" in current && typeof current.revision === "number") {
    return current.revision + 1;
  }
  return 1;
}

export function deriveCheckoutDetailsStep(
  flow?: CheckoutFlowState | null,
  state?: string | null
): CheckoutDetailsStep {
  const upperState = (state ?? "").toUpperCase();
  if (upperState === "CHECKOUT_TYPE" || upperState === "CHECKOUT_ORDER_TYPE") {
    return "order_type";
  }
  if (upperState === "CHECKOUT_PAYMENT") {
    return "payment";
  }
  if (!flow) return "order_type";
  if (!flow.orderTypeConfirmed || !flow.orderType) return "order_type";
  if (!flow.customerInfoCollected) return "customer_info";
  if (!flow.paymentMethodConfirmed) return "payment";
  return "customer_info";
}

/**
 * Pure, deterministic 6-step Stage Manager executed synchronously on every
 * `/api/mascot/chat` response and `POST /api/mascot/voice-turn` Event 2 (`chat`)
 * BEFORE TTS audio finishes streaming.
 *
 * Guarantees:
 * - ZERO flicker between glass modals (shared single z-[60] backdrop)
 * - Completed green customization cards NEVER shadow Cart or Checkout modals
 * - Repeated "cart/card dikhao" always bumps `revision` cleanly with zero checkout loop
 * - Every checkout step (order_type -> customer_info -> payment -> order_summary) stays open
 */
export function resolveNextActiveStage(
  response: StageResolutionInput | Partial<MascotChatResponse>,
  currentStage: MascotActiveStage,
  nowMs = Date.now()
): MascotActiveStage {
  const toolCalls = response.toolCalls ?? [];
  const stateUpper = (
    ("state" in response && typeof response.state === "string"
      ? response.state
      : "") || ""
  ).toUpperCase();
  const queue = response.customizationQueue ?? [];
  const flow = response.checkoutFlow ?? null;
  const hasIncompleteCard = queue.some((q) => q.status !== "completed");

  const hasClearCart = toolCalls.some((t) => t.name === "clearCart");
  const hasCloseCart = toolCalls.some((t) => t.name === "closeCart");
  const hasOpenCart = toolCalls.some((t) => t.name === "openCart");
  const hasShowSummary = toolCalls.some(
    (t) => t.name === "showOrderSummary" || t.name === "requestOrderConfirmation"
  );

  // 1. Clear cart / close cart / order submitted
  if (hasClearCart || hasCloseCart) {
    return { type: "none" };
  }
  if (stateUpper === "ORDER_SUBMITTED" || Boolean(response.dryRunOrderNumber)) {
    return {
      type: "order_summary",
      openedAt: nowMs,
      revision: nextRevision(currentStage, "order_summary"),
    };
  }

  // 2. Multi-category thought-bubble option pickers show IMMEDIATELY whenever no
  // legitimately picked non-combo customization card is actively waiting!
  const pickers = response.categoryPickers ?? [];
  const hasLegitActiveCustomCard =
    hasIncompleteCard &&
    queue.some(
      (q) =>
        q.status !== "completed" &&
        !/\b(?:combo|meal|buddy|duo|solo)\b|\+/i.test(q.itemName) &&
        !pickers.some((p) => p.options.some((o) => o.menuItemId === q.menuItemId))
    );
  if (
    pickers.length > 0 &&
    !hasLegitActiveCustomCard &&
    !hasOpenCart &&
    stateUpper !== "VIEWING_CART" &&
    !hasShowSummary
  ) {
    return {
      type: "category_pickers",
      openedAt: currentStage.type === "category_pickers" ? currentStage.openedAt : nowMs,
      revision: nextRevision(currentStage, "category_pickers"),
    };
  }

  // 2b. Explicit read-only Cart view ("कार्ट शो करो" / "कार्ड दिखा दीजिए" / openCart)
  // Always honor an explicit openCart / VIEWING_CART request above stale incomplete cards!
  if (hasOpenCart || stateUpper === "VIEWING_CART") {
    return {
      type: "cart_view",
      openedAt: nowMs,
      revision: nextRevision(currentStage, "cart_view"),
    };
  }

  // 2c. Incomplete customization cards take priority over checkout stages
  if (hasIncompleteCard) {
    return {
      type: "voice_cards",
      openedAt: currentStage.type === "voice_cards" ? currentStage.openedAt : nowMs,
    };
  }

  // 4. Final Order Summary (only after showOrderSummary or all checkout gates met)
  if (
    hasShowSummary ||
    (flow?.inCheckout && flow.hasSeenSummary && stateUpper === "FINAL_SUMMARY") ||
    (stateUpper === "FINAL_SUMMARY" &&
      Boolean(
        ("needsConfirmation" in response && response.needsConfirmation) ||
          ("hasSeenSummary" in response && response.hasSeenSummary)
      ))
  ) {
    return {
      type: "order_summary",
      openedAt: nowMs,
      revision: nextRevision(currentStage, "order_summary"),
    };
  }

  // 5. Interactive Checkout Details Modal (order_type -> customer_info -> payment)
  const wantsModal =
    "requestCustomerModal" in response && Boolean(response.requestCustomerModal);
  if (flow?.inCheckout === true || CHECKOUT_STATES.has(stateUpper) || wantsModal) {
    const step = deriveCheckoutDetailsStep(flow, stateUpper);
    return {
      type: "checkout_details",
      step,
      openedAt: currentStage.type === "checkout_details" ? currentStage.openedAt : nowMs,
      revision: nextRevision(currentStage, "checkout_details"),
    };
  }

  // 6. All customization cards just finished (celebration handled by VoiceCustomizationOverlay timer)
  if (queue.length > 0 && queue.every((q) => q.status === "completed")) {
    return {
      type: "voice_cards",
      openedAt: currentStage.type === "voice_cards" ? currentStage.openedAt : nowMs,
    };
  }

  return { type: "none" };
}
