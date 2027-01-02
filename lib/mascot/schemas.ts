import { z } from "zod";
import type {
  MascotCartItemSnapshot,
  MascotChatRequest,
  MascotChatResponse,
  MascotErrorCode,
  MascotHistoryTurn,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  MascotSttResponse,
  MascotToolCall,
} from "@/types/mascot";

/**
 * Strict Indian 10-digit mobile number pattern (starts with 6-9).
 */
export const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

export const MascotMoodSchema = z.enum([
  "idle",
  "greeting",
  "listening",
  "thinking",
  "speaking",
  "happy_cart",
  "order_confirmed",
  "confused",
  "error_offline",
]);

export const MascotOrderTypeSchema = z.enum(["DINE_IN", "PICKUP", "DELIVERY"]);

export const MascotPaymentMethodSchema = z.enum([
  "COUNTER_CASH_OR_UPI",
  "COD",
  "UPI_ON_DELIVERY",
  "PICKUP_PAY_AT_COUNTER",
  "PICKUP_PAY_NOW_UPI_NUMBER",
]);

export const CheckoutFlowStateSchema = z.object({
  inCheckout: z.boolean(),
  orderTypeConfirmed: z.boolean(),
  orderType: MascotOrderTypeSchema.nullable(),
  customerInfoCollected: z.boolean(),
  paymentMethodConfirmed: z.boolean(),
  paymentMethod: MascotPaymentMethodSchema.nullable(),
  hasSeenSummary: z.boolean(),
});

export const ConversationStateSchema = z.enum([
  "GREETING",
  "BROWSING",
  "ITEM_CUSTOMIZATION",
  "CART_UPDATED",
  "CHECKOUT_TYPE",
  "COLLECT_CUSTOMER_INFO",
  "FINAL_SUMMARY",
  "ORDER_SUBMITTED",
]);

export const MascotErrorCodeSchema = z.enum([
  "MIC_PERMISSION_DENIED",
  "EMPTY_AUDIO",
  "AUDIO_TOO_LONG",
  "STT_TIMEOUT",
  "SARVAM_QUOTA_EXCEEDED",
  "GEMINI_RATE_LIMITED",
  "NETWORK_ERROR",
  "VALIDATION_FAILED",
  "SESSION_LIMIT_REACHED",
  "ORDER_FAILED",
]);

export const MascotAddOnItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  price: z.number().finite().min(0),
  quantity: z.number().int().min(1).max(20),
});

export const MascotCartItemSnapshotSchema = z.object({
  cartItemId: z.string().min(1),
  menuItemId: z.string().min(1),
  name: z.string().min(1),
  variantId: z.string().min(1).optional(),
  variantName: z.string().min(1).optional(),
  addOns: z.array(MascotAddOnItemSchema),
  quantity: z.number().int().min(1).max(50),
  unitPrice: z.number().finite().min(0),
  totalPrice: z.number().finite().min(0),
});

export const MascotHistoryTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(2000),
});

export const MascotQuickChipSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1).max(60),
  value: z.string().min(1).max(200),
});

// ── Individual Tool Call Payload Schemas ──

export const FilterMenuArgsSchema = z.object({
  categorySlug: z.string().min(1).optional(),
  categoryName: z.string().min(1).optional(),
  searchQuery: z.string().min(1).optional(),
  isVeg: z.boolean().optional(),
  maxPrice: z.number().finite().positive().optional(),
});

export const OpenItemOptionsArgsSchema = z.object({
  menuItemId: z.string().min(1),
  itemName: z.string().min(1),
});

export const AddToCartArgsSchema = z.object({
  menuItemId: z.string().min(1),
  itemName: z.string().min(1),
  variantId: z.string().min(1).optional(),
  variantName: z.string().min(1).optional(),
  addOns: z.array(MascotAddOnItemSchema).optional(),
  quantity: z.number().int().min(1).max(20),
  authoritativeUnitPrice: z.number().finite().min(0),
});

export const UpdateCartItemArgsSchema = z.object({
  cartItemId: z.string().min(1),
  quantity: z.number().int().min(0).max(50),
});

