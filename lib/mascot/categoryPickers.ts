import type { LiveMenuContext, MenuContextItem } from "./menuContext";
import type {
  MascotCategoryPickerCard,
  MascotCategoryPickerOption,
  MascotToolCall,
} from "@/types/mascot";

const PICKER_CATEGORIES: Array<{
  familySlug: string;
  title: string;
  hindiPlural: string;
  regex: RegExp;
  specificQualifierRegex: RegExp;
  strictCatRegex?: RegExp;
}> = [
  {
    familySlug: "burger",
    title: "Burgers",
    hindiPlural: "बर्गर",
    regex: /(?:\b(?:burger|burgers|burgur)\b|बर्गर)/i,
    specificQualifierRegex:
      /(?:\b(?:aloo|tikki|paneer|cheese|crispy|double|patty|maharaja|spicy|chicken|corn|tandoori|mexican|grill|grilled|crunch|supreme|herb|chilli|korean|makhani|schezwan|surprise|chatpata)\b|आलू|टिक्की|पनीर|चीज़|चीज|क्रिस्पी|डबल|महाराजा|कोरियन|मखनी|शेज़वान|सरप्राइज़|चटपटा)/i,
  },
  {
    familySlug: "fries",
    title: "Fries",
    hindiPlural: "फ्राइज़",
    regex: /(?:\b(?:french\s+fries|fries)\b|फ्रेंच\s*फ्राइज़|फ्रेंच\s*फ्राइज|फ्राइज़|फ्राइज)/i,
    specificQualifierRegex:
      /(?:\b(?:peri|cheesy|cheese|loaded|salted|masala|mexican|tandoori|garlic|spicy|crispy|regular|wedges?)\b|पेरी|चीज़ी|चीजी|लोडेड|मसाला|रेगुलर|वेजेज़|वेजज)/i,
  },
  {
    familySlug: "coke",
    title: "Coke",
    hindiPlural: "कोक",
    regex: /(?:\b(?:coke|coca[\s-]*cola)\b|कोक|कोका\s*कोला)/i,
    specificQualifierRegex:
      /(?:\b(?:diet|zero|masala|can|glass|no\s+ice|with\s+ice|float)\b|डाइट|ज़िरो|जीरो|मसाला|कैन|ग्लास|बिना\s*बर्फ|आइस)/i,
    strictCatRegex: /(?:cold-drink|beverage|drink)/i,
  },
  {
    familySlug: "pizza",
    title: "Pizzas",
    hindiPlural: "पिज़्ज़ा",
    regex: /(?:\b(?:pizza|pizzas|piza|pijja)\b|पिज़्ज़ा|पिज्जा)/i,
    specificQualifierRegex:
      /(?:\b(?:margherita|margerita|margareta|farmhouse|farm\s*house|paneer|peppy|corn|onion|blend|tomato|capsicum|mushroom|tikka|maharaja|italian|thin\s+crust|plain|cheese\s+burst|veggie|supreme|extravaganza|makhani|tandoori|mexican|paradise)\b|मार्गरीटा|मार्गरिटा|मार्गेरिटा|फार्महाउस|फ़ार्महाउस|फार्म\s*हाउस|फ़ार्म\s*हाउस|पनीर|पेप्पी|कॉर्न|अनियन|ब्लेंड|प्याज़|टमाटर|कैप्सिकम|मशरूम|इटैलियन|महाराजा)/i,
  },
  {
    familySlug: "pasta",
    title: "Pasta",
    hindiPlural: "पास्ता",
    regex: /(?:\bpasta\b|पास्ता)/i,
    specificQualifierRegex:
      /(?:\b(?:white|red|pink|mix|makhani|alfredo|arrabbiata|cheesy|cheese|tandoori|paneer)\b|व्हाइट|रेड|पिंक|मिक्स|अल्फ्रेडो)/i,
  },
  {
    familySlug: "momos",
    title: "Momos",
    hindiPlural: "मोमोज़",
    regex: /(?:\bmomos?\b|मोमो(?:ज़|ज|स)?)/i,
    specificQualifierRegex:
      /(?:\b(?:steam|steamed|fried|kurkure|tandoori|afghani|gravy|paneer|veg|chicken|cheese|chilli)\b|स्टीम|फ्राइड|कुरकुरे|तंदूरी|पनीर)/i,
  },
  {
    familySlug: "sandwich",
    title: "Sandwiches",
    hindiPlural: "सैंडविच",
    regex: /(?:\bsandwich(?:es)?\b|सैंडविच)/i,
    specificQualifierRegex:
      /(?:\b(?:grilled|club|bombay|paneer|corn|cheese|veg|chicken|chutney|coleslaw|tandoori)\b|ग्रिल्ड|क्लब|बॉम्बे|पनीर)/i,
  },
];

