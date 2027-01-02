import { randomUUID } from "node:crypto";
import type { LiveMenuContext, MenuContextItem } from "./menuContext";
import {
  calculateAuthoritativeLinePrice,
  getPricedCompatibleAddOns,
  isAdditionalUpsellAddOn,
  normalizeVariantKey,
  resolveVariantAddOnPrice,
} from "./pricing";
import type { MascotToolCall } from "@/types/mascot";

export interface QueuedAddOnSelection {
  addOnId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface CustomizationQueueItem {
  queueItemId: string;
  menuItemId: string;
  itemName: string;
  itemQuantity: number;
  selectedVariantId: string | null;
  selectedVariantName: string | null;
  availableVariants: Array<{ id: string; name: string; fullPrice: number }>;
  selectedAddOns: QueuedAddOnSelection[];
  availableAddOnsForCurrentVariant: Array<{
    addOnId: string;
    name: string;
    addonGroup?: string | null;
    unitPrice: number;
  }>;
  needsVariant: boolean;
  needsAddOnCheck: boolean;
  authoritativeUnitPrice: number;
  authoritativeLineTotal: number;
  status: "pending" | "active" | "completed";
}

function hydrateQueueItem(
  menuItem: MenuContextItem,
  params: {
    queueItemId?: string;
    itemQuantity?: number;
    selectedVariantId?: string | null;
    selectedAddOns?: Array<{ addOnId: string; quantity: number }>;
    explicitNoAddOns?: boolean;
    status?: CustomizationQueueItem["status"];
  }
): CustomizationQueueItem {
  const queueItemId = params.queueItemId ?? `q-${randomUUID().slice(0, 8)}`;
  const itemQuantity = Math.max(1, Math.min(20, Math.round(params.itemQuantity ?? 1)));

  let selectedVariant = params.selectedVariantId
    ? menuItem.variants.find((v) => v.id === params.selectedVariantId) ?? null
    : menuItem.variants.length === 1
      ? menuItem.variants[0] ?? null
      : null;

  const availableVariants = menuItem.variants.map((v) => ({
    id: v.id,
    name: v.name,
    fullPrice: v.price,
  }));

  // Cross-sell items (Ice Cream, Oreo, Kit Kat, Brownie, Cold Coffee, Add Small Fries + Masala Coke)
  // are NOT burger/pizza customizations — keep them strictly out of customization cards & prompts!
  const availableAddOnsForCurrentVariant = getPricedCompatibleAddOns(
    menuItem,
    selectedVariant?.name ?? null
  ).filter((a) => !isAdditionalUpsellAddOn(a));

  const pricing = calculateAuthoritativeLinePrice({
    menuItem,
    variantId: selectedVariant?.id ?? null,
    selectedAddOns: params.selectedAddOns ?? [],
    itemQuantity,
  });

  const needsVariant = menuItem.variants.length > 1 && !selectedVariant;
  // Cross-sell items (Ice Cream, Oreo, Kit Kat, Brownie, Fries + Coke) are ADDITIONAL,
  // NOT mandatory customizations — only prompt when REAL in-item customizations exist!
  const hasRealCustomizationAddOns = selectedVariant
    ? availableAddOnsForCurrentVariant.some((a) => !isAdditionalUpsellAddOn(a))
    : menuItem.addOns.some((a) => !isAdditionalUpsellAddOn(a));
  const alreadyConfirmedAddOns =
    Boolean(params.explicitNoAddOns) || (params.selectedAddOns?.length ?? 0) > 0;
  const needsAddOnCheck = hasRealCustomizationAddOns && !alreadyConfirmedAddOns;

  let status: CustomizationQueueItem["status"] = params.status ?? "pending";
  if (!needsVariant && !needsAddOnCheck && params.explicitNoAddOns) {
    status = "completed";
  }

  return {
    queueItemId,
    menuItemId: menuItem.id,
    itemName: menuItem.name,
    itemQuantity,
    selectedVariantId: selectedVariant?.id ?? null,
    selectedVariantName: selectedVariant?.name ?? null,
    availableVariants,
    selectedAddOns: pricing.addOns.map((a) => ({
      addOnId: a.addOnId,
      name: a.name,
      quantity: a.quantity,
      unitPrice: a.unitPrice,
      lineTotal: a.lineTotal,
    })),
    availableAddOnsForCurrentVariant,
    needsVariant,
    needsAddOnCheck,
    authoritativeUnitPrice: pricing.unitPrice,
    authoritativeLineTotal: pricing.lineTotal,
    status,
  };
}

/**
 * Ensures at most one incomplete card has status === "active" (starting from first incomplete).
 */
export function normalizeQueueActivePointer(
  queue: CustomizationQueueItem[]
): { queue: CustomizationQueueItem[]; activeItem: CustomizationQueueItem | null } {
  let activeAssigned = false;
  let activeItem: CustomizationQueueItem | null = null;
  const updated = queue.map((item) => {
    if (item.status === "completed") return item;
    if (!activeAssigned) {
      activeAssigned = true;
      activeItem = { ...item, status: "active" };
      return activeItem;
    }
    return { ...item, status: "pending" as const };
  });
  return { queue: updated, activeItem };
}

/**
 * Builds a fresh queue item from a live MenuContextItem, smartly pre-filling variant & add-ons.
 */
export function createCustomizationQueueItem(
  menuItem: MenuContextItem,
  opts?: {
    itemQuantity?: number;
    variantId?: string | null;
    variantName?: string | null;
    selectedAddOns?: Array<{ addOnId: string; quantity: number }>;
    explicitNoAddOns?: boolean;
  }
): CustomizationQueueItem {
  let variantId = opts?.variantId ?? null;
  if (!variantId && opts?.variantName) {
    const key = normalizeVariantKey(opts.variantName);
    const matched = menuItem.variants.find(
      (v) =>
        normalizeVariantKey(v.name) === key ||
        v.name.toLowerCase().includes(opts.variantName!.toLowerCase())
    );
    if (matched) variantId = matched.id;
  }
  return hydrateQueueItem(menuItem, {
    itemQuantity: opts?.itemQuantity,
    selectedVariantId: variantId,
    selectedAddOns: opts?.selectedAddOns,
    explicitNoAddOns: opts?.explicitNoAddOns,
  });
}

/**
 * Converts a completed CustomizationQueueItem into a validated addToCart tool call.
 * Note: authoritativeUnitPrice on addToCart is the BASE variant price (cart adds addOns total separately).
 */
export function queueItemToAddToCartCall(
  item: CustomizationQueueItem,
  menuContext: LiveMenuContext
): Extract<MascotToolCall, { name: "addToCart" }> | null {
  const dbItem = menuContext.items.find((i) => i.id === item.menuItemId);
  if (!dbItem) return null;
  const calc = calculateAuthoritativeLinePrice({
    menuItem: dbItem,
    variantId: item.selectedVariantId,
    selectedAddOns: item.selectedAddOns.map((a) => ({
      addOnId: a.addOnId,
      quantity: a.quantity,
    })),
    itemQuantity: item.itemQuantity,
  });

  return {
    name: "addToCart",
    args: {
      menuItemId: dbItem.id,
      itemName: dbItem.name,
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

const GLOBAL_NO_ADDONS_REGEX =
  /(?:koi\s+(?:bhi\s+)?(?:add[\s-]*ons?|toppings?|extras?)?\s*nahi|bina\s+(?:kisi\s+)?(?:add[\s-]*ons?|toppings?|ऐड[\s-]*ऑन|टॉपिंग)|no\s+(?:add[\s-]*ons?|toppings?|extras?)|without\s+(?:any\s+)?(?:add[\s-]*ons?|toppings?)|plain|skip|कोई\s*(?:भी\s*)?(?:ऐड[\s-]*ऑन|टॉपिंग)\s*नहीं|बिना\s*(?:किसी\s*)?(?:ऐड[\s-]*ऑन|add[\s-]*on|topping|टॉपिंग))/i;

const GENERIC_MATCH_STOPWORDS = new Set([
  "with",
  "coke",
  "pizza",
  "pizzas",
  "burger",
  "burgers",
  "extra",
  "cheese",
  "crust",
  "veg",
  "veggie",
  "paneer",
  "spicy",
  "loaded",
  "supreme",
  "special",
  "and",
  "the",
  "for",
  "in",
  "of",
]);

function detectVariantInClause(
  clause: string,
  variants: Array<{ id: string; name: string }>
): { id: string; name: string } | null {
  const lower = clause.toLowerCase();
  if (/(?:\blarge\b|लार्ज|\bbada\b|बड़ा)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "large") ?? null;
  }
  if (/(?:\bmedium\b|मीडियम)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "medium") ?? null;
  }
  if (/(?:\bsmall\b|\bregular\b|स्मॉल|\bchhota\b|छोटा)/i.test(lower)) {
    return variants.find((v) => normalizeVariantKey(v.name) === "small") ?? null;
  }
  return null;
}

const DEVANAGARI_ITEM_ALIASES: ReadonlyArray<[RegExp, string]> = [
  [/महाराजा/g, "maharaja"],
  [/इटैलियन|इटालियन/g, "italian"],
  [/थिन\s*क्रस्ट/g, "thin crust"],
  [/फोर\s*चीज़|4\s*चीज़|चार\s*चीज़/g, "4 cheese"],
  [/मार्गरीटा|मार्गरिटा/g, "margherita"],
  [/फार्महाउस|फार्म\s*हाउस/g, "farmhouse"],
  [/पनीर\s*टिक्का/g, "paneer tikka"],
  [/पंजाबी\s*पनीर/g, "punjabi paneer"],
  [/स्वीट\s*कॉर्न/g, "sweet corn"],
  [/कोल्ड\s*कॉफी|कोल्ड\s*कॉफ़ी/g, "cold coffee"],
];

function normalizeForAnchorSearch(text: string): string {
  let out = text.toLowerCase();
  for (const [re, repl] of DEVANAGARI_ITEM_ALIASES) {
    out = out.replace(re, repl);
  }
  return out;
}

function findItemAnchorIndex(lowerTranscript: string, itemName: string): number {
  const normalized = normalizeForAnchorSearch(lowerTranscript);
  const nameLower = itemName.toLowerCase().trim();
  const exactIdx = normalized.indexOf(nameLower);
  if (exactIdx >= 0) return exactIdx;

  // Check distinctive leading numeric+noun pairs like "4 cheese" / "four cheese"
  const numCheese = nameLower.match(/^(\d+)\s+(cheese|paneer)/);
  if (numCheese) {
    const numHit = normalized.indexOf(`${numCheese[1]} ${numCheese[2]}`);
    if (numHit >= 0) return numHit;
  }

  // Check distinctive non-generic tokens (>= 4 chars)
  const tokens = nameLower
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 4 && !GENERIC_MATCH_STOPWORDS.has(t));
  let bestIdx = -1;
  for (const tok of tokens) {
    const idx = normalized.indexOf(tok);
    if (idx >= 0 && (bestIdx < 0 || idx < bestIdx)) {
      bestIdx = idx;
    }
  }
  if (bestIdx >= 0) return bestIdx;

  // Check distinctive 2-word phrases like "thin crust", "cheese crust"
  const words = nameLower.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length - 1; i++) {
    const phrase = `${words[i]} ${words[i + 1]}`;
    if (phrase.length >= 8) {
      const idx = normalized.indexOf(phrase);
      if (idx >= 0) return idx;
    }
  }
  return -1;
}

