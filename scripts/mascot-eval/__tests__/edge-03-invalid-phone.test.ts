import assert from "node:assert/strict";
import {
  buildInvalidPhoneReplyHindi,
  normalizeHindiPhoneNumber,
} from "@/lib/mascot/normalizer";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

const EMPTY_MENU: LiveMenuContext = {
  categories: [],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:10",
    day: 1,
    hour: 16,
    minute: 10,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #3 — Invalid Phone Rejection & Re-Prompt Tests:");

  // 1. Structured failure reason classification
  const c8 = normalizeHindiPhoneNumber("98765432");
  assert.equal(c8.isValid, false);
  assert.equal(c8.reason, "TOO_SHORT");
  assert.equal(c8.digitCount, 8);
  assert.ok(buildInvalidPhoneReplyHindi(c8).includes("8 अंकों"));

  const c9 = normalizeHindiPhoneNumber("987654321");
  assert.equal(c9.isValid, false);
  assert.equal(c9.reason, "TOO_SHORT");
  assert.equal(c9.digitCount, 9);

  const c11 = normalizeHindiPhoneNumber("98765432109");
  assert.equal(c11.isValid, false);
  assert.equal(c11.reason, "TOO_LONG");
  assert.equal(c11.digitCount, 11);
  assert.ok(buildInvalidPhoneReplyHindi(c11).includes("11 अंकों"));

  for (const badStart of ["5123456789", "1234567890", "0123456789"]) {
    const r = normalizeHindiPhoneNumber(badStart);
    assert.equal(r.isValid, false);
    assert.equal(r.reason, "INVALID_START_DIGIT");
    assert.ok(buildInvalidPhoneReplyHindi(r).includes("6, 7, 8 या 9"));
  }

  const spokenBad = normalizeHindiPhoneNumber(
    "paanch do teen char paanch che saat aath nau zero"
  );
  assert.equal(spokenBad.isValid, false);
  assert.equal(spokenBad.reason, "INVALID_START_DIGIT");

  const nonNum = normalizeHindiPhoneNumber("abc xyz");
  assert.equal(nonNum.isValid, false);
  assert.equal(nonNum.reason, "NON_NUMERIC");

  // Must accept 12-digit 91 prefix cleanly
  const valid91 = normalizeHindiPhoneNumber("919876543210");
  assert.equal(valid91.isValid, true);
  assert.equal(valid91.normalized, "9876543210");
  console.log("  ✅ Structured reasons (TOO_SHORT, TOO_LONG, INVALID_START_DIGIT, NON_NUMERIC) + 91 prefix OK");

  // 2. Hard server block in validators.ts (PICKUP, DELIVERY, and DINE_IN!)
  for (const orderType of ["PICKUP", "DELIVERY", "DINE_IN"] as const) {
    const badRes = validateAndSanitizeToolCalls({
      rawToolCalls: [
        { name: "setCustomerInfo", args: { phone: "5123456789", orderType } },
        { name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: "k-12345678" } },
      ],
      liveMenu: EMPTY_MENU,
      cartSnapshot: [
        {
          cartItemId: "c1",
          menuItemId: "m1",
          name: "Margherita",
          addOns: [],
          quantity: 1,
          unitPrice: 199,
          totalPrice: 199,
        },
      ],
      sessionState: {
        sessionId: `e03-${orderType}`,
        orderType,
        hasSeenSummary: true,
        hasDeliveryGps: orderType === "DELIVERY",
        deliveryAddress: orderType === "DELIVERY" ? "Sector 15" : undefined,
      },
      transcript: "mera number 5123456789",
    });

    assert.equal(
      badRes.validatedToolCalls.some((t) => t.name === "setCustomerInfo"),
      false,
      `Invalid phone must NEVER pass setCustomerInfo on ${orderType}`
    );
    assert.ok(
      badRes.validationErrors.includes("PHONE_INVALID_START"),
      `Expected PHONE_INVALID_START on ${orderType}, got ${badRes.validationErrors}`
    );
    assert.equal(badRes.suggestedMood, "confused");
    if (orderType !== "DINE_IN") {
      assert.equal(
        badRes.validatedToolCalls.some((t) => t.name === "submitOrderToPOS"),
        false,
        `submitOrderToPOS must stay blocked on ${orderType} with invalid phone`
      );
    } else {
      assert.ok(
        badRes.rewritePromptHint?.includes("optional"),
        "DINE_IN invalid phone should remind user phone is optional"
      );
    }
  }
  console.log("  ✅ validators.ts blocks invalid phone on PICKUP/DELIVERY/DINE_IN & blocks submitOrderToPOS");

  // 3. State machine keeps COLLECT_CUSTOMER_INFO & mood:confused (blocks jump to FINAL_SUMMARY)
  const smRes = evaluateStateTransition({
    previousState: "COLLECT_CUSTOMER_INFO",
    previousHasSeenSummary: false,
    request: {
      sessionId: "e03-sm-1",
      transcript: "Mera number 98765432 hai",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "c1",
          menuItemId: "m1",
          name: "Margherita",
          addOns: [],
          quantity: 1,
          unitPrice: 199,
          totalPrice: 199,
        },
      ],
      customerContext: {
        orderType: "PICKUP",
        hasDeliveryGps: false,
        currentPage: "/menu",
        hasSeenSummary: false,
      },
    },
    response: {
      replyTextHindi: "ठीक है।",
      displayText: "Okay.",
      mood: "speaking",
      toolCalls: [{ name: "showOrderSummary", args: {} }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 50,
    },
    menuContext: EMPTY_MENU,
  });

  assert.equal(smRes.nextState, "COLLECT_CUSTOMER_INFO");
  assert.equal(smRes.hasSeenSummary, false);
  assert.equal(smRes.blockReason, "PHONE_INVALID_LENGTH");
  assert.equal(smRes.response.mood, "confused");
  assert.equal(smRes.response.toolCalls.length, 0);
  assert.ok(smRes.response.replyTextHindi.includes("8 अंकों"));
  assert.ok(smRes.response.quickChips.some((c) => c.label.includes("Dobara Boloon")));
  console.log("  ✅ stateMachine blocks FINAL_SUMMARY jump, sets PHONE_INVALID_LENGTH, mood:confused, Hindi re-prompt");

  console.log("\nAll Edge Case #3 (Invalid Phone) tests PASSED!\n");
}

main();
