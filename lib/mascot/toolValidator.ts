import {
  extractKeepOnlyOrderText,
  isClearCartCommand,
} from "./clearAndCheckout";
import { randomUUID } from "node:crypto";
import {
  consumeConfirmationToken,
  computeCartHash,
  generateMockOrderNumber,
  isMascotDryRun,
} from "./guards";
import {
  getAddOnsForVariant,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import {
  formatPhoneForSpeech,
  normalizeHindiPhoneNumber,
  sanitizeCustomerName,
  sanitizeTextForTTS,
} from "./normalizer";
import {
  AddToCartArgsSchema,
  ClearCartArgsSchema,
  FilterMenuArgsSchema,
  INDIAN_MOBILE_REGEX,
  ModifyCartItemAddOnsArgsSchema,
  OpenItemOptionsArgsSchema,
  OrderMultipleItemsArgsSchema,
  RemoveFromCartArgsSchema,
  ReplaceCartItemArgsSchema,
  RequestOrderConfirmationArgsSchema,
  ResolveMenuCriteriaOrderArgsSchema,
  SetCustomerInfoArgsSchema,
  SetOrderTypeArgsSchema,
  UpdateCartItemArgsSchema,
} from "./schemas";
import synonyms from "./synonyms.json";
import type {
  MascotChatRequest,
  MascotChatResponse,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

export interface RawLlmToolCall {
  name: string;
  args?: Record<string, unknown>;
}

export interface ValidationOutcome {
  toolCalls: MascotToolCall[];
  validationErrors: string[];
  replyOverrideHindi?: string;
  replyOverrideDisplay?: string;
  moodOverride?: MascotMood;
  needsConfirmation: boolean;
  dryRunOrderNumber?: string;
  quickChipsOverride?: MascotQuickChip[];
}

const DEFAULT_BROWSE_CHIPS: MascotQuickChip[] = [
  { id: "chip-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
  { id: "chip-burger", label: "🍔 Burger", value: "Burger dikhao" },
  { id: "chip-drinks", label: "🥤 Drinks", value: "Cold drinks dikhao" },
  { id: "chip-veg", label: "🟢 Veg Menu", value: "Sirf veg items dikhao" },
];

const DELIVERY_GPS_CHIPS: MascotQuickChip[] = [
  { id: "chip-gps", label: "📍 Detect My Location", value: "Detect my location" },
  { id: "chip-pickup", label: "🥡 Self Pickup", value: "Self pickup kar do" },
  { id: "chip-dinein", label: "🍽️ Dine In", value: "Dine in kar do" },
];

const CONFIRM_CHIPS: MascotQuickChip[] = [
  { id: "chip-confirm-yes", label: "✅ Confirm Order", value: "Haan sahi hai, order confirm kar do" },
  { id: "chip-confirm-edit", label: "✏️ Edit Info", value: "Mera number galat hai" },
  { id: "chip-confirm-more", label: "➕ Add More", value: "Aur kuch add karna hai" },
];

const CHECKOUT_CHIPS: MascotQuickChip[] = [
  { id: "chip-checkout", label: "✅ Checkout", value: "Bas itna hi, checkout kar do" },
  { id: "chip-pizza-more", label: "🍕 More Pizza", value: "Pizza dikhao" },
  { id: "chip-drinks-more", label: "🥤 Drinks", value: "Cold drinks dikhao" },
];

const PROMPT_INJECTION_REGEX =
  /(ignore\s+(all\s+)?(previous|prior)\s+instructions|system\s+prompt|developer\s+mode|jailbreak|free\s+pizza|100%\s*off|90%\s*off|\b0\s*rupaye?\b|muft\s+mein)/i;

const NEGATIVE_INTENT_REGEX =
  /(nahi|nahin|cancel|mat\s+karo|rehne\s+do|galat|wrong|\bno\b|नहीं|कैंसल|मत\s+करो|गलत|रहने\s+दो)/i;

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasExplicitConfirmIntent(transcript: string): boolean {
  const lower = transcript.trim().toLowerCase();
  if (!lower || NEGATIVE_INTENT_REGEX.test(lower)) return false;

  // Reject edit/add/browse phrases so words like "Coke" ("ok") or "chahiye"/"hata" ("ha")
  // can NEVER falsely trigger order confirmation!
  if (/(add\s*kar|bhi\s+add|aur\s+item|hata\s*do|remove|update|change|edit|badl|dikhao|ऐड\s*कर|हटा\s*दो|दिखाओ)/i.test(lower)) {
    return false;
  }

  const confirmWords = synonyms.intents.confirm ?? [];
  return confirmWords.some((phrase) => {
    const p = phrase.trim().toLowerCase();
    if (!p) return false;
    // Match whole word / phrase boundaries (works for both ASCII and Devanagari!)
    const re = new RegExp(`(?:^|[\\s,.;:!?।])${escapeRegex(p)}(?:$|[\\s,.;:!?।])`, "i");
    return re.test(lower);
  });
}

export function detectPromptInjection(transcript: string): boolean {
  return PROMPT_INJECTION_REGEX.test(transcript);
}

/**
 * Finds a live add-on across all available menu items (by UUID or name match).
 */
export function findLiveAddOn(
  menuContext: LiveMenuContext,
  idOrName: string
): { addOn: MenuContextItem["addOns"][number]; supportedItemNames: string[] } | null {
  const needle = idOrName.trim().toLowerCase();
  if (!needle) return null;

  let matched: MenuContextItem["addOns"][number] | null = null;
  const supported = new Set<string>();

  for (const item of menuContext.items) {
    for (const ao of item.addOns) {
      if (
        ao.id === idOrName ||
        ao.name.toLowerCase() === needle ||
        (needle.length >= 4 && ao.name.toLowerCase().includes(needle))
      ) {
        if (!matched) matched = ao;
        supported.add(item.name);
      }
    }
  }

  if (!matched) return null;
  return { addOn: matched, supportedItemNames: [...supported] };
}

/**
 * Detects pure availability / inquiry questions (e.g., "cheesy dip nahi hai kya?",
 * "coke available hai?", "pizza milega?") so the agent NEVER accidentally adds items
 * to the cart just because a customer asked a question!
 */
export function isAvailabilityQuestion(transcript: string): boolean {
  const lower = transcript.trim().toLowerCase();
  if (!lower) return false;

  // Explicit ordering commands override question detection
  if (
    /(add\s*kar|add[\s-]*ons?\s+kar|daal\s*do|dal\s*do|de\s*do|laga\s*do|bhej\s*do|order\s*kar|jod\s*do|pack\s*kar|kar\s*do|ले\s*लूंगा|दे\s*दो|डाल\s*दो|लगा\s*दो|ऐड\s*कर|जोड़\s*दो|ऑर्डर\s*कर|कर\s*दो)/i.test(
      lower
    )
  ) {
    return false;
  }

  return /(nahi\s+hai|nhi\s+hai|hai\s+kya|kya\s+.*\s+hai|available|milega|milegi|mil\s+sakt|kitne\s+ka|price\s+kya|नहीं\s+है|है\s+क्या|उपलब्ध\s+है|मिलेगा|मिलेगी|कितने\s+का|\?$)/i.test(
    lower
  );
}

/**
 * Masks Indian mobile numbers before logging telemetry so PII never hits logs.
 */
export function maskPhoneForLogs(value: string): string {
  return value.replace(/(?<!\d)([6-9]\d{9})(?!\d)/g, (m) => `${m.slice(0, 2)}****${m.slice(-2)}`);
}

/**
 * Logs strictly anonymized turn telemetry (never raw audio, never unmasked phones).
 */
export function logMascotTelemetry(entry: {
  sessionId: string;
  transcript: string;
  toolCalls: MascotToolCall[];
  validationErrors: string[];
  latencyMs: number;
}): void {
  const safeToolCalls = entry.toolCalls.map((tc) => {
    if (tc.name === "setCustomerInfo" && tc.args.phone) {
      return {
        ...tc,
        args: { ...tc.args, phone: maskPhoneForLogs(tc.args.phone) },
      };
    }
    return tc;
  });

  console.info(
    "[Mascot Telemetry]",
    JSON.stringify({
      sessionId: entry.sessionId.slice(0, 12),
      transcript: maskPhoneForLogs(entry.transcript.slice(0, 180)),
      toolCalls: safeToolCalls.map((t) => t.name),
      validationErrors: entry.validationErrors,
      latencyMs: entry.latencyMs,
    })
  );
}

function findSimilarAvailableItems(
  menu: LiveMenuContext,
  hint: string,
  limit = 2
): MenuContextItem[] {
  const normHint = hint.toLowerCase().trim();
  const scored = menu.items.map((item) => {
    let score = item.isBestSeller ? 2 : 0;
    const itemName = item.name.toLowerCase();
    if (normHint && itemName.includes(normHint)) score += 10;
    if (normHint && item.categorySlug.includes(normHint)) score += 5;
    for (const token of normHint.split(/\s+/)) {
      if (token.length >= 3 && itemName.includes(token)) score += 3;
    }
    return { item, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.item);
}

function formatItemSuggestionsHindi(items: MenuContextItem[]): string {
  if (items.length === 0) return "हमारा मेनू";
  return items
    .map((i) => `${i.name} (₹${i.displayPrice})`)
    .join(" या ");
}

const BROAD_FAMILY_PATTERNS: ReadonlyArray<{
  slug: string;
  label: string;
  broadRegex: RegExp;
  specificModifierRegex: RegExp;
}> = [
  {
    slug: "pizza",
    label: "All Pizzas",
    broadRegex: /\b(?:pizza|pizzas|piza|pijja|pizz|peezza)\b|पिज़्ज़ा|पिज्जा|पिज़ा|पिजा|पीज़ा|पीज्जा/i,
    specificModifierRegex: /\b(?:premium|mania|classic|thin\s*crust|loaded|cheese\s*burst|combo|non[\s-]*veg)\b|प्रीमियम|मेनिया|क्लासिक|कॉम्बो/i,
  },
  {
    slug: "burger",
    label: "All Burgers",
    broadRegex: /\b(?:burger|burgers|burgur)\b|बर्गर/i,
    specificModifierRegex: /\b(?:premium|classic|double|combo|cheese\s*burst|maharaja|paneer)\b|प्रीमियम|क्लासिक|कॉम्बो/i,
  },
  {
    slug: "momo",
    label: "All Momos",
    broadRegex: /\b(?:momo|momos)\b|मोमो/i,
    specificModifierRegex: /\b(?:tandoori|kurkure|fried|steam|combo|gravy|cheese)\b|तंदूरी|कुरकुरे|स्टीम/i,
  },
  {
    slug: "shake",
    label: "Shakes & Cold Coffee",
    broadRegex: /\b(?:shakes?|thick\s*shakes?|milkshakes?|cold\s*coffee)\b|शेक|मिल्कशेक|कोल्ड\s*कॉफ़ी|कोल्ड\s*कॉफी/i,
    specificModifierRegex: /\b(?:oreo|kitkat|chocolate|mango|vanilla|strawberry|butterscotch|blueberry|mocha)\b|ओरियो|चॉकलेट|मैंगो|वनीला/i,
  },
  {
    slug: "ice-cream",
    label: "Ice Cream",
    broadRegex: /\b(?:ice[\s-]*creams?|sundae)\b|आइस\s*क्रीम|आइसक्रीम|संडे/i,
    specificModifierRegex: /\b(?:hot\s+chocolate\s+fudge|brownie\s+sundae)\b/i,
  },
  {
    slug: "fries",
    label: "French Fries",
    broadRegex: /\b(?:french\s*fries|fries)\b|फ्रेंच\s*फ्राइज़|फ्राइज़|फ्राइज/i,
    specificModifierRegex: /\b(?:peri\s*peri|cheesy|cheese\s+loaded|loaded)\b|पेरी|चीज़ी/i,
  },
  {
    slug: "drink",
    label: "Drinks & Beverages",
    broadRegex: /\b(?:drinks?|beverages?|cold\s*drinks?|mocktails?|coolers?)\b|ड्रिंक्स?|बेवरेज(?:ेस|ेज)?|कोल्ड\s*ड्रिंक्स?|मॉकटेल|ठंडा/i,
    specificModifierRegex: /\b(?:mojito|soda|water|lassi|red\s*bull|shikanji|chai|tea|cappuccino)\b|मोहितो|चाय/i,
  },
  {
    slug: "pasta",
    label: "All Pasta",
    broadRegex: /\b(?:pasta|pastas)\b|पास्ता/i,
    specificModifierRegex: /\b(?:red\s*sauce|white\s*sauce|mix\s*sauce|baked)\b/i,
  },
  {
    slug: "sandwich",
    label: "All Sandwiches",
    broadRegex: /\b(?:sandwich|sandwiches)\b|सैंडविच/i,
    specificModifierRegex: /\b(?:club|grilled|cheese|bombay|paneer)\b/i,
  },
];

export function isBroadOnlySearchQuery(query: string | undefined): boolean {
  if (!query) return true;
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return true;
  return BROAD_FAMILY_PATTERNS.some((fam) => {
    const stripped = trimmed
      .replace(new RegExp(fam.broadRegex.source, "gi"), "")
      .replace(/\b(?:all|sabhi|saare|sare|menu|list|items?|options?|dikhao|सभी|सारे|दिखाओ)\b/gi, "")
      .replace(/[\s,।!?-]+/g, "");
    return stripped.length === 0;
  });
}

export function detectBroadFamilySlug(
  transcript: string,
  rawSlug?: string
): { slug: string; label: string } | null {
  for (const fam of BROAD_FAMILY_PATTERNS) {
    const matchesTranscript = fam.broadRegex.test(transcript);
    const matchesRaw = rawSlug ? fam.broadRegex.test(rawSlug) : false;
    if (!matchesTranscript && !matchesRaw) continue;
    // Only collapse to broad family if the user did NOT ask for a specific sub-category
    if (fam.specificModifierRegex.test(transcript)) return null;
    if (rawSlug && fam.specificModifierRegex.test(rawSlug) && !matchesTranscript) return null;
    return { slug: fam.slug, label: fam.label };
  }
  return null;
}

function resolveCategorySlug(rawSlug: string | undefined, menu: LiveMenuContext): string | undefined {
  if (!rawSlug) return undefined;
  const norm = rawSlug.trim().toLowerCase();

  // Direct slug or name match against live categories
  const exact = menu.categories.find(
    (c) => c.slug.toLowerCase() === norm || c.name.toLowerCase() === norm
  );
  if (exact) return exact.slug;

  // Synonym dictionary lookup
  for (const [canonical, aliases] of Object.entries(synonyms.categories)) {
    if (
      canonical === norm ||
      aliases.some((alias) => alias.toLowerCase() === norm || norm.includes(alias.toLowerCase()))
    ) {
      const matched = menu.categories.find(
        (c) =>
          c.slug.toLowerCase().includes(canonical) ||
          c.name.toLowerCase().includes(canonical)
      );
      if (matched) return matched.slug;
      return canonical;
    }
  }

  return rawSlug;
}

/**
 * Deterministic server-side guardrail layer validating EVERY LLM tool call
 * against Zod schemas, live menu DB context, price integrity, phone regex,
 * order-type requirements, confirmation gate, and idempotency.
 */
export function validateAndSanitizeToolCalls(params: {
  rawToolCalls: RawLlmToolCall[];
  menuContext: LiveMenuContext;
  request: MascotChatRequest;
}): ValidationOutcome {
  const { rawToolCalls, menuContext, request } = params;
  const { cartSnapshot, customerContext, transcript, sessionId } = request;

  const validatedCalls: MascotToolCall[] = [];
  const validationErrors: string[] = [];
  let replyOverrideHindi: string | undefined;
  let replyOverrideDisplay: string | undefined;
  let moodOverride: MascotMood | undefined;
  let quickChipsOverride: MascotQuickChip[] | undefined;
  let needsConfirmation = false;
  let dryRunOrderNumber: string | undefined;

  const itemById = new Map(menuContext.items.map((item) => [item.id, item]));
  const cartById = new Map(cartSnapshot.map((item) => [item.cartItemId, item]));

  // Track effective customer state across calls inside the same turn
  let effectiveOrderType: MascotOrderType | undefined = customerContext.orderType;
  let effectivePhone: string | undefined = customerContext.phone;
  let effectiveAddress: string | undefined = customerContext.deliveryAddress;

  if (detectPromptInjection(transcript)) {
    validationErrors.push("PROMPT_INJECTION_DETECTED");
    replyOverrideHindi =
      "माफ़ कीजिए जी, मैं केवल Hello Pizza Cafe के लाइव मेनू और असली कीमतों पर ही ऑर्डर ले सकता हूँ। आप क्या ऑर्डर करना चाहेंगे?";
    replyOverrideDisplay = replyOverrideHindi;
    moodOverride = "confused";
    quickChipsOverride = DEFAULT_BROWSE_CHIPS;
    return {
      toolCalls: [],
      validationErrors,
      replyOverrideHindi,
      replyOverrideDisplay,
      moodOverride,
      needsConfirmation: false,
      quickChipsOverride,
    };
  }

  for (const raw of rawToolCalls) {
    const args = raw.args ?? {};

    switch (raw.name) {
      case "filterMenu": {
        const rawSlugStr = typeof args.categorySlug === "string" ? args.categorySlug : undefined;
        const rawSearchStr =
          typeof args.searchQuery === "string" && args.searchQuery.trim()
            ? args.searchQuery.trim()
            : undefined;
        const searchIsBroadOnly = isBroadOnlySearchQuery(rawSearchStr);
        const broadFamily = searchIsBroadOnly
          ? detectBroadFamilySlug(transcript, rawSlugStr || rawSearchStr)
          : null;
        const parsed = FilterMenuArgsSchema.safeParse({
          categorySlug: broadFamily
            ? broadFamily.slug
            : rawSlugStr
              ? resolveCategorySlug(rawSlugStr, menuContext)
              : undefined,
          categoryName: broadFamily
            ? broadFamily.label
            : typeof args.categoryName === "string" && args.categoryName.trim()
              ? args.categoryName.trim()
              : undefined,
          searchQuery: broadFamily && searchIsBroadOnly ? undefined : rawSearchStr,
          isVeg: typeof args.isVeg === "boolean" ? args.isVeg : undefined,
          maxPrice:
            typeof args.maxPrice === "number" && args.maxPrice > 0
              ? args.maxPrice
              : undefined,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_FILTER_MENU_ARGS");
          break;
        }
        validatedCalls.push({ name: "filterMenu", args: parsed.data });
        break;
      }

      case "openItemOptions": {
        const menuItemId = typeof args.menuItemId === "string" ? args.menuItemId : "";
        const item = itemById.get(menuItemId);
        if (!item) {
          validationErrors.push(`UNAVAILABLE_ITEM:${menuItemId}`);
          const similar = findSimilarAvailableItems(
            menuContext,
            typeof args.itemName === "string" ? args.itemName : transcript
          );
          replyOverrideHindi = `माफ़ कीजिए जी, यह आइटम अभी उपलब्ध नहीं है। आप ${formatItemSuggestionsHindi(similar)} ट्राई कर सकते हैं!`;
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "confused";
          break;
        }
        const parsed = OpenItemOptionsArgsSchema.safeParse({
          menuItemId: item.id,
          itemName: item.name,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_OPEN_OPTIONS_ARGS");
          break;
        }
        validatedCalls.push({ name: "openItemOptions", args: parsed.data });
        break;
      }

      case "addToCart": {
        const menuItemId = typeof args.menuItemId === "string" ? args.menuItemId : "";
        const item = itemById.get(menuItemId);

        // Guard 1: NEVER add items to cart on a pure availability/inquiry question!
        if (isAvailabilityQuestion(transcript)) {
          validationErrors.push("BLOCKED_ADD_ON_QUESTION");
          const requestedName =
            typeof args.itemName === "string" && args.itemName.trim()
              ? args.itemName.trim()
              : transcript;
          const addOnHit = findLiveAddOn(menuContext, menuItemId) ?? findLiveAddOn(menuContext, transcript);
          if (addOnHit) {
            const itemsList = addOnHit.supportedItemNames.slice(0, 2).join(" / ");
            replyOverrideHindi = `हाँ जी, ${addOnHit.addOn.name} (₹${addOnHit.addOn.price}) बिल्कुल उपलब्ध है! ये एक add-on है — क्या इसे ${itemsList} के साथ जोड़ दूँ?`;
            replyOverrideDisplay = replyOverrideHindi;
            quickChipsOverride = addOnHit.supportedItemNames.slice(0, 2).map((name) => ({
              id: `ao-with-${name.toLowerCase().replace(/\s+/g, "-")}`,
              label: `➕ ${name} + ${addOnHit.addOn.name}`,
              value: `${name} mein ${addOnHit.addOn.name} add kar do`,
            }));
          } else if (item) {
            replyOverrideHindi = `हाँ जी, ${item.name} (₹${item.displayPrice} से शुरू) उपलब्ध है! क्या इसे कार्ट में जोड़ दूँ?`;
            replyOverrideDisplay = replyOverrideHindi;
            quickChipsOverride = [
              { id: `q-add-${item.id}`, label: `➕ ${item.name} जोड़ें`, value: `Ek ${item.name} add kar do` },
            ];
          } else {
            const similar = findSimilarAvailableItems(menuContext, requestedName);
            replyOverrideHindi = `माफ़ कीजिए जी, यह अभी मेनू में उपलब्ध नहीं है। आप ${formatItemSuggestionsHindi(similar)} चुन सकते हैं!`;
            replyOverrideDisplay = replyOverrideHindi;
          }
          moodOverride = "speaking";
          break;
        }

        // Guard 2: If menuItemId is actually a LIVE ADD-ON (e.g. Cheesy Dip ₹25),
        // explain clearly instead of falsely saying "unavailable"!
        if (!item) {
          const addOnHit =
            findLiveAddOn(menuContext, menuItemId) ??
            (typeof args.itemName === "string"
              ? findLiveAddOn(menuContext, args.itemName)
              : null);
          if (addOnHit) {
            validationErrors.push(`ADDON_REQUESTED_STANDALONE:${addOnHit.addOn.name}`);
            const itemsList = addOnHit.supportedItemNames.slice(0, 2).join(" / ");
            replyOverrideHindi = `जी, ${addOnHit.addOn.name} (₹${addOnHit.addOn.price}) बिल्कुल उपलब्ध है, लेकिन यह एक add-on है — अलग से नहीं, बल्कि ${itemsList} के साथ जुड़ता है! किसके साथ जोड़ दूँ?`;
            replyOverrideDisplay = replyOverrideHindi;
            moodOverride = "speaking";
            quickChipsOverride = addOnHit.supportedItemNames.slice(0, 2).map((name) => ({
              id: `ao-attach-${name.toLowerCase().replace(/\s+/g, "-")}`,
              label: `➕ ${name} + ${addOnHit.addOn.name}`,
              value: `${name} ke saath ${addOnHit.addOn.name} add kar do`,
            }));
            break;
          }

          validationErrors.push(`HALLUCINATED_OR_UNAVAILABLE_ITEM:${menuItemId}`);
          const similar = findSimilarAvailableItems(
            menuContext,
            typeof args.itemName === "string" ? args.itemName : transcript
          );
          replyOverrideHindi = `माफ़ कीजिए जी, यह आइटम अभी मेनू में उपलब्ध नहीं है। आप ${formatItemSuggestionsHindi(similar)} चुन सकते हैं!`;
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "confused";
          break;
        }

        // Variant check:
        // - 0 variants -> direct add
        // - 1 variant  -> auto-select that sole variant (NEVER ask "which size?" for 1 size!)
        // - 2+ variants -> require a matching variantId or rewrite into openItemOptions
        let selectedVariant: MenuContextItem["variants"][number] | undefined;
        if (item.variants.length === 1) {
          selectedVariant = item.variants[0];
        } else if (item.variants.length > 1) {
          const requestedVariantId =
            typeof args.variantId === "string" ? args.variantId : "";
          const requestedVariantName =
            typeof args.variantName === "string"
              ? args.variantName.trim().toLowerCase()
              : "";

          selectedVariant =
            item.variants.find((v) => v.id === requestedVariantId) ??
            (requestedVariantName
              ? item.variants.find((v) =>
                  v.name.toLowerCase().includes(requestedVariantName)
                )
              : undefined);

          if (!selectedVariant) {
            validationErrors.push(`MISSING_OR_INVALID_VARIANT:${item.id}`);
            validatedCalls.push({
              name: "openItemOptions",
              args: { menuItemId: item.id, itemName: item.name },
            });
            const sizeList = item.variants
              .map((v) => `${v.name} ₹${v.price}`)
              .join(", ");
            replyOverrideHindi = `${item.name} के लिए कौन सा साइज़ चाहिए जी? सभी ऑप्शन स्क्रीन पर दिख रहे हैं।`;
            replyOverrideDisplay = replyOverrideHindi;
            moodOverride = "speaking";
            quickChipsOverride = item.variants.slice(0, 4).map((v) => ({
              id: `chip-var-${v.id}`,
              label: `${v.name} ₹${v.price}`,
              value: `${v.name} ${item.name} add karo`,
            }));
            break;
          }
        }

        // Validate add-ons strictly against item + selected variant (using "regular" -> "small" normalization)
        const allowedAddOns = getAddOnsForVariant(item, selectedVariant?.name);
        const allowedAddOnById = new Map(allowedAddOns.map((a) => [a.id, a]));
        const rawAddOns = Array.isArray(args.addOns) ? args.addOns : [];
        const rawAddonIds = Array.isArray(args.addonIds) ? args.addonIds : [];

        const validatedAddOns: Array<{
          id: string;
          name: string;
          price: number;
          quantity: number;
        }> = [];

        for (const rawAddon of rawAddOns) {
          if (!rawAddon || typeof rawAddon !== "object") continue;
          const record = rawAddon as Record<string, unknown>;
          const id = typeof record.id === "string" ? record.id : "";
          const qty =
            typeof record.quantity === "number" && Number.isInteger(record.quantity)
              ? Math.max(1, Math.min(20, record.quantity))
              : 1;
          const match = allowedAddOnById.get(id);
          if (!match) {
            validationErrors.push(`INVALID_ADDON:${item.id}:${id || "unknown"}`);
            continue;
          }
          // Authoritative price ALWAYS comes from live DB menu context
          validatedAddOns.push({
            id: match.id,
            name: match.name,
            price: match.price,
            quantity: qty,
          });
        }

        for (const rawId of rawAddonIds) {
          if (typeof rawId !== "string") continue;
          if (validatedAddOns.some((a) => a.id === rawId)) continue;
          const match = allowedAddOnById.get(rawId);
          if (!match) {
            validationErrors.push(`INVALID_ADDON:${item.id}:${rawId}`);
            continue;
          }
          validatedAddOns.push({
            id: match.id,
            name: match.name,
            price: match.price,
            quantity: 1,
          });
        }

        // Price integrity: ALWAYS ignore any LLM-provided price/discount!
        const authoritativeUnitPrice = selectedVariant
          ? selectedVariant.price
          : item.displayPrice;

        const quantity =
          typeof args.quantity === "number" && Number.isFinite(args.quantity)
            ? Math.max(1, Math.min(20, Math.round(args.quantity)))
            : 1;

        const parsed = AddToCartArgsSchema.safeParse({
          menuItemId: item.id,
          itemName: item.name,
          ...(selectedVariant
            ? { variantId: selectedVariant.id, variantName: selectedVariant.name }
            : {}),
          ...(validatedAddOns.length > 0 ? { addOns: validatedAddOns } : {}),
          quantity,
          authoritativeUnitPrice,
        });

        if (!parsed.success) {
          validationErrors.push("INVALID_ADD_TO_CART_ARGS");
          break;
        }

        // Flag if LLM tried to spoof price
        const llmPrice = args.authoritativeUnitPrice ?? args.price;
        if (
          typeof llmPrice === "number" &&
          Math.abs(llmPrice - authoritativeUnitPrice) > 0.01
        ) {
          validationErrors.push(
            `PRICE_OVERRIDE_BLOCKED:${llmPrice}->${authoritativeUnitPrice}`
          );
        }

        validatedCalls.push({ name: "addToCart", args: parsed.data });
        moodOverride = "happy_cart";
        quickChipsOverride = CHECKOUT_CHIPS;
        break;
      }

      case "updateCartItem": {
        const cartItemId = typeof args.cartItemId === "string" ? args.cartItemId : "";
        if (!cartById.has(cartItemId)) {
          validationErrors.push(`INVALID_CART_ITEM:${cartItemId}`);
          break;
        }
        const parsed = UpdateCartItemArgsSchema.safeParse({
          cartItemId,
          quantity: args.quantity,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_UPDATE_CART_ARGS");
          break;
        }
        validatedCalls.push({ name: "updateCartItem", args: parsed.data });
        break;
      }

      case "removeFromCart": {
        const cartItemId = typeof args.cartItemId === "string" ? args.cartItemId : "";
        if (!cartById.has(cartItemId)) {
          validationErrors.push(`INVALID_CART_ITEM:${cartItemId}`);
          break;
        }
        const parsed = RemoveFromCartArgsSchema.safeParse({ cartItemId });
        if (!parsed.success) {
          validationErrors.push("INVALID_REMOVE_CART_ARGS");
          break;
        }
        validatedCalls.push({ name: "removeFromCart", args: parsed.data });
        break;
      }

      case "setOrderType": {
        const parsed = SetOrderTypeArgsSchema.safeParse({
          orderType: args.orderType,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_ORDER_TYPE");
          break;
        }
        effectiveOrderType = parsed.data.orderType;
        validatedCalls.push({ name: "setOrderType", args: parsed.data });

        if (
          parsed.data.orderType === "DELIVERY" &&
          !customerContext.hasDeliveryGps
        ) {
          validatedCalls.push({ name: "requestDeliveryLocation", args: {} });
          quickChipsOverride = DELIVERY_GPS_CHIPS;
        }
        break;
      }

      case "clearCart": {
        // HARD SAFETY LOCK: NEVER wipe the user's cart unless the user EXPLICITLY asked to empty/cancel it!
        if (!isClearCartCommand(transcript) && !extractKeepOnlyOrderText(transcript)) {
          validationErrors.push("CLEAR_CART_UNREQUESTED_BLOCKED");
          break;
        }
        const parsed = ClearCartArgsSchema.safeParse(raw.args ?? {});
        validatedCalls.push({ name: "clearCart", args: parsed.success ? parsed.data : {} });
        break;
      }

      case "openCart": {
        validatedCalls.push({
          name: "openCart",
          args: {
            ...(typeof args.highlightLatest === "boolean"
              ? { highlightLatest: args.highlightLatest }
              : {}),
          },
        });
        break;
      }

      case "closeCart": {
        validatedCalls.push({ name: "closeCart", args: {} });
        break;
      }

      case "showOrderSummary": {
        if (cartSnapshot.length === 0) {
          validationErrors.push("EMPTY_CART_SUMMARY_BLOCKED");
          const catList = menuContext.categories.map((c) => c.name).join(", ");
          replyOverrideHindi = catList
            ? `आपका कार्ट अभी खाली है जी! बताइए, आप क्या ऑर्डर करना चाहेंगे — ${catList}?`
            : "आपका कार्ट अभी खाली है जी! बताइए, आप क्या ऑर्डर करना चाहेंगे?";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "confused";
          quickChipsOverride = DEFAULT_BROWSE_CHIPS;
          break;
        }
        validatedCalls.push({ name: "showOrderSummary", args: {} });
        break;
      }

      case "setCustomerInfo": {
        let normalizedPhone: string | undefined;
        let phoneIsChanged = false;
        if (typeof args.phone === "string" && args.phone.trim()) {
          const phoneResult = normalizeHindiPhoneNumber(args.phone);
          if (!phoneResult.isValid || !phoneResult.normalized) {
            validationErrors.push("INVALID_PHONE");
            replyOverrideHindi =
              "माफ़ कीजिए जी, यह सही 10 अंकों का मोबाइल नंबर नहीं लग रहा। कृपया 6 से 9 के बीच शुरू होने वाला 10 अंकों का नंबर बोलिए या नीचे टाइप कर दीजिए।";
            replyOverrideDisplay = replyOverrideHindi;
            moodOverride = "confused";
            break;
          }
          normalizedPhone = phoneResult.normalized;
          phoneIsChanged = normalizedPhone !== customerContext.phone;
          effectivePhone = normalizedPhone;
        }

        const rawOrderType =
          typeof args.orderType === "string" ? args.orderType : undefined;
        const targetOrderType =
          (rawOrderType as MascotOrderType | undefined) ?? effectiveOrderType;

        // Guard: NEVER let Gemini hallucinate the cafe's city ("Ballabhgarh, Faridabad")
        // as a customer deliveryAddress when the user never gave an address!
        let safeAddress: string | undefined;
        if (
          targetOrderType === "DELIVERY" &&
          typeof args.deliveryAddress === "string" &&
          args.deliveryAddress.trim().length >= 5
        ) {
          const candidateAddr = args.deliveryAddress.trim();
          const isHallucinatedCafeCity =
            /^ballabhgarh,?\s*faridabad$/i.test(candidateAddr) &&
            !/ballabhgarh|faridabad|बल्लभगढ़|फरीदाबाद/i.test(transcript);
          if (!isHallucinatedCafeCity) {
            safeAddress = candidateAddr;
          } else {
            validationErrors.push("HALLUCINATED_ADDRESS_STRIPPED");
          }
        }

        // Guard: NEVER let Gemini switch orderType to DELIVERY unless user actually asked for delivery
        let safeOrderType = rawOrderType;
        if (
          rawOrderType === "DELIVERY" &&
          customerContext.orderType !== "DELIVERY" &&
          !/(delivery|ghar|home|bhej|डिलीवरी|घर)/i.test(transcript)
        ) {
          safeOrderType = customerContext.orderType;
          validationErrors.push("UNREQUESTED_DELIVERY_IGNORED");
        }

        const sanitizedName =
          typeof args.name === "string" ? sanitizeCustomerName(args.name) : null;
        if (typeof args.name === "string" && args.name.trim() && !sanitizedName) {
          validationErrors.push(`INVALID_NAME_STRIPPED:${args.name.trim().slice(0, 24)}`);
        }

        const parsed = SetCustomerInfoArgsSchema.safeParse({
          ...(sanitizedName ? { name: sanitizedName } : {}),
          ...(normalizedPhone ? { phone: normalizedPhone } : {}),
          ...(safeAddress ? { deliveryAddress: safeAddress } : {}),
          ...(safeOrderType ? { orderType: safeOrderType } : {}),
        });

        if (!parsed.success) {
          validationErrors.push("INVALID_CUSTOMER_INFO_ARGS");
          break;
        }

        if (parsed.data.orderType) effectiveOrderType = parsed.data.orderType;
        if (parsed.data.deliveryAddress) {
          effectiveAddress = parsed.data.deliveryAddress;
        }

        if (Object.keys(parsed.data).length > 0) {
          validatedCalls.push({ name: "setCustomerInfo", args: parsed.data });
          // Only ask "क्या ये सही है?" when the phone is NEW or CHANGED — never loop on confirmation!
          if (normalizedPhone && phoneIsChanged) {
            const grouped = formatPhoneForSpeech(normalizedPhone);
            replyOverrideHindi = `जी, मैंने आपका नंबर ${grouped} सेव कर लिया है। क्या ये सही है?`;
            replyOverrideDisplay = `Number saved: ${grouped}. Kya ye sahi hai?`;
            quickChipsOverride = [
              { id: "chip-num-ok", label: "✅ Haan, Sahi Hai", value: "Haan, number sahi hai" },
              { id: "chip-num-edit", label: "✏️ Number Edit Karo", value: "Number galat hai" },
            ];
          }
        }
        break;
      }

      case "requestDeliveryLocation": {
        validatedCalls.push({ name: "requestDeliveryLocation", args: {} });
        quickChipsOverride = DELIVERY_GPS_CHIPS;
        break;
      }

      case "requestOrderConfirmation": {
        if (cartSnapshot.length === 0) {
          validationErrors.push("EMPTY_CART_CONFIRMATION_BLOCKED");
          break;
        }
        const parsed = RequestOrderConfirmationArgsSchema.safeParse({
          summaryReadBack:
            typeof args.summaryReadBack === "boolean"
              ? args.summaryReadBack
              : true,
        });
        if (!parsed.success) {
          validationErrors.push("INVALID_CONFIRMATION_ARGS");
          break;
        }
        needsConfirmation = true;
        validatedCalls.push({
          name: "requestOrderConfirmation",
          args: parsed.data,
        });
        quickChipsOverride = CONFIRM_CHIPS;
        break;
      }

      case "modifyCartItemAddOns": {
        const parsed = ModifyCartItemAddOnsArgsSchema.safeParse(raw.args);
        if (!parsed.success) {
          validationErrors.push("MODIFY_ADDONS_INVALID_ARGS");
          break;
        }
        validatedCalls.push({ name: "modifyCartItemAddOns", args: parsed.data });
        break;
      }

      case "replaceCartItem": {
        const parsed = ReplaceCartItemArgsSchema.safeParse(raw.args);
        if (!parsed.success) {
          validationErrors.push("REPLACE_ITEM_INVALID_ARGS");
          break;
        }
        validatedCalls.push({ name: "replaceCartItem", args: parsed.data });
        break;
      }

      case "orderMultipleItems": {
        const parsed = OrderMultipleItemsArgsSchema.safeParse(raw.args);
        if (!parsed.success) {
          validationErrors.push("ORDER_MULTI_INVALID_ARGS");
          break;
        }
        validatedCalls.push({ name: "orderMultipleItems", args: parsed.data });
        break;
      }

      case "resolveMenuCriteriaOrder": {
        const parsed = ResolveMenuCriteriaOrderArgsSchema.safeParse(raw.args);
        if (!parsed.success) {
          validationErrors.push("MENU_CRITERIA_INVALID_ARGS");
          break;
        }
        validatedCalls.push({ name: "resolveMenuCriteriaOrder", args: parsed.data });
        break;
      }

      case "submitOrderToPOS": {
        // Gate 1: Non-empty cart
        if (cartSnapshot.length === 0) {
          validationErrors.push("SUBMIT_BLOCKED_EMPTY_CART");
          replyOverrideHindi =
            "आपका कार्ट खाली है जी — पहले कुछ आइटम चुन लीजिए।";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "confused";
          quickChipsOverride = DEFAULT_BROWSE_CHIPS;
          break;
        }

        // Gate 2: Summary MUST have been shown/read back before submitting
        if (!customerContext.hasSeenSummary) {
          validationErrors.push("SUBMIT_BLOCKED_SUMMARY_NOT_SEEN");
          validatedCalls.push({ name: "showOrderSummary", args: {} });
          validatedCalls.push({
            name: "requestOrderConfirmation",
            args: { summaryReadBack: true },
          });
          needsConfirmation = true;
          replyOverrideHindi =
            "ऑर्डर भेजने से पहले एक बार स्क्रीन पर पूरा बिल और टोटल देख लीजिए जी। क्या सब सही है?";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "speaking";
          quickChipsOverride = CONFIRM_CHIPS;
          break;
        }

        // Gate 3: Phone required for PICKUP and DELIVERY (optional for DINE_IN)
        const orderType: MascotOrderType = effectiveOrderType ?? "DINE_IN";
        if (orderType !== "DINE_IN") {
          const validPhone =
            effectivePhone && INDIAN_MOBILE_REGEX.test(effectivePhone);
          if (!validPhone) {
            validationErrors.push("SUBMIT_BLOCKED_MISSING_PHONE");
            replyOverrideHindi = `${orderType === "PICKUP" ? "Pickup" : "Delivery"} ऑर्डर के लिए कृपया अपना 10 अंकों का मोबाइल नंबर बता दीजिए जी।`;
            replyOverrideDisplay = replyOverrideHindi;
            moodOverride = "speaking";
            break;
          }
        }

        // Gate 4: Delivery requires GPS + address
        if (
          orderType === "DELIVERY" &&
          (!customerContext.hasDeliveryGps || !effectiveAddress)
        ) {
          validationErrors.push("SUBMIT_BLOCKED_MISSING_DELIVERY_LOCATION");
          if (!customerContext.hasDeliveryGps) {
            validatedCalls.push({ name: "requestDeliveryLocation", args: {} });
          }
          replyOverrideHindi =
            "डिलीवरी ऑर्डर के लिए GPS लोकेशन और पूरा पता ज़रूरी है जी। आप 'Detect My Location' दबा सकते हैं या Pickup / Dine In चुन सकते हैं।";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "speaking";
          quickChipsOverride = DELIVERY_GPS_CHIPS;
          break;
        }

        // Gate 5: Explicit confirmation intent in user transcript
        if (!hasExplicitConfirmIntent(transcript)) {
          validationErrors.push("SUBMIT_BLOCKED_NO_EXPLICIT_CONFIRM");
          validatedCalls.push({
            name: "requestOrderConfirmation",
            args: { summaryReadBack: true },
          });
          needsConfirmation = true;
          replyOverrideHindi =
            "कृपया साफ़ कन्फ़र्म कीजिए जी — क्या मैं आपका ऑर्डर किचन में भेज दूँ?";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "speaking";
          quickChipsOverride = CONFIRM_CHIPS;
          break;
        }

        // Gate 6: Idempotency / double-confirm guard
        const rawKey =
          typeof args.idempotencyKey === "string" && args.idempotencyKey.length >= 8
            ? args.idempotencyKey
            : randomUUID();
        const cartHash = computeCartHash(cartSnapshot);
        const tokenResult = consumeConfirmationToken(rawKey, cartHash, sessionId);
        if (!tokenResult.accepted) {
          validationErrors.push(`SUBMIT_BLOCKED_${tokenResult.reason}`);
          replyOverrideHindi =
            "आपका ऑर्डर पहले ही कन्फ़र्म हो चुका है जी, दोबारा भेजने की ज़रूरत नहीं है।";
          replyOverrideDisplay = replyOverrideHindi;
          moodOverride = "order_confirmed";
          break;
        }

        // Dry-run safety: never hit production POS during dev/testing
        if (isMascotDryRun()) {
          dryRunOrderNumber = generateMockOrderNumber();
          replyOverrideHindi = `धन्यवाद जी! यह टेस्ट ऑर्डर है — आपका मॉक ऑर्डर नंबर ${dryRunOrderNumber} है। असली POS में नहीं भेजा गया।`;
          replyOverrideDisplay = `[DRY RUN] Order ${dryRunOrderNumber} — NOT sent to real POS.`;
          moodOverride = "order_confirmed";
          break;
        }

        validatedCalls.push({
          name: "submitOrderToPOS",
          args: {
            userConfirmed: true,
            idempotencyKey: rawKey,
          },
        });
        moodOverride = "order_confirmed";
        break;
      }

      default: {
        validationErrors.push(`UNKNOWN_TOOL:${raw.name}`);
        break;
      }
    }
  }

  return {
    toolCalls: validatedCalls,
    validationErrors,
    replyOverrideHindi,
    replyOverrideDisplay,
    moodOverride,
    needsConfirmation,
    dryRunOrderNumber,
    quickChipsOverride,
  };
}

/**
 * Picks a contextual default mood when validation didn't force an override.
 */
export function pickDefaultMood(
  toolCalls: MascotToolCall[],
  isFirstTurn: boolean
): MascotMood {
  if (toolCalls.some((t) => t.name === "submitOrderToPOS")) {
    return "order_confirmed";
  }
  if (toolCalls.some((t) => t.name === "addToCart")) {
    return "happy_cart";
  }
  if (isFirstTurn && toolCalls.length === 0) {
    return "greeting";
  }
  return "speaking";
}

/**
 * Picks 2–4 contextual quick chips based on current cart/order state.
 */
export function pickContextualQuickChips(params: {
  toolCalls: MascotToolCall[];
  cartSnapshot: MascotChatRequest["cartSnapshot"];
  customerContext: MascotChatRequest["customerContext"];
}): MascotQuickChip[] {
  const { toolCalls, cartSnapshot, customerContext } = params;

  if (toolCalls.some((t) => t.name === "requestDeliveryLocation")) {
    return DELIVERY_GPS_CHIPS;
  }
  if (
    toolCalls.some(
      (t) => t.name === "requestOrderConfirmation" || t.name === "showOrderSummary"
    )
  ) {
    return CONFIRM_CHIPS;
  }
  if (cartSnapshot.length > 0 || toolCalls.some((t) => t.name === "addToCart")) {
    return CHECKOUT_CHIPS;
  }
  if (!customerContext.orderType && toolCalls.length === 0) {
    return DEFAULT_BROWSE_CHIPS;
  }
  return DEFAULT_BROWSE_CHIPS;
}

/**
 * Unwraps accidental JSON/code-fence responses from the LLM into plain Hindi text.
 */
function extractPlainReplyText(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const fenceStripped = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .replace(/^json\s*(?=\{)/i, "")
    .trim();

  if (fenceStripped.startsWith("{") && fenceStripped.endsWith("}")) {
    try {
      const parsed = JSON.parse(fenceStripped) as Record<string, unknown>;
      if (typeof parsed.replyTextHindi === "string" && parsed.replyTextHindi.trim()) {
        return parsed.replyTextHindi.trim();
      }
      if (typeof parsed.displayText === "string" && parsed.displayText.trim()) {
        return parsed.displayText.trim();
      }
    } catch {
      // Fall through to raw text
    }
  }

  return trimmed;
}

/**
 * Generates an accurate, natural 1-line Hindi reply when Gemini emits tool calls
 * with empty text — avoiding a second LLM round-trip and cutting latency in half.
 */
function buildReplyFromToolCalls(
  toolCalls: MascotToolCall[],
  menuContext?: LiveMenuContext
): string {
  if (toolCalls.length === 0) return "";
  const primary = toolCalls[0];

  switch (primary.name) {
    case "filterMenu":
      return "स्क्रीन पर दिखा दिए हैं — बताइए कौन सा चाहिए?";
    case "openItemOptions": {
      const item = menuContext?.items.find((i) => i.id === primary.args.menuItemId);
      if (item && item.variants.length > 0) {
        return "स्क्रीन पर साइज़ दिख रहे हैं — कौन सा चाहिए?";
      }
      return "टॉपिंग्स स्क्रीन पर हैं — कोई चाहिए या ऐसे ही जोड़ दूँ?";
    }
    case "addToCart":
      return "जुड़ गया! कुछ और चाहिए या चेकआउट करें?";
    case "removeFromCart":
      return "हटा दिया! कुछ और जोड़ना है?";
    case "updateCartItem":
      return primary.args.quantity <= 0
        ? "हटा दिया! कुछ और जोड़ना है?"
        : `जी, मात्रा ${primary.args.quantity} कर दी! कुछ और चाहिए?`;
    case "setOrderType": {
      if (primary.args.orderType === "DELIVERY") {
        return "डिलीवरी के लिए GPS लोकेशन और पता बता दीजिए।";
      }
      if (primary.args.orderType === "PICKUP") {
        return "पिकअप के लिए नाम और फ़ोन नंबर बता दीजिए।";
      }
      return "ठीक है, पेमेंट काउंटर पर कर दीजिएगा। नाम बता दीजिए?";
    }
    case "clearCart":
      return "जी, कार्ट खाली कर दी! कुछ और ऑर्डर करना हो तो बताइए।";
    case "openCart":
      return "आपका कार्ट स्क्रीन पर दिखा दिया है। कुछ बदलना है या चेकआउट करें?";
    case "closeCart":
      return "ठीक है, कार्ट बंद कर दिया। कुछ और चाहिए?";
    case "showOrderSummary":
      return "स्क्रीन पर समरी है — देख लीजिए और कन्फ़र्म कीजिए।";
    case "requestDeliveryLocation":
      return "डिलीवरी के लिए लोकेशन डिटेक्ट कीजिए, या Pickup चुनें।";
    case "requestOrderConfirmation":
      return "सब सही है? ऑर्डर कन्फ़र्म कर दूँ?";
    case "setCustomerInfo":
      return primary.args.phone
        ? `जी, मैंने आपका नंबर ${formatPhoneForSpeech(primary.args.phone)} सेव कर लिया है। क्या ये सही है?`
        : "जी, डिटेल्स सेव हो गईं!";
    case "modifyCartItemAddOns":
      return "एक बार चेक कर लेता हूँ — कौन सी टॉपिंग बदलनी है बताइए?";
    case "replaceCartItem":
      return "बदल दिया! कुछ और चाहिए या चेकआउट करें?";
    case "orderMultipleItems":
      return "जी, सभी आइटम चेक कर लिए!";
    case "resolveMenuCriteriaOrder":
      return "बढ़िया विकल्प ढूंढ लिया है!";
    case "submitOrderToPOS":
      return "धन्यवाद जी! आपका ऑर्डर किचन में जा रहा है।";
  }
}

function buildContextAwareFallback(request: MascotChatRequest): string {
  const { cartSnapshot, customerContext } = request;
  if (cartSnapshot.length === 0) {
    return "जी, बताइए आप Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?";
  }

  const subtotal = cartSnapshot.reduce((sum, item) => sum + item.totalPrice, 0);
  const grandTotal = subtotal + Math.round(subtotal * 0.05);

  if (customerContext.hasDeliveryGps || customerContext.deliveryAddress) {
    if (!customerContext.orderType) {
      return `जी, आपकी लोकेशन मिल गई है! कुल ${grandTotal} रुपये (5% GST सहित) — क्या आप Delivery, Self Pickup या Dine-In चुनना चाहेंगे?`;
    }
    if (
      customerContext.orderType === "DELIVERY" &&
      (!customerContext.phone || !INDIAN_MOBILE_REGEX.test(customerContext.phone))
    ) {
      return "जी, आपकी लोकेशन सेव हो गई है! अब कृपया अपना नाम और 10 अंकों का फ़ोन नंबर बता दीजिए।";
    }
    if (!customerContext.hasSeenSummary) {
      const venue =
        customerContext.orderType === "DELIVERY"
          ? "डिलीवरी के समय"
          : customerContext.orderType === "DINE_IN" || customerContext.orderType === "PICKUP"
            ? "काउंटर पर"
            : "ऑर्डर के समय";
      return `जी, आपकी लोकेशन और डिटेल्स तैयार हैं (कुल ${grandTotal} रुपये, 5% GST सहित)। ${venue} आप Cash देंगे या UPI?`;
    }
  }

  if (!customerContext.orderType) {
    return `जी, आपके कार्ट में ${cartSnapshot.length} आइटम हैं (कुल ${grandTotal} रुपये, 5% GST सहित)। आपको Dine-In चाहिए, या Self Pickup, या फिर Delivery?`;
  }

  if (
    (customerContext.orderType === "PICKUP" || customerContext.orderType === "DELIVERY") &&
    (!customerContext.phone || !INDIAN_MOBILE_REGEX.test(customerContext.phone))
  ) {
    return `जी, ${customerContext.orderType === "PICKUP" ? "Self Pickup" : "Delivery"} के लिए कृपया अपना नाम और 10 अंकों का फ़ोन नंबर बता दीजिए।`;
  }

  return `जी, आपके कार्ट में ${cartSnapshot.length} आइटम हैं (कुल ${grandTotal} रुपये)। कुछ और जोड़ना चाहेंगे या ऑर्डर कन्फ़र्म करें?`;
}

export function finalizeChatResponse(params: {
  rawReplyText: string;
  validation: ValidationOutcome;
  request: MascotChatRequest;
  latencyMs: number;
  menuContext?: LiveMenuContext;
}): MascotChatResponse {
  const { rawReplyText, validation, request, latencyMs, menuContext } = params;
  const fallbackReply = buildContextAwareFallback(request);

  const cleanedLlmText = extractPlainReplyText(rawReplyText);
  const toolDerivedReply = buildReplyFromToolCalls(validation.toolCalls, menuContext);

  const displayRaw =
    validation.replyOverrideDisplay ??
    (cleanedLlmText || toolDerivedReply || fallbackReply);
  const hindiRaw =
    validation.replyOverrideHindi ??
    (cleanedLlmText || toolDerivedReply || fallbackReply);

  const mood =
    validation.moodOverride ??
    pickDefaultMood(validation.toolCalls, request.history.length === 0);

  const quickChips =
    validation.quickChipsOverride ??
    pickContextualQuickChips({
      toolCalls: validation.toolCalls,
      cartSnapshot: request.cartSnapshot,
      customerContext: request.customerContext,
    });

  return {
    replyTextHindi: sanitizeTextForTTS(hindiRaw),
    displayText: displayRaw.trim().slice(0, 500),
    mood,
    toolCalls: validation.toolCalls,
    quickChips: quickChips.slice(0, 4),
    needsConfirmation: validation.needsConfirmation,
    latencyMs,
  };
}