/**
 * Multi-card per-item assignment parser for single-turn sentences naming 2+ queued cards:
 * e.g. "Maharaja cheese crust with coke का size है large और Italian thin crust का medium
 *       और 4 cheese extra vegetables का medium इन सबको बिना किसी topping के कर दो।"
 * Assigns each card its OWN local clause size (never cross-contaminating Medium onto Maharaja!)
 * and respects global "बिना किसी topping के" without letting "4 cheese" trigger Extra Cheese.
 */
export function applyMultiCardAssignmentsFromTranscript(
  queue: CustomizationQueueItem[],
  transcript: string,
  menuContext: LiveMenuContext
): {
  applied: boolean;
  queue: CustomizationQueueItem[];
  committedToolCalls: Extract<MascotToolCall, { name: "addToCart" }>[];
  summaryHindi?: string;
} {
  const incomplete = queue.filter((q) => q.status !== "completed");
  if (incomplete.length < 2) {
    return { applied: false, queue, committedToolCalls: [] };
  }

  const lower = normalizeForAnchorSearch(transcript);
  const anchors = incomplete
    .map((qItem) => ({
      qItem,
      idx: findItemAnchorIndex(lower, qItem.itemName),
    }))
    .filter((a) => a.idx >= 0)
    .sort((a, b) => a.idx - b.idx);

  // Require at least 2 distinct cards explicitly mentioned in the same utterance
  if (anchors.length < 2) {
    return { applied: false, queue, committedToolCalls: [] };
  }

  const globalNoAddOns = GLOBAL_NO_ADDONS_REGEX.test(transcript);
  const perCardPatch = new Map<
    string,
    { variantId?: string | null; noAddOns: boolean }
  >();

  for (let i = 0; i < anchors.length; i++) {
    const cur = anchors[i]!;
    const end = i + 1 < anchors.length ? anchors[i + 1]!.idx : lower.length;
    const clause = lower.slice(cur.idx, end);
    const dbItem = menuContext.items.find((it) => it.id === cur.qItem.menuItemId);
    if (!dbItem) continue;
    const pickedVar = detectVariantInClause(clause, dbItem.variants);
    const localNoAddOns = globalNoAddOns || GLOBAL_NO_ADDONS_REGEX.test(clause);
    if (pickedVar || localNoAddOns) {
      perCardPatch.set(cur.qItem.queueItemId, {
        ...(pickedVar ? { variantId: pickedVar.id } : {}),
        noAddOns: localNoAddOns,
      });
    }
  }

  if (perCardPatch.size === 0) {
    return { applied: false, queue, committedToolCalls: [] };
  }

  const committedToolCalls: Extract<MascotToolCall, { name: "addToCart" }>[] = [];
  const nextQueue = queue.map((qItem) => {
    const patch = perCardPatch.get(qItem.queueItemId);
    if (!patch || qItem.status === "completed") return qItem;
    const dbItem = menuContext.items.find((it) => it.id === qItem.menuItemId);
    if (!dbItem) return qItem;

    const nextVarId =
      patch.variantId !== undefined ? patch.variantId : qItem.selectedVariantId;
    const hasValidVar = dbItem.variants.length <= 1 || Boolean(nextVarId);
    const shouldComplete = hasValidVar && patch.noAddOns;

    const updated = hydrateQueueItem(dbItem, {
      queueItemId: qItem.queueItemId,
      itemQuantity: qItem.itemQuantity,
      selectedVariantId: nextVarId,
      selectedAddOns: patch.noAddOns
        ? []
        : qItem.selectedAddOns.map((a) => ({ addOnId: a.addOnId, quantity: a.quantity })),
      explicitNoAddOns: patch.noAddOns,
      status: shouldComplete ? "completed" : qItem.status,
    });

    if (updated.status === "completed") {
      const call = queueItemToAddToCartCall(updated, menuContext);
      if (call) committedToolCalls.push(call);
    }
    return updated;
  });

  const { queue: normalized, activeItem } = normalizeQueueActivePointer(nextQueue);
  const totalDone = normalized.filter((q) => q.status === "completed").length;
  const summaryHindi = activeItem
    ? `डन! ${committedToolCalls.length} जुड़ गए — अब अगले का ${activeItem.needsVariant ? "साइज़" : "टॉपिंग्स"} बताइए।`
    : globalNoAddOns
      ? `एकदम परफेक्ट! सभी ${totalDone} आइटम बिना टॉपिंग के जुड़ गए — कुछ और या चेकआउट करें?`
      : `एकदम परफेक्ट! सभी ${totalDone} आइटम जुड़ गए — कुछ और या चेकआउट करें?`;

  return {
    applied: true,
    queue: normalized,
    committedToolCalls,
    summaryHindi,
  };
}