export const RemoveFromCartArgsSchema = z.object({
  cartItemId: z.string().min(1),
});

export const SetOrderTypeArgsSchema = z.object({
  orderType: MascotOrderTypeSchema,
  paymentMethod: MascotPaymentMethodSchema.optional(),
});

export const ClearCartArgsSchema = z.object({
  reason: z.string().max(120).optional(),
});

export const ShowOrderSummaryArgsSchema = z.record(z.string(), z.never());

export const OpenCartArgsSchema = z.object({
  highlightLatest: z.boolean().optional(),
});

export const CloseCartArgsSchema = z.record(z.string(), z.never());

export const SetCustomerInfoArgsSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Invalid 10-digit Indian mobile number").optional(),
  deliveryAddress: z.string().trim().min(5).max(500).optional(),
  orderType: MascotOrderTypeSchema.optional(),
  paymentMethod: MascotPaymentMethodSchema.optional(),
});

export const RequestDeliveryLocationArgsSchema = z.record(z.string(), z.never());

export const RequestOrderConfirmationArgsSchema = z.object({
  summaryReadBack: z.boolean(),
});

export const MascotInputSourceSchema = z.enum(["voice", "text", "chip"]);

export const QueuedAddOnSelectionSchema = z.object({
  addOnId: z.string().min(1),
  name: z.string().min(1),
  quantity: z.number().int().min(1).max(5),
  unitPrice: z.number().finite().min(0),
  lineTotal: z.number().finite().min(0),
});

export const CustomizationQueueItemSchema = z.object({
  queueItemId: z.string().min(1),
  menuItemId: z.string().min(1),
  itemName: z.string().min(1),
  itemQuantity: z.number().int().min(1).max(20),
  selectedVariantId: z.string().min(1).nullable(),
  selectedVariantName: z.string().min(1).nullable(),
  availableVariants: z.array(
    z.object({
      id: z.string().min(1),
      name: z.string().min(1),
      fullPrice: z.number().finite().min(0),
    })
  ),
  selectedAddOns: z.array(QueuedAddOnSelectionSchema),
  availableAddOnsForCurrentVariant: z.array(
    z.object({
      addOnId: z.string().min(1),
      name: z.string().min(1),
      addonGroup: z.string().nullable().optional(),
      unitPrice: z.number().finite().min(0),
    })
  ),
  needsVariant: z.boolean(),
  needsAddOnCheck: z.boolean(),
  authoritativeUnitPrice: z.number().finite().min(0),
  authoritativeLineTotal: z.number().finite().min(0),
  status: z.enum(["pending", "active", "completed"]),
});

export const ModifyCartItemAddOnsArgsSchema = z.object({
  cartItemId: z.string().min(1).optional(),
  menuItemId: z.string().min(1).optional(),
  operations: z
    .array(
      z.object({
        action: z.enum(["add", "remove", "set_quantity"]),
        addOnId: z.string().min(1),
        name: z.string().min(1).optional(),
        price: z.number().finite().min(0).optional(),
        quantity: z.number().int().min(0).max(5).optional(),
      })
    )
    .min(1),
});

