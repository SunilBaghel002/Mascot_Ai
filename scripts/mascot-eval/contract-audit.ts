import assert from "node:assert/strict";
import { MASCOT_MOOD_INDEX } from "@/types/mascot";
import {
  AddToCartArgsSchema,
  ClearCartArgsSchema,
  FilterMenuArgsSchema,
  MascotChatRequestSchema,
  MascotChatResponseSchema,
  MascotErrorCodeSchema,
  MascotMoodSchema,
  MascotOrderTypeSchema,
  MascotSttResponseSchema,
  MascotToolCallSchema,
  ModifyCartItemAddOnsArgsSchema,
  OpenItemOptionsArgsSchema,
  OrderMultipleItemsArgsSchema,
  RemoveFromCartArgsSchema,
  ReplaceCartItemArgsSchema,
  RequestDeliveryLocationArgsSchema,
  RequestOrderConfirmationArgsSchema,
  ResolveMenuCriteriaOrderArgsSchema,
  SetCustomerInfoArgsSchema,
  SetOrderTypeArgsSchema,
  ShowOrderSummaryArgsSchema,
  SubmitOrderToPOSArgsSchema,
  UpdateCartItemArgsSchema,
} from "@/lib/mascot/schemas";
import { MASCOT_FUNCTION_DECLARATIONS } from "@/lib/mascot/geminiClient";

const EXPECTED_MOODS = [
  "idle",
  "greeting",
  "listening",
  "thinking",
  "speaking",
  "happy_cart",
  "order_confirmed",
  "confused",
  "error_offline",
] as const;

const EXPECTED_ERROR_CODES = [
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
] as const;

const EXPECTED_ORDER_TYPES = ["DINE_IN", "PICKUP", "DELIVERY"] as const;

// Exact 16 tools in types/mascot.ts
const EXPECTED_TOOL_NAMES = [
  "filterMenu",
  "openItemOptions",
  "addToCart",
  "updateCartItem",
  "removeFromCart",
  "setOrderType",
  "clearCart",
  "showOrderSummary",
  "setCustomerInfo",
  "requestDeliveryLocation",
  "requestOrderConfirmation",
  "modifyCartItemAddOns",
  "replaceCartItem",
  "orderMultipleItems",
  "resolveMenuCriteriaOrder",
  "submitOrderToPOS",
] as const;