/**
 * Applies bulk voice shortcuts ("sab mein extra cheese", "sab large kar do", "baaki sab mein koi add-on nahi")
 * across all remaining incomplete queue items.
 */
export function applyBulkQueueShortcut(
  queue: CustomizationQueueItem[],
  transcript: string,
  menuContext: LiveMenuContext
): {
  applied: boolean;
  queue: CustomizationQueueItem[];
  committedToolCalls: Extract<MascotToolCall, { name: "addToCart" }>[];
  summaryHindi?: string;
} {
  const lower = transcript.toLowerCase();
  const isBulk =
    /(?:sab\s+mein|sabhi\s+mein|baaki\s+sab|in\s+sabko|sabko|all\s+of\s+them|for\s+all|everyone|dono\s+ko|teeno\s+ko|सब\s*में|बाकी\s*सब|सभी\s*में|इन\s*सबको|सबको|सभी\s*को|दोनों\s*को|तीनों\s*को)/i.test(
      lower
    );
  if (!isBulk) {
    return { applied: false, queue, committedToolCalls: [] };
  }

  const noAddOns = GLOBAL_NO_ADDONS_REGEX.test(lower);
  const sizePref = /(large|लार्ज|bada)/i.test(lower)
    ? "large"
    : /(medium|मीडियम)/i.test(lower)
      ? "medium"
      : /(small|regular|स्मॉल|छोटा)/i.test(lower)
        ? "small"
        : null;
  const isDouble = /(double|2x|do\s+baar|डबल)/i.test(lower);
  const isTriple = /(triple|3x|ट्रिपल)/i.test(lower);
  const aoQty = isTriple ? 3 : isDouble ? 2 : 1;

  const committedToolCalls: Extract<MascotToolCall, { name: "addToCart" }>[] = [];
  let appliedAny = false;

  const nextQueue = queue.map((qItem) => {
    if (qItem.status === "completed") return qItem;
    const dbItem = menuContext.items.find((i) => i.id === qItem.menuItemId);
    if (!dbItem) return qItem;

    let variantId = qItem.selectedVariantId;
    if (sizePref) {
      const v = dbItem.variants.find((x) => normalizeVariantKey(x.name) === sizePref);
      if (v) {
        variantId = v.id;
        appliedAny = true;
      }
    }

    const chosenAddOns = qItem.selectedAddOns.map((a) => ({
      addOnId: a.addOnId,
      quantity: a.quantity,
    }));

    if (!noAddOns) {
      const selectedVarName = variantId
        ? dbItem.variants.find((v) => v.id === variantId)?.name ?? null
        : null;
      for (const ao of getPricedCompatibleAddOns(dbItem, selectedVarName)) {
        if (lower.includes(ao.name.toLowerCase())) {
          const hit = chosenAddOns.find((c) => c.addOnId === ao.addOnId);
          if (hit) hit.quantity = Math.min(5, aoQty);
          else chosenAddOns.push({ addOnId: ao.addOnId, quantity: aoQty });
          appliedAny = true;
        }
      }
    }

    const shouldComplete = noAddOns || (!sizePref && chosenAddOns.length > qItem.selectedAddOns.length);
    if (noAddOns) appliedAny = true;

    const updated = hydrateQueueItem(dbItem, {
      queueItemId: qItem.queueItemId,
      itemQuantity: qItem.itemQuantity,
      selectedVariantId: variantId,
      selectedAddOns: chosenAddOns,
      explicitNoAddOns: noAddOns || shouldComplete,
      status: shouldComplete && !(dbItem.variants.length > 1 && !variantId) ? "completed" : qItem.status,
    });

    if (updated.status === "completed") {
      const call = queueItemToAddToCartCall(updated, menuContext);
      if (call) committedToolCalls.push(call);
    }
    return updated;
  });

  if (!appliedAny) {
    return { applied: false, queue, committedToolCalls: [] };
  }

  const { queue: normalized, activeItem } = normalizeQueueActivePointer(nextQueue);
  const summaryHindi = activeItem
    ? `लागू हो गया! अब ${activeItem.needsVariant ? "अगले का साइज़" : "टॉपिंग्स"} बताइए।`
    : `जी, सभी आइटम कार्ट में जुड़ गए! कुछ और चाहिए या चेकआउट करें?`;

  return {
    applied: true,
    queue: normalized,
    committedToolCalls,
    summaryHindi,
  };
}

