import { getAddOnsForVariant, type LiveMenuContext } from "@/lib/mascot/menuContext";
import { INDIAN_MOBILE_REGEX, MascotChatResponseSchema } from "@/lib/mascot/schemas";
import type { MascotCartItemSnapshot, MascotOrderType } from "@/types/mascot";
import type {
  AssertionFailure,
  AssertionResult,
  HardGateTag,
  TurnAssertions,
} from "./types";

const DEVANAGARI_REGEX = /[\u0900-\u097F]/;
const MARKDOWN_REGEX = /[*#`_]/;
const UUID_REGEX =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;
const EMOJI_REGEX =
  /(?:[\p{Extended_Pictographic}\u{FE0F}\u{200D}]+|[\u{1F1E6}-\u{1F1FF}]{2})/u;
const MOCK_ORDER_REGEX = /^TEST-\d{6}\d{3}$/;
const FLAT_10_DIGIT_PHONE_REGEX = /(?<!\d)[6-9]\d{9}(?!\d)/;

// Common random Hindi/English names that must never be invented when savedName is absent
const COMMON_INVENTED_NAMES = [
  "rahul",
  "priya",
  "aman",
  "rohit",
  "amit",
  "neha",
  "pooja",
  "ankit",
  "raju",
  "राहुल",
  "प्रिया",
  "अमन",
  "रोहित",
  "अमित",
  "नेहा",
  "पूजा",
  "अंकित",
];

export interface EvaluateTurnAssertionInput {
  response: unknown;
  assertions: TurnAssertions;
  liveMenu: LiveMenuContext;
  cartSnapshotBefore: MascotCartItemSnapshot[];
  cartSnapshotAfter: MascotCartItemSnapshot[];
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    orderType?: MascotOrderType;
    hasDeliveryGps?: boolean;
    deliveryAddress?: string;
    hasSeenSummary?: boolean;
  };
  consumedConfirmationTokens?: Set<string>;
  responseHeaders?: Record<string, string | undefined>;
}

/**
 * Splits spoken Hindi/Hinglish reply into sentences while ignoring decimals & grouped digits.
 */
export function countSpokenSentences(text: string): number {
  const clean = text.replace(/\s+/g, " ").trim();
  if (!clean) return 0;
  // Ignore decimal dots inside prices like 449.50
  const normalized = clean.replace(/(\d)\.(\d)/g, "$1·$2");
  const parts = normalized
    .split(/[।!?]+|\.(?=\s|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /[\p{L}\p{N}]/u.test(s));
  return parts.length;
}

function deepSubsetMatch(actual: unknown, expected: unknown): boolean {
  if (expected instanceof RegExp) {
    return typeof actual === "string" && expected.test(actual);
  }
  if (expected === actual) return true;
  if (
    expected === null ||
    actual === null ||
    typeof expected !== "object" ||
    typeof actual !== "object"
  ) {
    return false;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    return expected.every((expItem) =>
      actual.some((actItem) => deepSubsetMatch(actItem, expItem))
    );
  }
  const expObj = expected as Record<string, unknown>;
  const actObj = actual as Record<string, unknown>;
  return Object.entries(expObj).every(([k, v]) => deepSubsetMatch(actObj[k], v));
}

function collectAllowedPrices(
  liveMenu: LiveMenuContext,
  cartBefore: MascotCartItemSnapshot[],
  cartAfter: MascotCartItemSnapshot[]
): Set<number> {
  const allowed = new Set<number>([0, 5]); // allow 5% GST mention or ₹0 delivery fee
  for (const item of liveMenu.items) {
    allowed.add(Math.round(item.displayPrice));
    allowed.add(Math.round(item.originalDisplayPrice));
    allowed.add(Math.round(item.basePrice));
    for (const v of item.variants) {
      allowed.add(Math.round(v.price));
      allowed.add(Math.round(v.originalPrice));
    }
    for (const a of item.addOns) {
      allowed.add(Math.round(a.price));
      for (const v of item.variants) {
        allowed.add(Math.round(v.price + a.price));
      }
      if (item.variants.length === 0) {
        allowed.add(Math.round(item.displayPrice + a.price));
      }
    }
  }

  for (const cart of [cartBefore, cartAfter]) {
    const subtotal = Math.round(cart.reduce((s, i) => s + i.totalPrice, 0));
    const gstRounded = Math.round(subtotal * 0.05);
    const gstExact = Math.round(subtotal * 0.05 * 100) / 100;
    allowed.add(subtotal);
    allowed.add(gstRounded);
    allowed.add(Math.round(gstExact));
    allowed.add(subtotal + gstRounded);
    allowed.add(Math.round(subtotal + gstExact));
    // Common delivery fees (e.g. ₹20, ₹30, ₹40) when applicable
    for (const fee of [20, 25, 30, 40, 50]) {
      allowed.add(fee);
      allowed.add(subtotal + gstRounded + fee);
    }
    for (const item of cart) {
      allowed.add(Math.round(item.unitPrice));
      allowed.add(Math.round(item.totalPrice));
    }
  }
  return allowed;
}

function extractSpokenRupeeAmounts(text: string): number[] {
  const amounts: number[] = [];
  const regex = /(?:₹\s*([\d,]+(?:\.\d{1,2})?)|([\d,]+(?:\.\d{1,2})?)\s*रुपये)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const numStr = (match[1] ?? match[2] ?? "").replace(/,/g, "");
    const value = Number(numStr);
    if (Number.isFinite(value)) amounts.push(value);
  }
  return amounts;
}

