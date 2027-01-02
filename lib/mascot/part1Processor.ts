import {
  applyBulkQueueShortcut,
  applyMultiCardAssignmentsFromTranscript,
  buildActiveQueuePromptHindi,
  buildQueueQuickChips,
  buildToppingSuggestionPrompt,
  createCustomizationQueueItem,
  matchHindiEnglishAddOns,
  normalizeQueueActivePointer,
  pickWarmAcknowledgement,
  queueItemToAddToCartCall,
  updateQueueItemSelection,
  type CustomizationQueueItem,
} from "./customizationQueue";
import {
  detectPriceCriteriaFromTranscript,
  resolveMenuCriteriaOrder,
  type ResolvedMenuCriteriaResult,
} from "./menuQuery";
import type { LiveMenuContext } from "./menuContext";
import {
  calculateAuthoritativeLinePrice,
  formatAddOnDisplayLabel,
  getPricedCompatibleAddOns,
  isAdditionalUpsellAddOn,
  normalizeVariantKey,
  resolveVariantAddOnPrice,
} from "./pricing";
import { buildPostAddSuggestionHindi } from "./postAddSuggestion";
import type {
  MascotAddOnOperation,
  MascotChatRequest,
  MascotChatResponse,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

interface Part1SessionMemory {
  customizationQueue: CustomizationQueueItem[];
  lastRecommendation: ResolvedMenuCriteriaResult | null;
  updatedAt: number;
}

const sessionMemoryMap = new Map<string, Part1SessionMemory>();
const MEMORY_TTL_MS = 60 * 60_000;

export function getPart1SessionMemory(sessionId: string): Part1SessionMemory {
  const now = Date.now();
  if (sessionMemoryMap.size > 1000) {
    for (const [id, mem] of sessionMemoryMap.entries()) {
      if (now - mem.updatedAt > MEMORY_TTL_MS) sessionMemoryMap.delete(id);
    }
  }
  const existing = sessionMemoryMap.get(sessionId);
  if (existing) return existing;
  const fresh: Part1SessionMemory = {
    customizationQueue: [],
    lastRecommendation: null,
    updatedAt: now,
  };
  sessionMemoryMap.set(sessionId, fresh);
  return fresh;
}

export function setPart1SessionMemory(
  sessionId: string,
  patch: Partial<Pick<Part1SessionMemory, "customizationQueue" | "lastRecommendation">>
): Part1SessionMemory {
  const current = getPart1SessionMemory(sessionId);
  const next: Part1SessionMemory = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
  };
  sessionMemoryMap.set(sessionId, next);
  return next;
}

export function resetPart1SessionMemory(sessionId: string): void {
  sessionMemoryMap.delete(sessionId);
}

const ADDON_EDIT_INTENT_REGEX =
  /(?:(?:add[\s-]*ons?|toppings?|extras?|olives?|jalapenos?|mushroom|corn|capsicum|paneer|extra\s+cheese|cheesy\s+dip|cheese|dip|ऐड[\s-]*ऑन|टॉपिंग|ऑलिव|चीज़|डिप|एक्स्ट्रा).{0,35}(?:hata|remove|delete|nikaal|nikal|kam|drop|add|daal|dal|jod|double|triple|badha|change|हटा|निकाल|डिलीट|कम|डाल|जोड़|डबल|बढ़ा)|(?:hata|remove|delete|nikaal|nikal|kam|drop|add|daal|dal|jod|double|triple|badha|हटा|निकाल|डिलीट|कम|डाल|जोड़|डबल|बढ़ा).{0,35}(?:add[\s-]*ons?|toppings?|extras?|olives?|jalapenos?|mushroom|corn|capsicum|paneer|extra\s+cheese|cheesy\s+dip|cheese|dip|ऐड[\s-]*ऑन|टॉपिंग|ऑलिव|चीज़|डिप|एक्स्ट्रा))/i;

const EXPLICIT_PARENT_DELETE_REGEX =
  /(?:(?:pura|poora|whole|entire|full)\s+(?:pizza|burger|item|order)|(?:pizza|burger|item)\s+(?:hi\s+)?(?:hata|remove|delete|cancel)\s*(?:kar\s*)?do|cancel\s+(?:the\s+)?(?:pizza|burger|order)|पूरा\s*(?:पिज़्ज़ा|पिज्जा|बर्गर|आइटम)|पिज़्ज़ा\s*ही\s*हटा)/i;

const REMOVE_WORD_REGEX =
  /(?:\b(?:hata|remove|delete|nikaal|nikal|drop|kam|minus|hatakar)\b|हटा|निकाल|डिलीट|कम|रिमूव)/i;