const ADDON_SYNONYM_MAP: ReadonlyArray<{ pattern: RegExp; tokens: string[] }> = [
  { pattern: /(?:पनीर|\bpaneer\b|\bpanner\b)/i, tokens: ["paneer"] },
  { pattern: /(?:पाइनएप्पल|अनानास|\bpineapple\b)/i, tokens: ["pineapple"] },
  { pattern: /(?:मशरूम|\bmushroom\b)/i, tokens: ["mushroom"] },
  { pattern: /(?:जलापिनो|जलापेनो|हैलापिनो|\bjalap[ei]no\b)/i, tokens: ["jalap", "jalep"] },
  { pattern: /(?:प्याज़|प्याज|\bextra\s+onion\b|\bonion\b)/i, tokens: ["onion"] },
  { pattern: /(?:टमाटर|\bextra\s+tomato\b|\btomato\b)/i, tokens: ["tomato"] },
  { pattern: /(?:शिमला\s*मिर्च|शिमला|\bextra\s+capsicum\b|\bcapsicum\b)/i, tokens: ["capsicum", "bell pepper"] },
  { pattern: /(?:रेड\s*पैप्रिका|पैप्रिका|\bred\s*paprika\b|\bpaprika\b)/i, tokens: ["paprika", "pepra", "peprika"] },
  { pattern: /(?:ऑलिव|\bblack\s+olives?\b|\bolives?\b)/i, tokens: ["olive"] },
  { pattern: /(?:स्वीट\s*कॉर्न|कॉर्न|\bsweet\s*corn\b|\bcorn\b)/i, tokens: ["corn"] },
  { pattern: /(?:चीज़ी\s*डिप|\bcheesy\s*dip\b|\bdip\b)/i, tokens: ["dip"] },
  { pattern: /(?:चीज़\s*स्लाइस|चीज़\s*slice|चीज\s*स्लाइस|चीज\s*slice|\bcheese\s*slice\b)/i, tokens: ["cheese slice", "slice"] },
  { pattern: /(?:एक्स्ट्रा\s*चीज़|\bextra\s+cheese\b|\bcheese\b)/i, tokens: ["cheese"] },
];

