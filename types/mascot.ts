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
      args: { orderType: MascotOrderType };
    }
  | {
      name: "showOrderSummary";
      args: Record<string, never>;
    }
  | {
      name: "setCustomerInfo";
      args: {
        name?: string;
        phone?: string; // Validated 10-digit Indian mobile (^[6-9]\d{9}$)
        deliveryAddress?: string;
        orderType?: MascotOrderType;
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
      name: "submitOrderToPOS";
      args: {
        userConfirmed: true;
        idempotencyKey: string;
      };
    };

// ── API Contracts ──
export interface MascotChatRequest {
  journey?: import("@/lib/mascot/schemas").MascotChatRequestValue["journey"];
  sessionId: string;
  transcript: string;
  history: MascotHistoryTurn[]; // Max last 12 turns
  cartSnapshot: MascotCartItemSnapshot[];
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    orderType?: MascotOrderType;
    hasDeliveryGps: boolean;
    deliveryAddress?: string;
    currentPage: string;
    hasSeenSummary: boolean;
  };
}

export interface MascotReceipt {
  orderNumber: string;
  totalAmount: number;
  status: string;
  items: string[];
}

export interface MascotChatResponse {
  plan?: import("@/lib/mascot/cartPlanSchema").PendingCartPlan;
  edit?: import("@/lib/mascot/cartPlanSchema").CartEdit;
  focus?: import("@/lib/mascot/cartPlanSchema").MascotFocus;
  clearLastDeleted?: boolean;
  receipt?: MascotReceipt;
  submittedCartId?: string;
  summary?: MascotCartItemSnapshot[];
  deliveryFee?: number;
  references?: string[];
  pending?: "checkout" | "confirm" | "details" | "other";
  preview?: boolean;
  replyTextHindi: string;       // Clean Devanagari sent to Sarvam TTS
  displayText: string;          // Caption shown in MascotCaptions
  mood: MascotMood;
  toolCalls: MascotToolCall[];
  quickChips: MascotQuickChip[];
  needsConfirmation: boolean;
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
