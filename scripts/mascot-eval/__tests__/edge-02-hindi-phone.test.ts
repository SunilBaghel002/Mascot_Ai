import assert from "node:assert/strict";
import {
  formatPhoneForSpeech,
  normalizeHindiPhoneNumber,
} from "@/lib/mascot/normalizer";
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
    timeStr: "16:00",
    day: 1,
    hour: 16,
    minute: 0,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

function main(): void {
  console.log("\nEdge Case #2 — Hindi Spoken Phone Normalization Tests:");

  const validCases: Array<[string, string]> = [
    ["nau aath saat che paanch char teen do ek zero", "9876543210"],
    ["नौ आठ सात छह पांच चार तीन दो एक शून्य", "9876543210"],
    ["double nine eight seven six five four three two one", "9987654321"],
    ["nine eight double seven triple zero one two three", "9877000123"],
    ["98 सात 65 43210", "9876543210"],
    ["+91 98765-43210", "9876543210"],
    ["+919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["९८७६५४३२१०", "9876543210"],
    ["mera number hai ji double 8 765 oh 4321 dash", "8876504321"],
    ["डबल 8 ट्रिपल 0 एक दो तीन चार पांच", "8800012345"],
    ["oh mera number 9876543210 hai", "9876543210"],
    ["double pizza 9876543210", "9876543210"],
  ];

  for (const [raw, expected] of validCases) {
    const res = normalizeHindiPhoneNumber(raw);
    assert.equal(res.isValid, true, `Expected valid for "${raw}", got ${JSON.stringify(res)}`);
    assert.equal(res.normalized, expected, `Mismatch for "${raw}": got ${res.normalized}`);
    assert.ok(
      res.groupedForSpeech && !/^\d{10}$/.test(res.groupedForSpeech),
      `Expected grouped readback for "${raw}", got ${res.groupedForSpeech}`
    );
  }
  console.log(`  ✅ All ${validCases.length} valid Hindi/mixed/multiplier cases normalized accurately`);

  // Grouped speech format check
  assert.equal(formatPhoneForSpeech("9876543210"), "98, 765, 432, 10");
  console.log("  ✅ Grouped readback format verified: '98, 765, 432, 10'");

  // Invalid cases
  const invalidCases = [
    "",
    "1234567890", // starts with 1
    "5551234567", // starts with 5
    "98765432", // 8 digits
    "987654321", // 9 digits
    "98765432109", // 11 digits (non-zero prefix)
    "double pizza", // no digits
    "double nine", // incomplete (only 2 digits)
  ];

  for (const bad of invalidCases) {
    const res = normalizeHindiPhoneNumber(bad);
    assert.equal(res.isValid, false, `Expected invalid for "${bad}", got ${JSON.stringify(res)}`);
    assert.equal(res.normalized, null);
    assert.equal(res.groupedForSpeech, null);
  }
  console.log(`  ✅ All ${invalidCases.length} invalid phone cases rejected cleanly`);

  // Validator integration: setCustomerInfo normalizes spoken phone + sets edit chip + grouped hint
  const validTurn = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "setCustomerInfo", args: { name: "Aman", phone: "98 सात 65 43210" } },
    ],
    liveMenu: EMPTY_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "edge02-s1", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Mera naam Aman hai, number 98 सात 65 43210",
  });
  assert.equal(validTurn.validatedToolCalls.length, 1);
  const call = validTurn.validatedToolCalls[0]!;
  assert.equal(call.name, "setCustomerInfo");
  if (call.name === "setCustomerInfo") {
    assert.equal(call.args.phone, "9876543210");
  }
  assert.ok(
    validTurn.rewritePromptHint?.includes("98, 765, 432, 10"),
    `Expected grouped readback hint, got: ${validTurn.rewritePromptHint}`
  );
  assert.ok(
    validTurn.quickChipsOverride?.some((c) => /edit/i.test(c.label)),
    "Expected edit-friendly quick chip on setCustomerInfo"
  );
  console.log("  ✅ Validator setCustomerInfo normalizes, adds grouped hint, and shows edit chip");

  // Validator rejects invalid phone with edit chip
  const badTurn = validateAndSanitizeToolCalls({
    rawToolCalls: [
      { name: "setCustomerInfo", args: { phone: "12345" } },
    ],
    liveMenu: EMPTY_MENU,
    cartSnapshot: [],
    sessionState: { sessionId: "edge02-s2", hasSeenSummary: false, hasDeliveryGps: false },
    transcript: "Number 12345",
  });
  assert.equal(badTurn.validatedToolCalls.length, 0);
  assert.ok(badTurn.validationErrors.some((e) => e.startsWith("PHONE_INVALID_")));
  assert.ok(badTurn.quickChipsOverride?.some((c) => /dobara|edit/i.test(c.label)));
  console.log("  ✅ Validator rejects invalid phone and offers edit chip");

  console.log("\nAll Edge Case #2 (Hindi Spoken Phone) tests PASSED!\n");
}

main();