export const ALL_ADDONS_REGEX =
  /(?:(?:all|every|sabhi|saare|sare|sab|jitne\s+bhi|jitni\s+bhi|jitni|सारे|सारी|सभी|सब|जितने\s*भी|जितनी\s*भी|जितनी)\s*(?:available\s+|मौजूद\s+|उपलब्ध\s+|extra\s+|एक्स्ट्रा\s+)?(?:add[\s-]*ons?|toppings?|topics?|extras?|ऐड[\s-]*ऑन|टॉपिंग्स?|टॉपिक|एक्स्ट्रा)|(?:add[\s-]*ons?|toppings?|topics?|ऐड[\s-]*ऑन|टॉपिंग्स?|टॉपिक).{0,24}(?:sab|saare|sare|saari|sari|sabhi|all|सारे|सारी|सभी|सब)\s*(?:kar\s*do|kar\s*dijiye|daal\s*do|dal\s*do|dalwa\s*do|dalwa\s*dijiye|jod\s*do|laga\s*do|कर\s*दो|कर\s*दीजिए|डाल\s*दो|डलवा\s*दो|डलवा\s*दीजिए|डालवा\s*दीजिए|जोड़\s*दो|लगा\s*दो)|(?:sab|saare|sare|saari|sari|sabhi|सारे|सारी|सभी|सब)\s+(?:kar\s*do|kar\s*dijiye|daal\s*do|dalwa\s*do|dalwa\s*dijiye|jod\s*do|laga\s*do|कर\s*दो|कर\s*दीजिए|डाल\s*दो|डलवा\s*दो|डलवा\s*दीजिए|जोड़\s*दो|लगा\s*दो))/i;

