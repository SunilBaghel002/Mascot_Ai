import {
  buildActiveQueuePromptHindi,
  createCustomizationQueueItem,
  matchHindiEnglishAddOns,
  normalizeQueueActivePointer,
  type CustomizationQueueItem,
} from "./customizationQueue";
import type { LiveMenuContext, MenuContextItem } from "./menuContext";
import {
  calculateAuthoritativeLinePrice,
  getPricedCompatibleAddOns,
  isAdditionalUpsellAddOn,
  normalizeVariantKey,
} from "./pricing";
import type {
  MascotCartItemSnapshot,
  MascotOrderMultipleItemsItem,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

export interface ExtractedMenuItemMention {
  clause: string;
  item: MenuContextItem;
  quantity: number;
  variantId: string | null;
  variantName: string | null;
  addOnInputs: Array<{ addOnId: string; quantity: number }>;
  explicitNoAddOns: boolean;
}

const SKIP_WHOLE_TRANSCRIPT_REGEX =
  /(?:\b(?:most\s+expensive|costliest|cheapest|sabse\s+mehanga|sabse\s+sasta|replace|swap|instead\s+of|ki\s+jagah|hata\s*do|remove|delete|cancel|checkout|bill\s+dikhao|order\s+summary|bas\s+itna\s+hi|available\s+hai|nahi\s+hai\s+kya|kya\s+fark|compare|kitne\s+ka|price\s+kya)\b|हटा|रिप्लेस|बदल|चेकआउट|बिल\s+दिखाओ|सबसे\s*महंगा|सबसे\s*सस्ता|उपलब्ध|कितने\s+का)/i;

const SKIP_CLAUSE_REGEX =
  /(?:\b(?:hata|remove|delete|cancel|rehne\s+do|mat\s+hata|keep|available|hai\s+kya|kitne|price|check\s*out|summary|bill|delivery|pickup|dine[\s-]*in)\b|हटा|रहने\s*दो|रखो|कितने)/i;

const QTY_WORD_MAP: Record<string, number> = {
  ek: 1,
  one: 1,
  a: 1,
  an: 1,
  एक: 1,
  do: 2,
  two: 2,
  दो: 2,
  teen: 3,
  three: 3,
  तीन: 3,
  char: 4,
  chaar: 4,
  four: 4,
  चार: 4,
  paanch: 5,
  panch: 5,
  five: 5,
  पांच: 5,
  पाँच: 5,
};

const NO_ADDON_CLAUSE_REGEX =
  /(?:\b(?:no\s+add[\s-]*ons?|without\s+add[\s-]*ons?|bina\s+add[\s-]*on|plain|no\s+toppings?)\b|बिना\s*ऐड[\s-]*ऑन|कोई\s*ऐड[\s-]*ऑन\s*नहीं)/i;

const FILLER_TOKENS = new Set([
  "add",
  "kar",
  "karo",
  "kardo",
  "de",
  "do",
  "dedo",
  "dijiye",
  "chahiye",
  "want",
  "give",
  "me",
  "order",
  "please",
  "plz",
  "ji",
  "bhai",
  "bhi",
  "saath",
  "mein",
  "me",
  "cart",
  "ek",
  "do",
  "teen",
  "char",
  "chaar",
  "paanch",
  "panch",
  "one",
  "two",
  "three",
  "four",
  "five",
  "a",
  "an",
  "the",
  "for",
  "with",
  "without",
  "bina",
  "small",
  "regular",
  "medium",
  "large",
  "double",
  "triple",
  "extra",
  "addon",
  "addons",
  "no",
]);

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const COMBO_STOP_TOKENS = new Set([
  "with",
  "and",
  "plus",
  "combo",
  "meal",
  "the",
  "of",
  "a",
  "an",
  "for",
  "2",
  "1",
  "3",
  "ek",
  "do",
  "teen",
]);

/**
 * Combo-First Longest-Phrase Matcher:
 * Checks ALL active combo/meal menu items (including titles with "with", "+", "combo", "meal")
 * BEFORE splitting clauses on "with" / "and" / "+".
 * Returns the exact matching combo item when >= 2 requested food nouns are covered (>= 0.65 overlap)
 * so phrases like "2 Burger with Coke with Fries" never split or drop Fries!
 */
export function matchComboPhraseFirst(
  transcript: string,
  liveMenu: LiveMenuContext
): { item: MenuContextItem; quantity: number; coverage: number; consumedTokens: Set<string> } | null {
  const clean = normalizeText(transcript);
  if (!clean) return null;

  const qty = extractClauseQuantity(transcript);
  const queryFoodTokens = clean
    .split(" ")
    .filter((t) => t.length >= 3 && !FILLER_TOKENS.has(t) && !COMBO_STOP_TOKENS.has(t));
  if (queryFoodTokens.length < 2) return null;

  const queryTokenSet = new Set(queryFoodTokens);
  // ONLY run combo-first matching when the customer EXPLICITLY speaks "combo", "meal", "with", or "+"!
  // Never hijack comma/aur lists like "burger, fries aur coke" into a random Pizza/Burger combo!
  const hasExplicitComboCue = /\b(?:with|combo|meal)\b|\+/i.test(transcript);
  if (!hasExplicitComboCue) return null;

  let best: {
    item: MenuContextItem;
    coverage: number;
    score: number;
    matchedCount: number;
    consumedTokens: Set<string>;
  } | null = null;

  for (const item of liveMenu.items) {
    const itemNorm = normalizeText(item.name);
    const isComboLike =
      /\b(?:combo|meal|buddy|duo|lovers|solo|with)\b|\+/i.test(item.name) ||
      item.categorySlug.toLowerCase().includes("combo") ||
      item.categorySlug.toLowerCase().includes("meal");
    if (!isComboLike) continue;

    // Never match a combo containing an unrequested "pizza" when the user didn't ask for pizza!
    if (itemNorm.includes("pizza") && !queryTokenSet.has("pizza")) continue;

    const itemTokens = itemNorm
      .split(" ")
      .filter((t) => t.length >= 3 && !COMBO_STOP_TOKENS.has(t));
    if (itemTokens.length < 2) continue;

    const itemTokenSet = new Set(itemTokens);
    const matched = new Set<string>();
    for (const qt of queryTokenSet) {
      if (itemTokenSet.has(qt) || itemTokens.some((it) => it.startsWith(qt) || qt.startsWith(it))) {
        matched.add(qt);
      }
    }
    if (matched.size < 2) continue;

    // Require high coverage of the user's spoken food nouns so "Burger + Coke" doesn't hide "Fries"!
    const queryCoverage = matched.size / queryTokenSet.size;
    const itemCoverage = matched.size / Math.max(1, itemTokenSet.size);
    const combinedScore = queryCoverage * 0.7 + itemCoverage * 0.3;

    if (queryCoverage >= 0.65 && (!best || combinedScore > best.score || (combinedScore === best.score && matched.size > best.matchedCount))) {
      best = {
        item,
        coverage: queryCoverage,
        score: combinedScore,
        matchedCount: matched.size,
        consumedTokens: matched,
      };
    }
  }

  if (!best) return null;
  return {
    item: best.item,
    quantity: qty,
    coverage: best.coverage,
    consumedTokens: best.consumedTokens,
  };
}

/**
 * Splits a voice/text utterance into independent item clauses on commas, conjunctions,
 * and unpunctuated quantity boundaries ("1 plain blend pizza 1 sweet corn pizza").
 * NEVER splits blindly on "with" so combo phrases stay intact!
 */
export function splitOrderClauses(transcript: string): string[] {
  const cleaned = transcript.replace(/[।!?]+$/g, "").trim();
  if (!cleaned) return [];

  // First split ONLY on true list boundaries: comma, semicolon, ampersand, aur/and/plus/saath (NOT "with"!)
  const primaryParts = cleaned
    .split(/[,;&]|\b(?:aur|and|plus|saath)\b|और|साथ/gi)
    .map((p) => p.trim())
    .filter(Boolean);

  // Also split unpunctuated multi-item sequences (English AND Devanagari!)
  const result: string[] = [];
  for (const part of primaryParts) {
    const subParts = part
      .split(
        /(?<=pizza|burger|coke|coffee|shake|momos?|pasta|fries|bread|roll|wrap|sandwich|dosa|brownie|पिज़्ज़ा|पिज्जा|बर्गर|मोमो|कोल्ड\s*कॉफ़ी|कोक|फ्राइज़|पास्ता|सैंडविच|शेक|डोसा|ब्राउनी)\s+(?=(?:\d+|ek|do|teen|char|paanch|one|two|three|four|five|एक|दो|तीन|चार|पांच|पाँच)\s+[\p{L}])/iu
      )
      .map((s) => s.trim())
      .filter(Boolean);
    result.push(...subParts);
  }
  return result;
}

function extractClauseQuantity(clause: string): number {
  const numMatch = clause.match(/^\s*(\d{1,2})\s*(?:x|×)?\b/i) ?? clause.match(/\b(\d{1,2})\s*(?:x|×)\b/i);
  if (numMatch) {
    const val = Number(numMatch[1]);
    if (val >= 1 && val <= 20) return val;
  }
  const firstWord = normalizeText(clause).split(" ")[0] ?? "";
  return QTY_WORD_MAP[firstWord] ?? 1;
}

function extractClauseVariant(
  clause: string,
  item: MenuContextItem
): { id: string; name: string } | null {
  if (item.variants.length === 0) return null;
  const lower = clause.toLowerCase();
  for (const v of item.variants) {
    const vLower = v.name.toLowerCase().trim();
    if (lower.includes(vLower)) return v;
  }
  if (/\b(?:large|लार्ज|bada)\b/i.test(lower)) {
    return item.variants.find((v) => normalizeVariantKey(v.name) === "large") ?? null;
  }
  if (/\b(?:medium|मीडियम)\b/i.test(lower)) {
    return item.variants.find((v) => normalizeVariantKey(v.name) === "medium") ?? null;
  }
  if (/\b(?:small|regular|स्मॉल|छोटा)\b/i.test(lower)) {
    return item.variants.find((v) => normalizeVariantKey(v.name) === "small") ?? null;
  }
  return null;
}

function extractClauseAddOns(
  clause: string,
  item: MenuContextItem,
  variantName: string | null
): Array<{ addOnId: string; quantity: number }> {
  if (item.addOns.length === 0) return [];
  const lower = clause.toLowerCase();
  const mult = /\b(?:triple|3x)\b|ट्रिपल/i.test(lower)
    ? 3
    : /\b(?:double|2x)\b|डबल/i.test(lower)
      ? 2
      : 1;
  const compatible = getPricedCompatibleAddOns(item, variantName);
  const picked: Array<{ addOnId: string; quantity: number }> = [];
  for (const ao of compatible) {
    const aoLower = ao.name.toLowerCase().trim();
    if (aoLower.length < 4) continue;
    // Skip matching "Extra Sweet Corn" as an add-on when the item itself is Sweet Corn pizza!
    if (aoLower.includes("sweet corn") && item.name.toLowerCase().includes("sweet corn")) continue;
    if (lower.includes(aoLower)) {
      picked.push({ addOnId: ao.addOnId, quantity: mult });
    }
  }
  return picked;
}

const GENERIC_CATEGORY_ONLY_TOKENS = new Set([
  "pizza", "pizzas", "piza", "pijja",
  "burger", "burgers", "burgur",
  "fries", "french",
  "coke", "cola", "drink", "drinks", "cold", "beverage", "beverages",
  "shake", "shakes", "coffee",
  "pasta", "pastas", "momo", "momos",
  "sandwich", "sandwiches", "wrap", "wraps",
  "ice", "cream", "dessert", "desserts", "side", "sides",
]);

function isGenericCategoryOnlyQuery(cleanedQuery: string): boolean {
  const tokens = cleanedQuery
    .split(" ")
    .filter((t) => t.length >= 2 && !FILLER_TOKENS.has(t));
  if (tokens.length === 0) return true;
  return tokens.every((t) => GENERIC_CATEGORY_ONLY_TOKENS.has(t));
}

function scoreMenuItemMatch(
  clause: string,
  cleanedQuery: string,
  item: MenuContextItem
): number {
  const itemNorm = normalizeText(item.name);
  if (!itemNorm || !cleanedQuery) return 0;

  // Allow generic category noun ONLY inside findBestMenuItemForName when strictly 1 item exists on the menu!
  const allowSingleUniqueCategoryMatch = false;
  if (isGenericCategoryOnlyQuery(cleanedQuery) && !allowSingleUniqueCategoryMatch) return 0;

  // Allow combo/meal items when the user explicitly says combo/meal OR names 2+ combo components ("burger with coke with fries")
  const queryHasCombo = /\b(?:combo|meal|buddy|duo|lovers|solo|with|\+)\b/i.test(clause);
  const itemIsCombo = /\b(?:combo|meal|buddy|duo|lovers|solo)\b|^\d+\./i.test(item.name);
  if (itemIsCombo && !queryHasCombo) return 0;

  // 1. Exact full name match
  if (itemNorm === cleanedQuery) return 100;

  // 2. Strip trailing generic category noun ("sweet corn pizza" -> "sweet corn")
  const queryCore = cleanedQuery
    .replace(/\b(?:pizzas?|burgers?|drinks?|beverages?)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const itemCore = itemNorm
    .replace(/\b(?:pizzas?|burgers?)\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  const wantsPizza = /\bpizza\b/i.test(clause);
  const wantsBlend = /\bblend\b/i.test(clause);
  const itemIsBlend = /\bblend\b/i.test(item.name);
  const itemInPizzaCat = item.categorySlug.toLowerCase().includes("pizza") || itemNorm.includes("pizza");

  // Exact match after stripping "pizza" noun (e.g. "sweet corn pizza" -> "Sweet Corn" in classic-veg-pizzas!)
  if (queryCore.length >= 4 && itemCore === queryCore) {
    if (wantsPizza && !itemInPizzaCat) return 0;
    if (wantsBlend && itemIsBlend) return 96;
    if (!wantsBlend && !itemIsBlend) return 95;
    return 88;
  }

  // Match "Sweet Corn Blend Pizza" when user asks "sweet corn pizza" only as fallback below exact "Sweet Corn"
  if (wantsPizza && itemInPizzaCat && queryCore.length >= 4) {
    const queryTokens = queryCore.split(" ").filter((t) => t.length >= 2);
    const itemTokens = itemNorm.split(" ");
    if (queryTokens.length >= 1 && queryTokens.every((qt) => itemTokens.includes(qt))) {
      // Penalize extra qualifiers like "double cheese", "thin crust", "no onion" when user didn't say them!
      const extraTokens = itemTokens.filter(
        (it) => !queryTokens.includes(it) && it !== "pizza" && it !== "pizzas"
      );
      if (wantsBlend && itemIsBlend) return 86 - extraTokens.length * 2;
      if (!wantsBlend && itemIsBlend) return 75 - extraTokens.length * 2;
      return 80 - extraTokens.length * 5;
    }
  }

  // Exact substring match for non-pizza items (e.g. "cold coffee", "choco lava cake", "coke can")
  if (itemNorm.length >= 4 && cleanedQuery.includes(itemNorm)) {
    return 85 + Math.min(10, itemNorm.length / 5);
  }
  const qTokens = cleanedQuery.split(" ").filter((t) => t.length >= 2);
  if (qTokens.length === 1 && qTokens[0]!.length >= 4) {
    const itemTokens = itemNorm.split(" ");
    if (itemTokens.includes(qTokens[0]!)) {
      const extraCount = itemTokens.length - 1;
      return Math.max(60, 78 - extraCount * 5);
    }
  }
  if (qTokens.length >= 2) {
    const itemTokens = new Set(itemNorm.split(" "));
    if (qTokens.every((t) => itemTokens.has(t))) {
      const extraCount = itemTokens.size - qTokens.length;
      return Math.max(50, 78 - extraCount * 4);
    }
  }

  return 0;
}

export function findBestMenuItemForName(
  spokenName: string,
  liveMenu: LiveMenuContext
): MenuContextItem | null {
  const normQuery = normalizeText(spokenName)
    .split(" ")
    .filter((t) => t && !/^\d+$/.test(t) && !FILLER_TOKENS.has(t))
    .join(" ");
  if (!normQuery || normQuery.length < 3) return null;

  // If the phrase is purely a generic category word (e.g. "fries"), allow it ONLY when
  // STRICTLY 1 non-combo available item on the entire menu matches that word!
  // On menus with 2+ matches (e.g. 6 burgers / 6 fries), ALWAYS return null (zero blind auto-add!).
  if (isGenericCategoryOnlyQuery(normQuery)) {
    const qTokens = normQuery.split(" ").filter((t) => t.length >= 3);
    if (qTokens.length === 0) return null;
    const matches = liveMenu.items.filter((item) => {
      if (/\b(?:combo|meal|buddy|duo|lovers|solo|free)\b|\+|^\d+\./i.test(item.name)) return false;
      const itemNorm = normalizeText(item.name);
      return qTokens.every((t) => itemNorm.includes(t));
    });
    return matches.length === 1 ? matches[0]! : null;
  }

  // Only allow HIGH-CONFIDENCE matches (>= 88) inside findBestMenuItemForName so partial
  // 1-word matches never auto-inject unrequested items!
  let best: { item: MenuContextItem; score: number } | null = null;
  for (const item of liveMenu.items) {
    const score = scoreMenuItemMatch(spokenName, normQuery, item);
    if (score >= 88 && (!best || score > best.score)) {
      best = { item, score };
    }
  }
  return best?.item ?? null;
}

const BARE_SIZE_REPLY_REGEX =
  /^\s*(?:small|regular|medium|large|bada|chhota|स्मॉल|मीडियम|लार्ज|बड़ा|छोटा)(?:\s+(?:size|wala|kar\s*do|de\s*do|chahiye|साइज़|वाला))?\s*[.!।?]*$/i;

const EXPLICIT_NEW_DISH_MARKER_REGEX =
  /(?:\b(?:pizza|burger|coke|coffee|shake|momos|pasta|fries|garlic\s*bread|wrap|sandwich|bhi\s+add|aur\s+ek|ek\s+aur)\b|पिज़्ज़ा|पिज्जा|बर्गर|कोल्ड\s*कॉफ़ी|कोक)/i;

const ADDON_LIST_MARKER_REGEX =
  /(?:\b(?:extra|add[\s-]*ons?|toppings?|sab\s+kar\s*do|saare\s+kar\s*do|all\s+add[\s-]*ons?)\b|एक्स्ट्रा|सब\s*कर\s*दो|सारे\s*कर\s*दो|ऐड[\s-]*ऑन)/i;

/**
 * Deterministically extracts ALL live menu items ordered across comma / conjunction clauses.
 * Context-scoped: when an `activeQueueItem` is open (waiting for size or add-ons),
 * topping/add-on words ("extra onion", "extra tomato", "paneer", "capsicum") are NEVER
 * misinterpreted as new standalone pizzas!
 */
export function extractMentionedMenuItems(
  transcript: string,
  liveMenu: LiveMenuContext,
  activeQueueItem?: CustomizationQueueItem | null
): ExtractedMenuItemMention[] {
  const clean = transcript.trim();
  if (!clean || SKIP_WHOLE_TRANSCRIPT_REGEX.test(clean)) return [];

  // Rule B: Bare size reply while a queue card is active -> NEVER spawn new items!
  if (activeQueueItem && BARE_SIZE_REPLY_REGEX.test(clean)) {
    return [];
  }

  // Rule A: Active card waiting for add-ons (or utterance uses topping/add-on markers) ->
  // ONLY allow spawning a new menu item if the user explicitly names a dish noun ("pizza"/"burger"/"coke"...)
  if (activeQueueItem && (activeQueueItem.needsAddOnCheck || activeQueueItem.needsVariant)) {
    const matchedAddOns = matchHindiEnglishAddOns(
      clean,
      activeQueueItem.availableAddOnsForCurrentVariant
    );
    const hasAddOnIntent =
      activeQueueItem.needsAddOnCheck ||
      ADDON_LIST_MARKER_REGEX.test(clean) ||
      matchedAddOns.length > 0;
    if (hasAddOnIntent && !EXPLICIT_NEW_DISH_MARKER_REGEX.test(clean)) {
      return [];
    }
  }

  const clauses = splitOrderClauses(clean);
  if (clauses.length === 0) return [];

  const extracted: ExtractedMenuItemMention[] = [];
  const consumedGlobalTokens = new Set<string>();

  // Combo-First Resolution: if utterance (or clause) matches an exact combo covering >= 2 nouns,
  // capture the SINGLE combo item and mark its tokens consumed so Fries/Coke aren't split or dropped!
  const comboMatch = matchComboPhraseFirst(clean, liveMenu);
  if (comboMatch && comboMatch.coverage >= 0.99) {
    return [
      {
        clause: clean,
        item: comboMatch.item,
        quantity: comboMatch.quantity,
        variantId: null,
        variantName: null,
        addOnInputs: [],
        explicitNoAddOns: false,
      },
    ];
  }
  if (comboMatch && comboMatch.coverage >= 0.65) {
    // Only keep the combo as a consumed match if the remaining unmatched noun is NOT a separate dropped item
    const allTokens = normalizeText(clean)
      .split(" ")
      .filter((t) => t.length >= 3 && !FILLER_TOKENS.has(t) && !COMBO_STOP_TOKENS.has(t));
    const unmatched = allTokens.filter((t) => !comboMatch.consumedTokens.has(t));
    if (unmatched.length === 0) {
      return [
        {
          clause: clean,
          item: comboMatch.item,
          quantity: comboMatch.quantity,
          variantId: null,
          variantName: null,
          addOnInputs: [],
          explicitNoAddOns: false,
        },
      ];
    }
    // Partial combo match (e.g. combo has Burger+Coke, user also asked for Fries!):
    // keep the combo AND let the unmatched noun ("Fries") resolve separately below — ZERO silent drops!
    extracted.push({
      clause: clean,
      item: comboMatch.item,
      quantity: comboMatch.quantity,
      variantId: null,
      variantName: null,
      addOnInputs: [],
      explicitNoAddOns: false,
    });
    for (const tok of comboMatch.consumedTokens) consumedGlobalTokens.add(tok);
  }

  for (const clause of clauses) {
    if (SKIP_CLAUSE_REGEX.test(clause)) continue;
    // Skip clauses whose core tokens were already consumed by a matched combo above
    if (consumedGlobalTokens.size > 0) {
      const cTokens = normalizeText(clause)
        .split(" ")
        .filter((t) => t.length >= 3 && !FILLER_TOKENS.has(t) && !COMBO_STOP_TOKENS.has(t));
      if (cTokens.length > 0 && cTokens.every((t) => consumedGlobalTokens.has(t))) {
        continue;
      }
    }
    // Skip bare "extra onion" / "extra tomato" topping phrases even if queue isn't active
    if (
      /^\s*(?:extra|double|triple|एक्स्ट्रा|डबल|ट्रिपल)\s+/i.test(clause) &&
      !EXPLICIT_NEW_DISH_MARKER_REGEX.test(clause)
    ) {
      continue;
    }
    const item = findBestMenuItemForName(clause, liveMenu);
    if (!item) continue;

    const quantity = extractClauseQuantity(clause);
    const variant = extractClauseVariant(clause, item);
    const addOnInputs = extractClauseAddOns(clause, item, variant?.name ?? null);
    const explicitNoAddOns =
      NO_ADDON_CLAUSE_REGEX.test(clause) &&
      // Only treat "plain" as no-addons if "plain" isn't part of the item's own name (e.g. "plain blend pizza")
      !item.name.toLowerCase().includes("plain");

    // Avoid duplicate extraction of the exact same item+variant inside one utterance
    const dup = extracted.find(
      (e) => e.item.id === item.id && e.variantId === (variant?.id ?? null)
    );
    if (dup) continue;

    extracted.push({
      clause,
      item,
      quantity,
      variantId: variant?.id ?? null,
      variantName: variant?.name ?? null,
      addOnInputs,
      explicitNoAddOns,
    });
  }
  return extracted;
}

function buildItemAddCall(params: {
  item: MenuContextItem;
  quantity: number;
  variantId: string | null;
  addOnInputs: Array<{ addOnId: string; quantity: number }>;
}): Extract<MascotToolCall, { name: "addToCart" }> {
  const calc = calculateAuthoritativeLinePrice({
    menuItem: params.item,
    variantId: params.variantId,
    selectedAddOns: params.addOnInputs,
    itemQuantity: params.quantity,
  });
  return {
    name: "addToCart",
    args: {
      menuItemId: params.item.id,
      itemName: params.item.name,
      ...(calc.variantId ? { variantId: calc.variantId } : {}),
      ...(calc.variantName ? { variantName: calc.variantName } : {}),
      ...(calc.addOns.length > 0
        ? {
            addOns: calc.addOns.map((a) => ({
              id: a.addOnId,
              name: a.name,
              price: a.unitPrice,
              quantity: a.quantity,
            })),
          }
        : {}),
      quantity: calc.itemQuantity,
      authoritativeUnitPrice: calc.effectiveVariantPrice,
    },
  };
}

/**
 * Expands any `orderMultipleItems` batch tool emitted by Gemini into authoritative
 * `addToCart` calls (no customization needed / complete) or `customizationQueue` cards.
 */
export function expandOrderMultipleItems(params: {
  items: MascotOrderMultipleItemsItem[];
  liveMenu: LiveMenuContext;
  existingQueue: CustomizationQueueItem[];
}): {
  addCalls: Extract<MascotToolCall, { name: "addToCart" }>[];
  newQueueCards: CustomizationQueueItem[];
} {
  const addCalls: Extract<MascotToolCall, { name: "addToCart" }>[] = [];
  const newQueueCards: CustomizationQueueItem[] = [];
  const seenIds = new Set(params.existingQueue.map((q) => q.menuItemId));

  for (const raw of params.items) {
    const dbItem =
      (raw.menuItemId
        ? params.liveMenu.items.find((i) => i.id === raw.menuItemId)
        : undefined) ?? findBestMenuItemForName(raw.itemName, params.liveMenu);
    if (!dbItem) continue;

    const quantity = Math.max(1, Math.min(20, Math.round(raw.quantity || 1)));
    const variant = raw.variantName
      ? dbItem.variants.find(
          (v) =>
            v.name.toLowerCase() === raw.variantName!.toLowerCase() ||
            normalizeVariantKey(v.name) === normalizeVariantKey(raw.variantName!)
        ) ?? null
      : null;

    const compatible = getPricedCompatibleAddOns(dbItem, variant?.name ?? null);
    const addOnInputs = (raw.addOns ?? [])
      .map((ao) => {
        const hit = compatible.find(
          (c) =>
            c.name.toLowerCase() === ao.name.toLowerCase() ||
            c.name.toLowerCase().includes(ao.name.toLowerCase())
        );
        return hit ? { addOnId: hit.addOnId, quantity: Math.max(1, Math.min(5, ao.quantity ?? 1)) } : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const readyToAdd =
      !dbItem.requiresCustomization ||
      (dbItem.variants.length === 0 && dbItem.addOns.length === 0) ||
      (Boolean(variant || dbItem.variants.length <= 1) &&
        (Boolean(raw.explicitNoAddOns) || addOnInputs.length > 0 || dbItem.addOns.length === 0));

    if (readyToAdd) {
      addCalls.push(
        buildItemAddCall({
          item: dbItem,
          quantity,
          variantId: variant?.id ?? null,
          addOnInputs,
        })
      );
    } else if (!seenIds.has(dbItem.id)) {
      seenIds.add(dbItem.id);
      newQueueCards.push(
        createCustomizationQueueItem(dbItem, {
          variantId: variant?.id ?? null,
          itemQuantity: quantity,
          selectedAddOns: addOnInputs,
        })
      );
    }
  }

  return { addCalls, newQueueCards };
}

function formatLineForHindiReply(call: Extract<MascotToolCall, { name: "addToCart" }>): string {
  const addOnSum = (call.args.addOns ?? []).reduce((s, a) => s + a.price * (a.quantity || 1), 0);
  const lineTotal = (call.args.authoritativeUnitPrice + addOnSum) * call.args.quantity;
  const varLabel = call.args.variantName ? ` (${call.args.variantName})` : "";
  return `${call.args.quantity} ${call.args.itemName}${varLabel} (₹${lineTotal})`;
}

/**
 * Server-side "Zero Dropped Items" safety net:
 * 1. Expands `orderMultipleItems` batch arrays.
 * 2. Compares transcript-extracted menu items against handled toolCalls/queue.
 * 3. Injects missing items as `addToCart` (if no customization needed) or `customizationQueue` cards.
 * 4. Builds an exact combined Hindi reply whenever 2+ items are added or queued.
 */
export function catchDroppedMultiItems(params: {
  transcript: string;
  toolCalls: MascotToolCall[];
  customizationQueue: CustomizationQueueItem[];
  cartSnapshot: MascotCartItemSnapshot[];
  menuContext: LiveMenuContext;
  currentReplyHindi: string;
  currentDisplayText: string;
}): {
  toolCalls: MascotToolCall[];
  customizationQueue: CustomizationQueueItem[];
  replyTextHindi: string;
  displayText: string;
  moodOverride?: "happy_cart" | "speaking";
  quickChipsOverride?: MascotQuickChip[];
  caughtItems: string[];
  expandedBatchCount: number;
} {
  let toolCalls = [...params.toolCalls];
  let queue = [...params.customizationQueue];
  const caughtItems: string[] = [];
  let expandedBatchCount = 0;

  // 1. Expand any `orderMultipleItems` batch calls
  const batchCalls = toolCalls.filter(
    (t): t is Extract<MascotToolCall, { name: "orderMultipleItems" }> =>
      t.name === "orderMultipleItems"
  );
  if (batchCalls.length > 0) {
    toolCalls = toolCalls.filter((t) => t.name !== "orderMultipleItems");
    for (const bc of batchCalls) {
      const expanded = expandOrderMultipleItems({
        items: bc.args.items,
        liveMenu: params.menuContext,
        existingQueue: queue,
      });
      expandedBatchCount += expanded.addCalls.length + expanded.newQueueCards.length;
      toolCalls.push(...expanded.addCalls);
      if (expanded.newQueueCards.length > 0) {
        queue = normalizeQueueActivePointer([
          ...queue.filter((q) => q.status !== "completed"),
          ...expanded.newQueueCards,
        ]).queue;
      }
    }
  }

  // 2. Compare transcript-extracted items against handled menuItemIds (scoped to activeQueueItem!)
  const activeQueueItem = queue.find((q) => q.status === "active") ?? null;
  const extracted = extractMentionedMenuItems(
    params.transcript,
    params.menuContext,
    activeQueueItem
  );
  const handledIds = new Set<string>();
  for (const tc of toolCalls) {
    if (tc.name === "addToCart" || tc.name === "openItemOptions") {
      handledIds.add(tc.args.menuItemId);
    } else if (tc.name === "replaceCartItem") {
      handledIds.add(tc.args.newMenuItemId);
    }
  }
  for (const q of queue) {
    if (q.status !== "completed") handledIds.add(q.menuItemId);
  }

  // Demote multiItemCatcher to a non-destructive safety net:
  // If Gemini ALREADY matched a combo/meal covering the phrase, DO NOT split/inject duplicate single items!
  const geminiAlreadyHandledCombo = toolCalls.some((t) => {
    if (t.name !== "addToCart" && t.name !== "openItemOptions") return false;
    const item = params.menuContext.items.find((i) => i.id === t.args.menuItemId);
    return Boolean(item && /\b(?:combo|meal|buddy|duo|lovers|solo|with)\b|\+/i.test(item.name));
  });
  // Only trigger catch-net when user mentioned 2+ items and Gemini didn't already resolve a combo
  const shouldCatch = extracted.length >= 2 && !geminiAlreadyHandledCombo;
  const newlyQueuedCards: CustomizationQueueItem[] = [];
  if (shouldCatch) {
    for (const mention of extracted) {
      if (handledIds.has(mention.item.id)) continue;
      handledIds.add(mention.item.id);
      caughtItems.push(mention.item.name);

      const readyToAdd =
        !mention.item.requiresCustomization ||
        (mention.item.variants.length === 0 && mention.item.addOns.length === 0) ||
        (Boolean(mention.variantId || mention.item.variants.length <= 1) &&
          (mention.explicitNoAddOns || mention.addOnInputs.length > 0 || mention.item.addOns.length === 0));

      if (readyToAdd) {
        toolCalls.push(
          buildItemAddCall({
            item: mention.item,
            quantity: mention.quantity,
            variantId: mention.variantId,
            addOnInputs: mention.addOnInputs,
          })
        );
      } else {
        newlyQueuedCards.push(
          createCustomizationQueueItem(mention.item, {
            variantId: mention.variantId,
            itemQuantity: mention.quantity,
            selectedAddOns: mention.addOnInputs,
          })
        );
      }
    }
  }

  if (newlyQueuedCards.length > 0) {
    queue = normalizeQueueActivePointer([
      ...queue.filter((q) => q.status !== "completed"),
      ...newlyQueuedCards,
    ]).queue;
  }

  // 3. Build exact combined Hindi reply across ALL added & queued items!
  const addCalls = toolCalls.filter(
    (t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart"
  );
  const pendingQueue = queue.filter((q) => q.status !== "completed");
  const touchedMulti =
    caughtItems.length > 0 ||
    expandedBatchCount >= 2 ||
    addCalls.length >= 2 ||
    (addCalls.length >= 1 && pendingQueue.length >= 1);

  if (!touchedMulti) {
    return {
      toolCalls,
      customizationQueue: queue,
      replyTextHindi: params.currentReplyHindi,
      displayText: params.currentDisplayText,
      caughtItems,
      expandedBatchCount,
    };
  }

  const existingSubtotal = params.cartSnapshot.reduce((s, i) => s + i.totalPrice, 0);
  const addedSubtotal = addCalls.reduce((s, c) => {
    const aoSum = (c.args.addOns ?? []).reduce((aSum, a) => aSum + a.price * (a.quantity || 1), 0);
    return s + (c.args.authoritativeUnitPrice + aoSum) * c.args.quantity;
  }, 0);
  const newSubtotal = Math.round((existingSubtotal + addedSubtotal) * 100) / 100;

  if (addCalls.length >= 1 && pendingQueue.length === 0) {
    // Case A: All items added directly (short, crisp, screen-aware!)
    const itemsLabel = addCalls
      .map((c) => `${c.args.quantity} ${c.args.itemName}${c.args.variantName ? ` (${c.args.variantName})` : ""}`)
      .join(" और ");
    const reply = `जी, ${itemsLabel} कार्ट में जुड़ गए हैं (कुल ₹${newSubtotal})। कुछ और या checkout करें?`;
    return {
      toolCalls,
      customizationQueue: queue,
      replyTextHindi: reply,
      displayText: reply,
      moodOverride: "happy_cart",
      quickChipsOverride: [
        { id: "mi-more", label: "Aur Kuch Chahiye", value: "Aur item add karo" },
        { id: "mi-checkout", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ],
      caughtItems,
      expandedBatchCount,
    };
  }

  if (addCalls.length >= 1 && pendingQueue.length >= 1) {
    // Case B: Ready item(s) added immediately + remaining customizable item(s) queued (ultra-short, ZERO price list!)
    const itemsLabel = addCalls
      .map((c) => `${c.args.quantity} ${c.args.itemName}${c.args.variantName ? ` (${c.args.variantName})` : ""}`)
      .join(" और ");
    const activePrompt = buildActiveQueuePromptHindi(queue) ?? `${pendingQueue[0]!.itemName} के ऑप्शन स्क्रीन पर हैं।`;
    const reply = `जी, ${itemsLabel} जुड़ गया है। अब ${activePrompt}`;
    const activeCard = queue.find((q) => q.status === "active");
    const chips: MascotQuickChip[] = activeCard
      ? activeCard.needsVariant
        ? activeCard.availableVariants.slice(0, 4).map((v) => ({
            id: `mi-var-${v.id}`,
            label: v.name,
            value: `${v.name} size`,
          }))
        : [
            ...activeCard.availableAddOnsForCurrentVariant
              .filter((a) => !isAdditionalUpsellAddOn(a))
              .slice(0, 2)
              .map((a) => ({
                id: `mi-ao-${a.addOnId}`,
                label: `+ ${a.name}`,
                value: `${a.name} add kar do`,
              })),
            { id: "mi-no-ao", label: "No Add-ons", value: "Bina add-on ke" },
          ]
      : [];
    return {
      toolCalls,
      customizationQueue: queue,
      replyTextHindi: reply,
      displayText: reply,
      moodOverride: "speaking",
      quickChipsOverride: chips,
      caughtItems,
      expandedBatchCount,
    };
  }

  // Case C: All items need customization -> queued side-by-side!
  const activePrompt = buildActiveQueuePromptHindi(queue) ?? params.currentReplyHindi;
  return {
    toolCalls,
    customizationQueue: queue,
    replyTextHindi: activePrompt,
    displayText: activePrompt,
    moodOverride: "speaking",
    caughtItems,
    expandedBatchCount,
  };
}