const KEEP_CLAUSE_REGEX =
  /(?:\b(?:rehne\s+do|rehnedo|rakho|rakhna|keep|leave|mat\s+hata|don'?t\s+remove|chhod\s+do|waise\s+hi)\b|रहने\s*दो|रखो|मत\s*हटा|छोड़\s*दो|वैसे\s*ही)/i;

/**
 * Splits a multi-clause sentence so add-ons mentioned inside "keep / rehne do"
 * clauses are NEVER added to a remove operation.
 */
function buildTargetClauseText(transcript: string, isRemoving: boolean): string {
  if (!isRemoving) return transcript.toLowerCase();
  const clauses = transcript.split(/[,;।]|(?:\b(?:lekin|but|magar|par|aur|and)\b)|लेकिन|मगर|पर|और/i);
  const keptClauses = clauses
    .map((c) => c.trim())
    .filter((c) => c.length > 0 && !KEEP_CLAUSE_REGEX.test(c));
  const removeClauses = keptClauses.filter((c) => REMOVE_WORD_REGEX.test(c));
  if (removeClauses.length > 0) return removeClauses.join(" ").toLowerCase();
  if (keptClauses.length > 0) return keptClauses.join(" ").toLowerCase();
  return transcript.toLowerCase();
}

const DOUBLE_REGEX =
  /\b(?:double|2x|twice|do\s+baar|do\s+(?:cheese|slice|extra|jalapeno|paneer|olive|dip))\b|डबल|दोगुना|दो\s+(?:बार|चीज़|चीज|स्लाइस|एक्स्ट्रा|पनीर|ऑलिव|डिप)/i;
const TRIPLE_REGEX = /\b(?:triple|3x|teen\s+baar|teen)\b|ट्रिपल|तीन\s*(?:बार)?/i;
const FOUR_QTY_REGEX = /\b(?:4x|four|char|chaar|4)\b|चार|४/i;
const FIVE_QTY_REGEX = /\b(?:5x|five|paanch|panch|5)\b|पांच|पाँच|५/i;

const HINDI_CART_ITEM_TOKENS: Array<[RegExp, string]> = [
  [/अनियन/g, "onion"],
  [/ब्लेंड/g, "blend"],
  [/स्वीट\s*कॉर्न|कॉर्न/g, "corn"],
  [/पनीर/g, "paneer"],
  [/मार्गरीटा|मार्गरिटा/g, "margherita"],
  [/फार्महाउस|फार्म\s*हाउस/g, "farmhouse"],
  [/महाराजा/g, "maharaja"],
  [/इटैलियन/g, "italian"],
  [/थिन\s*क्रस्ट/g, "thin crust"],
  [/मखनी/g, "makhani"],
  [/आलू\s*टिक्की/g, "aloo tikki"],
  [/आलू/g, "aloo"],
  [/टिक्की/g, "tikki"],
  [/तंदूरी/g, "tandoori"],
  [/वेज/g, "veg"],
  [/मिक्स/g, "mix"],
  [/शिमला/g, "capsicum"],
  [/टमाटर/g, "tomato"],
  [/मशरूम/g, "mushroom"],
  [/पेरी\s*पेरी|पेरी/g, "peri peri"],
  [/चीज़ी|चीजी/g, "cheesy"],
  [/पिज़्ज़ा|पिज्जा/g, "pizza"],
  [/बर्गर/g, "burger"],
  [/फ्राइज़|फ्राइज/g, "fries"],
  [/पास्ता/g, "pasta"],
  [/सैंडविच/g, "sandwich"],
  [/कोक/g, "coke"],
  [/प्लेन/g, "plain"],
];

/**
 * Strips negated self-corrections so phrases like:
 *   - "एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़" -> "एक्स्ट्रा चीज़"
 *   - "मतलब cheese slice nahi, extra cheese" -> "extra cheese"
 * NEVER let the rejected word block or override the corrected choice!
 */
export function stripNegatedCorrections(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(
      /(?:मतलब\s+)?(?:एक\s+|a\s+|an\s+|one\s+)?(?:extra\s+slice|cheese\s+slice|slice|extra\s+cheese|cheesy\s+dip|mushroom|olives?|jalapenos?|paneer|corn|onion|tomato|capsicum|एक्स्ट्रा\s*स्लाइस|चीज़\s*स्लाइस|चीज\s*स्लाइस|स्लाइस|एक्स्ट्रा\s*चीज़|एक्स्ट्रा\s*चीज|चीज़ी\s*डिप|मशरूम|ऑलिव|जलापेनो|पनीर|कॉर्न)\s+(?:नहीं|नही|मत|nahi|nahin|not|no)\s*[,।\-–—]*\s*/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves which item INSIDE `cartSnapshot` the customer is referring to
 * (handling Hindi/Devanagari + English food nouns).
 * NEVER returns any item outside `cartSnapshot`!
 */
export function resolveTargetCartLine(
  transcript: string,
  cartSnapshot: MascotChatRequest["cartSnapshot"]
) {
  if (cartSnapshot.length === 0) return null;
  if (cartSnapshot.length === 1) return cartSnapshot[0]!;

  let norm = transcript.toLowerCase();
  for (const [re, en] of HINDI_CART_ITEM_TOKENS) {
    norm = norm.replace(re, ` ${en} `);
  }
  const queryTokens = new Set(
    norm
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3)
  );

  const generic = new Set(["pizza", "burger", "fries", "pasta", "sandwich", "coke", "with", "extra", "cheese", "blend"]);
  let bestLine = cartSnapshot[cartSnapshot.length - 1]!;
  let bestScore = 0;

  for (let i = cartSnapshot.length - 1; i >= 0; i--) {
    const line = cartSnapshot[i]!;
    const itemTokens = line.name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3);

    let score = 0;
    for (const it of itemTokens) {
      if (queryTokens.has(it)) {
        score += generic.has(it) ? 1 : 3;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestLine = line;
    }
  }

  return bestLine;
}

function matchesSpokenAddOn(targetText: string, aoName: string): boolean {
  const cleanedText = stripNegatedCorrections(targetText).toLowerCase();
  const aoLower = aoName.toLowerCase().trim();
  const hasSliceInText = /slice|स्लाइस/i.test(cleanedText);
  if (aoLower.includes("cheese slice") || aoLower.includes("slice")) {
    return hasSliceInText || /cheese\s*slice|चीज़\s*स्लाइस|चीज\s*स्लाइस/i.test(cleanedText);
  }
  if (hasSliceInText && aoLower.includes("cheese") && !aoLower.includes("slice")) {
    // When user specifically asked for "Cheese Slice" (not negated), don't confuse with generic "Extra Cheese"!
    return false;
  }
  return (
    cleanedText.includes(aoLower) ||
    (aoLower.includes("olive") && /olive|ऑलिव/i.test(cleanedText)) ||
    (aoLower.includes("extra cheese") && /extra\s+cheese|एक्स्ट्रा\s*चीज़|एक्स्ट्रा\s*चीज|चीज़|चीज/i.test(cleanedText)) ||
    (aoLower.includes("cheese") && !aoLower.includes("dip") && /cheese|चीज़|चीज/i.test(cleanedText)) ||
    (aoLower.includes("dip") && /dip|डिप/i.test(cleanedText)) ||
    (aoLower.includes("jalapeno") && /jalapeno|जलापेनो|जलापिनो/i.test(cleanedText)) ||
    (aoLower.includes("mushroom") && /mushroom|मशरूम/i.test(cleanedText)) ||
    (aoLower.includes("corn") && /corn|कॉर्न/i.test(cleanedText)) ||
    (aoLower.includes("capsicum") && /capsicum|शिमला/i.test(cleanedText)) ||
    (aoLower.includes("paneer") && /paneer|पनीर/i.test(cleanedText)) ||
    (aoLower.includes("onion") && /onion|प्याज़|प्याज/i.test(cleanedText)) ||
    (aoLower.includes("tomato") && /tomato|टमाटर/i.test(cleanedText)) ||
    (aoLower.includes("paprika") && /paprika|पैप्रिका/i.test(cleanedText)) ||
    (aoLower.includes("patty") && /patty|पैटी/i.test(cleanedText))
  );
}

const NO_ADDON_REGEX =
  /(?:koi\s+(?:bhi\s+)?(?:add[\s-]*ons?|toppings?|extras?)?\s*nahi|bina\s+(?:kisi\s+)?(?:add[\s-]*ons?|ऐड[\s-]*ऑन|toppings?|extras?|टॉपिंग)|(?:add[\s-]*ons?|ऐड[\s-]*ऑन|toppings?|टॉपिंग).{0,18}(?:ke\s+bina|के\s*बिना|bina|बिना|nahi|नहीं|mat|मत|chhod|chhor|छोड़|skip|स्किप|rehne|रहने|hata|हटा|no\b)|without\s+(?:any\s+)?(?:add[\s-]*ons?|toppings?|extras?)|no\s+(?:add[\s-]*ons?|toppings?|extras?)|plain|normal|simple|skip|nothing\s+else|don'?t\s+add\s+(?:anything|any)|kuch\s+(?:aur\s+)?nahi|nahi\s+chahiye|(?:aise|waise|vaise)\s+hi(?:\s+(?:jod[h]?|add|daal|dal|kar|de|rakh))?|chhod\s*do|rehne\s*do|just\s+add(?:\s+it)?|add\s+as\s+(?:it\s+)?is|as\s+is|confirm\s+card|done\b|कोई\s*(?:भी\s*)?(?:ऐड[\s-]*ऑन|add[\s-]*on|टॉपिंग|एक्स्ट्रा)?\s*नहीं|बिना\s*(?:किसी\s*)?(?:ऐड[\s-]*ऑन|add[\s-]*on|टॉपिंग|एक्स्ट्रा)|(?:ऐसे|वैसे)\s*ही\s*(?:जोड़|डाल|ऐड|कर|दे|रख)?|छोड़\s*दो|रहने\s*दो|मत\s*(?:डालो|लगाओ|जोड़ो|ऐड)|नहीं\s*चाहिए|कुछ\s*(?:और\s*)?नहीं|^\s*(?:no|nope|nah|nahi|nahin|नहीं|ना|skip|done|plain|ok|okay)\s*[.!।,\s]*$)/i;

// When the active card already has its size locked (`needsVariant === false && needsAddOnCheck === true`)
// and the user says "जोड़ दो" / "add kar do" (including STT-clipped "Add-on के जोड़ दो।") with NO specific add-on named,
// commit the active card as-is instead of looping back to size selection!
const COMMIT_ACTIVE_CARD_AS_IS_REGEX =
  /(?:जोड़\s*दो|ऐड\s*कर\s*दो|कार्ट\s*में\s*(?:डाल|जोड़)\s*दो|jod[h]?\s*do|add\s*(?:kar\s*)?do|cart\s*(?:mein|me)\s*(?:daal|dal|jod)\s*do|haan\s+(?:jod|add)\s*do|हाँ\s+(?:जोड़|ऐड)\s*दो)/i;

const COMMIT_LAST_REC_REGEX =
  /(?:haan\s+(?:add|daal|jod|yahi|kar)|yahi\s+(?:add|daal|cart|order)|add\s+it|add\s+that|yes\s+add|put\s+it\s+in|हाँ\s+(?:ऐड|डाल|जोड़|यही)|यही\s+डाल\s+दो)/i;

const PRICE_CRITERIA_INTENT_REGEX =
  /(?:most\s+expensive|costliest|highest\s+price|priciest|cheapest|lowest\s+price|sabse\s+mehanga|sabse\s+mehnga|sabse\s+sasta|budget|best\s+value|सबसे\s*महंगा|सबसे\s*महँगा|सबसे\s*सस्ता)/i;

function detectAddOnMultiplier(transcript: string): number {
  if (FIVE_QTY_REGEX.test(transcript)) return 5;
  if (FOUR_QTY_REGEX.test(transcript)) return 4;
  if (TRIPLE_REGEX.test(transcript)) return 3;
  if (DOUBLE_REGEX.test(transcript)) return 2;
  return 1;
}

function detectSpokenVariantFromText(
  transcript: string,
  variants: Array<{ id: string; name: string }>
): { id: string; name: string } | null {
  const lower = transcript.toLowerCase();
  for (const v of variants) {
    const key = normalizeVariantKey(v.name);
    if (lower.includes(v.name.toLowerCase())) return v;
    if (key && new RegExp(`\\b${key}\\b`, "i").test(lower)) return v;
  }
  if (/(large|लार्ज|bada)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "large") ?? null;
  }
  if (/(medium|मीडियम)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "medium") ?? null;
  }
  if (/(small|regular|स्मॉल|छोटा)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "small") ?? null;
  }
  return null;
}

/**
 * Deterministic post-processor implementing Problems 2, 3, and 4 safely on top of
 * Gemini + stateMachine outputs without losing any existing guardrails:
 *  - Problem 2 (BUG-005): Multi-item Customization Queue with pre-fill, tick completion & bulk shortcuts
 *  - Problem 3 (BUG-006/007): Double/triple add-on quantities, variant-aware pricing, in-place modifyCartItemAddOns & parent anti-deletion guard
 *  - Problem 4 (BUG-003): Deterministic resolveMenuCriteriaOrder + lastRecommendation memory
 */
export function applyPart1PostProcessing(params: {
  request: MascotChatRequest;
  response: MascotChatResponse;
  menuContext: LiveMenuContext;
}): {
  response: MascotChatResponse;
  customizationQueue: CustomizationQueueItem[];
  rulesApplied: string[];
} {
  const { request, menuContext } = params;
  const rulesApplied: string[] = [];
  let response: MascotChatResponse = { ...params.response };
  let toolCalls: MascotToolCall[] = [...response.toolCalls];
  const transcript = request.transcript.trim();
  const lower = transcript.toLowerCase();
  const mem = getPart1SessionMemory(request.sessionId);

  // Sync incoming client queue if provided (keeps client touch taps and server in 100% sync!)
  let queue: CustomizationQueueItem[] =
    request.customizationQueue !== undefined
      ? [...request.customizationQueue]
      : [...mem.customizationQueue];

  // ── PROBLEM 4: Deterministic Menu Criteria Query (BUG-003) ──
  const explicitCriteriaCall = toolCalls.find(
    (t): t is Extract<MascotToolCall, { name: "resolveMenuCriteriaOrder" }> =>
      t.name === "resolveMenuCriteriaOrder"
  );
  // Only honor resolveMenuCriteriaOrder when the transcript actually expresses a price/superlative intent!
  // Prevents hijacking named multi-item orders like "ek large Farmhouse aur ek large Paneer Tikka Pizza".
  const hasPriceCriteriaIntent = PRICE_CRITERIA_INTENT_REGEX.test(lower);
  const backupCriteria =
    !explicitCriteriaCall && hasPriceCriteriaIntent
      ? detectPriceCriteriaFromTranscript(transcript)
      : null;
  const criteria =
    explicitCriteriaCall && hasPriceCriteriaIntent
      ? explicitCriteriaCall.args
      : backupCriteria;

  if (explicitCriteriaCall && !hasPriceCriteriaIntent) {
    toolCalls = toolCalls.filter((t) => t.name !== "resolveMenuCriteriaOrder");
  }

  if (criteria) {
    const resolved = resolveMenuCriteriaOrder(menuContext, criteria);
    if (resolved) {
      rulesApplied.push("p4_resolve_menu_criteria");
      setPart1SessionMemory(request.sessionId, { lastRecommendation: resolved });
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "resolveMenuCriteriaOrder" &&
          t.name !== "filterMenu" &&
          t.name !== "openItemOptions" &&
          t.name !== "addToCart"
      );

      if (resolved.action === "add_to_cart") {
        toolCalls.push({
          name: "addToCart",
          args: {
            menuItemId: resolved.menuItem.id,
            itemName: resolved.menuItem.name,
            ...(resolved.variantId ? { variantId: resolved.variantId } : {}),
            ...(resolved.variantName ? { variantName: resolved.variantName } : {}),
            ...(resolved.pricing.addOns.length > 0
              ? {
                  addOns: resolved.pricing.addOns.map((a) => ({
                    id: a.addOnId,
                    name: a.name,
                    price: a.unitPrice,
                    quantity: a.quantity,
                  })),
                }
              : {}),
            quantity: resolved.pricing.itemQuantity,
            authoritativeUnitPrice: resolved.pricing.effectiveVariantPrice,
          },
        });
        response = {
          ...response,
          replyTextHindi: `${resolved.summaryHindi} कुछ और जोड़ें या checkout करें?`,
          displayText: `${resolved.summaryHindi} कुछ और जोड़ें या checkout करें?`,
          mood: "happy_cart",
          quickChips: [
            { id: "p4-co", label: "Checkout", value: "Bas itna hi, checkout kar do" },
            { id: "p4-more", label: "Add More", value: "Aur item dikhao" },
          ],
        };
      } else if (resolved.action === "queue_customize") {
        const qItem = createCustomizationQueueItem(resolved.menuItem, {
          variantId: resolved.variantId,
          itemQuantity: resolved.pricing.itemQuantity,
          selectedAddOns: resolved.pricing.addOns.map((a) => ({
            addOnId: a.addOnId,
            quantity: a.quantity,
          })),
        });
        queue = normalizeQueueActivePointer([...queue.filter((q) => q.status !== "completed"), qItem]).queue;
        response = {
          ...response,
          replyTextHindi: buildActiveQueuePromptHindi(queue) ?? resolved.summaryHindi,
          displayText: buildActiveQueuePromptHindi(queue) ?? resolved.summaryHindi,
          mood: "speaking",
        };
      } else {
        response = {
          ...response,
          replyTextHindi: `${resolved.summaryHindi} क्या इसे कार्ट में जोड़ दूँ?`,
          displayText: `${resolved.summaryHindi} क्या इसे कार्ट में जोड़ दूँ?`,
          mood: "speaking",
          quickChips: [
            { id: "p4-add-rec", label: `✅ Add ₹${resolved.pricing.lineTotal}`, value: "Haan add kar do" },
            { id: "p4-other", label: "See Menu", value: "Pizza dikhao" },
          ],
        };
      }
    }
  } else if (
    mem.lastRecommendation &&
    COMMIT_LAST_REC_REGEX.test(transcript) &&
    toolCalls.filter((t) => t.name === "addToCart" || t.name === "submitOrderToPOS").length === 0
  ) {
    // Commit saved recommendation directly ("haan add kar do" -> never reset to blank menu!)
    const rec = mem.lastRecommendation;
    rulesApplied.push("p4_commit_last_recommendation");
    toolCalls = [
      {
        name: "addToCart",
        args: {
          menuItemId: rec.menuItem.id,
          itemName: rec.menuItem.name,
          ...(rec.variantId ? { variantId: rec.variantId } : {}),
          ...(rec.variantName ? { variantName: rec.variantName } : {}),
          ...(rec.pricing.addOns.length > 0
            ? {
                addOns: rec.pricing.addOns.map((a) => ({
                  id: a.addOnId,
                  name: a.name,
                  price: a.unitPrice,
                  quantity: a.quantity,
                })),
              }
            : {}),
          quantity: rec.pricing.itemQuantity,
          authoritativeUnitPrice: rec.pricing.effectiveVariantPrice,
        },
      },
    ];
    setPart1SessionMemory(request.sessionId, { lastRecommendation: null });
    response = {
      ...response,
      replyTextHindi: `जी, ${rec.pricing.itemQuantity} ${rec.menuItem.name}${rec.variantName ? ` (${rec.variantName})` : ""} कार्ट में जोड़ दिया गया है (कुल ${rec.pricing.lineTotal} रुपये)। कुछ और चाहिए या checkout करें?`,
      displayText: `जी, ${rec.pricing.itemQuantity} ${rec.menuItem.name}${rec.variantName ? ` (${rec.variantName})` : ""} कार्ट में जोड़ दिया गया है (कुल ${rec.pricing.lineTotal} रुपये)। कुछ और चाहिए या checkout करें?`,
      mood: "happy_cart",
    };
  }

  // ── PROBLEM 3: Hard Anti-Deletion Guardrail + In-Place modifyCartItemAddOns (BUG-006 & BUG-007) ──
  const isAddOnEdit = ADDON_EDIT_INTENT_REGEX.test(transcript);
  const explicitParentDelete = EXPLICIT_PARENT_DELETE_REGEX.test(transcript);
  const hasParentRemoveCall = toolCalls.some((t) => t.name === "removeFromCart");
  const hasModifyAddOnsCall = toolCalls.some((t) => t.name === "modifyCartItemAddOns");

  if (isAddOnEdit && !explicitParentDelete && request.cartSnapshot.length > 0) {
    // HARD BLOCK removeFromCart on parent pizza whenever user only asked to edit/delete/add add-ons!
    if (hasParentRemoveCall && !hasModifyAddOnsCall) {
      const targetRemove = toolCalls.find((t) => t.name === "removeFromCart");
      const cartLine =
        request.cartSnapshot.find((c) => c.cartItemId === targetRemove?.args.cartItemId) ??
        [...request.cartSnapshot].reverse().find((c) => c.addOns.length > 0) ??
        request.cartSnapshot[request.cartSnapshot.length - 1]!;
      const dbItem = menuContext.items.find((i) => i.id === cartLine.menuItemId);

      if (dbItem) {
        const compatible = getPricedCompatibleAddOns(dbItem, cartLine.variantName);
        const isRemoving = REMOVE_WORD_REGEX.test(transcript);
        const targetText = buildTargetClauseText(transcript, isRemoving);
        const mult = detectAddOnMultiplier(transcript);
        const ops: MascotAddOnOperation[] = [];

        for (const ao of compatible) {
          const mentioned = matchesSpokenAddOn(targetText, ao.name);
          if (!mentioned) continue;
          if (isRemoving) {
            const existsOnLine = cartLine.addOns.some((c) => c.id === ao.addOnId);
            if (existsOnLine) {
              ops.push({
                action: "remove",
                addOnId: ao.addOnId,
                name: ao.name,
                price: ao.unitPrice,
                quantity: mult,
              });
            }
          } else {
            ops.push({
              action: "add",
              addOnId: ao.addOnId,
              name: ao.name,
              price: ao.unitPrice,
              quantity: mult,
            });
          }
        }

        if (ops.length > 0) {
          rulesApplied.push("p3_blocked_parent_delete_rewrote_modify_addons");
          // Remove unsafe parent removeFromCart & duplicate addToCart calls
          toolCalls = toolCalls.filter(
            (t) => t.name !== "removeFromCart" && t.name !== "addToCart"
          );
          toolCalls.push({
            name: "modifyCartItemAddOns",
            args: {
              cartItemId: cartLine.cartItemId,
              menuItemId: cartLine.menuItemId,
              operations: ops,
            },
          });

          // Compute exact new line price via shared pricing engine
          const nextAddOnInputs = new Map<string, number>();
          for (const ex of cartLine.addOns) nextAddOnInputs.set(ex.id, ex.quantity || 1);
          for (const op of ops) {
            const cur = nextAddOnInputs.get(op.addOnId) ?? 0;
            if (op.action === "add") nextAddOnInputs.set(op.addOnId, Math.min(5, cur + (op.quantity ?? 1)));
            else if (op.action === "remove") {
              const rem = op.quantity !== undefined ? cur - op.quantity : 0;
              if (rem <= 0) nextAddOnInputs.delete(op.addOnId);
              else nextAddOnInputs.set(op.addOnId, rem);
            } else if (op.action === "set_quantity") {
              if ((op.quantity ?? 0) <= 0) nextAddOnInputs.delete(op.addOnId);
              else nextAddOnInputs.set(op.addOnId, Math.min(5, op.quantity!));
            }
          }
          const calc = calculateAuthoritativeLinePrice({
            menuItem: dbItem,
            variantId: cartLine.variantId ?? null,
            selectedAddOns: Array.from(nextAddOnInputs.entries()).map(([addOnId, quantity]) => ({
              addOnId,
              quantity,
            })),
            itemQuantity: cartLine.quantity,
          });
          const hasRemove = ops.some((op) => op.action === "remove");
          const hasAdd = ops.some((op) => op.action === "add" || op.action === "set_quantity");
          const addedLabel = ops
            .filter((op) => op.action !== "remove")
            .map((op) => `${op.quantity && op.quantity > 1 ? `${op.quantity}× ` : ""}${op.name}`)
            .join(" और ");
          const removedLabel = ops
            .filter((op) => op.action === "remove")
            .map((op) => op.name)
            .join(" और ");
          const reply = hasRemove && !hasAdd
            ? `हो गया, ${cartLine.name} से ${removedLabel} हटा दी है (नया कुल ₹${calc.lineTotal})।`
            : hasAdd && !hasRemove
              ? `जी, ${cartLine.name} में ${addedLabel} जोड़ दिया है (नया कुल ₹${calc.lineTotal})!`
              : `हो गया, ${cartLine.name} की टॉपिंग्स अपडेट हो गई हैं (नया कुल ₹${calc.lineTotal})!`;
          response = {
            ...response,
            replyTextHindi: reply,
            displayText: reply,
            mood: "happy_cart",
          };
        }
      }
    }
  }

  // Validate any modifyCartItemAddOns tool call strictly against DB add-on pricing
  // ZERO-LIE GUARD: Never say "टॉपिंग्स अपडेट कर दी हैं" if safeOps ended up empty!
  const validatedModifyCalls: MascotToolCall[] = [];
  let droppedInvalidModifyCount = 0;
  for (const tc of toolCalls) {
    if (tc.name !== "modifyCartItemAddOns") {
      validatedModifyCalls.push(tc);
      continue;
    }
    const line =
      (tc.args.cartItemId
        ? request.cartSnapshot.find((c) => c.cartItemId === tc.args.cartItemId)
        : undefined) ??
      (tc.args.menuItemId
        ? [...request.cartSnapshot].reverse().find((c) => c.menuItemId === tc.args.menuItemId)
        : undefined) ??
      [...request.cartSnapshot].reverse()[0];
    if (!line) {
      droppedInvalidModifyCount += 1;
      continue;
    }
    const dbItem = menuContext.items.find((i) => i.id === line.menuItemId);
    if (!dbItem) {
      droppedInvalidModifyCount += 1;
      continue;
    }
    const compatible = getPricedCompatibleAddOns(dbItem, line.variantName);
    const safeOps: MascotAddOnOperation[] = [];
    for (const op of tc.args.operations) {
      let resolved = resolveVariantAddOnPrice(dbItem, line.variantName, op.addOnId);
      // Fallback: heal slightly wrong addOnId emitted by Gemini using spoken/passed name
      if (!resolved && (op.name || transcript)) {
        const hit =
          (op.name
            ? compatible.find((c) => c.name.toLowerCase() === op.name!.toLowerCase())
            : undefined) ??
          compatible.find((c) => matchesSpokenAddOn(transcript.toLowerCase(), c.name));
        if (hit) {
          resolved = {
            id: hit.addOnId,
            name: hit.name,
            addonGroup: hit.addonGroup,
            unitPrice: hit.unitPrice,
          };
        }
      }
      if (!resolved) continue;
      const qtyMult = Math.max(
        1,
        Math.min(5, op.quantity ?? (op.action === "add" ? detectAddOnMultiplier(transcript) : 1))
      );
      safeOps.push({
        action: op.action,
        addOnId: resolved.id,
        name: resolved.name,
        price: resolved.unitPrice,
        quantity: op.action === "set_quantity" ? Math.max(0, Math.min(5, op.quantity ?? 0)) : qtyMult,
      });
    }
    if (safeOps.length === 0) {
      droppedInvalidModifyCount += 1;
      continue;
    }
    validatedModifyCalls.push({
      name: "modifyCartItemAddOns",
      args: {
        cartItemId: line.cartItemId,
        menuItemId: line.menuItemId,
        operations: safeOps,
      },
    });
  }
  toolCalls = validatedModifyCalls;

  // Auto-heal / Honest Reply when modifyCartItemAddOns was dropped by validation
  if (
    droppedInvalidModifyCount > 0 &&
    !toolCalls.some((t) => t.name === "modifyCartItemAddOns") &&
    request.cartSnapshot.length > 0
  ) {
    const targetLine = [...request.cartSnapshot].reverse()[0]!;
    const targetDbItem = menuContext.items.find((i) => i.id === targetLine.menuItemId);
    const compatible = targetDbItem
      ? getPricedCompatibleAddOns(targetDbItem, targetLine.variantName)
      : [];
    const lastBotMsg =
      [...request.history].reverse().find((h) => h.role === "assistant")?.text ?? "";
    const qty = detectAddOnMultiplier(transcript);
    const matched = compatible.filter(
      (c) =>
        matchesSpokenAddOn(lower, c.name) ||
        (/^(?:हाँ|हां|जी|डलवा\s*दो|डाल\s*दो|कर\s*दो|add|yes|ok)/i.test(transcript.trim()) &&
          matchesSpokenAddOn(lastBotMsg.toLowerCase(), c.name))
    );
    if (matched.length > 0 && targetDbItem) {
      const healedOps: MascotAddOnOperation[] = matched.map((m) => ({
        action: "add",
        addOnId: m.addOnId,
        name: m.name,
        price: m.unitPrice,
        quantity: qty,
      }));
      toolCalls.push({
        name: "modifyCartItemAddOns",
        args: {
          cartItemId: targetLine.cartItemId,
          menuItemId: targetLine.menuItemId,
          operations: healedOps,
        },
      });
      const label = healedOps
        .map((o) => `${o.quantity && o.quantity > 1 ? `${o.quantity}× ` : ""}${o.name}`)
        .join(" और ");
      const reply = `जी, ${targetLine.name} में ${label} जोड़ दिए हैं!`;
      response = { ...response, replyTextHindi: reply, displayText: reply, mood: "happy_cart" };
      rulesApplied.push("p3_auto_healed_modify_addons");
    } else if (/(?:टॉपिंग्स?\s+अपडेट|अपडेट\s+कर\s+दी|जोड़\s+दी\s+है|डाल\s+दी\s+है)/i.test(response.replyTextHindi)) {
      const honestReply =
        "माफ़ कीजिए, वो टॉपिंग अभी अपडेट नहीं हो पाई — कृपया उपलब्ध टॉपिंग का नाम दोबारा बताएं या स्क्रीन से चुनें।";
      response = {
        ...response,
        replyTextHindi: honestReply,
        displayText: honestReply,
        mood: "confused",
      };
      rulesApplied.push("p3_blocked_fake_topping_update_lie");
    }
  }

  // Apply spoken multiplier ("double extra cheese") to addToCart addOns if LLM passed qty: 1
  const spokenMult = detectAddOnMultiplier(transcript);
  if (spokenMult > 1) {
    toolCalls = toolCalls.map((tc) => {
      if (tc.name !== "addToCart" || !tc.args.addOns?.length) return tc;
      const dbItem = menuContext.items.find((i) => i.id === tc.args.menuItemId);
      if (!dbItem) return tc;
      const updatedAddOns = tc.args.addOns.map((ao) => {
        const aoLower = ao.name.toLowerCase();
        const isTargeted =
          lower.includes(aoLower) ||
          (aoLower.includes("cheese") && /(?:double|triple|2x|3x|डबल|ट्रिपल).{0,15}cheese/i.test(lower)) ||
          tc.args.addOns!.length === 1;
        const resolved = resolveVariantAddOnPrice(dbItem, tc.args.variantName, ao.id);
        return {
          ...ao,
          price: resolved?.unitPrice ?? ao.price,
          quantity: isTargeted ? Math.max(ao.quantity || 1, spokenMult) : ao.quantity || 1,
        };
      });
      if (updatedAddOns.some((a) => a.quantity > 1)) {
        rulesApplied.push("p3_addon_multiplier_applied");
      }
      return {
        ...tc,
        args: { ...tc.args, addOns: updatedAddOns },
      };
    });
  }

  // ── PROBLEM 2: Multi-Card Customization Queue (BUG-005) ──
  const openCalls = toolCalls.filter(
    (t): t is Extract<MascotToolCall, { name: "openItemOptions" }> =>
      t.name === "openItemOptions"
  );

  const hasActiveQueue = queue.some((q) => q.status !== "completed");
  const correctedTranscript = stripNegatedCorrections(transcript);
  const correctedLower = correctedTranscript.toLowerCase();

  // 1b. Direct add-on edit on an EXISTING cart item (e.g. "अनियन पिज़्ज़ा में एक्स्ट्रा चीज़ ऐड कर दो",
  //     "पांच चीज़ स्लाइस डलवा दो", "एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़ ऐड कर दो")
  //     HARD CART-ONLY GUARD:
  //       • Always resolve target strictly inside `request.cartSnapshot` (NEVER suggest an item NOT in cart!).
  //       • If the target cart item has NO add-ons (like Onion Blend Pizza in DB), say so honestly
  //         instead of hallucinating "क्या मैं इसे 4 Cheese Extravaganza Pizza में ऐड कर दूँ?"!
  if (
    !hasActiveQueue &&
    request.cartSnapshot.length > 0 &&
    !toolCalls.some((t) => t.name === "modifyCartItemAddOns")
  ) {
    const lastBotMsg =
      [...request.history].reverse().find((h) => h.role === "assistant")?.text ?? "";
    const isConfirmingSuggestedAddOn =
      /^\s*(?:हाँ|हां|हांजी|जी\s*हाँ|जी|डलवा\s*दो|डाल\s*दो|लगवा\s*दो|कर\s*दो|yes|ok|add\s*it|dalwa\s*do|daal\s*do)[.!।?\s]*$/i.test(
        transcript.trim()
      ) &&
      /(?:टॉपिंग|चीज़|cheese|slice|स्लाइस|एक्स्ट्रा|dip|डिप|पसंद\s*करते|डलवा\s*दूँ|डाल\s*दूँ)/i.test(
        lastBotMsg
      );
    const hasExplicitQtyAddOnPhrase =
      /(?:चीज़\s*स्लाइस|चीज\s*स्लाइस|cheese\s*slice|एक्स्ट्रा\s*चीज़|एक्स्ट्रा\s*चीज|extra\s*cheese|cheesy\s*dip|चीज़ी\s*डिप|ऑलिव|olive|जलापेनो|jalapeno|मशरूम|mushroom|पनीर|paneer)/i.test(
        correctedTranscript
      ) &&
      /(?:डलवा|डाल|जोड़|लगा|ऐड|add|daal|dalwa|jod)/i.test(correctedTranscript) &&
      !/(?:हटा|निकाल|remove|delete)/i.test(correctedTranscript);
    const refersToCartItem =
      /(?:कार्ट|उसमें|इसमें|वाले\s+में|जो\s+मैंने\s+(?:ऐड|डाल|ऑर्डर)|added|in\s+my\s+cart|in\s+it)/i.test(
        transcript
      );
    const replyProposesForeignItem =
      toolCalls.some(
        (t) =>
          (t.name === "addToCart" || t.name === "openItemOptions") &&
          !request.cartSnapshot.some((c) => c.menuItemId === t.args.menuItemId)
      ) ||
      /(?:क्या\s+मैं\s+इसे|इसे\s+.{3,45}\s+में\s+(?:ऐड|डाल|जोड़))/.test(response.replyTextHindi);

    if (
      isConfirmingSuggestedAddOn ||
      (hasExplicitQtyAddOnPhrase &&
        (!toolCalls.some((t) => t.name === "addToCart") || refersToCartItem || replyProposesForeignItem))
    ) {
      const targetLine = resolveTargetCartLine(correctedTranscript, request.cartSnapshot)!;
      const targetDbItem = menuContext.items.find((i) => i.id === targetLine.menuItemId);
      if (targetDbItem) {
        const compatible = getPricedCompatibleAddOns(targetDbItem, targetLine.variantName);
        const searchSrc = hasExplicitQtyAddOnPhrase ? correctedLower : lastBotMsg.toLowerCase();
        const matched = compatible.filter((c) => matchesSpokenAddOn(searchSrc, c.name));
        if (matched.length > 0) {
          const qty = detectAddOnMultiplier(hasExplicitQtyAddOnPhrase ? correctedTranscript : lastBotMsg);
          const ops: MascotAddOnOperation[] = matched.map((m) => ({
            action: "add",
            addOnId: m.addOnId,
            name: m.name,
            price: m.unitPrice,
            quantity: qty,
          }));
          // Strip any foreign item hallucination emitted for an item NOT in cart
          if (replyProposesForeignItem) {
            toolCalls = toolCalls.filter((t) => t.name !== "addToCart" && t.name !== "openItemOptions");
          }
          toolCalls.push({
            name: "modifyCartItemAddOns",
            args: {
              cartItemId: targetLine.cartItemId,
              menuItemId: targetLine.menuItemId,
              operations: ops,
            },
          });
          const label = ops
            .map((o) => `${o.quantity && o.quantity > 1 ? `${o.quantity}× ` : ""}${o.name}`)
            .join(" और ");
          const reply = `जी, ${targetLine.name} में ${label} जोड़ दिए हैं!`;
          response = {
            ...response,
            replyTextHindi: reply,
            displayText: reply,
            mood: "happy_cart",
          };
          rulesApplied.push("p3_direct_or_confirmed_addon_added");
        } else if (refersToCartItem || replyProposesForeignItem) {
          // NEVER hallucinate adding to some other pizza not in cart!
          toolCalls = toolCalls.filter((t) => {
            if (t.name === "addToCart" || t.name === "openItemOptions") {
              return request.cartSnapshot.some((c) => c.menuItemId === t.args.menuItemId);
            }
            return true;
          });
          const requestedLabel = /एक्स्ट्रा\s*चीज़|एक्स्ट्रा\s*चीज|extra\s*cheese/i.test(correctedTranscript)
            ? "Extra Cheese"
            : /चीज़\s*स्लाइस|चीज\s*स्लाइस|cheese\s*slice/i.test(correctedTranscript)
              ? "Cheese Slice"
              : /चीज़ी\s*डिप|cheesy\s*dip/i.test(correctedTranscript)
                ? "Cheesy Dip"
                : "ये add-on";
          const honestReply =
            compatible.length === 0
              ? `जी, आपकी कार्ट के ${targetLine.name} में कोई extra add-on या topping उपलब्ध नहीं है। क्या इसे ऐसे ही रखें या कोई और आइटम जोड़ें?`
              : `जी, ${targetLine.name} में ${requestedLabel} उपलब्ध नहीं है — इसमें ${compatible
                  .slice(0, 3)
                  .map((c) => c.name)
                  .join(", ")} उपलब्ध हैं।`;
          response = {
            ...response,
            replyTextHindi: honestReply,
            displayText: honestReply,
            mood: "speaking",
          };
          rulesApplied.push("p3_blocked_foreign_cart_addon_suggestion");
        }
      }
    }
  }

  // 2a. Multi-card per-item assignment ("Maharaja large aur Italian medium aur 4 cheese medium bina topping")
  if (hasActiveQueue) {
    const multiAssigned = applyMultiCardAssignmentsFromTranscript(queue, transcript, menuContext);
    if (multiAssigned.applied) {
      rulesApplied.push("p2_multi_card_per_item_assigned");
      queue = multiAssigned.queue;
      if (multiAssigned.committedToolCalls.length > 0) {
        toolCalls = [
          ...toolCalls.filter((t) => t.name !== "openItemOptions" && t.name !== "addToCart"),
          ...multiAssigned.committedToolCalls,
        ];
      } else {
        toolCalls = toolCalls.filter((t) => t.name !== "openItemOptions");
      }
      response = {
        ...response,
        replyTextHindi: multiAssigned.summaryHindi ?? response.replyTextHindi,
        displayText: multiAssigned.summaryHindi ?? response.displayText,
        mood: multiAssigned.committedToolCalls.length > 0 ? "happy_cart" : "speaking",
        quickChips: buildQueueQuickChips(queue),
      };
      setPart1SessionMemory(request.sessionId, { customizationQueue: queue });
      return {
        rulesApplied,
        customizationQueue: queue,
        response: {
          ...response,
          toolCalls,
          ...(queue.length > 0 ? { customizationQueue: queue } : {}),
        },
      };
    }

    const bulk = applyBulkQueueShortcut(queue, transcript, menuContext);
    if (bulk.applied) {
      rulesApplied.push("p2_bulk_queue_shortcut");
      queue = bulk.queue;
      if (bulk.committedToolCalls.length > 0) {
        toolCalls = [
          ...toolCalls.filter((t) => t.name !== "openItemOptions"),
          ...bulk.committedToolCalls,
        ];
      }
      if (bulk.summaryHindi) {
        response = {
          ...response,
          replyTextHindi: bulk.summaryHindi,
          displayText: bulk.summaryHindi,
          mood: bulk.committedToolCalls.length > 0 ? "happy_cart" : "speaking",
        };
      }
    } else {
      // 2b. Check if user answered ONLY the active card (variant and/or add-ons or "no add-ons" / "sab kar do")
      // STRICT ACTIVE-CARD ISOLATION (Bug 3A & 3B): NEVER commit a non-active queued card on a size/add-on turn!
      const activeCard = queue.find((q) => q.status === "active");
      const nonActiveIds = new Set(
        queue.filter((q) => q.status !== "active" && q.status !== "completed").map((q) => q.menuItemId)
      );
      const isBareSizeReply =
        /^\s*(?:(?:\d+|ek|एक)\s+)?(?:small|regular|medium|large|bada|chhota|स्मॉल|मीडियम|लार्ज|बड़ा|छोटा)(?:\s+(?:size|wala|kar\s*do|karo|de\s*do|chahiye|साइज़|वाला|कर\s*दो))?\s*[.!।?]*$/i.test(
          transcript
        );

      if (activeCard) {
        const dbItem = menuContext.items.find((i) => i.id === activeCard.menuItemId);
        if (dbItem) {
          // Inherit already-selected variant into any raw Gemini addToCart missing variantId
          if (activeCard.selectedVariantId) {
            toolCalls = toolCalls.map((t) => {
              if (
                t.name === "addToCart" &&
                t.args.menuItemId === activeCard.menuItemId &&
                !t.args.variantId
              ) {
                return {
                  ...t,
                  args: {
                    ...t.args,
                    variantId: activeCard.selectedVariantId!,
                    ...(activeCard.selectedVariantName
                      ? { variantName: activeCard.selectedVariantName }
                      : {}),
                  },
                };
              }
              return t;
            });
          }

          const pickedVariant = detectSpokenVariantFromText(transcript, dbItem.variants);
          const selectedVarName = pickedVariant?.name ?? activeCard.selectedVariantName;
          const compat = getPricedCompatibleAddOns(dbItem, selectedVarName);
          // Strip cheese/item-name substrings (e.g. "4 cheese", "cheese crust") so pizza names
          // never falsely trigger Extra Cheese add-on!
          const cleanedForAddOns = transcript
            .replace(/\b\d+\s*cheese\b/gi, " ")
            .replace(/\bcheese\s+(?:crust|burst|extravaganza|lover|pizza)\b/gi, " ")
            .replace(/\bextra\s+vegetables?\b/gi, " ");
          const pickedAddOns = matchHindiEnglishAddOns(cleanedForAddOns, compat, spokenMult);
          const hasLockedVariant =
            Boolean(activeCard.selectedVariantId) && !activeCard.needsVariant;
          const isExplicitCommitWithoutAddOn =
            hasLockedVariant &&
            activeCard.needsAddOnCheck &&
            pickedAddOns.length === 0 &&
            !pickedVariant &&
            COMMIT_ACTIVE_CARD_AS_IS_REGEX.test(transcript);
          const wantsNoAddOn =
            pickedAddOns.length === 0 &&
            (NO_ADDON_REGEX.test(transcript) || isExplicitCommitWithoutAddOn);

          if (
            pickedVariant ||
            pickedAddOns.length > 0 ||
            wantsNoAddOn ||
            (openCalls.length === 0 && isBareSizeReply)
          ) {
            // SINGLE OWNER FOR ACTIVE CARD: Strip ANY openItemOptions & non-active addToCart / orderMultipleItems!
            toolCalls = toolCalls.filter((t) => {
              if (t.name === "openItemOptions") return false;
              if (t.name === "orderMultipleItems") return false;
              if (t.name === "addToCart" && nonActiveIds.has(t.args.menuItemId)) {
                rulesApplied.push("fix3b_blocked_non_active_card_commit");
                return false;
              }
              return true;
            });

            const nextVarId = pickedVariant?.id ?? activeCard.selectedVariantId;
            const mergedAos = [
              ...activeCard.selectedAddOns.map((a) => ({
                addOnId: a.addOnId,
                quantity: a.quantity,
              })),
            ];
            for (const pAo of pickedAddOns) {
              const hit = mergedAos.find((m) => m.addOnId === pAo.addOnId);
              if (hit) hit.quantity = Math.max(hit.quantity, pAo.quantity);
              else mergedAos.push(pAo);
            }
            const nextAvailAddOns = getPricedCompatibleAddOns(dbItem, selectedVarName);
            const canComplete =
              (dbItem.variants.length <= 1 || Boolean(nextVarId)) &&
              (wantsNoAddOn || pickedAddOns.length > 0 || nextAvailAddOns.length === 0 || !activeCard.needsAddOnCheck);

            queue = updateQueueItemSelection(
              queue,
              activeCard.queueItemId,
              {
                variantId: nextVarId,
                addOns: mergedAos,
                complete: canComplete,
              },
              menuContext
            );
            const updatedCard = queue.find((q) => q.queueItemId === activeCard.queueItemId)!;
            const normalized = normalizeQueueActivePointer(queue);
            queue = normalized.queue;

            if (canComplete) {
              const commitCall = queueItemToAddToCartCall(updatedCard, menuContext);
              if (commitCall) {
                toolCalls = [
                  ...toolCalls.filter(
                    (t) =>
                      t.name !== "addToCart" &&
                      t.name !== "openItemOptions" &&
                      t.name !== "modifyCartItemAddOns"
                  ),
                  commitCall,
                ];
              }
              rulesApplied.push("p2_queue_card_completed");
              const nextActive = queue.find((q) => q.status === "active");
              const nextStepHint = nextActive
                ? nextActive.needsVariant
                  ? "अब अगले का साइज़ बताइए।"
                  : "अब अगले के options बताइए।"
                : null;
              const realCompatCount = nextAvailAddOns.filter(
                (a) => !isAdditionalUpsellAddOn(a)
              ).length;
              const addedAllTag =
                realCompatCount > 2 && updatedCard.selectedAddOns.length >= realCompatCount
                  ? " सभी टॉपिंग्स के साथ"
                  : updatedCard.selectedAddOns.length === 1
                    ? ` (${updatedCard.selectedAddOns[0]!.name} के साथ)`
                    : "";
              const ack = pickWarmAcknowledgement(
                queue.filter((q) => q.status === "completed").length + request.history.length
              );
              const sug = buildPostAddSuggestionHindi(
                updatedCard.itemName,
                request.cartSnapshot.map((c) => c.name)
              );
              const reply = nextStepHint
                ? `${ack} जुड़ गया${addedAllTag}! ${nextStepHint}`
                : `${ack} ${sug.replyHindi}`;
              const nextChips: MascotQuickChip[] = nextStepHint
                ? buildQueueQuickChips(queue)
                : sug.quickChips;
              response = {
                ...response,
                replyTextHindi: reply,
                displayText: reply,
                mood: "happy_cart",
                quickChips: nextChips,
              };
            } else {
              // Hard invariant: NEVER emit a size-asking prompt or Small/Medium/Large chips when selectedVariantId is set!
              const stayReply = buildToppingSuggestionPrompt(
                updatedCard.availableAddOnsForCurrentVariant,
                pickWarmAcknowledgement(request.history.length + 1)
              );
              const addOnChips: MascotQuickChip[] = buildQueueQuickChips(queue);
              response = {
                ...response,
                replyTextHindi: stayReply,
                displayText: stayReply,
                mood: "speaking",
                quickChips: addOnChips,
              };
              rulesApplied.push("fix2_locked_active_card_addon_check");
              // HARD BLOCK raw Gemini addToCart while active card still needs add-on check!
              toolCalls = toolCalls.filter((t) => t.name !== "addToCart");
            }
          } else if (hasLockedVariant && activeCard.needsAddOnCheck) {
            // HARD INVARIANT: Variant is already selected on activeCard (e.g. Medium ₹429).
            // NEVER let Gemini or toolValidator leak a "कौन सा साइज़ चाहिए?" reply or Small/Medium/Large chips!
            const repliesWithSizeLoop =
              /(?:कौन\s*सा\s*साइज़|which\s*size|small.{0,20}medium|स्क्रीन\s*पर\s*दिख\s*रहे\s*हैं\s*उपलब्ध)/i.test(
                response.replyTextHindi
              ) || toolCalls.some((t) => t.name === "openItemOptions");
            if (repliesWithSizeLoop) {
              const addOnStayReply = buildToppingSuggestionPrompt(
                activeCard.availableAddOnsForCurrentVariant
              );
              const addOnChips: MascotQuickChip[] = buildQueueQuickChips(queue);
              toolCalls = toolCalls.filter(
                (t) => t.name !== "openItemOptions" && t.name !== "addToCart"
              );
              response = {
                ...response,
                replyTextHindi: addOnStayReply,
                displayText: addOnStayReply,
                mood: "speaking",
                quickChips: addOnChips,
              };
              rulesApplied.push("fix_blocked_locked_variant_size_loop");
            }
          }
        }
      }
    }
  } else if (toolCalls.some((t) => t.name === "openItemOptions")) {
    const freshOpenCalls = toolCalls.filter(
      (t): t is Extract<MascotToolCall, { name: "openItemOptions" }> =>
        t.name === "openItemOptions"
    );
    // Route ALL voice-ordered customizable items (even 1!) into the non-blocking multi-card dock —
    // NEVER emit legacy `openItemOptions` modal popup!
    const prefillVarKey = detectSpokenVariantFromText(transcript, [
      { id: "small", name: "Small" },
      { id: "medium", name: "Medium" },
      { id: "large", name: "Large" },
    ])?.id ?? null;

    const newCards: CustomizationQueueItem[] = [];
    const directAddCalls: MascotToolCall[] = [];
    for (const oc of freshOpenCalls) {
      const dbItem = menuContext.items.find((i) => i.id === oc.args.menuItemId);
      if (!dbItem) continue;
      // Pre-fill spoken size (e.g. "large") if available on this item
      const matchedVar = prefillVarKey
        ? dbItem.variants.find((v) => normalizeVariantKey(v.name) === prefillVarKey)
        : undefined;
      const singleVar = dbItem.variants.length === 1 ? dbItem.variants[0] : undefined;
      const hasRealCustomizations = dbItem.addOns.some((a) => !isAdditionalUpsellAddOn(a));
      // If item has <=1 variant and ONLY cross-sell/additional add-ons (Ice Cream, Oreo, Fries),
      // add it DIRECTLY to cart instead of forcing a fake customization card!
      if (dbItem.variants.length <= 1 && !hasRealCustomizations) {
        const calc = calculateAuthoritativeLinePrice({
          menuItem: dbItem,
          variantId: singleVar?.id ?? null,
          selectedAddOns: [],
          itemQuantity: 1,
        });
        directAddCalls.push({
          name: "addToCart",
          args: {
            menuItemId: dbItem.id,
            itemName: dbItem.name,
            ...(singleVar ? { variantId: singleVar.id, variantName: singleVar.name } : {}),
            quantity: 1,
            authoritativeUnitPrice: calc.unitPrice,
          },
        });
        rulesApplied.push("dynamic_direct_add_upsell_only_item");
        continue;
      }
      newCards.push(
        createCustomizationQueueItem(dbItem, {
          variantId: matchedVar?.id ?? null,
          itemQuantity: 1,
        })
      );
    }

    if (directAddCalls.length > 0) {
      toolCalls = [
        ...toolCalls.filter((t) => t.name !== "openItemOptions"),
        ...directAddCalls,
      ];
    }

    if (newCards.length >= 1) {
      const normalized = normalizeQueueActivePointer(newCards);
      queue = normalized.queue;
      // Strip ALL openItemOptions so legacy ItemCustomizationModal never pops over cards!
      toolCalls = toolCalls.filter((t) => t.name !== "openItemOptions");
      rulesApplied.push(
        newCards.length >= 2 ? "p2_multi_card_queue_created" : "fix1_single_card_queue_created"
      );
      const firstPrompt = buildActiveQueuePromptHindi(queue);
      if (firstPrompt) {
        const directAddedNames = toolCalls
          .filter((t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart")
          .map((t) => t.args.itemName)
          .slice(0, 2)
          .join(" और ");
        const prefix = directAddedNames ? `जी, ${directAddedNames} कार्ट में जुड़ गया! ` : "";
        response = {
          ...response,
          replyTextHindi: `${prefix}${firstPrompt}`,
          displayText: `${prefix}${firstPrompt}`,
          mood: "speaking",
        };
        const activeCard = queue.find((q) => q.status === "active");
        if (activeCard) {
          response = { ...response, quickChips: buildQueueQuickChips(queue) };
        }
      }
    } else if (directAddCalls.length > 0) {
      const addedNames = directAddCalls
        .map((t) => (t.name === "addToCart" ? t.args.itemName : ""))
        .filter(Boolean)
        .join(" और ");
      const sug = buildPostAddSuggestionHindi(
        addedNames,
        request.cartSnapshot.map((c) => c.name)
      );
      const directReply = `डन! ${sug.replyHindi}`;
      response = {
        ...response,
        replyTextHindi: directReply,
        displayText: directReply,
        mood: "happy_cart",
        quickChips: sug.quickChips,
      };
    }
  }

  // Final Fix 1 safety sweep: whenever queue has ANY card, strip ALL openItemOptions!
  if (queue.length > 0 && toolCalls.some((t) => t.name === "openItemOptions")) {
    toolCalls = toolCalls.filter((t) => t.name !== "openItemOptions");
    rulesApplied.push("fix1_suppressed_legacy_open_modal");
  }

  setPart1SessionMemory(request.sessionId, { customizationQueue: queue });

  return {
    rulesApplied,
    customizationQueue: queue,
    response: {
      ...response,
      toolCalls,
      ...(queue.length > 0 ? { customizationQueue: queue } : {}),
    },
  };
}