const NEGATED_ALL_ADDONS_REGEX =
  /(?:koi\s+(?:bhi\s+)?(?:add[\s-]*on|topping)|bina\s+(?:kisi\s+)?(?:add[\s-]*on|ऐड[\s-]*ऑन)|no\s+add[\s-]*ons?|बिना\s*(?:किसी\s*)?(?:ऐड[\s-]*ऑन|add[\s-]*on)|कोई\s*(?:भी\s*)?(?:ऐड[\s-]*ऑन|add[\s-]*on)\s*नहीं|मत\s*(?:डालो|जोड़ो|लगाओ))/i;

/**
 * Alias matching the Part 1 contract name (`matchAddOnsForActiveCard`).
 */
export function matchAddOnsForActiveCard(
  transcript: string,
  availableAddOns: CustomizationQueueItem["availableAddOnsForCurrentVariant"],
  defaultQty = 1
): Array<{ addOnId: string; quantity: number }> {
  return matchHindiEnglishAddOns(transcript, availableAddOns, defaultQty);
}

/**
 * Matches Hindi/Devanagari/Hinglish/extra-prefixed topping names strictly against
 * the active card's available compatible add-ons (including "all / सारे / सब add-on कर दो").
 */
export function matchHindiEnglishAddOns(
  transcript: string,
  availableAddOns: CustomizationQueueItem["availableAddOnsForCurrentVariant"],
  defaultQty = 1
): Array<{ addOnId: string; quantity: number }> {
  // Fast check: user asked for ALL available add-ons ("सारे add-on कर दो", "all add-ons", etc.)
  if (
    ALL_ADDONS_REGEX.test(transcript) &&
    !NEGATED_ALL_ADDONS_REGEX.test(transcript) &&
    availableAddOns.length > 0
  ) {
    return availableAddOns.map((ao) => ({ addOnId: ao.addOnId, quantity: defaultQty }));
  }

  const lower = transcript.toLowerCase();
  const matched = new Map<string, number>();

  for (const ao of availableAddOns) {
    const aoLower = ao.name.toLowerCase().trim();
    const aoBase = aoLower.replace(/^extra\s+/, "").trim();
    if (lower.includes(aoLower) || (aoBase.length >= 4 && lower.includes(aoBase))) {
      matched.set(ao.addOnId, defaultQty);
      continue;
    }
    for (const rule of ADDON_SYNONYM_MAP) {
      if (!rule.pattern.test(transcript)) continue;
      if (rule.tokens.some((tok) => aoLower.includes(tok))) {
        // Avoid "cheese" accidentally matching "cheesy dip" or "cheese burst" unless said
        if (tokIsCheeseGeneric(rule.tokens) && (aoLower.includes("dip") || aoLower.includes("burst"))) {
          continue;
        }
        matched.set(ao.addOnId, defaultQty);
        break;
      }
    }
  }
  return Array.from(matched.entries()).map(([addOnId, quantity]) => ({ addOnId, quantity }));
}

