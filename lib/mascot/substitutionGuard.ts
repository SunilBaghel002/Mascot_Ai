import {
  findSimilarAvailableItems,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import type { SessionWorkingMemory } from "./workingMemory";
import type {
  MascotCustomizationQueueItem,
  MascotToolCall,
} from "@/types/mascot";

const BROAD_CATEGORY_PATTERNS: Array<{
  familySlug: string;
  categoryLabel: string;
  hindiPlural: string;
  regex: RegExp;
  specificQualifierRegex: RegExp;
}> = [
  {
    familySlug: "burger",
    categoryLabel: "All Burgers",
    hindiPlural: "बर्गर",
    regex: /\b(?:burger|burgers|burgur)\b|बर्गर/i,
    specificQualifierRegex:
      /\b(?:aloo|tikki|paneer|cheese|crispy|double|patty|maharaja|spicy|chicken|veg\s+burger|corn|tandoori|mexican|grill|grilled|crunch|supreme|classic\s+burger|herb|chilli)\b|आलू|टिक्की|पनीर|चीज़|क्रिस्पी|डबल|महाराजा/i,
  },
  {
    familySlug: "fries",
    categoryLabel: "All Fries",
    hindiPlural: "फ्राइज़",
    regex: /\b(?:french\s+fries|fries)\b|फ्रेंच\s*फ्राइज़|फ्रेंच\s*फ्राइज|फ्राइज़|फ्राइज/i,
    specificQualifierRegex:
      /\b(?:peri|cheesy|cheese|loaded|salted|masala|mexican|tandoori|garlic|spicy|crispy)\b|पेरी|चीज़ी|लोडेड|मसाला/i,
  },
  {
    familySlug: "pizza",
    categoryLabel: "All Pizzas",
    hindiPlural: "पिज़्ज़ा",
    regex: /\b(?:pizza|pizzas|piza|pijja)\b|पिज़्ज़ा|पिज्जा/i,
    specificQualifierRegex:
      /\b(?:margherita|farmhouse|paneer|corn|onion|tomato|capsicum|mushroom|tikka|maharaja|italian|thin\s+crust|blend|plain|cheese\s+burst|veggie|supreme|extravaganza|makhani|tandoori|peppy|mexican|paradise)\b|मार्गरीटा|फार्म|पनीर|कॉर्न|प्याज़|टमाटर|कैप्सिकम|मशरूम|इटैलियन|महाराजा/i,
  },
  {
    familySlug: "pasta",
    categoryLabel: "All Pasta",
    hindiPlural: "पास्ता",
    regex: /\bpasta\b|पास्ता/i,
    specificQualifierRegex: /\b(?:white|red|pink|mix|makhani|alfredo|arrabbiata|cheesy|cheese|tandoori|paneer)\b|व्हाइट|रेड|पिंक|मिक्स|अल्फ्रेडो/i,
  },
  {
    familySlug: "momos",
    categoryLabel: "All Momos",
    hindiPlural: "मोमोज़",
    regex: /\bmomos?\b|मोमो(?:ज़|ज|स)?/i,
    specificQualifierRegex: /\b(?:steam|steamed|fried|kurkure|tandoori|afghani|gravy|paneer|veg|chicken|cheese|chilli)\b|स्टीम|फ्राइड|कुरकुरे|तंदूरी|पनीर/i,
  },
  {
    familySlug: "sandwich",
    categoryLabel: "All Sandwiches",
    hindiPlural: "सैंडविच",
    regex: /\bsandwich(?:es)?\b|सैंडविच/i,
    specificQualifierRegex: /\b(?:grilled|club|bombay|paneer|corn|cheese|veg|chicken|chutney|coleslaw|tandoori)\b|ग्रिल्ड|क्लब|बॉम्बे|पनीर/i,
  },
];

/**
 * Broad-Category Disambiguation Fix:
 * If the customer mentions a generic category word ("burger", "fries", "pizza", etc.)
 * WITHOUT specifying a variety AND 2+ items exist in that category on the live menu:
 *   - NEVER say "<category> उपलब्ध नहीं है" or "केवल <single item> उपलब्ध है"!
 *   - ALWAYS emit `filterMenu({ categorySlug, categoryName })` showing ALL varieties on screen,
 *     keep any other unambiguous items added in the same turn (like Coke),
 *     and warmly ask which variety they want!
 */
export function ensureBroadCategoryShowsAllOptions(params: {
  transcript: string;
  toolCalls: MascotToolCall[];
  menuContext: LiveMenuContext;
  currentReplyHindi: string;
  currentDisplayText: string;
}): {
  toolCalls: MascotToolCall[];
  replyTextHindi: string;
  displayText: string;
  rewrittenCategories: string[];
} {
  const { transcript, menuContext } = params;
  const replyBadlyClaimsUnavailable =
    /(?:उपलब्ध नहीं|available nahi|not available|केवल\s+.+उपलब्ध|sirf\s+.+available|only\s+.+available)/i.test(
      params.currentReplyHindi
    );

  // Skip if the user is just asking a checkout/payment/address question
  if (/(?:delivery|pickup|dine[\s-]*in|phone|number|address|location|gps|confirm|cancel|checkout|बिल|नंबर|पता)/i.test(transcript)) {
    return {
      toolCalls: params.toolCalls,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      rewrittenCategories: [],
    };
  }

  let toolCalls = [...params.toolCalls];
  const rewrittenCategories: string[] = [];
  const addedUnambiguousNames = toolCalls
    .filter((t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart")
    .map((t) => t.args.itemName);

  for (const cat of BROAD_CATEGORY_PATTERNS) {
    if (!cat.regex.test(transcript)) continue;
    // User named a specific variety (e.g. "Aloo Tikki Burger" or "Peri Peri Fries") -> leave alone!
    if (cat.specificQualifierRegex.test(transcript)) continue;

    // Count live available items in this broad category
    const matchingItems = menuContext.items.filter(
      (i) =>
        i.categorySlug.toLowerCase().includes(cat.familySlug) ||
        i.name.toLowerCase().includes(cat.familySlug)
    );
    if (matchingItems.length < 2) continue;

    const alreadyFiltered = toolCalls.some(
      (t) =>
        t.name === "filterMenu" &&
        (t.args.categorySlug?.toLowerCase().includes(cat.familySlug) ||
          t.args.categoryName?.toLowerCase().includes(cat.familySlug))
    );
    const geminiGuessedOne = toolCalls.some((t) => {
      if (t.name !== "addToCart" && t.name !== "openItemOptions") return false;
      return matchingItems.some((m) => m.id === t.args.menuItemId);
    });

    if (replyBadlyClaimsUnavailable || (!alreadyFiltered && !geminiGuessedOne)) {
      // Remove any accidental wrong single-item "unavailable" claim & show ALL options on screen!
      if (!alreadyFiltered) {
        toolCalls.push({
          name: "filterMenu",
          args: {
            categorySlug: cat.familySlug,
            categoryName: cat.categoryLabel,
          },
        });
      }
      rewrittenCategories.push(cat.hindiPlural);
    }
  }

  if (rewrittenCategories.length === 0) {
    return {
      toolCalls,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      rewrittenCategories: [],
    };
  }

  // If we ALSO wrongly claimed unavailability or guessed a generic category item, replace reply cleanly!
  const shouldRewriteReply =
    replyBadlyClaimsUnavailable || rewrittenCategories.length > 0;
  if (!shouldRewriteReply) {
    return {
      toolCalls,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      rewrittenCategories,
    };
  }

  const keptPrefix =
    addedUnambiguousNames.length > 0
      ? `जी, ${addedUnambiguousNames.join(" और ")} जोड़ दिए हैं! `
      : "";
  const catList = rewrittenCategories.join(" और ");
  const askSuffix =
    rewrittenCategories.length === 1
      ? `हमारे पास कई तरह के ${catList} हैं — स्क्रीन पर दिखा दिए हैं, बताइए आपको कौन सा चाहिए?`
      : `हमारे पास कई तरह के ${catList} हैं — स्क्रीन पर दिखा दिए हैं, बताइए कौन सा चाहिए?`;
  const reply = `${keptPrefix}${askSuffix}`;

  return {
    toolCalls,
    replyTextHindi: reply,
    displayText: reply,
    rewrittenCategories,
  };
}

const KNOWN_DISH_ALIASES: Array<{
  requestedLabel: string;
  userPattern: RegExp;
  itemNamePattern: RegExp;
  categoryHint: string;
}> = [
  {
    requestedLabel: "Margherita",
    userPattern: /\bmargh?er?ita\b|मार्गरीटा|मार्गेरिटा/i,
    itemNamePattern: /margh?er?ita/i,
    categoryHint: "pizza",
  },
  {
    requestedLabel: "Pepperoni",
    userPattern: /\bpepperoni\b|पेपरॉन[ीि]|पेपरोनी/i,
    itemNamePattern: /pepperoni/i,
    categoryHint: "pizza",
  },
  {
    requestedLabel: "Farmhouse",
    userPattern: /\bfarm\s*house\b|फार्म\s*हाउस/i,
    itemNamePattern: /farm\s*house/i,
    categoryHint: "pizza",
  },
  {
    requestedLabel: "Peri Peri Fries",
    userPattern: /\bperi\s*peri\s*fries\b/i,
    itemNamePattern: /peri\s*peri.*fries/i,
    categoryHint: "fries",
  },
  {
    requestedLabel: "White Sauce Pasta",
    userPattern: /\bwhite\s*sauce\s*pasta\b/i,
    itemNamePattern: /white\s*sauce.*pasta/i,
    categoryHint: "pasta",
  },
  {
    requestedLabel: "Red Sauce Pasta",
    userPattern: /\bred\s*sauce\s*pasta\b/i,
    itemNamePattern: /red\s*sauce.*pasta/i,
    categoryHint: "pasta",
  },
];

const AFFIRMATIVE_OFFER_REPLY_REGEX =
  /^\s*(?:(?:ji|जी)\s+)?(?:haan|han|haanji|haan\s+ji|yes|yeah|yep|ok|okay|sure|bilkul|theek\s+hai|हाँ|हां|हांजी|बिल्कुल|ठीक\s*है)?(?:\s*,?\s*(?:wahi|woh|vo|it|yeh|वही|वो|ये))?(?:\s*(?:kar\s*do|jod\s*do|add\s*kar\s*do|add\s+it|daal\s*do|कर\s*दो|जोड़\s*दो|डाल\s*दो))?\s*[.!।?]*$/i;

function startingPrice(item: MenuContextItem): number {
  if (item.variants.length > 0) {
    return Math.min(...item.variants.map((v) => v.price));
  }
  return item.displayPrice;
}

function normalizeTokens(raw: string): Set<string> {
  return new Set(
    raw
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]+/gu, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !/^(?:with|and|aur|for|the|pizza|pizzas|burger|burgers|combo|meal)$/i.test(t))
  );
}

/**
 * Checks whether the user approved an existing `workingMemory.pendingOffer`
 * (e.g. bot asked "Margherita unavailable — Farmhouse Pizza जोड़ दूँ?" and user said "हाँ कर दो").
 */
export function isPendingOfferAccepted(
  transcript: string,
  workingMemory?: SessionWorkingMemory | null
): boolean {
  if (!workingMemory?.pendingOffer) return false;
  const clean = transcript.trim();
  if (!clean || !/[\p{L}\u0900-\u097F]{2}/u.test(clean)) return false;
  return AFFIRMATIVE_OFFER_REPLY_REGEX.test(clean);
}

/**
 * HARD SERVER BAN ON SILENT SUBSTITUTION:
 * If the user specifically named an item X (e.g. "Margherita") that is NOT in the active
 * available menu, NEVER allow Gemini (or any fallback) to silently add/queue an unrequested
 * substitute Y (e.g. "Farmhouse Pizza").
 *
 * Preserves ALL other valid items from the same sentence (e.g. "Burger" and "Coke"),
 * records the closest same-range alternative in `workingMemory.pendingOffer`, and
 * generates a natural 1-2 sentence Hindi permission prompt.
 */
export function assertNoSilentSubstitution(params: {
  transcript: string;
  toolCalls: MascotToolCall[];
  customizationQueue: MascotCustomizationQueueItem[];
  workingMemory: SessionWorkingMemory;
  menuContext: LiveMenuContext;
  currentReplyHindi: string;
  currentDisplayText: string;
}): {
  toolCalls: MascotToolCall[];
  customizationQueue: MascotCustomizationQueueItem[];
  workingMemory: SessionWorkingMemory;
  replyTextHindi: string;
  displayText: string;
  blockedSubstitutions: string[];
  acceptedOffer: boolean;
} {
  const { transcript, menuContext } = params;
  const lower = transcript.toLowerCase();
  let toolCalls = [...params.toolCalls];
  let queue = [...params.customizationQueue];
  let nextMemory: SessionWorkingMemory = { ...params.workingMemory };
  const blockedSubstitutions: string[] = [];

  // 1. Did the user explicitly approve a previously offered substitute?
  if (isPendingOfferAccepted(transcript, params.workingMemory)) {
    const offer = params.workingMemory.pendingOffer!;
    const offeredDbItem = menuContext.items.find((i) => i.id === offer.suggestedItem.menuItemId);
    if (offeredDbItem) {
      nextMemory = { ...nextMemory, pendingOffer: null };
      const alreadyHandled =
        toolCalls.some(
          (t) =>
            (t.name === "addToCart" || t.name === "openItemOptions") &&
            t.args.menuItemId === offeredDbItem.id
        ) || queue.some((q) => q.menuItemId === offeredDbItem.id && q.status !== "completed");
      if (!alreadyHandled) {
        if (offeredDbItem.requiresCustomization) {
          toolCalls.push({
            name: "openItemOptions",
            args: { menuItemId: offeredDbItem.id, itemName: offeredDbItem.name },
          });
        } else {
          toolCalls.push({
            name: "addToCart",
            args: {
              menuItemId: offeredDbItem.id,
              itemName: offeredDbItem.name,
              quantity: 1,
              authoritativeUnitPrice: offeredDbItem.displayPrice,
            },
          });
        }
      }
      return {
        toolCalls,
        customizationQueue: queue,
        workingMemory: nextMemory,
        replyTextHindi: params.currentReplyHindi,
        displayText: params.currentDisplayText,
        blockedSubstitutions: [],
        acceptedOffer: true,
      };
    }
  }

  // 2. Find any specifically requested known dish that is MISSING from active liveMenu
  const missingRequests: Array<{ label: string; categoryHint: string }> = [];
  for (const alias of KNOWN_DISH_ALIASES) {
    if (!alias.userPattern.test(lower)) continue;
    const existsActive = menuContext.items.some((i) => alias.itemNamePattern.test(i.name));
    if (!existsActive) {
      missingRequests.push({ label: alias.requestedLabel, categoryHint: alias.categoryHint });
    }
  }
  // Also check explicit DB unavailableItems mentioned by name
  // (SKIP broad category nouns like "Burger"/"Pizza"/"Fries" so they show all varieties instead!)
  const BROAD_UNAVAIL_SKIP = /^(?:burgers?|pizzas?|fries|french\s+fries|pastas?|momos?|sandwich(?:es)?|shakes?|drinks?|cold\s+drinks?|beverages?|combos?|sides?|wraps?|garlic\s+bread)$/i;
  for (const u of menuContext.unavailableItems) {
    const uName = u.name.trim();
    if (uName.length < 4 || BROAD_UNAVAIL_SKIP.test(uName)) continue;
    if (lower.includes(uName.toLowerCase()) && !missingRequests.some((m) => m.label.toLowerCase() === uName.toLowerCase())) {
      missingRequests.push({ label: uName, categoryHint: u.categorySlug });
    }
  }

  if (missingRequests.length === 0) {
    return {
      toolCalls,
      customizationQueue: queue,
      workingMemory: nextMemory,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      blockedSubstitutions: [],
      acceptedOffer: false,
    };
  }

  // Tokens explicitly requested or previously recommended (NOT silent substitutes!)
  const userTokens = normalizeTokens(transcript);
  const approvedRecIds = new Set(
    (params.workingMemory.lastRecommendedItems ?? []).map((r) => r.menuItemId)
  );
  const isExplicitlyRequestedItem = (item: MenuContextItem): boolean => {
    if (approvedRecIds.has(item.id) && /\b(?:recommended|wahi|woh|that)\b|वही|वो/i.test(lower)) {
      return true;
    }
    const itemTokens = normalizeTokens(item.name);
    for (const t of itemTokens) {
      if (userTokens.has(t)) return true;
    }
    // Check category-only non-missing items (e.g. user said "Burger" and bot picked "Aloo Tikki Burger")
    for (const miss of missingRequests) {
      const itemMatchesMissingCat = item.categorySlug.toLowerCase().includes(miss.categoryHint.toLowerCase());
      if (itemMatchesMissingCat) {
        // User asked for missing "Margherita" in pizza category, NOT an unmentioned pizza like "Farmhouse"!
        return false;
      }
    }
    return true;
  };

  // 3. Block unrequested substitute addToCart / queue entries in the missing item's category
  const keptTools: MascotToolCall[] = [];
  let suggestedSubstituteItem: MenuContextItem | null = null;
  for (const tc of toolCalls) {
    if (tc.name === "addToCart" || tc.name === "openItemOptions") {
      const dbItem = menuContext.items.find((i) => i.id === tc.args.menuItemId);
      if (dbItem && !isExplicitlyRequestedItem(dbItem)) {
        blockedSubstitutions.push(dbItem.name);
        if (!suggestedSubstituteItem) suggestedSubstituteItem = dbItem;
        continue; // HARD BLOCK silent substitution!
      }
    }
    keptTools.push(tc);
  }
  toolCalls = keptTools;

  const keptQueue: MascotCustomizationQueueItem[] = [];
  for (const card of queue) {
    if (card.status === "completed") {
      keptQueue.push(card);
      continue;
    }
    const dbItem = menuContext.items.find((i) => i.id === card.menuItemId);
    if (dbItem && !isExplicitlyRequestedItem(dbItem)) {
      blockedSubstitutions.push(dbItem.name);
      if (!suggestedSubstituteItem) suggestedSubstituteItem = dbItem;
      continue; // HARD BLOCK silent queue substitution!
    }
    keptQueue.push(card);
  }
  queue = keptQueue;

  // 4. Pick closest same-category available alternative & ask permission cleanly!
  const miss = missingRequests[0]!;
  if (!suggestedSubstituteItem) {
    const similar = findSimilarAvailableItems(
      { name: miss.label, categorySlug: miss.categoryHint },
      menuContext,
      2
    );
    suggestedSubstituteItem = similar[0] ?? null;
  }

  if (suggestedSubstituteItem) {
    nextMemory = {
      ...nextMemory,
      pendingOffer: {
        requestedName: miss.label,
        suggestedItem: {
          menuItemId: suggestedSubstituteItem.id,
          itemName: suggestedSubstituteItem.name,
          startingPrice: startingPrice(suggestedSubstituteItem),
        },
      },
    };
  }

  // Only override reply if a substitution was actually attempted OR reply forgot to mention unavailability
  const replyMentionsMissing = params.currentReplyHindi
    .toLowerCase()
    .includes(miss.label.toLowerCase());
  const replyMentionsUnavailable =
    /(?:उपलब्ध नहीं|available nahi|not available|ख़त्म|खत्म|nahi hai|नहीं है)/i.test(
      params.currentReplyHindi
    );

  if (blockedSubstitutions.length === 0 && replyMentionsMissing && replyMentionsUnavailable) {
    return {
      toolCalls,
      customizationQueue: queue,
      workingMemory: nextMemory,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      blockedSubstitutions,
      acceptedOffer: false,
    };
  }

  const keptNames = toolCalls
    .filter((t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart")
    .map((t) => t.args.itemName);
  const keptPrefix =
    keptNames.length > 0 ? `${keptNames.join(" और ")} जोड़ दिए हैं! ` : "";
  const offerText = suggestedSubstituteItem
    ? `माफ़ कीजिए, ${miss.label} अभी उपलब्ध नहीं है — उसी रेंज में ${suggestedSubstituteItem.name} (₹${startingPrice(suggestedSubstituteItem)}) है, क्या वो जोड़ दूँ?`
    : `माफ़ कीजिए, ${miss.label} अभी उपलब्ध नहीं है। क्या कोई और आइटम चुनना चाहेंगे?`;
  const reply = `${keptPrefix}${offerText}`;

  return {
    toolCalls,
    customizationQueue: queue,
    workingMemory: nextMemory,
    replyTextHindi: reply,
    displayText: reply,
    blockedSubstitutions,
    acceptedOffer: false,
  };
}