const HINDI_KEYWORD_TO_EN: Array<[RegExp, string]> = [
  [/आलू\s*टिक्की/g, "aloo tikki"],
  [/आलू/g, "aloo"],
  [/टिक्की/g, "tikki"],
  [/वेज\s*सरप्राइज़|वेज\s*सरप्राइज/g, "veg surprise"],
  [/सरप्राइज़|सरप्राइज/g, "surprise"],
  [/चटपटा/g, "chatpata"],
  [/शेज़वान|शेजवान/g, "schezwan"],
  [/मखनी/g, "makhani"],
  [/पेरी\s*पेरी|पेरी/g, "peri peri"],
  [/कोरियन/g, "korean"],
  [/पनीर/g, "paneer"],
  [/चीज़ी|चीजी/g, "cheesy"],
  [/चीज़|चीज/g, "cheese"],
  [/रेगुलर/g, "regular"],
  [/वेजेज़|वेजेज/g, "wedges"],
  [/क्रिस्पी/g, "crispy"],
  [/मसाला/g, "masala"],
  [/डाइट/g, "diet"],
  [/कैन/g, "can"],
  [/ग्लास/g, "glass"],
  [/बिना\s*बर्फ/g, "no ice"],
  [/बर्फ\s*वाला|आइस\s*वाला|विद\s*आइस/g, "with ice"],
  [/व्हाइट/g, "white"],
  [/रेड/g, "red"],
  [/पिंक/g, "pink"],
  [/मिक्स/g, "mix"],
  [/स्टीम/g, "steam"],
  [/फ्राइड/g, "fried"],
  [/कुरकुरे/g, "kurkure"],
  [/तंदूरी/g, "tandoori"],
  [/क्लब/g, "club"],
  [/बॉम्बे/g, "bombay"],
  [/ग्रिल्ड/g, "grilled"],
  [/फ्लोट/g, "float"],
  [/अनियन/g, "onion"],
  [/ब्लेंड/g, "blend"],
  [/प्लेन/g, "plain"],
  [/स्वीट\s*कॉर्न|कॉर्न/g, "corn"],
  [/मार्गरीटा|मार्गरिटा|मार्गेरिटा/g, "margherita"],
  [/फार्महाउस|फार्म\s*हाउस/g, "farmhouse"],
  [/बर्गर/g, "burger"],
  [/फ्रेंच\s*फ्राइज़|फ्रेंच\s*फ्राइज|फ्राइज़|फ्राइज/g, "fries"],
  [/कोक/g, "coke"],
  [/पिज़्ज़ा|पिज्जा/g, "pizza"],
  [/पास्ता/g, "pasta"],
  [/मोमो(?:ज़|ज|स)?/g, "momos"],
  [/सैंडविच/g, "sandwich"],
];