function tokIsCheeseGeneric(tokens: string[]): boolean {
  return tokens.length === 1 && tokens[0] === "cheese";
}

const WARM_ACKNOWLEDGMENTS = [
  "बढ़िया!",
  "डन!",
  "एकदम परफेक्ट!",
  "हो गया!",
  "जी बिल्कुल!",
] as const;

export function pickWarmAcknowledgement(seed: number): string {
  const idx = Math.abs(Math.floor(seed)) % WARM_ACKNOWLEDGMENTS.length;
  return WARM_ACKNOWLEDGMENTS[idx]!;
}

/**
 * Generates contextual quick chips tailored to the exact active card & remaining queue:
 * - Size step: real sizes for that card + "Sab Large Kar Do" when >= 2 cards need sizes
 * - Add-on step: top 2 compatible add-ons + "No Add-ons" + "Baaki Sab Plain" when >= 2 cards remain
 * - All done: ["Checkout Karo", "Cold Drinks", "Aur Pizza"]
 */
export function buildQueueQuickChips(
  queue: CustomizationQueueItem[]
): Array<{ id: string; label: string; value: string }> {
  const active = queue.find((q) => q.status === "active");
  if (!active) {
    return [
      { id: "q-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      { id: "q-drinks", label: "Cold Drinks", value: "Cold drinks dikhao" },
      { id: "q-pizza", label: "Aur Pizza", value: "Pizza dikhao" },
    ];
  }

  const remaining = queue.filter((q) => q.status !== "completed");
  if (active.needsVariant) {
    const sizeChips = active.availableVariants.slice(0, 4).map((v) => ({
      id: `q-var-${v.id}`,
      label: v.name,
      value: `${v.name} size`,
    }));
    const pendingNeedSize = remaining.filter((q) => q.needsVariant);
    if (
      pendingNeedSize.length >= 2 &&
      pendingNeedSize.every((q) => q.availableVariants.some((v) => normalizeVariantKey(v.name) === "large"))
    ) {
      sizeChips.push({ id: "q-bulk-large", label: "Sab Large Kar Do", value: "Sab large kar do" });
    }
    return sizeChips;
  }

  const realAddOns = active.availableAddOnsForCurrentVariant.filter(
    (a) => !isAdditionalUpsellAddOn(a)
  );
  const aoChips = [
    ...realAddOns.slice(0, 2).map((a) => ({
      id: `q-ao-${a.addOnId}`,
      label: `+ ${a.name}`,
      value: `${a.name} add kar do`,
    })),
    { id: "q-no-ao", label: "No Add-ons", value: "Bina add-on ke" },
  ];
  if (remaining.length >= 2) {
    aoChips.push({ id: "q-bulk-plain", label: "Baaki Sab Plain", value: "Baaki sab mein koi add-on nahi" });
  }
  return aoChips;
}

const POPULAR_TOPPING_PRIORITY = [
  "extra cheese",
  "paneer",
  "jalapeno",
  "black olives",
  "olives",
  "mushroom",
  "sweet corn",
  "cheesy dip",
];

/**
 * Picks up to 2 UNIQUE, popular real compatible toppings (never repeats "Paneer" & "Paneer Burst")
 * and formats a warm, polite cafe-host suggestion that fits comfortably under 115 chars
 * (never truncated by compressSpokenReply).
 */
export function buildToppingSuggestionPrompt(
  availableAddOns: CustomizationQueueItem["availableAddOnsForCurrentVariant"],
  prefix?: string
): string {
  // Never suggest cross-sell items (Ice Cream, Oreo, Kit Kat, Fries, Cold Coffee) as toppings!
  const realAddOns = (availableAddOns ?? []).filter((a) => !isAdditionalUpsellAddOn(a));
  if (realAddOns.length === 0) {
    return "क्या इसे कार्ट में जोड़ दूँ?";
  }
  const ranked = [...realAddOns].sort((a, b) => {
    const aMod = /\b(burst|crust|sauce|base)\b/i.test(a.name) ? 1 : 0;
    const bMod = /\b(burst|crust|sauce|base)\b/i.test(b.name) ? 1 : 0;
    if (aMod !== bMod) return aMod - bMod;
    const ai = POPULAR_TOPPING_PRIORITY.findIndex((p) => a.name.toLowerCase().includes(p));
    const bi = POPULAR_TOPPING_PRIORITY.findIndex((p) => b.name.toLowerCase().includes(p));
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });

  const topNames: string[] = [];
  const seenBaseKeys = new Set<string>();
  for (const ao of ranked) {
    if (topNames.length >= 2) break;
    const cleanName = ao.name.trim();
    const baseKey = cleanName
      .toLowerCase()
      .replace(/\b(extra|burst|crust|fresh|topping|add[\s-]*on)\b/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (!baseKey || seenBaseKeys.has(baseKey)) continue;
    seenBaseKeys.add(baseKey);
    topNames.push(cleanName);
  }

  const pair =
    topNames.length === 1
      ? topNames[0]!
      : `${topNames[0]} और ${topNames[1]}`;

  const cleanPrefix = prefix?.trim();
  if (cleanPrefix) {
    return `${cleanPrefix} इसमें ज़्यादातर लोग ${pair} पसंद करते हैं — डलवा दूँ या ऐसे ही?`;
  }
  const variantIdx = realAddOns.length % 3;
  if (variantIdx === 1) {
    return `जी, इसमें ज़्यादातर लोग ${pair} पसंद करते हैं — डलवा दूँ या ऐसे ही रखें?`;
  }
  if (variantIdx === 2) {
    return `इस पर लोग ज़्यादातर ${pair} पसंद करते हैं — कोई add करें या plain रखें?`;
  }
  return `जी, इस पर ज़्यादातर लोग ${pair} पसंद करते हैं — डलवा दूँ या बिना topping के?`;
}

/**
 * Generates ultra-short, category-dynamic receptionist prompt asking ONLY what's missing
 * for the active card (works equally for Pizza, Burger, Momos, Pasta, Sandwich, Drinks!).
 */
export function buildActiveQueuePromptHindi(queue: CustomizationQueueItem[]): string | null {
  const activeIdx = queue.findIndex((q) => q.status === "active");
  if (activeIdx < 0) return null;
  const active = queue[activeIdx]!;
  const pendingCount = queue.filter((q) => q.status !== "completed").length;

  if (active.needsVariant) {
    return activeIdx > 0
      ? "अब अगले का साइज़ बताइए।"
      : pendingCount > 1
        ? `स्क्रीन पर ${pendingCount} आइटम हैं — पहले वाले का साइज़ बताइए।`
        : "स्क्रीन पर साइज़ दिख रहे हैं — कौन सा चाहिए?";
  }
  const hasRealAddOns = active.availableAddOnsForCurrentVariant.some(
    (a) => !isAdditionalUpsellAddOn(a)
  );
  if (hasRealAddOns) {
    return buildToppingSuggestionPrompt(active.availableAddOnsForCurrentVariant);
  }
  return "क्या इसे कार्ट में जोड़ दूँ?";
}

/**
 * Re-prices a queue item cleanly after a user taps a variant or add-on +/- on the UI card.
 */
export function updateQueueItemSelection(
  queue: CustomizationQueueItem[],
  queueItemId: string,
  patch: {
    variantId?: string | null;
    addOns?: Array<{ addOnId: string; quantity: number }>;
    complete?: boolean;
  },
  menuContext: LiveMenuContext
): CustomizationQueueItem[] {
  return queue.map((qItem) => {
    if (qItem.queueItemId !== queueItemId) return qItem;
    const dbItem = menuContext.items.find((i) => i.id === qItem.menuItemId);
    if (!dbItem) return qItem;
    const nextVariantId =
      patch.variantId !== undefined ? patch.variantId : qItem.selectedVariantId;
    const nextAddOns =
      patch.addOns !== undefined
        ? patch.addOns
        : qItem.selectedAddOns.map((a) => ({ addOnId: a.addOnId, quantity: a.quantity }));
    // Verify add-ons still compatible with new variant (auto-updates prices!)
    const nextVarName = nextVariantId
      ? dbItem.variants.find((v) => v.id === nextVariantId)?.name ?? null
      : null;
    const validAddOns = nextAddOns.filter((a) =>
      Boolean(resolveVariantAddOnPrice(dbItem, nextVarName, a.addOnId))
    );
    return hydrateQueueItem(dbItem, {
      queueItemId: qItem.queueItemId,
      itemQuantity: qItem.itemQuantity,
      selectedVariantId: nextVariantId,
      selectedAddOns: validAddOns,
      explicitNoAddOns: Boolean(patch.complete),
      status: patch.complete ? "completed" : qItem.status,
    });
  });
}