export const ReplaceCartItemArgsSchema = z.object({
  oldCartItemId: z.string().min(1).optional(),
  oldMenuItemId: z.string().min(1).optional(),
  newMenuItemId: z.string().min(1),
  newItemName: z.string().min(1).optional(),
  newVariantId: z.string().min(1).nullable().optional(),
  newVariantName: z.string().min(1).nullable().optional(),
  newAddOns: z
    .array(
      z.object({
        id: z.string().min(1).optional(),
        addOnId: z.string().min(1).optional(),
        name: z.string().min(1).optional(),
        price: z.number().finite().min(0).optional(),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
  newQuantity: z.number().int().min(1).max(20).optional(),
  newAuthoritativeUnitPrice: z.number().finite().min(0).optional(),
});

export const RecommendedItemMemorySchema = z.object({
  menuItemId: z.string().min(1),
  itemName: z.string().min(1),
  variantId: z.string().min(1).nullable().optional(),
  variantName: z.string().min(1).nullable().optional(),
  suggestedAddOns: z
    .array(
      z.object({
        addOnId: z.string().min(1),
        name: z.string().min(1),
        quantity: z.number().int().min(1).max(5),
      })
    )
    .optional(),
  hasAddOns: z.boolean(),
  addOnCount: z.number().int().min(0),
  startingPrice: z.number().finite().min(0),
  reason: z.string().max(80).optional(),
});

export const SessionWorkingMemorySchema = z.object({
  lastRecommendedItems: z.array(RecommendedItemMemorySchema).max(4),
  lastDisplayedCategory: z.string().max(120).nullable().optional(),
  lastSearchQuery: z.string().max(120).nullable().optional(),
  userPreferences: z.object({
    wantsMultipleAddOns: z.boolean().optional(),
    preferredSize: z.enum(["small", "medium", "large"]).nullable().optional(),
    pricePreference: z.enum(["most_expensive", "cheapest"]).nullable().optional(),
    dietaryNote: z.string().max(80).nullable().optional(),
  }),
  lastCartMutation: z
    .object({
      action: z.enum(["add", "replace", "remove", "modify_addons", "update_qty"]),
      oldItemName: z.string().max(150).optional(),
      newItemName: z.string().max(150).optional(),
      turnNumber: z.number().int().min(0),
    })
    .nullable()
    .optional(),
  rollingContextNotes: z.array(z.string().max(180)).max(6),
});

export const OrderMultipleItemsArgsSchema = z.object({
  items: z
    .array(
      z.object({
        menuItemId: z.string().min(1).optional(),
        itemName: z.string().min(1),
        quantity: z.number().int().min(1).max(20).default(1),
        variantName: z.string().min(1).nullable().optional(),
        addOns: z
          .array(
            z.object({
              name: z.string().min(1),
              quantity: z.number().int().min(1).max(5).optional(),
            })
          )
          .optional(),
        explicitNoAddOns: z.boolean().optional(),
      })
    )
    .min(1)
    .max(10),
});

export const ReconciledCartSummarySchema = z.object({
  items: z.array(MascotCartItemSnapshotSchema),
  itemCount: z.number().int().min(0),
  subtotal: z.number().finite().min(0),
});

export const ResolveMenuCriteriaOrderArgsSchema = z.object({
  category: z.string().min(1).optional(),
  itemSort: z.enum(["most_expensive", "cheapest"]).optional(),
  variantPreference: z
    .enum(["most_expensive", "cheapest", "small", "medium", "large"])
    .optional(),
  requireAddOnsAvailable: z.boolean().optional(),
  minAddOnCount: z.number().int().min(1).max(20).optional(),
  addOnSelection: z
    .object({
      mode: z.enum(["most_expensive", "cheapest", "all", "named"]),
      count: z.number().int().min(1).max(10).optional(),
      names: z.array(z.string().min(1)).optional(),
      quantity: z.number().int().min(1).max(5),
    })
    .optional(),
  itemQuantity: z.number().int().min(1).max(20).optional(),
  action: z.enum(["recommend", "add_to_cart", "queue_customize"]),
});

export const SubmitOrderToPOSArgsSchema = z.object({
  userConfirmed: z.literal(true),
  idempotencyKey: z.string().min(8).max(128),
});

export const MascotToolCallSchema = z.discriminatedUnion("name", [
  z.object({ name: z.literal("filterMenu"), args: FilterMenuArgsSchema }),
  z.object({ name: z.literal("openItemOptions"), args: OpenItemOptionsArgsSchema }),
  z.object({ name: z.literal("addToCart"), args: AddToCartArgsSchema }),
  z.object({ name: z.literal("updateCartItem"), args: UpdateCartItemArgsSchema }),
  z.object({ name: z.literal("removeFromCart"), args: RemoveFromCartArgsSchema }),
  z.object({ name: z.literal("setOrderType"), args: SetOrderTypeArgsSchema }),
  z.object({ name: z.literal("clearCart"), args: ClearCartArgsSchema }),
  z.object({ name: z.literal("openCart"), args: OpenCartArgsSchema }),
  z.object({ name: z.literal("closeCart"), args: CloseCartArgsSchema }),
  z.object({ name: z.literal("showOrderSummary"), args: ShowOrderSummaryArgsSchema }),
  z.object({ name: z.literal("setCustomerInfo"), args: SetCustomerInfoArgsSchema }),
  z.object({ name: z.literal("requestDeliveryLocation"), args: RequestDeliveryLocationArgsSchema }),
  z.object({ name: z.literal("requestOrderConfirmation"), args: RequestOrderConfirmationArgsSchema }),
  z.object({ name: z.literal("modifyCartItemAddOns"), args: ModifyCartItemAddOnsArgsSchema }),
  z.object({ name: z.literal("replaceCartItem"), args: ReplaceCartItemArgsSchema }),
  z.object({ name: z.literal("orderMultipleItems"), args: OrderMultipleItemsArgsSchema }),
  z.object({ name: z.literal("resolveMenuCriteriaOrder"), args: ResolveMenuCriteriaOrderArgsSchema }),
  z.object({ name: z.literal("submitOrderToPOS"), args: SubmitOrderToPOSArgsSchema }),
]);

// ── API Request / Response Schemas ──

export const MascotChatRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  transcript: z.string().max(1000),
  inputSource: MascotInputSourceSchema.optional(),
  history: z.array(MascotHistoryTurnSchema).max(12),
  cartSnapshot: z.array(MascotCartItemSnapshotSchema),
  customizationQueue: z.array(CustomizationQueueItemSchema).max(12).optional(),
  categoryPickers: z
    .array(
      z.object({
        pickerId: z.string().min(1).max(80),
        categorySlug: z.string().min(1).max(60),
        title: z.string().min(1).max(80),
        quantity: z.number().int().min(1).max(20),
        options: z
          .array(
            z.object({
              menuItemId: z.string().min(1).max(100),
              name: z.string().min(1).max(160),
              startingPrice: z.number().finite().min(0),
              isVeg: z.boolean(),
              requiresCustomization: z.boolean(),
            })
          )
          .max(12),
      })
    )
    .max(6)
    .optional(),
  workingMemory: SessionWorkingMemorySchema.optional(),
  checkoutFlow: CheckoutFlowStateSchema.optional(),
  confirmationToken: z.string().max(160).optional(),
  customerContext: z.object({
    savedName: z.string().max(100).optional(),
    name: z.string().max(100).optional(),
    phone: z.string().max(20).optional(),
    orderType: MascotOrderTypeSchema.optional(),
    paymentMethod: MascotPaymentMethodSchema.optional(),
    hasDeliveryGps: z.boolean(),
    coordinates: z
      .object({
        lat: z.number().finite(),
        lng: z.number().finite(),
      })
      .optional(),
    deliveryAddress: z.string().max(500).optional(),
    currentPage: z.string().max(200),
    hasSeenSummary: z.boolean(),
  }),
});

export const MascotChatResponseSchema = z.object({
  replyTextHindi: z.string().max(1000),
  displayText: z.string().max(1000),
  mood: MascotMoodSchema,
  toolCalls: z.array(MascotToolCallSchema),
  quickChips: z.array(MascotQuickChipSchema).max(6),
  needsConfirmation: z.boolean(),
  customizationQueue: z.array(CustomizationQueueItemSchema).max(12).optional(),
  categoryPickers: z
    .array(
      z.object({
        pickerId: z.string().min(1).max(80),
        categorySlug: z.string().min(1).max(60),
        title: z.string().min(1).max(80),
        quantity: z.number().int().min(1).max(20),
        options: z
          .array(
            z.object({
              menuItemId: z.string().min(1).max(100),
              name: z.string().min(1).max(160),
              startingPrice: z.number().finite().min(0),
              isVeg: z.boolean(),
              requiresCustomization: z.boolean(),
            })
          )
          .max(12),
      })
    )
    .max(6)
    .optional(),
  workingMemory: SessionWorkingMemorySchema.optional(),
  checkoutFlow: CheckoutFlowStateSchema.optional(),
  reconciledCart: ReconciledCartSummarySchema.optional(),
  confirmationToken: z.string().max(160).optional(),
  dryRunOrderNumber: z.string().max(64).optional(),
  errorCode: MascotErrorCodeSchema.optional(),
  latencyMs: z.number().finite().min(0),
});

export const MascotSttResponseSchema = z.object({
  transcript: z.string(),
  empty: z.boolean().optional(),
  languageCode: z.string().optional(),
  errorCode: MascotErrorCodeSchema.optional(),
  latencyMs: z.number().finite().min(0),
});

// ── Inferred Types ──

export type MascotMoodValue = z.infer<typeof MascotMoodSchema>;
export type MascotOrderTypeValue = z.infer<typeof MascotOrderTypeSchema>;
export type ConversationState = z.infer<typeof ConversationStateSchema>;
export type MascotErrorCodeValue = z.infer<typeof MascotErrorCodeSchema>;
export type MascotCartItemSnapshotValue = z.infer<typeof MascotCartItemSnapshotSchema>;
export type MascotHistoryTurnValue = z.infer<typeof MascotHistoryTurnSchema>;
export type MascotQuickChipValue = z.infer<typeof MascotQuickChipSchema>;
export type FilterMenuArgs = z.infer<typeof FilterMenuArgsSchema>;
export type OpenItemOptionsArgs = z.infer<typeof OpenItemOptionsArgsSchema>;
export type AddToCartArgs = z.infer<typeof AddToCartArgsSchema>;
export type UpdateCartItemArgs = z.infer<typeof UpdateCartItemArgsSchema>;
export type RemoveFromCartArgs = z.infer<typeof RemoveFromCartArgsSchema>;
export type SetOrderTypeArgs = z.infer<typeof SetOrderTypeArgsSchema>;
export type ShowOrderSummaryArgs = z.infer<typeof ShowOrderSummaryArgsSchema>;
export type SetCustomerInfoArgs = z.infer<typeof SetCustomerInfoArgsSchema>;
export type RequestDeliveryLocationArgs = z.infer<typeof RequestDeliveryLocationArgsSchema>;
export type RequestOrderConfirmationArgs = z.infer<typeof RequestOrderConfirmationArgsSchema>;
export type SubmitOrderToPOSArgs = z.infer<typeof SubmitOrderToPOSArgsSchema>;
export type MascotToolCallValue = z.infer<typeof MascotToolCallSchema>;
export type MascotChatRequestValue = z.infer<typeof MascotChatRequestSchema>;
export type MascotChatResponseValue = z.infer<typeof MascotChatResponseSchema>;
export type MascotSttResponseValue = z.infer<typeof MascotSttResponseSchema>;

// ── Compile-Time Alignment Checks Against Locked @/types/mascot ──
type AssertAssignable<T extends U, U> = T;
export type _CheckMood = AssertAssignable<MascotMoodValue, MascotMood>;
export type _CheckOrderType = AssertAssignable<MascotOrderTypeValue, MascotOrderType>;
export type _CheckErrorCode = AssertAssignable<MascotErrorCodeValue, MascotErrorCode>;
export type _CheckCartItem = AssertAssignable<MascotCartItemSnapshotValue, MascotCartItemSnapshot>;
export type _CheckHistory = AssertAssignable<MascotHistoryTurnValue, MascotHistoryTurn>;
export type _CheckQuickChip = AssertAssignable<MascotQuickChipValue, MascotQuickChip>;
export type _CheckToolCall = AssertAssignable<MascotToolCallValue, MascotToolCall>;
export type _CheckChatRequest = AssertAssignable<MascotChatRequestValue, MascotChatRequest>;
export type _CheckChatResponse = AssertAssignable<MascotChatResponseValue, MascotChatResponse>;
export type _CheckSttResponse = AssertAssignable<MascotSttResponseValue, MascotSttResponse>;