function transliterateFoodTokens(text: string): string {
  let out = text.toLowerCase();
  for (const [re, en] of HINDI_KEYWORD_TO_EN) {
    out = out.replace(re, ` ${en} `);
  }
  return out
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hindiPluralForSlug(slug: string): string {
  const hit = PICKER_CATEGORIES.find((c) => c.familySlug === slug.toLowerCase());
  return hit?.hindiPlural ?? slug;
}

function formatHindiList(items: string[]): string {
  if (items.length === 0) return "";
  if (items.length === 1) return items[0]!;
  if (items.length === 2) return `${items[0]} और ${items[1]}`;
  return `${items.slice(0, -1).join(", ")} और ${items[items.length - 1]}`;
}

function getItemStartingPrice(item: MenuContextItem): number {
  if (item.variants.length > 0) {
    return Math.min(...item.variants.map((v) => v.price));
  }
  return item.displayPrice;
}

const EXCLUDE_PICKER_ITEM_REGEX =
  /\b(?:combo|meal|buddy|duo|solo|lovers|pack|platter|feast|bucket|party|family|free|no\s+onion|with\s+coke|with\s+masala)\b|\+|@|^\s*add\s+|\d+\s*\./i;
const EXCLUDE_PICKER_CAT_REGEX = /(?:combo|meal|offer|deal|no-onion|happy-hours)/i;

function getCategoryOptions(
  cat: (typeof PICKER_CATEGORIES)[number],
  menuContext: LiveMenuContext,
  limit = 6
): MascotCategoryPickerOption[] {
  const matches = menuContext.items.filter((item) => {
    const slug = item.categorySlug.toLowerCase();
    if (EXCLUDE_PICKER_CAT_REGEX.test(slug)) return false;
    if (EXCLUDE_PICKER_ITEM_REGEX.test(item.name)) return false;
    if (cat.strictCatRegex) {
      return cat.strictCatRegex.test(slug) && item.name.toLowerCase().includes(cat.familySlug);
    }
    return slug.includes(cat.familySlug);
  });

  const source =
    matches.length >= 2
      ? matches
      : menuContext.items.filter((item) => {
          const slug = item.categorySlug.toLowerCase();
          if (EXCLUDE_PICKER_CAT_REGEX.test(slug)) return false;
          if (EXCLUDE_PICKER_ITEM_REGEX.test(item.name)) return false;
          if (cat.strictCatRegex && !cat.strictCatRegex.test(slug)) return false;
          return item.name.toLowerCase().includes(cat.familySlug);
        });

  source.sort((a, b) => {
    if (a.isBestSeller !== b.isBestSeller) return a.isBestSeller ? -1 : 1;
    return getItemStartingPrice(a) - getItemStartingPrice(b);
  });
  return source.slice(0, limit).map((item) => ({
    menuItemId: item.id,
    name: item.name,
    startingPrice: getItemStartingPrice(item),
    isVeg: item.isVeg,
    requiresCustomization: item.requiresCustomization,
  }));
}

const SKIP_ALL_PICKERS_REGEX =
  /(?:(?:\b(?:skip|close|cancel|dismiss)\s+(?:all|everything|these)\b)|(?:(?:सारे|सभी|सब)\s*(?:हटा|छोड़|बंद|कैंसल))|(?:बाकी\s*(?:कुछ\s*नहीं|सब\s*हटा|छोड़\s*दो)))/i;

const SKIP_CATEGORY_CUE_REGEX =
  /(?:\b(?:skip|remove|drop|cancel|nahi\s+chahiye|nahin\s+chahiye|mat\s+do|mat\s+dalo|rehne\s+do|chhod\s+do|chhor\s+do|hata\s+do|no\s+need)\b|नहीं\s*चाहिए|मत\s*(?:दो|डालो|जोड़ो)|रहने\s*दो|छोड़\s*दो|हटा\s*दो|स्किप)/i;

const ORDINAL_PATTERNS: Array<{ re: RegExp; index: number | "last" | "cheapest" }> = [
  { re: /(?:\b(?:first|1st|option\s*1|number\s*1|no\.?\s*1|pehla|pehle|pahla)\b|पहला|पहली|पहले|नंबर\s*1|ऑप्शन\s*1|एक\s*नंबर)/i, index: 0 },
  { re: /(?:\b(?:second|2nd|option\s*2|number\s*2|no\.?\s*2|dusra|doosra|doosri|dusri)\b|दूसरा|दूसरी|नंबर\s*2|ऑप्शन\s*2|दो\s*नंबर)/i, index: 1 },
  { re: /(?:\b(?:third|3rd|option\s*3|number\s*3|no\.?\s*3|teesra|tisra|teesri)\b|तीसरा|तीसरी|नंबर\s*3|ऑप्शन\s*3|तीन\s*नंबर)/i, index: 2 },
  { re: /(?:\b(?:fourth|4th|option\s*4|number\s*4|no\.?\s*4|chautha|chauthi)\b|चौथा|चौथी|नंबर\s*4|ऑप्शन\s*4|चार\s*नंबर)/i, index: 3 },
  { re: /(?:\b(?:fifth|5th|option\s*5|number\s*5|no\.?\s*5|paanchwa|panchva)\b|पांचवा|पाँचवा|नंबर\s*5|ऑप्शन\s*5)/i, index: 4 },
  { re: /(?:\b(?:sixth|6th|option\s*6|number\s*6|no\.?\s*6|chhatha|chatha)\b|छठा|छठवां|नंबर\s*6|ऑप्शन\s*6)/i, index: 5 },
  { re: /(?:\b(?:last|aakhiri|akhiri)\b|आखिरी|लास्ट)/i, index: "last" },
  { re: /(?:\b(?:cheapest|sabse\s+sasta|lowest\s+price)\b|सबसे\s*सस्ता|कम\s*रेट)/i, index: "cheapest" },
];

const GENERIC_OPTION_STOP = new Set([
  "burger", "burgers", "fries", "french", "coke", "pizza", "pizzas", "pasta",
  "momos", "momo", "sandwich", "add", "kar", "karo", "kardo", "do", "de", "dedo",
  "dijiye", "wala", "wali", "mein", "me", "chahiye", "ek", "one", "1", "please",
  "the", "and", "aur", "hai", "bhai", "ji", "tum", "aisa", "ye", "yeh", "wo",
]);

function matchOpenPickerOptionFromText(
  transcript: string,
  picker: MascotCategoryPickerCard
): MascotCategoryPickerOption | null {
  const normText = transliterateFoodTokens(transcript);
  if (!normText) return null;

  // Ignore if user explicitly asked to skip this category
  if (SKIP_CATEGORY_CUE_REGEX.test(transcript)) return null;

  const textTokens = normText
    .split(" ")
    .filter((t) => t.length >= 2 && !GENERIC_OPTION_STOP.has(t));
  if (textTokens.length === 0) return null;

  let best: { opt: MascotCategoryPickerOption; score: number } | null = null;
  for (const opt of picker.options) {
    const optNorm = opt.name
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim();
    const optTokens = optNorm
      .split(" ")
      .filter((t) => t.length >= 2 && !GENERIC_OPTION_STOP.has(t));
    if (optTokens.length === 0) continue;

    // Exact phrase substring match (strongest signal!)
    if (normText.includes(optNorm)) {
      return opt;
    }

    let matched = 0;
    for (const ot of optTokens) {
      if (textTokens.some((tt) => tt === ot || (tt.length >= 4 && (ot.startsWith(tt) || tt.startsWith(ot))))) {
        matched++;
      }
    }
    if (matched === 0) continue;
    const score = matched / optTokens.length + matched * 0.1;
    if (score >= 0.6 && (!best || score > best.score)) {
      best = { opt, score };
    }
  }
  return best?.opt ?? null;
}

function buildOptionToolCall(
  option: MascotCategoryPickerOption,
  menuContext: LiveMenuContext,
  quantity = 1
): MascotToolCall {
  const menuItem = menuContext.items.find((i) => i.id === option.menuItemId);
  if (menuItem && menuItem.requiresCustomization) {
    return {
      name: "openItemOptions",
      args: {
        menuItemId: menuItem.id,
        itemName: menuItem.name,
      },
    };
  }
  return {
    name: "addToCart",
    args: {
      menuItemId: option.menuItemId,
      itemName: option.name,
      quantity: Math.max(1, Math.min(20, quantity)),
      authoritativeUnitPrice: menuItem ? getItemStartingPrice(menuItem) : option.startingPrice,
    },
  };
}

/**
 * Multi-Category Thought-Bubble Picker Builder:
 * - Handles 2+ broad categories ordered together ("बर्गर, फ्राइज़ और कोक कर दो")
 *   without guessing a random item, without leaking combos, and without jumping pages.
 * - Dynamically handles EVERY continuation path:
 *     1. Picking by tap OR spoken name (Hindi/English) OR ordinal ("दूसरा वाला", "सबसे सस्ता")
 *     2. Picking 2 remaining categories at once ("आलू टिक्की बर्गर और पेरी पेरी फ्राइज़")
 *     3. Skipping 1 category ("फ्राइज़ छोड़ दो") or skipping all ("सारे हटा दो")
 *     4. ALWAYS asking about the remaining open category(ies) until the very last one is done!
 */
export function buildMultiCategoryPickers(params: {
  transcript: string;
  toolCalls: MascotToolCall[];
  existingPickers: MascotCategoryPickerCard[];
  menuContext: LiveMenuContext;
  currentReplyHindi: string;
  currentDisplayText: string;
  hasBeverageOrDessertInCart?: boolean;
  existingQueueItemNames?: string[];
}): {
  toolCalls: MascotToolCall[];
  categoryPickers: MascotCategoryPickerCard[];
  replyTextHindi: string;
  displayText: string;
  updatedPickers: boolean;
  needsRemainingPickerPrompt: boolean;
  pickedCustomizable: boolean;
} {
  const { transcript, menuContext } = params;
  let toolCalls = [...params.toolCalls];
  let pickers = [...(params.existingPickers ?? [])];
  let updatedPickers = false;
  let needsRemainingPickerPrompt = false;
  let pickedCustomizable = false;

  const pickedNames: string[] = [];
  const skippedHindiNames: string[] = [];

  // ── 1. Handle OPEN pickers (resolve, ordinal-pick, skip, or continue!) ──
  if (pickers.length > 0) {
    // 1a. Clear cart or explicit "skip all"
    if (toolCalls.some((t) => t.name === "clearCart") || SKIP_ALL_PICKERS_REGEX.test(transcript)) {
      const wasSkipAll = !toolCalls.some((t) => t.name === "clearCart");
      return {
        toolCalls,
        categoryPickers: [],
        replyTextHindi: wasSkipAll
          ? "ठीक है, ये ऑप्शन हटा दिए। कुछ और ऑर्डर करना चाहेंगे?"
          : params.currentReplyHindi,
        displayText: wasSkipAll
          ? "ठीक है, ये ऑप्शन हटा दिए। कुछ और ऑर्डर करना चाहेंगे?"
          : params.currentDisplayText,
        updatedPickers: true,
        needsRemainingPickerPrompt: wasSkipAll,
        pickedCustomizable: false,
      };
    }

    // 1b. Skip a specific open category ("फ्राइज़ छोड़ दो", "fries nahi chahiye", "skip fries")
    if (SKIP_CATEGORY_CUE_REGEX.test(transcript)) {
      const remaining: MascotCategoryPickerCard[] = [];
      for (const card of pickers) {
        const catMeta = PICKER_CATEGORIES.find((c) => c.familySlug === card.categorySlug);
        if (catMeta && catMeta.regex.test(transcript)) {
          skippedHindiNames.push(catMeta.hindiPlural);
          updatedPickers = true;
        } else {
          remaining.push(card);
        }
      }
      if (skippedHindiNames.length > 0) {
        pickers = remaining;
        // Strip accidental addToCart/openItemOptions/filterMenu Gemini emitted for the skipped turn
        toolCalls = toolCalls.filter(
          (t) => t.name !== "addToCart" && t.name !== "openItemOptions" && t.name !== "filterMenu"
        );
      }
    }

    // 1c. Track items already resolved by Gemini toolCalls (addToCart / openItemOptions)
    const resolvedIds = new Set<string>();
    for (const tc of toolCalls) {
      if (tc.name === "addToCart") {
        resolvedIds.add(tc.args.menuItemId);
        pickedNames.push(tc.args.itemName);
      } else if (tc.name === "openItemOptions") {
        resolvedIds.add(tc.args.menuItemId);
        pickedNames.push(tc.args.itemName);
        pickedCustomizable = true;
      }
    }

    // 1d. Deterministic Hindi/English option match across ALL open pickers
    // (catches cases where Gemini forgot to emit addToCart or guessed wrong!)
    const explicitlyMentionedPickerSlugs = pickers
      .filter((p) => {
        const meta = PICKER_CATEGORIES.find((c) => c.familySlug === p.categorySlug);
        return Boolean(meta?.regex.test(transcript));
      })
      .map((p) => p.categorySlug);

    for (const card of pickers) {
      // If user explicitly named another category (e.g. "पेरी पेरी फ्राइज़"), NEVER cross-match
      // "Peri Peri Aloo Tikki Burger" inside the Burgers card!
      if (
        explicitlyMentionedPickerSlugs.length > 0 &&
        !explicitlyMentionedPickerSlugs.includes(card.categorySlug)
      ) {
        continue;
      }
      const alreadyResolvedThisCard = card.options.some((o) => resolvedIds.has(o.menuItemId));
      if (alreadyResolvedThisCard) continue;
      const directOpt = matchOpenPickerOptionFromText(transcript, card);
      if (directOpt) {
        const call = buildOptionToolCall(directOpt, menuContext, card.quantity || 1);
        toolCalls.push(call);
        resolvedIds.add(directOpt.menuItemId);
        pickedNames.push(directOpt.name);
        if (call.name === "openItemOptions") pickedCustomizable = true;
      }
    }

    // 1e. Ordinal / Cheapest selection ("दूसरा वाला दे दो", "पहला", "सबसे सस्ता")
    if (resolvedIds.size === 0 && skippedHindiNames.length === 0) {
      const ordinalHit = ORDINAL_PATTERNS.find((o) => o.re.test(transcript));
      if (ordinalHit) {
        // Choose target picker: explicit category named in utterance, or first open picker
        const explicitCard = pickers.find((card) => {
          const catMeta = PICKER_CATEGORIES.find((c) => c.familySlug === card.categorySlug);
          return catMeta?.regex.test(transcript);
        });
        const targetCard = explicitCard ?? pickers[0]!;
        if (targetCard.options.length > 0) {
          let chosen: MascotCategoryPickerOption | undefined;
          if (ordinalHit.index === "last") {
            chosen = targetCard.options[targetCard.options.length - 1];
          } else if (ordinalHit.index === "cheapest") {
            chosen = [...targetCard.options].sort((a, b) => a.startingPrice - b.startingPrice)[0];
          } else {
            chosen = targetCard.options[ordinalHit.index];
          }
          if (chosen) {
            const call = buildOptionToolCall(chosen, menuContext, targetCard.quantity || 1);
            toolCalls = toolCalls.filter((t) => t.name !== "filterMenu");
            toolCalls.push(call);
            resolvedIds.add(chosen.menuItemId);
            pickedNames.push(chosen.name);
            if (call.name === "openItemOptions") pickedCustomizable = true;
          }
        }
      }
    }

    // Remove every picker card whose option was just resolved
    if (resolvedIds.size > 0) {
      const before = pickers.length;
      pickers = pickers.filter(
        (card) => !card.options.some((opt) => resolvedIds.has(opt.menuItemId))
      );
      if (pickers.length !== before) {
        updatedPickers = true;
      }
      // Strip accidental page-jumping filterMenu while open pickers exist
      if (pickers.length > 0) {
        toolCalls = toolCalls.filter((t) => t.name !== "filterMenu");
      }
    }
  }

  // ── 2. Helper to detect new multi-category requests (skipped during checkout/edit turns) ──
  const isCheckoutOrEditTurn =
    /(?:delivery|pickup|dine[\s-]*in|phone|number|address|location|gps|confirm|cancel|checkout|hata|remove|delete|बिल|नंबर|पता|हटा|डिलीवरी|पिकअप)/i.test(
      transcript
    );

  const mentionedBroad: typeof PICKER_CATEGORIES = [];
  if (!isCheckoutOrEditTurn && skippedHindiNames.length === 0) {
    for (const cat of PICKER_CATEGORIES) {
      if (!cat.regex.test(transcript)) continue;
      const options = getCategoryOptions(cat, menuContext, 6);
      if (options.length < 2) continue;

      const clauses = transcript.split(/[,;&]|\b(?:aur|and|plus)\b|और/i);
      const matchingClauses = clauses.filter((c) => cat.regex.test(c));
      const isSpecific =
        matchingClauses.length > 0 &&
        matchingClauses.every((c) => cat.specificQualifierRegex.test(c));
      if (isSpecific) continue;

      // Skip if a specific item from this category is ALREADY actively queued in customizationQueue
      // (e.g., user named "Farmhouse Pizza, Onion Pizza, Burger, Fries" -> NEVER ask "पिज़्ज़ा में कौन सा?"!).
      // NOTE: Do NOT skip based on blind guessed toolCalls (e.g., Gemini guessing Aloo Tikki for broad "बर्गर").
      const hasSpecificItemOfFamilyInQueue = (params.existingQueueItemNames ?? []).some((qName) => {
        const dbIt = menuContext.items.find((m) => m.name.toLowerCase() === qName.toLowerCase());
        return Boolean(
          dbIt &&
            (dbIt.categorySlug.toLowerCase().includes(cat.familySlug) ||
              dbIt.name.toLowerCase().includes(cat.familySlug))
        );
      });
      if (hasSpecificItemOfFamilyInQueue) {
        continue;
      }

      if (
        pickedNames.some((n) => n.toLowerCase().includes(cat.familySlug)) &&
        !pickers.some((p) => p.categorySlug === cat.familySlug)
      ) {
        continue;
      }

      mentionedBroad.push(cat);
    }
  }

  // ── 3. If user requested 2+ brand-new broad categories in ONE utterance, open pickers! ──
  if (mentionedBroad.length >= 2) {
    const ambiguousItemIds = new Set<string>();
    const newCards: MascotCategoryPickerCard[] = [];
    for (const cat of mentionedBroad) {
      const options = getCategoryOptions(cat, menuContext, 6);
      if (options.length < 2) continue;
      for (const item of menuContext.items) {
        if (
          (cat.strictCatRegex
            ? cat.strictCatRegex.test(item.categorySlug.toLowerCase()) &&
              item.name.toLowerCase().includes(cat.familySlug)
            : item.categorySlug.toLowerCase().includes(cat.familySlug) ||
              item.name.toLowerCase().includes(cat.familySlug))
        ) {
          ambiguousItemIds.add(item.id);
        }
      }
      if (!pickers.some((p) => p.categorySlug === cat.familySlug)) {
        newCards.push({
          pickerId: `pk-${cat.familySlug}-${Date.now().toString(36)}`,
          categorySlug: cat.familySlug,
          title: cat.title,
          quantity: 1,
          options,
        });
      }
    }

    if (newCards.length > 0) {
      // Strip any accidental combo/meal/free-offer item when user didn't ask for a combo
      const hasExplicitComboCue = /\b(?:combo|meal|buddy|duo|solo)\b/i.test(transcript);
      for (const item of menuContext.items) {
        if (
          !hasExplicitComboCue &&
          (/\b(?:combo|meal|buddy|duo|solo|free)\b|\+|@/i.test(item.name) ||
            EXCLUDE_PICKER_CAT_REGEX.test(item.categorySlug.toLowerCase()))
        ) {
          ambiguousItemIds.add(item.id);
        }
      }

      const filteredTools = toolCalls.filter((tc) => {
        if (tc.name === "filterMenu") return false;
        if (tc.name === "addToCart" || tc.name === "openItemOptions") {
          return !ambiguousItemIds.has(tc.args.menuItemId);
        }
        return true;
      });

      const combinedPickers = [...pickers, ...newCards].slice(0, 4);
      const keptAddedNames = filteredTools
        .filter((t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart")
        .map((t) => t.args.itemName);

      // Catch specific exact-named items (e.g. "अनियन ब्लेंड पिज़्ज़ा") in the SAME sentence
      // even if Gemini forgot to emit addToCart (or emitted a shorter wrong substring like "Onion"!)
      const normTranscript = transliterateFoodTokens(transcript);
      const clauses = transcript
        .split(/[,;&]|\b(?:aur|and|plus)\b|और/i)
        .map((c) => c.trim())
        .filter(Boolean);
      const broadSlugs = new Set(mentionedBroad.map((b) => b.familySlug));
      const missingNotes: string[] = [];

      for (const clause of clauses) {
        const cNorm = transliterateFoodTokens(clause);
        if (!cNorm) continue;
        // Skip clauses belonging purely to broad picker categories we just opened
        const isBroadOnlyClause = mentionedBroad.some(
          (b) => b.regex.test(clause) && !b.specificQualifierRegex.test(clause)
        );
        if (isBroadOnlyClause) continue;

        // Check exact specific menu item match NOT belonging to a broad picker category
        let exactHit: MenuContextItem | null = null;
        let exactScore = 0;
        for (const item of menuContext.items) {
          if (EXCLUDE_PICKER_ITEM_REGEX.test(item.name)) continue;
          if (EXCLUDE_PICKER_CAT_REGEX.test(item.categorySlug.toLowerCase())) continue;
          if (broadSlugs.has(item.categorySlug.toLowerCase())) continue;
          const iNorm = item.name
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s]/gu, " ")
            .replace(/\s+/g, " ")
            .trim();
          const iTokens = iNorm.split(" ").filter((t) => t.length >= 3);
          if (iTokens.length < 2) continue;
          const cTokens = cNorm.split(" ").filter((t) => t.length >= 3);
          const matched = iTokens.filter((it) => cTokens.includes(it));
          const coverage = matched.length / iTokens.length;
          if (matched.length >= 2 && coverage >= 0.66 && coverage > exactScore) {
            exactScore = coverage;
            exactHit = item;
          }
        }
        if (exactHit && !ambiguousItemIds.has(exactHit.id)) {
          // Strip any shorter overlapping hallucinated item (e.g. "Onion" when user asked for "Onion Blend Pizza"!)
          const exactTokens = new Set(
            exactHit.name
              .toLowerCase()
              .replace(/[^\p{L}\p{N}\s]/gu, " ")
              .split(/\s+/)
              .filter((t) => t.length >= 3 && t !== "pizza" && t !== "burger")
          );
          for (let i = filteredTools.length - 1; i >= 0; i--) {
            const ft = filteredTools[i]!;
            if (ft.name !== "addToCart" && ft.name !== "openItemOptions") continue;
            if (ft.args.menuItemId === exactHit.id) continue;
            const otherNorm = ft.args.itemName
              .toLowerCase()
              .replace(/[^\p{L}\p{N}\s]/gu, " ")
              .trim();
            const otherTokens = otherNorm.split(/\s+/).filter((t) => t.length >= 3 && t !== "pizza" && t !== "burger");
            if (
              otherTokens.length > 0 &&
              otherTokens.length < exactTokens.size &&
              otherTokens.every((ot) => exactTokens.has(ot))
            ) {
              filteredTools.splice(i, 1);
            }
          }

          const alreadyInTools = filteredTools.some(
            (t) =>
              (t.name === "addToCart" || t.name === "openItemOptions") &&
              t.args.menuItemId === exactHit!.id
          );
          if (!alreadyInTools) {
            if (exactHit.requiresCustomization) {
              filteredTools.push({
                name: "openItemOptions",
                args: { menuItemId: exactHit.id, itemName: exactHit.name },
              });
            } else {
              filteredTools.push({
                name: "addToCart",
                args: {
                  menuItemId: exactHit.id,
                  itemName: exactHit.name,
                  quantity: 1,
                  authoritativeUnitPrice: getItemStartingPrice(exactHit),
                },
              });
              keptAddedNames.push(exactHit.name);
            }
          }
          continue;
        }

        // Report missing famous/named items honestly instead of silently dropping them!
        if (/margherita|margerita|margareta|मार्गरीटा|मार्गरिटा|मार्गेरिटा/i.test(clause)) {
          const hasAnyMargherita = menuContext.items.some((i) => /margh|marger/i.test(i.name));
          if (!hasAnyMargherita && !missingNotes.includes("Margherita Pizza")) {
            missingNotes.push("Margherita Pizza");
          }
        }
      }

      // Also check whole-transcript fallback if clauses were merged without commas
      if (
        missingNotes.length === 0 &&
        /margherita|margerita|margareta|मार्गरीटा|मार्गरिटा|मार्गेरिटा/i.test(normTranscript) &&
        !menuContext.items.some((i) => /margh|marger/i.test(i.name))
      ) {
        missingNotes.push("Margherita Pizza");
      }

      const uniqueAdded = [...new Set(keptAddedNames)];
      const addedPart =
        uniqueAdded.length > 0 ? `जी, ${formatHindiList(uniqueAdded)} जोड़ दिया! ` : "";
      const missingPart =
        missingNotes.length > 0
          ? `${formatHindiList(missingNotes)} अभी मेनू में उपलब्ध नहीं है। `
          : "";
      const catNamesHindi = formatHindiList(mentionedBroad.map((c) => c.hindiPlural));
      const reply = `${addedPart}${missingPart}${catNamesHindi} के ऑप्शन स्क्रीन पर दिखा दिए हैं — कौन से चाहिए?`;

      return {
        toolCalls: filteredTools,
        categoryPickers: combinedPickers,
        replyTextHindi: reply,
        displayText: reply,
        updatedPickers: true,
        needsRemainingPickerPrompt: true,
        pickedCustomizable: false,
      };
    }
  }

  // ── 4. ALWAYS prompt for remaining open picker(s) after picking or skipping one! ──
  // Handles BOTH server-popped pickers AND client-optimistically-popped pickers!
  if (pickers.length > 0 && (pickedNames.length > 0 || skippedHindiNames.length > 0 || updatedPickers)) {
    const remainingHindi = formatHindiList(pickers.map((p) => hindiPluralForSlug(p.categorySlug)));
    const uniquePicked = [...new Set(pickedNames)];
    let reply: string;

    if (uniquePicked.length > 0 && pickedCustomizable) {
      reply = `ठीक है, ${formatHindiList(uniquePicked)} चुन लिया! पहले इसमें ऑप्शन चुन लें — फिर ${remainingHindi} भी चुन लेंगे।`;
    } else if (uniquePicked.length > 0) {
      reply = `ठीक है, ${formatHindiList(uniquePicked)} जोड़ दिया! अब ${remainingHindi} में कौन सा चाहिए?`;
    } else if (skippedHindiNames.length > 0) {
      reply = `ठीक है, ${formatHindiList(skippedHindiNames)} हटा दिया! अब ${remainingHindi} में कौन सा चाहिए?`;
    } else {
      reply = `अब ${remainingHindi} में कौन सा चाहिए?`;
    }

    return {
      toolCalls,
      categoryPickers: pickers,
      replyTextHindi: reply,
      displayText: reply,
      updatedPickers: true,
      needsRemainingPickerPrompt: true,
      pickedCustomizable,
    };
  }

  // ── 5. Last picker just finished (0 pickers left)! Give a classy trending upsell (ZERO "पीने" word!) ──
  if (updatedPickers && pickers.length === 0 && (pickedNames.length > 0 || skippedHindiNames.length > 0)) {
    const uniquePicked = [...new Set(pickedNames)];
    const pickedDrinkOrDessert = uniquePicked.some((n) =>
      /(?:shake|ice\s*cream|sundae|coke|cola|drink|coffee|mojito|mocktail|lagoon|fanta|sprite|thums|water|brownie|lava|cake|pastry|chai|tea)/i.test(
        n
      )
    );
    const shouldUpsellTrending =
      params.hasBeverageOrDessertInCart === false && !pickedDrinkOrDessert;
    const wrapTail = shouldUpsellTrending
      ? "सर, आजकल हमारे कैफे में शेक्स और आइसक्रीम बहुत ट्रेंड में चल रहे हैं — कुछ पसंद करेंगे या चेकआउट करें?"
      : "कुछ और चाहिए या चेकआउट करें?";
    const reply =
      uniquePicked.length > 0 && pickedCustomizable
        ? `बढ़िया, ${formatHindiList(uniquePicked)} चुन लिया — इसमें कोई ऑप्शन चाहिए?`
        : uniquePicked.length > 0
          ? `बढ़िया, ${formatHindiList(uniquePicked)} जोड़ दिया! ${wrapTail}`
          : `ठीक है, हटा दिया! ${wrapTail}`;
    return {
      toolCalls,
      categoryPickers: [],
      replyTextHindi: reply,
      displayText: reply,
      updatedPickers: true,
      needsRemainingPickerPrompt: shouldUpsellTrending,
      pickedCustomizable,
    };
  }

  return {
    toolCalls,
    categoryPickers: pickers,
    replyTextHindi: params.currentReplyHindi,
    displayText: params.currentDisplayText,
    updatedPickers,
    needsRemainingPickerPrompt,
    pickedCustomizable,
  };
}
