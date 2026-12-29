import { cartPlanSchema, cartEditSchema, focusSchema, lastDeletedSchema } from "./cartPlanSchema";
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
});

export const ShowOrderSummaryArgsSchema = z.record(z.string(), z.never());

export const SetCustomerInfoArgsSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  phone: z.string().regex(INDIAN_MOBILE_REGEX, "Invalid 10-digit Indian mobile number").optional(),
  deliveryAddress: z.string().trim().min(5).max(500).optional(),
  orderType: MascotOrderTypeSchema.optional(),
});

export const RequestDeliveryLocationArgsSchema = z.record(z.string(), z.never());

export const RequestOrderConfirmationArgsSchema = z.object({
  summaryReadBack: z.boolean(),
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
  z.object({ name: z.literal("showOrderSummary"), args: ShowOrderSummaryArgsSchema }),
  z.object({ name: z.literal("setCustomerInfo"), args: SetCustomerInfoArgsSchema }),
  z.object({ name: z.literal("requestDeliveryLocation"), args: RequestDeliveryLocationArgsSchema }),
  z.object({ name: z.literal("requestOrderConfirmation"), args: RequestOrderConfirmationArgsSchema }),
  z.object({ name: z.literal("submitOrderToPOS"), args: SubmitOrderToPOSArgsSchema }),
]);

// ── API Request / Response Schemas ──

export const MascotChatRequestSchema = z.object({
  sessionId: z.string().min(1).max(128),
  transcript: z.string().max(1000),
  journey: z.object({
    cartId: z.uuid(),
    turnId: z.uuid().optional(),
    plan: cartPlanSchema.optional(),
    focus: focusSchema.optional(),
    lastDeleted: lastDeletedSchema.optional(),
    pending: z.enum(["checkout", "confirm", "details", "other"]),
    quote: z.string().max(100).optional(),
    changed: z.boolean(),
    fee: z.number().nonnegative(),
    coordinates: z.object({ lat: z.number(), lng: z.number() }).optional(),
    references: z.array(z.string().max(128)).max(8),
    lastCartId: z.uuid().optional(),
    activeItemId: z.string().max(128).optional(),
    preferences: z.array(z.string().max(120)).max(3),
  }).optional(),
  history: z.array(MascotHistoryTurnSchema).max(12),
  cartSnapshot: z.array(MascotCartItemSnapshotSchema),
  customerContext: z.object({
    savedName: z.string().max(100).optional(),
    name: z.string().max(100).optional(),
    phone: z.string().max(20).optional(),
    orderType: MascotOrderTypeSchema.optional(),
    hasDeliveryGps: z.boolean(),
    deliveryAddress: z.string().max(500).optional(),
    currentPage: z.string().max(200),
    hasSeenSummary: z.boolean(),
  }),
});

export const MascotChatResponseSchema = z.object({
  plan: cartPlanSchema.optional(),
  edit: cartEditSchema.optional(),
  replyTextHindi: z.string().max(1000),
  displayText: z.string().max(1000),
  mood: MascotMoodSchema,
  toolCalls: z.array(MascotToolCallSchema),
  quickChips: z.array(MascotQuickChipSchema).max(6),
  needsConfirmation: z.boolean(),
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
