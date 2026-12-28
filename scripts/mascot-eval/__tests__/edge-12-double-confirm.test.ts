import assert from "node:assert/strict";
import {
  beginConfirmationConsumption,
  computeCartHash,
  finalizeConfirmationConsumption,
  getConfirmationTokenRecord,
  invalidateSessionConfirmationTokens,
  issueConfirmationToken,
} from "@/lib/mascot/guards";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const EMPTY_MENU: LiveMenuContext = {
  categories: [],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:38",
    day: 1,
    hour: 16,
    minute: 38,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const CART_QTY1: MascotCartItemSnapshot[] = [
  {
    cartItemId: "c1",
    menuItemId: "m1",
    name: "Margherita",
    addOns: [],
    quantity: 1,
    unitPrice: 349,
    totalPrice: 349,
  },
];

const CART_QTY2: MascotCartItemSnapshot[] = [
  {
    ...CART_QTY1[0]!,
    quantity: 2,
    totalPrice: 698,
  },
];

async function main(): Promise<void> {
  console.log("\nEdge Case #12 — Double Confirmation & Idempotent Token Tests:");

  // (a) First valid confirm succeeds & returns order number; status transitions issued -> in_flight -> consumed
  const sidA = `e12-a-${Date.now()}`;
  const hashA = computeCartHash(CART_QTY1);
  const tokA = issueConfirmationToken(sidA, hashA);
  assert.equal(getConfirmationTokenRecord(tokA)?.status, "issued");

  const first = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tokA } }],
    liveMenu: EMPTY_MENU,
    cartSnapshot: CART_QTY1,
    sessionState: { sessionId: sidA, orderType: "DINE_IN", hasSeenSummary: true, hasDeliveryGps: false, confirmationToken: tokA },
    transcript: "Haan confirm kar do",
  });
  assert.equal(first.validationErrors.length, 0);
  assert.match(first.dryRunOrderNumber ?? "", /^TEST-\d{6}\d{3}$/);
  assert.equal(getConfirmationTokenRecord(tokA)?.status, "consumed");
  console.log(`  ✅ (a) First confirm succeeded -> ${first.dryRunOrderNumber} (status=consumed)`);

  // (b) Second sequential confirm with same token is blocked idempotently with existing order number
  const second = validateAndSanitizeToolCalls({
    rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tokA } }],
    liveMenu: EMPTY_MENU,
    cartSnapshot: CART_QTY1,
    sessionState: { sessionId: sidA, orderType: "DINE_IN", hasSeenSummary: true, hasDeliveryGps: false, confirmationToken: tokA },
    transcript: "Haan haan confirm kar do",
  });
  assert.ok(second.validationErrors.includes("DUPLICATE_ORDER_BLOCKED"));
  assert.equal(second.dryRunOrderNumber, first.dryRunOrderNumber);
  assert.ok(second.rewritePromptHint?.includes(first.dryRunOrderNumber!));
  console.log("  ✅ (b) Second sequential confirm blocked idempotently with existing order number");

  // (b2) Different token for exact same (sessionId, cartHash) inside 60s cooldown is also blocked!
  const tokA2 = issueConfirmationToken(sidA, hashA);
  const dupCart = beginConfirmationConsumption(tokA2, hashA, sidA);
  assert.equal(dupCart.accepted, false);
  assert.equal(dupCart.reason, "DUPLICATE_CART_ORDER");
  assert.equal(dupCart.existingOrderNumber, first.dryRunOrderNumber);
  console.log("  ✅ (b2) Different token for identical (sessionId, cartHash) blocked in 60s cooldown");

  // (c) Concurrent Promise.all confirms with same token -> ONLY 1 wins!
  const sidC = `e12-c-${Date.now()}`;
  const hashC = computeCartHash(CART_QTY1);
  const tokC = issueConfirmationToken(sidC, hashC);
  const [c1, c2] = await Promise.all([
    Promise.resolve().then(() => beginConfirmationConsumption(tokC, hashC, sidC)),
    Promise.resolve().then(() => beginConfirmationConsumption(tokC, hashC, sidC)),
  ]);
  const wins = [c1, c2].filter((r) => r.accepted).length;
  const losses = [c1, c2].filter((r) => !r.accepted && r.reason === "DUPLICATE_TOKEN").length;
  assert.equal(wins, 1);
  assert.equal(losses, 1);
  finalizeConfirmationConsumption(tokC, "TEST-261228502");
  console.log("  ✅ (c) Concurrent Promise.all confirms -> strictly 1 winner, 1 blocked");

  // (d) Mutating cart quantity invalidates old token & cartHash mismatches
  const sidD = `e12-d-${Date.now()}`;
  const hashD1 = computeCartHash(CART_QTY1);
  const hashD2 = computeCartHash(CART_QTY2);
  assert.notEqual(hashD1, hashD2);
  const tokD = issueConfirmationToken(sidD, hashD1);
  const mismatch = beginConfirmationConsumption(tokD, hashD2, sidD);
  assert.equal(mismatch.accepted, false);
  assert.equal(mismatch.reason, "CART_HASH_MISMATCH");

  const tokD2 = issueConfirmationToken(sidD, hashD1);
  assert.equal(invalidateSessionConfirmationTokens(sidD), 2);
  assert.equal(beginConfirmationConsumption(tokD2, hashD1, sidD).reason, "TOKEN_INVALIDATED");
  console.log("  ✅ (d) Cart mutation mismatches hash & invalidates prior issued tokens");

  // (e) Expired, forged, and wrong-session tokens rejected
  const sidE = `e12-e-${Date.now()}`;
  const hashE = computeCartHash(CART_QTY1);
  const expiredTok = issueConfirmationToken(sidE, hashE, -1000);
  assert.equal(beginConfirmationConsumption(expiredTok, hashE, sidE).reason, "TOKEN_EXPIRED");
  assert.equal(beginConfirmationConsumption("cfm_forged_fake_token", hashE, sidE).reason, "FORGED_TOKEN");
  const wrongSessTok = issueConfirmationToken(sidE, hashE);
  assert.equal(beginConfirmationConsumption(wrongSessTok, hashE, "other-session").reason, "WRONG_SESSION");
  console.log("  ✅ (e) Expired, forged, and wrong-session tokens rejected");

  console.log("\nAll Edge Case #12 (Double Confirmation & Idempotency) tests PASSED!\n");
}

main().catch((err) => {
  console.error("Edge Case #12 tests FAILED:", err);
  process.exit(1);
});
