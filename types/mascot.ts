export type MascotMood =
  | "idle"            // Rive mood = 0
  | "greeting"        // Rive mood = 1
  | "listening"       // Rive mood = 2
  | "thinking"        // Rive mood = 3
  | "speaking"        // Rive mood = 4
  | "happy_cart"      // Rive mood = 5
  | "order_confirmed" // Rive mood = 6
  | "confused"        // Rive mood = 7
  | "error_offline";  // Rive mood = 8

export const MASCOT_MOOD_INDEX: Record<MascotMood, number> = {
  idle: 0,
  greeting: 1,
  listening: 2,
  thinking: 3,
  speaking: 4,
  happy_cart: 5,
  order_confirmed: 6,
  confused: 7,
  error_offline: 8,
};

export type MascotOrderType = "DINE_IN" | "PICKUP" | "DELIVERY";

export type MascotPaymentMethod =
  | "COUNTER_CASH_OR_UPI"
  | "COD"
  | "UPI_ON_DELIVERY"
  | "PICKUP_PAY_AT_COUNTER"
  | "PICKUP_PAY_NOW_UPI_NUMBER";

export interface CheckoutFlowState {
  inCheckout: boolean;
  orderTypeConfirmed: boolean;
  orderType: MascotOrderType | null;
  customerInfoCollected: boolean;
  paymentMethodConfirmed: boolean;
  paymentMethod: MascotPaymentMethod | null;
  hasSeenSummary: boolean;
}

export type MascotErrorCode =
  | "MIC_PERMISSION_DENIED"
  | "EMPTY_AUDIO"
  | "AUDIO_TOO_LONG"
  | "STT_TIMEOUT"
  | "SARVAM_QUOTA_EXCEEDED"
  | "GEMINI_RATE_LIMITED"
  | "NETWORK_ERROR"
  | "VALIDATION_FAILED"
  | "SESSION_LIMIT_REACHED"
  | "ORDER_FAILED";