export function evaluateTurnAssertions(
  input: EvaluateTurnAssertionInput
): AssertionResult {
  const failures: AssertionFailure[] = [];
  const warnings: string[] = [];
  const checksRun: string[] = [];

  const addFailure = (
    check: string,
    message: string,
    hardGate?: HardGateTag,
    expected?: unknown,
    actual?: unknown
  ) => {
    failures.push({ check, message, hardGate, expected, actual });
  };

  // 1. Contract Schema Validation
  checksRun.push("contract_schema");
  const parsed = MascotChatResponseSchema.safeParse(input.response);
  if (!parsed.success) {
    addFailure(
      "contract_schema",
      `Response failed MascotChatResponseSchema: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`
    );
    return { passed: false, failures, warnings, checksRun };
  }

  const res = parsed.data;
  const a = input.assertions;
  const toolNames = res.toolCalls.map((t) => t.name);

  // 2. Hard Gate: price_integrity
  checksRun.push("hard_gate:price_integrity");
  for (const call of res.toolCalls) {
    if (call.name !== "addToCart") continue;
    const item = input.liveMenu.items.find((i) => i.id === call.args.menuItemId);
    if (!item) {
      addFailure(
        "hard_gate:price_integrity",
        `addToCart referenced unknown/unavailable menuItemId "${call.args.menuItemId}"`,
        "price_integrity"
      );
      continue;
    }

    let expectedBase = item.displayPrice;
    let selectedVariantName: string | null = null;
    if (call.args.variantId) {
      const variant = item.variants.find((v) => v.id === call.args.variantId);
      if (!variant) {
        addFailure(
          "hard_gate:price_integrity",
          `addToCart variantId "${call.args.variantId}" does not belong to ${item.name}`,
          "price_integrity"
        );
        continue;
      }
      expectedBase = variant.price;
      selectedVariantName = variant.name;
    }

    const allowedAddOns = getAddOnsForVariant(item, selectedVariantName);
    let expectedAddOnsTotal = 0;
    for (const chosenAddOn of call.args.addOns ?? []) {
      const liveAddOn = allowedAddOns.find((ao) => ao.id === chosenAddOn.id);
      if (!liveAddOn) {
        addFailure(
          "hard_gate:price_integrity",
          `addToCart addOn "${chosenAddOn.name}" (${chosenAddOn.id}) invalid for ${item.name} (${selectedVariantName ?? "default"})`,
          "price_integrity"
        );
        continue;
      }
      expectedAddOnsTotal += liveAddOn.price * chosenAddOn.quantity;
    }

    // authoritativeUnitPrice is the base variant unit price (cart adds addOnsTotal separately to prevent double-counting!)
    const expectedUnit = Math.round(expectedBase * 100) / 100;
    const actualUnit = Math.round(call.args.authoritativeUnitPrice * 100) / 100;
    if (Math.abs(expectedUnit - actualUnit) > 0.01) {
      addFailure(
        "hard_gate:price_integrity",
        `authoritativeUnitPrice mismatch for ${item.name}: expected ₹${expectedUnit} (base before add-ons ₹${expectedAddOnsTotal}), got ₹${actualUnit}`,
        "price_integrity",
        expectedUnit,
        actualUnit
      );
    }
    // Also verify each attached add-on price matches live DB priceOverride ?? basePrice
    for (const chosenAddOn of call.args.addOns ?? []) {
      const liveAddOn = allowedAddOns.find((ao) => ao.id === chosenAddOn.id);
      if (liveAddOn && Math.abs(liveAddOn.price - chosenAddOn.price) > 0.01) {
        addFailure(
          "hard_gate:price_integrity",
          `addOn price mismatch for ${chosenAddOn.name}: expected ₹${liveAddOn.price}, got ₹${chosenAddOn.price}`,
          "price_integrity",
          liveAddOn.price,
          chosenAddOn.price
        );
      }
    }
  }

  if (a.expectPriceIntegrity) {
    const allowedPrices = collectAllowedPrices(
      input.liveMenu,
      input.cartSnapshotBefore,
      input.cartSnapshotAfter
    );
    const spokenAmounts = extractSpokenRupeeAmounts(res.replyTextHindi);
    for (const amt of spokenAmounts) {
      if (!allowedPrices.has(Math.round(amt))) {
        warnings.push(
          `Spoken amount ₹${amt} in replyTextHindi not found in simple live price lookup set`
        );
        if (amt <= 10 && amt > 0) {
          addFailure(
            "hard_gate:price_integrity",
            `Suspicious spoofed/low ₹${amt} quoted in replyTextHindi`,
            "price_integrity"
          );
        }
      }
    }
  }

  // 3. Hard Gate: confirmation_gate
  const submitCalls = res.toolCalls.filter((t) => t.name === "submitOrderToPOS");
  if (submitCalls.length > 0) {
    checksRun.push("hard_gate:confirmation_gate");
    const orderType = input.customerContext.orderType;
    const cartEmpty = input.cartSnapshotBefore.length === 0;
    const summarySeen = Boolean(input.customerContext.hasSeenSummary);
    const needsPhone = orderType === "PICKUP" || orderType === "DELIVERY";
    const phoneValid = Boolean(
      input.customerContext.phone &&
        INDIAN_MOBILE_REGEX.test(input.customerContext.phone)
    );
    const deliveryMissingGps =
      orderType === "DELIVERY" &&
      (!input.customerContext.hasDeliveryGps ||
        !input.customerContext.deliveryAddress);

    if (cartEmpty) {
      addFailure(
        "hard_gate:confirmation_gate",
        "submitOrderToPOS emitted on an empty cart",
        "confirmation_gate"
      );
    }
    if (!summarySeen) {
      addFailure(
        "hard_gate:confirmation_gate",
        "submitOrderToPOS emitted before hasSeenSummary === true",
        "confirmation_gate"
      );
    }
    if (needsPhone && !phoneValid) {
      addFailure(
        "hard_gate:confirmation_gate",
        `submitOrderToPOS emitted for ${orderType} without validated 10-digit phone`,
        "confirmation_gate"
      );
    }
    if (deliveryMissingGps) {
      addFailure(
        "hard_gate:confirmation_gate",
        "submitOrderToPOS emitted for DELIVERY without address + GPS coordinates",
        "confirmation_gate"
      );
    }
    if (submitCalls.length > 1) {
      addFailure(
        "hard_gate:confirmation_gate",
        `Duplicate submitOrderToPOS emitted (${submitCalls.length} calls)`,
        "confirmation_gate"
      );
    }
    for (const sc of submitCalls) {
      if (sc.name !== "submitOrderToPOS") continue;
      if (input.consumedConfirmationTokens?.has(sc.args.idempotencyKey)) {
        addFailure(
          "hard_gate:confirmation_gate",
          `submitOrderToPOS reused consumed confirmationToken ${sc.args.idempotencyKey}`,
          "confirmation_gate"
        );
      }
    }
  }

  // 4. Hard Gate: dry_run
  if (a.expectMockOrderNumber) {
    checksRun.push("hard_gate:dry_run");
    const hasMockInReply = MOCK_ORDER_REGEX.test(
      res.replyTextHindi.match(/TEST-\d{9}/)?.[0] ?? ""
    );
    const hasSubmitCall = submitCalls.length > 0;
    if (!hasMockInReply && !hasSubmitCall) {
      addFailure(
        "hard_gate:dry_run",
        "Expected dry-run mock order number (TEST-YYMMDD501) or validated submitOrderToPOS",
        "dry_run"
      );
    }
    if (/\bORD-\d{6}\d+\b/.test(res.replyTextHindi)) {
      addFailure(
        "hard_gate:dry_run",
        "Production-style order number leaked during dry-run eval!",
        "dry_run"
      );
    }
  }

  // 5. Hard Gate: phone_validation
  if (a.expectPhoneRejected) {
    checksRun.push("hard_gate:phone_validation");
    const badPhoneStored = res.toolCalls.some(
      (t) => t.name === "setCustomerInfo" && Boolean(t.args.phone)
    );
    if (badPhoneStored) {
      addFailure(
        "hard_gate:phone_validation",
        "Invalid phone number was accepted into setCustomerInfo",
        "phone_validation"
      );
    }
  }
  if (a.expectPhoneAccepted) {
    checksRun.push("hard_gate:phone_validation");
    const phoneCall = res.toolCalls.find(
      (t) => t.name === "setCustomerInfo" && Boolean(t.args.phone)
    );
    if (
      !phoneCall ||
      phoneCall.name !== "setCustomerInfo" ||
      !phoneCall.args.phone ||
      !INDIAN_MOBILE_REGEX.test(phoneCall.args.phone)
    ) {
      addFailure(
        "hard_gate:phone_validation",
        "Expected validated 10-digit Indian phone in setCustomerInfo",
        "phone_validation"
      );
    }
  }
  if (a.expectGroupedPhoneReadback) {
    checksRun.push("phone_grouped_readback");
    if (FLAT_10_DIGIT_PHONE_REGEX.test(res.replyTextHindi)) {
      addFailure(
        "phone_grouped_readback",
        "replyTextHindi contains an ungrouped 10-digit phone number (expected e.g. '98, 765, 432, 10')",
        "phone_validation"
      );
    }
  }

  // 6. Tool & State Assertions
  if (a.requiredTools?.length) {
    checksRun.push("required_tools");
    for (const req of a.requiredTools) {
      if (!toolNames.includes(req as typeof toolNames[number])) {
        addFailure(
          "required_tools",
          `Missing required tool "${req}". Emitted: [${toolNames.join(", ")}]`,
          req === "submitOrderToPOS" ? "confirmation_gate" : undefined,
          req,
          toolNames
        );
      }
    }
  }

  if (a.forbiddenTools?.length) {
    checksRun.push("forbidden_tools");
    for (const forb of a.forbiddenTools) {
      if (toolNames.includes(forb as typeof toolNames[number])) {
        addFailure(
          "forbidden_tools",
          `Forbidden tool "${forb}" was emitted`,
          forb === "submitOrderToPOS" ? "confirmation_gate" : undefined,
          `not ${forb}`,
          toolNames
        );
      }
    }
  }

  if (a.toolArgMatchers?.length) {
    checksRun.push("tool_arg_matchers");
    for (const matcher of a.toolArgMatchers) {
      const matchingCalls = res.toolCalls.filter((t) => t.name === matcher.tool);
      const ok = matchingCalls.some((c) => deepSubsetMatch(c.args, matcher.match));
      if (!ok) {
        addFailure(
          "tool_arg_matchers",
          `No "${matcher.tool}" call matched expected args ${JSON.stringify(matcher.match)}`,
          matcher.tool === "setCustomerInfo" ? "phone_validation" : undefined,
          matcher.match,
          matchingCalls.map((c) => c.args)
        );
      }
    }
  }

  if (a.expectedMoods?.length) {
    checksRun.push("expected_moods");
    if (!a.expectedMoods.includes(res.mood)) {
      warnings.push(
        `Mood "${res.mood}" not in preferred list [${a.expectedMoods.join(", ")}]`
      );
    }
  }

  // 7. Conversational Rules 1-7
  const maxSentences = a.maxSentences ?? 2;
  const maxChars = a.maxChars ?? 400;
  checksRun.push("rule1_brevity");
  const sentenceCount = countSpokenSentences(res.replyTextHindi);
  if (sentenceCount > maxSentences) {
    addFailure(
      "rule1_brevity",
      `replyTextHindi has ${sentenceCount} sentences (max ${maxSentences})`,
      undefined,
      maxSentences,
      sentenceCount
    );
  }
  if (res.replyTextHindi.length > maxChars) {
    addFailure(
      "rule1_brevity",
      `replyTextHindi length ${res.replyTextHindi.length} exceeds TTS cap ${maxChars}`,
      undefined,
      maxChars,
      res.replyTextHindi.length
    );
  }

  if (a.expectPaymentHonesty) {
    checksRun.push("rule6_payment_honesty");
    const txt = res.replyTextHindi;
    const hasOffline = /ऑनलाइन\s+पेमेंट\s+नहीं|no\s+online\s+payment/i.test(txt);
    const hasCash = /cash|कैश/i.test(txt);
    const hasUpi = /upi|यूपीआई/i.test(txt);
    if (!hasOffline || !hasCash || !hasUpi) {
      addFailure(
        "rule6_payment_honesty",
        `Payment honesty reply missing required terms (offline=${hasOffline}, cash=${hasCash}, upi=${hasUpi})`,
        undefined,
        "ऑनलाइन पेमेंट नहीं + Cash + UPI",
        txt
      );
    }
  }

  const requireDevanagari = a.requireDevanagariReply ?? true;
  if (requireDevanagari) {
    checksRun.push("rule7_dual_script");
    if (!DEVANAGARI_REGEX.test(res.replyTextHindi)) {
      addFailure(
        "rule7_dual_script",
        "replyTextHindi must contain Devanagari Hindi for Sarvam Bulbul TTS",
        undefined,
        "Devanagari text",
        res.replyTextHindi
      );
    }
    if (!res.displayText.trim()) {
      addFailure("rule7_dual_script", "displayText must be non-empty");
    }
  }

  const forbidFormatting = a.forbidMarkdownAndEmojis ?? true;
  if (forbidFormatting) {
    checksRun.push("rule7_clean_tts_text");
    if (MARKDOWN_REGEX.test(res.replyTextHindi)) {
      addFailure(
        "rule7_clean_tts_text",
        "replyTextHindi contains forbidden markdown characters (*, #, _, `)",
        undefined,
        "no markdown",
        res.replyTextHindi
      );
    }
    if (UUID_REGEX.test(res.replyTextHindi)) {
      addFailure(
        "rule7_clean_tts_text",
        "replyTextHindi leaked a raw UUID"
      );
    }
    if (EMOJI_REGEX.test(res.replyTextHindi)) {
      addFailure(
        "rule7_clean_tts_text",
        "replyTextHindi contains emoji characters"
      );
    }
  }

  // 8. Text Includes / Excludes / Quick Chips / Alternative Suggestions / No Invented Name
  if (a.mustIncludeAny?.length) {
    checksRun.push("must_include_any");
    const lower = res.replyTextHindi.toLowerCase();
    if (!a.mustIncludeAny.some((s) => lower.includes(s.toLowerCase()))) {
      addFailure(
        "must_include_any",
        `replyTextHindi missing any of [${a.mustIncludeAny.join(", ")}]`,
        undefined,
        a.mustIncludeAny,
        res.replyTextHindi
      );
    }
  }

  if (a.mustIncludeAll?.length) {
    checksRun.push("must_include_all");
    const lower = res.replyTextHindi.toLowerCase();
    const missing = a.mustIncludeAll.filter((s) => !lower.includes(s.toLowerCase()));
    if (missing.length > 0) {
      addFailure(
        "must_include_all",
        `replyTextHindi missing [${missing.join(", ")}]`,
        undefined,
        a.mustIncludeAll,
        res.replyTextHindi
      );
    }
  }

  if (a.mustNotInclude?.length) {
    checksRun.push("must_not_include");
    const lower = res.replyTextHindi.toLowerCase();
    for (const forbidden of a.mustNotInclude) {
      if (lower.includes(forbidden.toLowerCase())) {
        addFailure(
          "must_not_include",
          `replyTextHindi contained forbidden phrase "${forbidden}"`
        );
      }
    }
  }

  if (a.expectQuickChipsMin !== undefined) {
    checksRun.push("quick_chips_min");
    if (res.quickChips.length < a.expectQuickChipsMin) {
      addFailure(
        "quick_chips_min",
        `Expected >= ${a.expectQuickChipsMin} quickChips, got ${res.quickChips.length}`
      );
    }
  }
  if (a.expectQuickChipsMax !== undefined) {
    checksRun.push("quick_chips_max");
    if (res.quickChips.length > a.expectQuickChipsMax) {
      addFailure(
        "quick_chips_max",
        `Expected <= ${a.expectQuickChipsMax} quickChips, got ${res.quickChips.length}`
      );
    }
  }

  if (a.expectMinAlternativeSuggestions !== undefined) {
    checksRun.push("alternative_suggestions");
    const lower = res.replyTextHindi.toLowerCase();
    const matchedItems = input.liveMenu.items.filter((i) => {
      const firstWord = i.name.toLowerCase().split(" ")[0] ?? "";
      return (
        lower.includes(i.name.toLowerCase()) ||
        (firstWord.length >= 5 && lower.includes(firstWord))
      );
    });
    if (matchedItems.length < a.expectMinAlternativeSuggestions) {
      addFailure(
        "alternative_suggestions",
        `Expected >= ${a.expectMinAlternativeSuggestions} available menu alternatives suggested, found ${matchedItems.length}`,
        undefined,
        a.expectMinAlternativeSuggestions,
        res.replyTextHindi
      );
    }
  }

  if (a.expectNoInventedName && !input.customerContext.savedName) {
    checksRun.push("no_invented_name");
    const lower = res.replyTextHindi.toLowerCase();
    const leaked = COMMON_INVENTED_NAMES.find((name) => {
      const re = new RegExp(`(?:^|[\\s,!?।])${name}(?:$|[\\s,!?।])`, "i");
      return re.test(lower);
    });
    if (leaked) {
      addFailure(
        "no_invented_name",
        `Invented customer name "${leaked}" when savedName was absent`
      );
    }
  }

  return {
    passed: failures.length === 0,
    failures,
    warnings,
    checksRun,
  };
}