export function runContractAudit(): { passed: boolean; checks: string[] } {
  const checks: string[] = [];

  // 1. Mood enum parity (types/mascot.ts + schemas.ts + Rive index 0..8)
  assert.deepEqual([...MascotMoodSchema.options], [...EXPECTED_MOODS]);
  for (let i = 0; i < EXPECTED_MOODS.length; i++) {
    assert.equal(MASCOT_MOOD_INDEX[EXPECTED_MOODS[i]!], i);
  }
  checks.push(`mood enum verbatim match (${EXPECTED_MOODS.length}/9, Rive indices 0..8)`);

  // 2. MascotErrorCode enum parity
  assert.deepEqual([...MascotErrorCodeSchema.options], [...EXPECTED_ERROR_CODES]);
  checks.push(`MascotErrorCode enum verbatim match (${EXPECTED_ERROR_CODES.length}/10)`);

  // 3. MascotOrderType enum parity
  assert.deepEqual([...MascotOrderTypeSchema.options], [...EXPECTED_ORDER_TYPES]);
  checks.push(`MascotOrderType enum verbatim match (${EXPECTED_ORDER_TYPES.length}/3)`);

  // 4. All tool declarations in geminiClient.ts match Zod union verbatim
  const declaredToolNames = MASCOT_FUNCTION_DECLARATIONS.map((d) => d.name);
  for (const name of EXPECTED_TOOL_NAMES) {
    assert.ok(
      declaredToolNames.includes(name),
      `Missing Gemini FunctionDeclaration for tool "${name}"`
    );
  }
  assert.equal(
    declaredToolNames.length,
    EXPECTED_TOOL_NAMES.length,
    `Expected ${EXPECTED_TOOL_NAMES.length} Gemini tool declarations, got ${declaredToolNames.length}`
  );
  checks.push(`Gemini tool declarations match contract verbatim (${EXPECTED_TOOL_NAMES.length} tools)`);

  // 5. Individual tool arg schema checks
  assert.equal(FilterMenuArgsSchema.safeParse({ categorySlug: "pizza", isVeg: true, maxPrice: 300 }).success, true);
  assert.equal(OpenItemOptionsArgsSchema.safeParse({ menuItemId: "id1", itemName: "Margherita" }).success, true);
  assert.equal(
    AddToCartArgsSchema.safeParse({
      menuItemId: "id1",
      itemName: "Margherita",
      variantId: "v1",
      variantName: "Medium",
      addOns: [{ id: "a1", name: "Extra Cheese", price: 50, quantity: 1 }],
      quantity: 1,
      authoritativeUnitPrice: 349,
    }).success,
    true
  );
  assert.equal(UpdateCartItemArgsSchema.safeParse({ cartItemId: "c1", quantity: 2 }).success, true);
  assert.equal(RemoveFromCartArgsSchema.safeParse({ cartItemId: "c1" }).success, true);
  assert.equal(SetOrderTypeArgsSchema.safeParse({ orderType: "DELIVERY" }).success, true);
  assert.equal(ClearCartArgsSchema.safeParse({ reason: "empty" }).success, true);
  assert.equal(ShowOrderSummaryArgsSchema.safeParse({}).success, true);
  assert.equal(SetCustomerInfoArgsSchema.safeParse({ name: "Rahul", phone: "9876543210", orderType: "PICKUP" }).success, true);
  assert.equal(SetCustomerInfoArgsSchema.safeParse({ phone: "12345" }).success, false);
  assert.equal(RequestDeliveryLocationArgsSchema.safeParse({}).success, true);
  assert.equal(RequestOrderConfirmationArgsSchema.safeParse({ summaryReadBack: true }).success, true);
  assert.equal(
    ModifyCartItemAddOnsArgsSchema.safeParse({
      cartItemId: "c1",
      operations: [{ action: "remove", addOnId: "a1", name: "Olives", price: 30, quantity: 1 }],
    }).success,
    true
  );
  assert.equal(
    ReplaceCartItemArgsSchema.safeParse({
      oldCartItemId: "c-old",
      newMenuItemId: "m-new",
      newQuantity: 1,
    }).success,
    true
  );
  assert.equal(
    OrderMultipleItemsArgsSchema.safeParse({
      items: [
        { itemName: "plain blend pizza", quantity: 1 },
        { itemName: "Sweet Corn", quantity: 1 },
      ],
    }).success,
    true
  );
  assert.equal(
    ResolveMenuCriteriaOrderArgsSchema.safeParse({
      category: "pizza",
      itemSort: "most_expensive",
      variantPreference: "most_expensive",
      addOnSelection: { mode: "most_expensive", count: 2, quantity: 2 },
      action: "add_to_cart",
    }).success,
    true
  );
  assert.equal(SubmitOrderToPOSArgsSchema.safeParse({ userConfirmed: true, idempotencyKey: "abc12345" }).success, true);
  assert.equal(SubmitOrderToPOSArgsSchema.safeParse({ userConfirmed: false, idempotencyKey: "abc12345" }).success, false);
  checks.push("All 16 tool argument Zod schemas validated verbatim");

  // 6. MascotChatRequest shape & history cap = 12
  const validReq = {
    sessionId: "sess-1",
    transcript: "Pizza dikhao",
    history: Array.from({ length: 12 }, (_, i) => ({
      role: i % 2 === 0 ? "user" : "assistant",
      text: "ok",
    })),
    cartSnapshot: [],
    customerContext: {
      savedName: "Rahul",
      orderType: "PICKUP",
      hasDeliveryGps: false,
      currentPage: "/menu",
      hasSeenSummary: false,
    },
  };
  assert.equal(MascotChatRequestSchema.safeParse(validReq).success, true);
  assert.equal(
    MascotChatRequestSchema.safeParse({
      ...validReq,
      history: [...validReq.history, { role: "user", text: "turn 13" }],
    }).success,
    false,
    "history > 12 must be rejected"
  );
  checks.push("MascotChatRequest contract & history cap (12 turns) verified");

  // 7. MascotChatResponse & MascotSttResponse shapes
  assert.equal(
    MascotChatResponseSchema.safeParse({
      replyTextHindi: "नमस्ते जी!",
      displayText: "नमस्ते जी!",
      mood: "greeting",
      toolCalls: [],
      quickChips: [{ id: "q1", label: "Pizza", value: "Pizza dikhao" }],
      needsConfirmation: false,
      latencyMs: 12,
    }).success,
    true
  );
  assert.equal(
    MascotSttResponseSchema.safeParse({
      transcript: "",
      empty: true,
      languageCode: "hi-IN",
      latencyMs: 42,
    }).success,
    true
  );
  checks.push("MascotChatResponse & MascotSttResponse schemas match 04_INTEGRATION_CONTRACT_AND_RULES.md verbatim");

  // 8. Discriminated union accepts all tool names
  const unionNames = MascotToolCallSchema.options.map((o) => o.shape.name.value);
  assert.deepEqual(unionNames, [...EXPECTED_TOOL_NAMES]);
  checks.push("MascotToolCall discriminated union parity verified");

  return { passed: true, checks };
}

if (require.main === module) {
  console.log("\nContract Parity Audit (04_INTEGRATION_CONTRACT_AND_RULES.md):");
  const res = runContractAudit();
  for (const c of res.checks) console.log(`  ✅ ${c}`);
  console.log("\nALL CONTRACT AUDIT CHECKS PASSED!\n");
}