export interface MascotCartItemSnapshot {
  cartItemId: string;
  menuItemId: string;
  name: string;
  variantId?: string;
  variantName?: string;
  addOns: Array<{ id: string; name: string; price: number; quantity: number }>;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface MascotHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface MascotQuickChip {
  id: string;
  label: string;       // Short button text (e.g. "🍕 Pizza")
  value: string;       // Sent as transcript when tapped
}

export type MascotInputSource = "voice" | "text" | "chip";

export interface MascotQueuedAddOnSelection {
  addOnId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface MascotCustomizationQueueItem {
  queueItemId: string;
  menuItemId: string;
  itemName: string;
  itemQuantity: number;
  selectedVariantId: string | null;
  selectedVariantName: string | null;
  availableVariants: Array<{ id: string; name: string; fullPrice: number }>;
  selectedAddOns: MascotQueuedAddOnSelection[];
  availableAddOnsForCurrentVariant: Array<{
    addOnId: string;
    name: string;
    addonGroup?: string | null;
    unitPrice: number;
  }>;
  needsVariant: boolean;
  needsAddOnCheck: boolean;
  authoritativeUnitPrice: number;
  authoritativeLineTotal: number;
  status: "pending" | "active" | "completed";
}

export interface MascotAddOnOperation {
  action: "add" | "remove" | "set_quantity";
  addOnId: string;
  name?: string;
  price?: number;
  quantity?: number;
}

export interface MascotReplaceCartItemArgs {
  oldCartItemId?: string;
  oldMenuItemId?: string;
  newMenuItemId: string;
  newItemName?: string;
  newVariantId?: string | null;
  newVariantName?: string | null;
  newAddOns?: Array<{ id?: string; addOnId?: string; name?: string; price?: number; quantity: number }>;
  newQuantity?: number;
  newAuthoritativeUnitPrice?: number;
}

export interface RecommendedItemMemory {
  menuItemId: string;
  itemName: string;
  variantId?: string | null;
  variantName?: string | null;
  suggestedAddOns?: Array<{ addOnId: string; name: string; quantity: number }>;
  hasAddOns: boolean;
  addOnCount: number;
  startingPrice: number;
  reason?: string;
}

export interface PendingOfferMemory {
  requestedName: string;
  suggestedItem: {
    menuItemId: string;
    itemName: string;
    startingPrice: number;
  };
}

export interface SessionWorkingMemory {
  lastRecommendedItems: RecommendedItemMemory[];
  pendingOffer?: PendingOfferMemory | null;
  lastDisplayedCategory?: string | null;
  lastSearchQuery?: string | null;
  userPreferences: {
    wantsMultipleAddOns?: boolean;
    preferredSize?: "small" | "medium" | "large" | null;
    pricePreference?: "most_expensive" | "cheapest" | null;
    dietaryNote?: string | null;
  };
  lastCartMutation?: {
    action: "add" | "replace" | "remove" | "modify_addons" | "update_qty";
    oldItemName?: string;
    newItemName?: string;
    turnNumber: number;
  } | null;
  rollingContextNotes: string[];
}

export interface MascotOrderMultipleItemsItem {
  menuItemId?: string;
  itemName: string;
  quantity: number;
  variantName?: string | null;
  addOns?: Array<{ name: string; quantity?: number }>;
  explicitNoAddOns?: boolean;
}

export interface MascotReconciledCartSummary {
  items: MascotCartItemSnapshot[];
  itemCount: number;
  subtotal: number;
}

export interface MascotMenuCriteriaArgs {
  category?: string;
  itemSort?: "most_expensive" | "cheapest";
  variantPreference?: "most_expensive" | "cheapest" | "small" | "medium" | "large";
  requireAddOnsAvailable?: boolean;
  minAddOnCount?: number;
  addOnSelection?: {
    mode: "most_expensive" | "cheapest" | "all" | "named";
    count?: number;
    names?: string[];
    quantity: number;
  };
  itemQuantity?: number;
  action: "recommend" | "add_to_cart" | "queue_customize";
}

// ── Exact Tool Calls Returned by Track A (/api/mascot/chat) ──
export type MascotToolCall =
  | {
      name: "filterMenu";
      args: {
        categorySlug?: string;
        categoryName?: string;
        searchQuery?: string;
        isVeg?: boolean;
        maxPrice?: number;
      };
    }
  | {
      name: "openItemOptions";
      args: {
        menuItemId: string;
        itemName: string;
      };
    }
  | {
      name: "addToCart";
      args: {
        menuItemId: string;
        itemName: string;
        variantId?: string;
        variantName?: string;
        addOns?: Array<{ id: string; name: string; price: number; quantity: number }>;
        quantity: number;
        authoritativeUnitPrice: number; // Always resolved server-side from DB!
      };
    }
  | {
      name: "updateCartItem";
      args: { cartItemId: string; quantity: number };
    }
  | {
      name: "removeFromCart";
      args: { cartItemId: string };
    }
  | {
      name: "setOrderType";
      args: { orderType: MascotOrderType; paymentMethod?: MascotPaymentMethod };
    }
  | {
      name: "clearCart";
      args: { reason?: string };
    }
  | {
      name: "showOrderSummary";
      args: Record<string, never>;
    }
  | {
      name: "openCart";
      args: { highlightLatest?: boolean };
    }
  | {
      name: "closeCart";
      args: Record<string, never>;
    }
  | {
      name: "setCustomerInfo";
      args: {
        name?: string;
        phone?: string; // Validated 10-digit Indian mobile (^[6-9]\d{9}$)
        deliveryAddress?: string;
        orderType?: MascotOrderType;
        paymentMethod?: MascotPaymentMethod;
      };
    }
  | {
      name: "requestDeliveryLocation";
      args: Record<string, never>;
    }
  | {
      name: "requestOrderConfirmation";
      args: { summaryReadBack: boolean };
    }
  | {
      name: "modifyCartItemAddOns";
      args: {
        cartItemId?: string;
        menuItemId?: string;
        operations: MascotAddOnOperation[];
      };
    }
  | {
      name: "replaceCartItem";
      args: MascotReplaceCartItemArgs;
    }
  | {
      name: "orderMultipleItems";
      args: { items: MascotOrderMultipleItemsItem[] };
    }
  | {
      name: "resolveMenuCriteriaOrder";
      args: MascotMenuCriteriaArgs;
    }
  | {
      name: "submitOrderToPOS";
      args: {
        userConfirmed: true;
        idempotencyKey: string;
      };
    };

// ── API Contracts ──
export interface MascotCategoryPickerOption {
  menuItemId: string;
  name: string;
  startingPrice: number;
  isVeg: boolean;
  requiresCustomization: boolean;
}

export interface MascotCategoryPickerCard {
  pickerId: string;
  categorySlug: string;
  title: string;
  quantity: number;
  options: MascotCategoryPickerOption[];
}

export interface MascotChatRequest {
  sessionId: string;
  transcript: string;
  inputSource?: MascotInputSource; // Only "chip" triggers keyword fast-path!
  history: MascotHistoryTurn[]; // Max last 12 turns
  cartSnapshot: MascotCartItemSnapshot[];
  customizationQueue?: MascotCustomizationQueueItem[];
  categoryPickers?: MascotCategoryPickerCard[];
  workingMemory?: SessionWorkingMemory;
  checkoutFlow?: CheckoutFlowState;
  confirmationToken?: string;
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    orderType?: MascotOrderType;
    paymentMethod?: MascotPaymentMethod;
    hasDeliveryGps: boolean;
    coordinates?: { lat: number; lng: number };
    deliveryAddress?: string;
    currentPage: string;
    hasSeenSummary: boolean;
  };
}

export interface MascotChatResponse {
  replyTextHindi: string;       // Clean Devanagari sent to Sarvam TTS
  displayText: string;          // Caption shown in MascotCaptions
  mood: MascotMood;
  state?: string;               // Authoritative state mirror (e.g. VIEWING_CART, CHECKOUT_TYPE, COLLECT_CUSTOMER_INFO, FINAL_SUMMARY)
  toolCalls: MascotToolCall[];
  quickChips: MascotQuickChip[];
  needsConfirmation: boolean;
  customizationQueue?: MascotCustomizationQueueItem[];
  categoryPickers?: MascotCategoryPickerCard[];
  workingMemory?: SessionWorkingMemory;
  checkoutFlow?: CheckoutFlowState;
  reconciledCart?: MascotReconciledCartSummary;
  confirmationToken?: string;
  dryRunOrderNumber?: string;
  errorCode?: MascotErrorCode;
  latencyMs: number;
}

export interface MascotSttResponse {
  transcript: string;
  empty?: boolean;
  languageCode?: string;
  errorCode?: MascotErrorCode;
  latencyMs: number;
}

// ── Props Passed by Track C into Track B Components ──
export interface MascotStageProps {
  mood: MascotMood;
  mouthOpen: number;      // 0..100
  isMicActive: boolean;
  useFallbackSvg?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}
