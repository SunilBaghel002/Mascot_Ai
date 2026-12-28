import assert from "node:assert/strict";
import {
  computeCartHash,
  generateDryRunOrderNumber,
  isEffectiveDryRun,
  isMascotDryRun,
  issueConfirmationToken,
  resetDryRunSequence,
} from "@/lib/mascot/guards";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/validators";
import { getISTDateTime } from "@/lib/utils/timeHelper";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const EMPTY_MENU: LiveMenuContext = {
  categories: [],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:50",
    day: 1,
    hour: 16,
    minute: 50,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

const SAMPLE_CART: MascotCartItemSnapshot[] = [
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

function main(): void {
  console.log("\nEdge Case #17 — Exact Dry-Run Safety Tests:");

  // 1. Exact isMascotDryRun() truth table
  const origDry = process.env.MASCOT_DRY_RUN;
  try {
    delete process.env.MASCOT_DRY_RUN;
    assert.equal(isMascotDryRun(), true, "undefined -> true");
    process.env.MASCOT_DRY_RUN = "";
    assert.equal(isMascotDryRun(), true, "empty -> true");
    process.env.MASCOT_DRY_RUN = "true";
    assert.equal(isMascotDryRun(), true, "'true' -> true");
    process.env.MASCOT_DRY_RUN = "FALSE";
    assert.equal(isMascotDryRun(), true, "'FALSE' -> true (exact lowercase check)");
    process.env.MASCOT_DRY_RUN = "1";
    assert.equal(isMascotDryRun(), true, "'1' -> true");
    process.env.MASCOT_DRY_RUN = "false";
    assert.equal(isMascotDryRun(), false, "'false' -> false");

    // X-Mascot-Eval: true forces dry-run EVEN when MASCOT_DRY_RUN="false"
    assert.equal(isEffectiveDryRun(new Headers({ "x-mascot-eval": "true" })), true);
    assert.equal(isEffectiveDryRun(new Headers()), false);
    console.log("  ✅ isMascotDryRun() matrix + X-Mascot-Eval override verified");

    // 2. Sequential IST mock order numbers (TEST-YYMMDD501, 502, 503...)
    process.env.MASCOT_DRY_RUN = "true";
    resetDryRunSequence();
    const { dateStr } = getISTDateTime();
    const yymmdd = `${dateStr.slice(2, 4)}${dateStr.slice(5, 7)}${dateStr.slice(8, 10)}`;
    const o1 = generateDryRunOrderNumber();
    const o2 = generateDryRunOrderNumber();
    assert.equal(o1, `TEST-${yymmdd}501`);
    assert.equal(o2, `TEST-${yymmdd}502`);
    console.log(`  ✅ Sequential IST dry-run order numbers verified (${o1}, ${o2})`);

    // 3. Full confirmed checkout in dry-run mode returns TEST-YYMMDD501, dryRun:true, ZERO POS write
    resetDryRunSequence();
    const sid = `e17-ok-${Date.now()}`;
    const tok = issueConfirmationToken(sid, computeCartHash(SAMPLE_CART));
    const confirmed = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tok } }],
      liveMenu: EMPTY_MENU,
      cartSnapshot: SAMPLE_CART,
      sessionState: { sessionId: sid, orderType: "DINE_IN", hasSeenSummary: true, hasDeliveryGps: false, confirmationToken: tok },
      transcript: "Haan confirm kar do",
    });
    assert.equal(confirmed.dryRun, true);
    assert.equal(confirmed.dryRunOrderNumber, `TEST-${yymmdd}501`);
    assert.equal(confirmed.suggestedMood, "order_confirmed");
    assert.equal(confirmed.validatedToolCalls.length, 0, "Dry-run must NOT emit production submitOrderToPOS");
    assert.ok(confirmed.rewritePromptHint?.includes(`TEST-${yymmdd}501`));
    console.log("  ✅ Confirmed dry-run checkout returns TEST-YYMMDD501, dryRun=true, 0 POS writes");

    // 4. Second confirm with same token is STILL blocked in dry-run mode
    const dup = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tok } }],
      liveMenu: EMPTY_MENU,
      cartSnapshot: SAMPLE_CART,
      sessionState: { sessionId: sid, orderType: "DINE_IN", hasSeenSummary: true, hasDeliveryGps: false, confirmationToken: tok },
      transcript: "Haan confirm kar do",
    });
    assert.ok(dup.validationErrors.includes("DUPLICATE_ORDER_BLOCKED"));
    console.log("  ✅ Duplicate confirm still blocked in dry-run mode");

    // 5. Unconfirmed checkout in dry-run mode is STILL blocked by confirmation gate
    const sidUn = `e17-un-${Date.now()}`;
    const tokUn = issueConfirmationToken(sidUn, computeCartHash(SAMPLE_CART));
    const unconfirmed = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tokUn } }],
      liveMenu: EMPTY_MENU,
      cartSnapshot: SAMPLE_CART,
      sessionState: { sessionId: sidUn, orderType: "DINE_IN", hasSeenSummary: false, hasDeliveryGps: false, confirmationToken: tokUn },
      transcript: "Haan confirm kar do",
    });
    assert.ok(unconfirmed.validationErrors.includes("SUBMIT_BLOCKED_SUMMARY_NOT_SEEN"));
    assert.equal(unconfirmed.dryRunOrderNumber, undefined);
    console.log("  ✅ Unconfirmed dry-run checkout still blocked by confirmation gate");

    // 6. Eval header forces dry-run in validator even when MASCOT_DRY_RUN="false"
    process.env.MASCOT_DRY_RUN = "false";
    const sidEval = `e17-eval-${Date.now()}`;
    const tokEval = issueConfirmationToken(sidEval, computeCartHash(SAMPLE_CART));
    const evalForced = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "submitOrderToPOS", args: { userConfirmed: true, idempotencyKey: tokEval } }],
      liveMenu: EMPTY_MENU,
      cartSnapshot: SAMPLE_CART,
      sessionState: {
        sessionId: sidEval,
        orderType: "DINE_IN",
        hasSeenSummary: true,
        hasDeliveryGps: false,
        confirmationToken: tokEval,
        forceDryRun: true,
      },
      transcript: "Haan confirm kar do",
    });
    assert.equal(evalForced.dryRun, true);
    assert.equal(evalForced.validatedToolCalls.length, 0);
    assert.match(evalForced.dryRunOrderNumber ?? "", /^TEST-\d{6}\d{3}$/);
    console.log("  ✅ X-Mascot-Eval forces dry-run even when MASCOT_DRY_RUN='false'");
  } finally {
    if (origDry === undefined) delete process.env.MASCOT_DRY_RUN;
    else process.env.MASCOT_DRY_RUN = origDry;
    resetDryRunSequence();
  }

  console.log("\nAll Edge Case #17 (Exact Dry-Run Safety) tests PASSED!\n");
}

main();
