import {
  computeCartHash,
  consumeConfirmationToken,
  generateMockOrderNumber,
  isMascotDryRun,
} from "./guards";
import {
  getAddOnsForVariant,
  normalizeVariantToken,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import { formatPhoneForSpeech } from "./normalizer";
import { INDIAN_MOBILE_REGEX, type ConversationState } from "./schemas";
import synonyms from "./synonyms.json";
import { hasExplicitConfirmIntent } from "./toolValidator";
import type {
  MascotChatRequest,
  MascotChatResponse,
  MascotMood,
  MascotQuickChip,
  MascotToolCall,
} from "@/types/mascot";

const SESSION_STATE_TTL_MS = 60 * 60_000; // 1 hour

export type PreferredPaymentMethod = "CASH" | "UPI";

export interface SessionMachineRecord {
  state: ConversationState;
  hasSeenSummary: boolean;
  activeItemId?: string;
  activeItemName?: string;
  pendingAddOnNames?: string[];
  preferredPayment?: PreferredPaymentMethod;
  lastOrderNumber?: string;
  updatedAt: number;
}

/**
 * Exact allowed transition graph matching PRD/02_TRACK_A_AI_VOICE_AGENT_PRD.md §3
 * plus Prompt 3.1 edit loops and hard confirmation gate.
 */
export const ALLOWED_TRANSITIONS: Record<
  ConversationState,
  readonly ConversationState[]
> = {
  GREETING: [
    "GREETING",
    "BROWSING",
    "ITEM_CUSTOMIZATION",
    "CART_UPDATED",
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO", // User states "Dine in" / "Pickup" / "Delivery" on turn 1
  ],
  BROWSING: [
    "BROWSING",
    "ITEM_CUSTOMIZATION",
    "CART_UPDATED",
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO",
    "FINAL_SUMMARY",
  ],
  ITEM_CUSTOMIZATION: [
    "ITEM_CUSTOMIZATION",
    "CART_UPDATED",
    "BROWSING",
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO",
  ],
  CART_UPDATED: [
    "CART_UPDATED",
    "BROWSING",
    "ITEM_CUSTOMIZATION",
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO",
    "FINAL_SUMMARY",
  ],
  CHECKOUT_TYPE: [
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO",
    "FINAL_SUMMARY",
    "BROWSING",
    "ITEM_CUSTOMIZATION", // Mid-checkout item add
    "CART_UPDATED", // Mid-checkout direct item add (e.g. Coke)
  ],
  COLLECT_CUSTOMER_INFO: [
    "COLLECT_CUSTOMER_INFO",
    "CHECKOUT_TYPE",
    "FINAL_SUMMARY",
    "BROWSING",
    "ITEM_CUSTOMIZATION", // Mid-checkout item add
    "CART_UPDATED", // Mid-checkout direct item add (e.g. Coke)
  ],
  FINAL_SUMMARY: [
    "FINAL_SUMMARY",
    "COLLECT_CUSTOMER_INFO", // Edit loop: name/phone/address/orderType
    "BROWSING", // Edit loop: add/remove/browse items
    "ITEM_CUSTOMIZATION", // Edit loop: add customizable item from summary
    "CART_UPDATED", // Edit loop: add zero-option item from summary
    "ORDER_SUBMITTED", // ONLY reachable when hasSeenSummary === true + explicit confirm
  ],
  ORDER_SUBMITTED: ["ORDER_SUBMITTED", "GREETING"],
};

const EDIT_CUSTOMER_INFO_REGEX =
  /(number\s+galat|galat\s+number|phone\s+galat|change\s+(number|phone|name|address)|edit\s+(number|phone|name|address)|naam\s+(galat|badl|change)|address\s+(galat|badl|change)|नंबर\s+गलत|गलत\s+नंबर|नाम\s+गलत|पता\s+गलत|बदल\s+दो)/i;

const EDIT_CART_REGEX =
  /(aur\s+item|aur\s+add|kuch\s+aur|ek\s+aur|hata\s+do|remove|cancel\s+item|pizza\s+dikhao|burger\s+dikhao|menu\s+dikhao|और\s+आइटम|और\s+ऐड|हटा\s+दो|कुछ\s+और)/i;

const CHECKOUT_INTENT_REGEX =
  /(check\s*-?\s*out|bas\s+itna\s+hi|bas\s+ho\s+gaya|ho\s+gaya|bill\s*(dikhao|batao|banao|do)?|order\s*(place|kar\s*do|confirm)|बस\s*इतना\s*ही|बस\s*हो\s*गया|बिल|चेक\s*आउट)/i;

const PAYMENT_CASH_REGEX = /(^|\s)(cash|cod|cash\s+on\s+delivery|कैश)(\s|$|[,.!?।])/i;
const PAYMENT_UPI_REGEX = /(^|\s)(upi|gpay|google\s*pay|phonepe|paytm|यूपीआई)(\s|$|[,.!?।])/i;

const PHONE_CONFIRM_REGEX =
  /(number\s*(ye\s*)?sahi|sahi\s+hai|bilkul\s+sahi|thik\s+hai|theek\s+hai|haan|hanji|yes|ok|okay|नंबर\s*(ये\s*)?सही|सही\s*है|ठीक\s*है|हाँ|हांजी)/i;

function detectPaymentPreference(transcript: string): PreferredPaymentMethod | undefined {
  const lower = transcript.trim().toLowerCase();
  if (/(online|website|abhi\s+pay|razorpay|\?)/i.test(lower)) return undefined;
  if (PAYMENT_CASH_REGEX.test(lower)) return "CASH";
  if (PAYMENT_UPI_REGEX.test(lower)) return "UPI";
  return undefined;
}

function buildPaymentChoiceChips(hasPhone: boolean): MascotQuickChip[] {
  return hasPhone
    ? [
        { id: "sm-pay-cash", label: "💵 Cash", value: "Cash se pay karunga" },
        { id: "sm-pay-upi", label: "📱 UPI (Counter/Delivery)", value: "UPI se pay karunga" },
        { id: "sm-pay-edit", label: "✏️ Number Edit Karo", value: "Number galat hai" },
      ]
    : [
        { id: "sm-pay-cash", label: "💵 Cash", value: "Cash se pay karunga" },
        { id: "sm-pay-upi", label: "📱 UPI (Counter/Delivery)", value: "UPI se pay karunga" },
        { id: "sm-pay-more", label: "➕ Aur Item Add Karo", value: "Aur item add karo" },
      ];
}

const PHONE_CONFIRM_CHIPS: MascotQuickChip[] = [
  { id: "sm-num-ok", label: "✅ Haan, Number Sahi Hai", value: "Haan, number sahi hai" },
  { id: "sm-num-edit", label: "✏️ Number Edit Karo", value: "Number galat hai" },
];

const sessionStateStore = new Map<string, SessionMachineRecord>();

function pruneStaleSessions(now: number): void {
  const cutoff = now - SESSION_STATE_TTL_MS;
  for (const [id, rec] of sessionStateStore.entries()) {
    if (rec.updatedAt < cutoff) {
      sessionStateStore.delete(id);
    }
  }
}

export function isTransitionAllowed(
  from: ConversationState,
  to: ConversationState
): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function getSessionMachineState(sessionId: string): SessionMachineRecord {
  const now = Date.now();
  if (sessionStateStore.size > 500) {
    pruneStaleSessions(now);
  }

  const existing = sessionStateStore.get(sessionId);
  if (existing) {
    return existing;
  }

  const initial: SessionMachineRecord = {
    state: "GREETING",
    hasSeenSummary: false,
    updatedAt: now,
  };
  sessionStateStore.set(sessionId, initial);
  return initial;
}

export function setSessionMachineState(
  sessionId: string,
  record: Omit<SessionMachineRecord, "updatedAt">
): SessionMachineRecord {
  const next: SessionMachineRecord = {
    ...record,
    updatedAt: Date.now(),
  };
  sessionStateStore.set(sessionId, next);
  return next;
}

export function resetSessionMachineState(sessionId?: string): void {
  if (sessionId) {
    sessionStateStore.delete(sessionId);
    return;
  }
  sessionStateStore.clear();
}

const CATEGORY_EMOJI: Record<string, string> = {
  pizza: "🍕",
  burger: "🍔",
  burgers: "🍔",
  beverage: "🥤",
  beverages: "🥤",
  drink: "🥤",
  drinks: "🥤",
  side: "🍟",
  sides: "🍟",
  pasta: "🍝",
  dessert: "🍰",
  desserts: "🍰",
  combo: "🍱",
  combos: "🍱",
};

function buildCategoryChips(
  menuContext: LiveMenuContext | undefined,
  includeCheckout: boolean
): MascotQuickChip[] {
  const chips: MascotQuickChip[] = [];
  if (includeCheckout) {
    chips.push({
      id: "sm-checkout",
      label: "✅ Checkout",
      value: "Bas itna hi, checkout kar do",
    });
  }
  const cats = menuContext?.categories ?? [];
  for (const cat of cats) {
    if (chips.length >= 4) break;
    const emoji = CATEGORY_EMOJI[cat.slug.toLowerCase()] ?? "🍽️";
    chips.push({
      id: `sm-cat-${cat.slug}`,
      label: `${emoji} ${cat.name}`,
      value: `${cat.name} dikhao`,
    });
  }
  if (chips.length === 0) {
    return [
      { id: "sm-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
      { id: "sm-burger", label: "🍔 Burgers", value: "Burgers dikhao" },
      { id: "sm-drinks", label: "🥤 Beverages", value: "Beverages dikhao" },
      { id: "sm-sides", label: "🍟 Sides", value: "Sides dikhao" },
    ];
  }
  return chips;
}

/**
 * Returns default mood & 2-4 contextual Hindi/Hinglish quick chips for any state,
 * generated dynamically from the live menu categories and active item options.
 */
export function getStateDefaults(
  state: ConversationState,
  params?: {
    cartCount?: number;
    hasOrderType?: boolean;
    orderType?: MascotChatRequest["customerContext"]["orderType"];
    hasDeliveryGps?: boolean;
    menuContext?: LiveMenuContext;
    activeItem?: MenuContextItem;
  }
): { mood: MascotMood; quickChips: MascotQuickChip[]; needsConfirmation: boolean } {
  const cartCount = params?.cartCount ?? 0;

  switch (state) {
    case "GREETING":
      return {
        mood: "greeting",
        needsConfirmation: false,
        quickChips: buildCategoryChips(params?.menuContext, false),
      };
    case "BROWSING":
      return {
        mood: "speaking",
        needsConfirmation: false,
        quickChips: buildCategoryChips(params?.menuContext, cartCount > 0),
      };
    case "ITEM_CUSTOMIZATION": {
      const item = params?.activeItem;
      if (item && item.variants.length > 1) {
        return {
          mood: "speaking",
          needsConfirmation: false,
          quickChips: item.variants.slice(0, 4).map((v) => ({
            id: `sm-var-${v.id}`,
            label: `${v.name} ₹${v.price}`,
            value: `${v.name} size`,
          })),
        };
      }
      if (item && item.addOns.length > 0) {
        return {
          mood: "speaking",
          needsConfirmation: false,
          quickChips: [
            ...item.addOns.slice(0, 2).map((a) => ({
              id: `sm-addon-${a.id}`,
              label: `➕ ${a.name} ₹${a.price}`,
              value: `${a.name} add kar do`,
            })),
            { id: "sm-noaddon", label: "⏭️ No Add-on", value: "Bina kisi add-on ke" },
          ],
        };
      }
      return {
        mood: "speaking",
        needsConfirmation: false,
        quickChips: [
          { id: "sm-noaddon", label: "⏭️ No Add-on", value: "Bina kisi add-on ke" },
        ],
      };
    }
    case "CART_UPDATED":
      return {
        mood: "happy_cart",
        needsConfirmation: false,
        quickChips: buildCategoryChips(params?.menuContext, true),
      };
    case "CHECKOUT_TYPE":
      return {
        mood: "speaking",
        needsConfirmation: false,
        quickChips: [
          { id: "sm-dinein", label: "🍽️ Dine-In", value: "Dine-In kar do" },
          { id: "sm-pickup", label: "🥡 Self Pickup", value: "Self Pickup kar do" },
          { id: "sm-delivery", label: "🛵 Delivery", value: "Home Delivery kar do" },
        ],
      };
    case "COLLECT_CUSTOMER_INFO":
      return {
        mood: "speaking",
        needsConfirmation: false,
        quickChips:
          params?.orderType === "DELIVERY" && !params.hasDeliveryGps
            ? [
                { id: "sm-gps", label: "📍 Detect My Location", value: "Detect my location" },
                { id: "sm-pickup", label: "🥡 Self Pickup", value: "Self Pickup kar do" },
                { id: "sm-dinein", label: "🍽️ Dine-In", value: "Dine-In kar do" },
              ]
            : [
                { id: "sm-bill", label: "🧾 Bill Dekho", value: "Order summary dikhao" },
                { id: "sm-dinein", label: "🍽️ Dine-In", value: "Dine-In kar do" },
              ],
      };
    case "FINAL_SUMMARY":
      return {
        mood: "speaking",
        needsConfirmation: true,
        quickChips: [
          {
            id: "sm-confirm",
            label: "✅ Haan, Confirm Kar Do",
            value: "Haan, confirm kar do",
          },
          {
            id: "sm-edit-phone",
            label: "✏️ Number Edit Karo",
            value: "Number galat hai",
          },
          {
            id: "sm-add-more",
            label: "➕ Aur Item Add Karo",
            value: "Aur item add karo",
          },
        ],
      };
    case "ORDER_SUBMITTED":
      return {
        mood: "order_confirmed",
        needsConfirmation: false,
        quickChips: [],
      };
  }
}

export interface EvaluateTransitionInput {
  previousState: ConversationState;
  previousHasSeenSummary: boolean;
  activeItemId?: string;
  pendingAddOnNames?: string[];
  preferredPayment?: PreferredPaymentMethod;
  request: MascotChatRequest;
  response: MascotChatResponse;
  menuContext: LiveMenuContext;
}

export interface EvaluateTransitionResult {
  previousState: ConversationState;
  nextState: ConversationState;
  hasSeenSummary: boolean;
  activeItemId?: string;
  activeItemName?: string;
  pendingAddOnNames?: string[];
  preferredPayment?: PreferredPaymentMethod;
  transitionBlocked: boolean;
  blockReason?: string;
  response: MascotChatResponse;
}

/**
 * Matches a spoken Hindi/Hinglish/English size variant (e.g. "Medium size", "chota wala", "bada")
 * against the item's live DB variants using exact name + synonyms.json + alias normalization.
 */
export function matchSpokenVariant(
  transcript: string,
  item: MenuContextItem
): MenuContextItem["variants"][number] | undefined {
  const lower = transcript.trim().toLowerCase();
  if (!lower || item.variants.length === 0) return undefined;

  // 1. Direct name / first-token match against live item variants
  for (const variant of item.variants) {
    const vLower = variant.name.toLowerCase();
    const vToken = normalizeVariantToken(variant.name);
    if (lower.includes(vLower)) return variant;
    if (vToken && new RegExp(`\\b${vToken}\\b`, "i").test(lower)) return variant;
  }

  // 2. Synonym dictionary lookup (e.g. "chota wala" -> regular -> small, "bada wala" -> large)
  for (const [canonical, aliases] of Object.entries(synonyms.variants)) {
    const hit = aliases.some((alias) => lower.includes(alias.toLowerCase()));
    if (!hit) continue;
    const canonicalToken = normalizeVariantToken(canonical);
    const matched = item.variants.find(
      (v) => normalizeVariantToken(v.name) === canonicalToken
    );
    if (matched) return matched;
  }

  return undefined;
}

/**
 * Matches spoken add-ons (e.g. "extra cheese", "cheese daal do", "dip") against
 * add-ons valid for the selected item + variant (applying priceOverride & "regular"->"small").
 */
export function matchSpokenAddOns(
  transcript: string,
  item: MenuContextItem,
  selectedVariantName?: string | null,
  extraNames: string[] = []
): Array<{ id: string; name: string; price: number; quantity: number }> {
  const combinedText = [transcript, ...extraNames].join(" ").toLowerCase();
  const allowed = getAddOnsForVariant(item, selectedVariantName);
  const negativeAddon = /(bina|no\s+add|without\s+add|skip\s+add|koi\s+add.*nahi|बिना\s+किसी)/i.test(
    transcript
  );
  if (negativeAddon) return [];

  const matched = new Map<string, { id: string; name: string; price: number; quantity: number }>();

  for (const addon of allowed) {
    const aName = addon.name.toLowerCase();
    if (combinedText.includes(aName)) {
      matched.set(addon.id, { id: addon.id, name: addon.name, price: addon.price, quantity: 1 });
      continue;
    }

    for (const [canonical, aliases] of Object.entries(synonyms.addons)) {
      const canonicalClean = canonical.replace(/_/g, " ");
      const isThisAddon =
        aName.includes(canonicalClean) ||
        (canonical === "extra_cheese" && aName.includes("cheese"));
      if (!isThisAddon) continue;

      if (aliases.some((alias) => combinedText.includes(alias.toLowerCase()))) {
        matched.set(addon.id, { id: addon.id, name: addon.name, price: addon.price, quantity: 1 });
      }
    }
  }

  return Array.from(matched.values());
}

/**
 * Extracts a spoken quantity near the start of a customization reply (defaults to 1).
 */
function extractQuantity(transcript: string): number {
  const lower = transcript.toLowerCase();
  const numMatch = lower.match(/\b(\d{1,2})\s*(?:x|pc|pcs|piece|pizza|burger|coke|medium|small|large)?\b/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (n >= 1 && n <= 20) return n;
  }
  if (/\b(do|two|दो)\b/.test(lower)) return 2;
  if (/\b(teen|three|तीन)\b/.test(lower)) return 3;
  return 1;
}

/**
 * Computes and strictly enforces the next deterministic conversation state,
 * blocking invalid jumps (e.g. skipping ITEM_CUSTOMIZATION or FINAL_SUMMARY),
 * resetting hasSeenSummary on edit loops, and applying state-driven mood & chips.
 */
export function evaluateStateTransition(
  input: EvaluateTransitionInput
): EvaluateTransitionResult {
  const {
    previousState,
    previousHasSeenSummary,
    activeItemId: prevActiveItemId,
    pendingAddOnNames: prevPendingAddOnNames,
    preferredPayment: prevPreferredPayment,
    request,
    menuContext,
  } = input;
  const { transcript, cartSnapshot, customerContext } = request;
  let toolCalls: MascotToolCall[] = [...input.response.toolCalls];
  let replyTextHindi = input.response.replyTextHindi;
  let displayText = input.response.displayText;
  let moodOverride: MascotMood | undefined;
  let quickChipsOverride: MascotQuickChip[] | undefined;
  let transitionBlocked = false;
  let blockReason: string | undefined;
  let nextActiveItemId: string | undefined = prevActiveItemId;
  let nextActiveItemName: string | undefined;
  let nextPendingAddOnNames: string[] | undefined = prevPendingAddOnNames;
  let nextPreferredPayment: PreferredPaymentMethod | undefined = prevPreferredPayment;

  // Authoritative summary flag: server record wins if false (e.g. after edit loop reset)
  let hasSeenSummary =
    previousState === "FINAL_SUMMARY"
      ? previousHasSeenSummary
      : previousHasSeenSummary && customerContext.hasSeenSummary;

  const hasTool = (name: MascotToolCall["name"]) =>
    toolCalls.some((t) => t.name === name);

  // ── Rule 0: Prevent Customization Loop AND Prevent Guessing Default Size ──
  // Case A: User explicitly names a valid size/variant while Gemini re-emits openItemOptions
  // (or emits NO tool while in ITEM_CUSTOMIZATION) -> resolve deterministically into addToCart!
  // Case B: While in ITEM_CUSTOMIZATION, user says ONLY an add-on ("Extra cheese") without
  // naming a size, and Gemini guesses the default variant -> hold addToCart, remember add-on,
  // and ask which size they want!
  const reEmittedOpen = toolCalls.find((t) => t.name === "openItemOptions");
  const guessedAddCall =
    previousState === "ITEM_CUSTOMIZATION"
      ? toolCalls.find((t) => t.name === "addToCart")
      : undefined;
  const candidateItemId =
    reEmittedOpen?.args.menuItemId ??
    guessedAddCall?.args.menuItemId ??
    prevActiveItemId;
  const candidateItem = candidateItemId
    ? menuContext.items.find((i) => i.id === candidateItemId)
    : undefined;

  let handledCustomization = false;

  // Generic single-variant auto-add: if Gemini emits openItemOptions for ANY item
  // (Pizza, Burger, Side, Pasta, Drink) that has <=1 variant AND 0 add-ons, add it immediately!
  // NEVER ask "which size?" when only 1 size exists!
  if (reEmittedOpen && candidateItem) {
    const soleVariant =
      candidateItem.variants.length === 1 ? candidateItem.variants[0] : undefined;
    const hasMultipleVariants = candidateItem.variants.length > 1;
    const hasAddOns = candidateItem.addOns.length > 0;

    if (!hasMultipleVariants && !hasAddOns) {
      handledCustomization = true;
      const quantity = extractQuantity(transcript);
      const unitPrice = soleVariant ? soleVariant.price : candidateItem.displayPrice;
      const lineTotal = unitPrice * quantity;
      const requestedUnavailableAddOn =
        /(extra\s+cheese|cheese\s+daal|add\s*-?\s*on|dip|jalapeno|olive|fries)/i.test(transcript);

      toolCalls = toolCalls.filter((t) => t.name !== "openItemOptions");
      toolCalls.push({
        name: "addToCart",
        args: {
          menuItemId: candidateItem.id,
          itemName: candidateItem.name,
          ...(soleVariant
            ? { variantId: soleVariant.id, variantName: soleVariant.name }
            : {}),
          quantity,
          authoritativeUnitPrice: unitPrice,
        },
      });
      const variantLabel = soleVariant ? ` (${soleVariant.name})` : "";
      const note = requestedUnavailableAddOn
        ? " अलग से add-on इस आइटम पर उपलब्ध नहीं है — "
        : " ";
      replyTextHindi = `जी,${note}${quantity} ${candidateItem.name}${variantLabel} कार्ट में जोड़ दिया गया है (${lineTotal} रुपये)। कुछ और जोड़ें या checkout करें?`;
      displayText = replyTextHindi;
      moodOverride = "happy_cart";
      nextActiveItemId = undefined;
      nextActiveItemName = undefined;
      nextPendingAddOnNames = undefined;
    }
  }

  if (!handledCustomization && guessedAddCall && candidateItem && candidateItem.variants.length > 1) {
    const spokenVariant = matchSpokenVariant(transcript, candidateItem);
    if (!spokenVariant) {
      handledCustomization = true;
      // User never spoke a size — do NOT let Gemini silently pick the default size!
      const spokenAddOns = matchSpokenAddOns(transcript, candidateItem, null, []);
      const llmAddOnNames = (guessedAddCall.args.addOns ?? []).map((a) => a.name);
      const savedNames = Array.from(
        new Set([
          ...(prevPendingAddOnNames ?? []),
          ...spokenAddOns.map((a) => a.name),
          ...llmAddOnNames,
        ])
      );
      toolCalls = [
        {
          name: "openItemOptions",
          args: { menuItemId: candidateItem.id, itemName: candidateItem.name },
        },
      ];
      nextActiveItemId = candidateItem.id;
      nextActiveItemName = candidateItem.name;
      nextPendingAddOnNames = savedNames.length > 0 ? savedNames : prevPendingAddOnNames;
      const sizeList = candidateItem.variants.map((v) => `${v.name} ₹${v.price}`).join(", ");
      replyTextHindi =
        savedNames.length > 0
          ? `जी, ${savedNames.join(", ")} नोट कर लिया! ${candidateItem.name} का कौन सा साइज़ चाहिए — ${sizeList}?`
          : `${candidateItem.name} का कौन सा साइज़ चाहिए जी — ${sizeList}?`;
      displayText = replyTextHindi;
      quickChipsOverride = candidateItem.variants.slice(0, 4).map((v) => ({
        id: `sm-var-${v.id}`,
        label: `${v.name} ₹${v.price}`,
        value: `${v.name} size`,
      }));
    } else if (prevPendingAddOnNames && prevPendingAddOnNames.length > 0) {
      // User just picked the size AFTER naming an add-on earlier -> attach remembered add-ons!
      const mergedAddOns = matchSpokenAddOns(
        transcript,
        candidateItem,
        spokenVariant.name,
        prevPendingAddOnNames
      );
      const addOnTotal = mergedAddOns.reduce((s, a) => s + a.price * a.quantity, 0);
      const qty = guessedAddCall.args.quantity;
      const lineTotal = (spokenVariant.price + addOnTotal) * qty;
      toolCalls = toolCalls.map((tc) =>
        tc.name === "addToCart" && tc.args.menuItemId === candidateItem.id
          ? {
              name: "addToCart",
              args: {
                ...tc.args,
                variantId: spokenVariant.id,
                variantName: spokenVariant.name,
                addOns: mergedAddOns,
                authoritativeUnitPrice: spokenVariant.price,
              },
            }
          : tc
      );
      const addOnText =
        mergedAddOns.length > 0
          ? ` और ${mergedAddOns.map((a) => `${a.name} (${a.price} रुपये)`).join(", ")}`
          : "";
      replyTextHindi = `जी, ${qty} ${candidateItem.name} (${spokenVariant.name})${addOnText} कार्ट में जोड़ दिया गया है (कुल ${lineTotal} रुपये)। कुछ और जोड़ें या checkout करें?`;
      displayText = replyTextHindi;
      moodOverride = "happy_cart";
      nextPendingAddOnNames = undefined;
      nextActiveItemId = undefined;
      nextActiveItemName = undefined;
    }
  }

  const isResolvingCustomization =
    !handledCustomization &&
    Boolean(candidateItem) &&
    !hasTool("addToCart") &&
    !hasTool("filterMenu") &&
    !hasTool("showOrderSummary") &&
    !hasTool("submitOrderToPOS") &&
    (Boolean(reEmittedOpen) || previousState === "ITEM_CUSTOMIZATION");

  if (isResolvingCustomization && candidateItem) {
    const matchedVariant = matchSpokenVariant(transcript, candidateItem);
    if (matchedVariant) {
      const matchedAddOns = matchSpokenAddOns(
        transcript,
        candidateItem,
        matchedVariant.name,
        prevPendingAddOnNames ?? []
      );
      const quantity = extractQuantity(transcript);
      const addOnTotal = matchedAddOns.reduce((s, a) => s + a.price * a.quantity, 0);
      const lineTotal = (matchedVariant.price + addOnTotal) * quantity;

      toolCalls = toolCalls.filter((t) => t.name !== "openItemOptions");
      toolCalls.push({
        name: "addToCart",
        args: {
          menuItemId: candidateItem.id,
          itemName: candidateItem.name,
          variantId: matchedVariant.id,
          variantName: matchedVariant.name,
          ...(matchedAddOns.length > 0 ? { addOns: matchedAddOns } : {}),
          quantity,
          authoritativeUnitPrice: matchedVariant.price,
        },
      });

      const addOnText =
        matchedAddOns.length > 0
          ? ` और ${matchedAddOns.map((a) => `${a.name} (${a.price} रुपये)`).join(", ")}`
          : "";
      replyTextHindi = `जी, ${quantity} ${candidateItem.name} (${matchedVariant.name})${addOnText} कार्ट में जोड़ दिया गया है (कुल ${lineTotal} रुपये)। कुछ और जोड़ें या checkout करें?`;
      displayText = replyTextHindi;
      moodOverride = "happy_cart";
      nextActiveItemId = undefined;
      nextActiveItemName = undefined;
      nextPendingAddOnNames = undefined;
    } else if (candidateItem.variants.length > 0) {
      // User only mentioned an add-on (e.g. "Extra cheese") without picking size yet — remember it!
      const spokenGlobalAddOns = matchSpokenAddOns(transcript, candidateItem, null, []);
      if (spokenGlobalAddOns.length > 0) {
        const savedNames = Array.from(
          new Set([...(prevPendingAddOnNames ?? []), ...spokenGlobalAddOns.map((a) => a.name)])
        );
        nextPendingAddOnNames = savedNames;
        nextActiveItemId = candidateItem.id;
        nextActiveItemName = candidateItem.name;
        const sizeList = candidateItem.variants.map((v) => `${v.name} ₹${v.price}`).join(", ");
        replyTextHindi = `जी, ${savedNames.join(", ")} नोट कर लिया! ${candidateItem.name} का कौन सा साइज़ चाहिए — ${sizeList}?`;
        displayText = replyTextHindi;
        quickChipsOverride = candidateItem.variants.slice(0, 4).map((v) => ({
          id: `sm-var-${v.id}`,
          label: `${v.name} ₹${v.price}`,
          value: `${v.name} size`,
        }));
      }
    }
  }

  // ── Rule 1: Auto-Skip / Force ITEM_CUSTOMIZATION on addToCart ──
  const sanitizedToolCalls: MascotToolCall[] = [];
  let forcedCustomization = false;
  for (const tc of toolCalls) {
    if (tc.name === "addToCart") {
      const item = menuContext.items.find((i) => i.id === tc.args.menuItemId);
      const needsCustomization =
        item &&
        item.variants.length > 1 &&
        !tc.args.variantId &&
        (!tc.args.addOns || tc.args.addOns.length === 0);

      if (needsCustomization && item) {
        forcedCustomization = true;
        transitionBlocked = true;
        blockReason = "CUSTOMIZATION_REQUIRED";
        sanitizedToolCalls.push({
          name: "openItemOptions",
          args: { menuItemId: item.id, itemName: item.name },
        });
        const sizeText = item.variants
          .map((v) => `${v.name} ₹${v.price}`)
          .join(", ");
        replyTextHindi = sizeText
          ? `${item.name} के लिए कौन सा साइज़ और add-on चाहिए जी? उपलब्ध साइज़: ${sizeText}।`
          : `${item.name} के लिए अपने पसंदीदा options चुन लीजिए जी।`;
        displayText = replyTextHindi;
        quickChipsOverride = item.variants.slice(0, 4).map((v) => ({
          id: `sm-var-${v.id}`,
          label: `${v.name} ₹${v.price}`,
          value: `${v.name} ${item.name} add karo`,
        }));
        continue;
      }
    }
    sanitizedToolCalls.push(tc);
  }
  toolCalls = sanitizedToolCalls;

  // ── Rule 2: Checkout Prerequisite Gate & Hard Confirmation Gate ──
  const effectiveOrderType =
    toolCalls.find((t) => t.name === "setOrderType")?.args.orderType ??
    toolCalls.find((t) => t.name === "setCustomerInfo")?.args.orderType ??
    customerContext.orderType;
  const effectivePhone =
    toolCalls.find((t) => t.name === "setCustomerInfo")?.args.phone ??
    customerContext.phone;
  const effectiveAddress =
    toolCalls.find((t) => t.name === "setCustomerInfo")?.args.deliveryAddress ??
    customerContext.deliveryAddress;
  const hasValidPhone = Boolean(
    effectivePhone && INDIAN_MOBILE_REGEX.test(effectivePhone)
  );
  const missingPhoneForOrderType =
    (effectiveOrderType === "PICKUP" || effectiveOrderType === "DELIVERY") &&
    !hasValidPhone;
  const missingDeliveryLocation =
    effectiveOrderType === "DELIVERY" &&
    (!customerContext.hasDeliveryGps || !effectiveAddress);

  const subtotal = cartSnapshot.reduce((sum, i) => sum + i.totalPrice, 0);
  const gst = Math.round(subtotal * 0.05);
  const grandTotal = subtotal + gst;

  const isCheckoutOrSummaryAttempt =
    hasTool("showOrderSummary") ||
    hasTool("requestOrderConfirmation") ||
    CHECKOUT_INTENT_REGEX.test(transcript);

  // Detect explicit payment preference choice (Cash / UPI at counter or delivery)
  const spokenPayment = detectPaymentPreference(transcript);
  if (spokenPayment) {
    nextPreferredPayment = spokenPayment;
  }

  // Detect when user is confirming an already-saved phone number (prevents infinite "Number saved?" loop!)
  const isConfirmingExistingPhone =
    previousState === "COLLECT_CUSTOMER_INFO" &&
    hasValidPhone &&
    PHONE_CONFIRM_REGEX.test(transcript) &&
    !EDIT_CUSTOMER_INFO_REGEX.test(transcript) &&
    !/(galat|wrong|change|badl|गलत|बदल)/i.test(transcript);

  const infoToolCall = toolCalls.find((t) => t.name === "setCustomerInfo");
  const isNewOrChangedPhone = Boolean(
    infoToolCall?.args.phone && infoToolCall.args.phone !== customerContext.phone
  );

  // If Gemini re-emitted the SAME saved phone during confirmation, drop the redundant tool call
  if (isConfirmingExistingPhone && infoToolCall && !isNewOrChangedPhone) {
    toolCalls = toolCalls.filter((t) => t.name !== "setCustomerInfo");
  }

  const paymentLabelHindi =
    nextPreferredPayment === "UPI"
      ? "UPI (काउंटर/डिलीवरी पर)"
      : nextPreferredPayment === "CASH"
        ? "Cash (काउंटर/डिलीवरी पर)"
        : "Cash/UPI (काउंटर/डिलीवरी पर)";

  const attemptedSubmit = hasTool("submitOrderToPOS");
  const isDryRunConfirmResponse =
    !attemptedSubmit &&
    input.response.mood === "order_confirmed" &&
    /\[DRY RUN\]|TEST-\d{6}\d+/i.test(input.response.displayText);
  const confirmedIntent = hasExplicitConfirmIntent(transcript);

  // Explicit confirm while already in FINAL_SUMMARY with all prerequisites satisfied:
  // prevent infinite showOrderSummary loop if Gemini re-emits showOrderSummary instead of submitOrderToPOS!
  let forcedConfirmSubmit = false;
  const hasMutatingOrBrowseTool =
    hasTool("addToCart") ||
    hasTool("filterMenu") ||
    hasTool("openItemOptions") ||
    hasTool("removeFromCart") ||
    hasTool("updateCartItem") ||
    hasTool("setCustomerInfo") ||
    hasTool("setOrderType");
  if (
    previousState === "FINAL_SUMMARY" &&
    hasSeenSummary === true &&
    cartSnapshot.length > 0 &&
    confirmedIntent &&
    !hasMutatingOrBrowseTool &&
    !EDIT_CART_REGEX.test(transcript) &&
    !EDIT_CUSTOMER_INFO_REGEX.test(transcript) &&
    effectiveOrderType &&
    !missingPhoneForOrderType &&
    !missingDeliveryLocation &&
    !attemptedSubmit &&
    !isDryRunConfirmResponse
  ) {
    forcedConfirmSubmit = true;
    toolCalls = toolCalls.filter((t) => t.name !== "showOrderSummary");
    const cartHash = computeCartHash(cartSnapshot);
    const idempotencyKey = `confirm-${request.sessionId}-${cartHash}`;
    const tokenRes = consumeConfirmationToken(idempotencyKey, cartHash, request.sessionId);

    if (!tokenRes.accepted) {
      replyTextHindi =
        "आपका ऑर्डर पहले ही कन्फ़र्म हो चुका है जी, दोबारा भेजने की ज़रूरत नहीं है।";
      displayText = replyTextHindi;
      moodOverride = "order_confirmed";
    } else if (isMascotDryRun()) {
      const mockOrderNo = generateMockOrderNumber();
      replyTextHindi = `धन्यवाद जी! आपका टेस्ट ऑर्डर कन्फ़र्म हो गया है — मॉक ऑर्डर नंबर ${mockOrderNo} (कुल ${grandTotal} रुपये, ${paymentLabelHindi})। असली POS में नहीं भेजा गया।`;
      displayText = `[DRY RUN] Order ${mockOrderNo} — Total ₹${grandTotal} (${paymentLabelHindi}, NOT sent to real POS).`;
      moodOverride = "order_confirmed";
    } else {
      toolCalls.push({
        name: "submitOrderToPOS",
        args: { userConfirmed: true, idempotencyKey },
      });
      replyTextHindi = `धन्यवाद जी! आपका ऑर्डर (कुल ${grandTotal} रुपये, ${paymentLabelHindi}) किचन में भेजा जा रहा है।`;
      displayText = replyTextHindi;
      moodOverride = "order_confirmed";
    }
  }

  // Enforce Checkout Prerequisite Gate whenever trying to summarize, confirm phone/payment, or submit!
  let checkoutGateState: ConversationState | undefined;
  let askedPaymentChoice = false;
  if (
    !forcedConfirmSubmit &&
    cartSnapshot.length > 0 &&
    (isCheckoutOrSummaryAttempt ||
      isConfirmingExistingPhone ||
      Boolean(spokenPayment) ||
      attemptedSubmit ||
      isDryRunConfirmResponse)
  ) {
    if (!effectiveOrderType) {
      transitionBlocked = true;
      blockReason = "CHECKOUT_MISSING_ORDER_TYPE";
      checkoutGateState = "CHECKOUT_TYPE";
      toolCalls = toolCalls.filter(
        (t) => t.name !== "submitOrderToPOS" && t.name !== "requestOrderConfirmation"
      );
      replyTextHindi = `जी, कुल ${grandTotal} रुपये (5% GST सहित)। ऑर्डर कैसे लेना चाहेंगे — Dine-In, Self Pickup या Delivery?`;
      displayText = `Total: ₹${grandTotal} (incl. 5% GST). Please choose: Dine-In, Self Pickup, or Delivery.`;
      moodOverride = "speaking";
    } else if (missingPhoneForOrderType) {
      transitionBlocked = true;
      blockReason = "CHECKOUT_MISSING_PHONE";
      checkoutGateState = "COLLECT_CUSTOMER_INFO";
      toolCalls = toolCalls.filter(
        (t) => t.name !== "submitOrderToPOS" && t.name !== "requestOrderConfirmation"
      );
      replyTextHindi = `जी, ${effectiveOrderType === "PICKUP" ? "Self Pickup" : "Delivery"} के लिए आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?`;
      displayText = `${effectiveOrderType === "PICKUP" ? "Self Pickup" : "Delivery"}: आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?`;
      moodOverride = "speaking";
    } else if (missingDeliveryLocation) {
      transitionBlocked = true;
      blockReason = "CHECKOUT_MISSING_DELIVERY_LOCATION";
      checkoutGateState = "COLLECT_CUSTOMER_INFO";
      toolCalls = toolCalls.filter(
        (t) => t.name !== "submitOrderToPOS" && t.name !== "requestOrderConfirmation"
      );
      if (!customerContext.hasDeliveryGps && !hasTool("requestDeliveryLocation")) {
        toolCalls.push({ name: "requestDeliveryLocation", args: {} });
      }
      replyTextHindi =
        "डिलीवरी के लिए कृपया 'Detect My Location' दबाएं और अपना पूरा पता बताएं जी। या आप Self Pickup / Dine-In चुन सकते हैं।";
      displayText = replyTextHindi;
      moodOverride = "speaking";
    } else if (!nextPreferredPayment) {
      // ALL order details collected — explicitly ask payment preference (Cash or UPI at counter/delivery)!
      askedPaymentChoice = true;
      checkoutGateState = "COLLECT_CUSTOMER_INFO";
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "submitOrderToPOS" &&
          t.name !== "requestOrderConfirmation" &&
          t.name !== "showOrderSummary"
      );
      replyTextHindi =
        "वेबसाइट पर अभी ऑनलाइन पेमेंट नहीं है — काउंटर (या डिलीवरी) पर आप Cash देंगे या UPI?";
      displayText = replyTextHindi;
      quickChipsOverride = buildPaymentChoiceChips(hasValidPhone);
      moodOverride = "speaking";
    } else if (spokenPayment || isConfirmingExistingPhone) {
      // Payment preference JUST answered (or phone confirmed with payment already set) -> advance straight to FINAL_SUMMARY!
      checkoutGateState = "FINAL_SUMMARY";
      hasSeenSummary = true;
      if (!hasTool("showOrderSummary")) {
        toolCalls.push({ name: "showOrderSummary", args: {} });
      }
      if (!hasTool("requestOrderConfirmation")) {
        toolCalls.push({ name: "requestOrderConfirmation", args: { summaryReadBack: true } });
      }
      const phoneReadback =
        hasValidPhone && effectivePhone
          ? `, नंबर ${formatPhoneForSpeech(effectivePhone)}`
          : "";
      replyTextHindi = `फाइनल बिल: कुल ${grandTotal} रुपये (5% GST सहित), ${effectiveOrderType}${phoneReadback}, पेमेंट ${paymentLabelHindi}। क्या ऑर्डर कन्फ़र्म कर दूँ?`;
      displayText = replyTextHindi;
      moodOverride = "speaking";
    }
  }

  if (!forcedConfirmSubmit && !checkoutGateState && (attemptedSubmit || isDryRunConfirmResponse)) {
    const canSubmit =
      previousState === "FINAL_SUMMARY" &&
      hasSeenSummary === true &&
      cartSnapshot.length > 0 &&
      confirmedIntent;

    if (!canSubmit) {
      transitionBlocked = true;
      blockReason =
        previousState !== "FINAL_SUMMARY" || !hasSeenSummary
          ? "ORDER_SUBMITTED_BLOCKED_SUMMARY_SKIPPED"
          : cartSnapshot.length === 0
            ? "ORDER_SUBMITTED_BLOCKED_EMPTY_CART"
            : "ORDER_SUBMITTED_BLOCKED_NO_CONFIRM";

      toolCalls = toolCalls.filter((t) => t.name !== "submitOrderToPOS");
      if (cartSnapshot.length > 0 && !hasTool("showOrderSummary")) {
        toolCalls.push({ name: "showOrderSummary", args: {} });
      }
      if (cartSnapshot.length > 0 && !hasTool("requestOrderConfirmation")) {
        toolCalls.push({
          name: "requestOrderConfirmation",
          args: { summaryReadBack: true },
        });
      }

      if (cartSnapshot.length > 0) {
        const phoneReadback = hasValidPhone && effectivePhone
          ? `, नंबर ${formatPhoneForSpeech(effectivePhone)}`
          : "";
        replyTextHindi = `कृपया कन्फ़र्म करें जी: ${effectiveOrderType}${phoneReadback}, कुल ${grandTotal} रुपये (5% GST सहित, पेमेंट Cash/UPI काउंटर या डिलीवरी पर)। क्या ऑर्डर भेज दूँ?`;
        displayText = replyTextHindi;
        moodOverride = "speaking";
      } else {
        replyTextHindi =
          "आपका कार्ट अभी खाली है जी! बताइए, क्या ऑर्डर करना चाहेंगे?";
        displayText = replyTextHindi;
        moodOverride = "confused";
      }
    }
  }

  // ── Rule 3: Determine Next State ──
  let nextState: ConversationState = previousState;

  const isCustomerEdit =
    previousState === "FINAL_SUMMARY" &&
    !forcedConfirmSubmit &&
    (hasTool("setCustomerInfo") ||
      hasTool("setOrderType") ||
      EDIT_CUSTOMER_INFO_REGEX.test(transcript));

  const isCartEditFromSummary =
    previousState === "FINAL_SUMMARY" &&
    !forcedConfirmSubmit &&
    (hasTool("filterMenu") ||
      hasTool("openItemOptions") ||
      hasTool("addToCart") ||
      hasTool("removeFromCart") ||
      hasTool("updateCartItem") ||
      EDIT_CART_REGEX.test(transcript));

  const hasValidSubmittedOrder =
    forcedConfirmSubmit ||
    (!transitionBlocked &&
      (hasTool("submitOrderToPOS") || isDryRunConfirmResponse) &&
      previousState === "FINAL_SUMMARY" &&
      hasSeenSummary === true &&
      confirmedIntent);

  if (hasValidSubmittedOrder) {
    nextState = "ORDER_SUBMITTED";
  } else if (checkoutGateState) {
    nextState = checkoutGateState;
    if (checkoutGateState !== "FINAL_SUMMARY") {
      hasSeenSummary = false;
    }
  } else if (
    !transitionBlocked &&
    (hasTool("showOrderSummary") || hasTool("requestOrderConfirmation")) &&
    cartSnapshot.length > 0
  ) {
    nextState = "FINAL_SUMMARY";
    hasSeenSummary = true;
    const phoneReadback = hasValidPhone && effectivePhone
      ? `, नंबर ${formatPhoneForSpeech(effectivePhone)}`
      : "";
    replyTextHindi = `फाइनल बिल: कुल ${grandTotal} रुपये (5% GST सहित), ${effectiveOrderType}${phoneReadback}, पेमेंट ${paymentLabelHindi}। क्या ऑर्डर कन्फ़र्म कर दूँ?`;
    displayText = replyTextHindi;
  } else if (
    transitionBlocked &&
    (blockReason === "ORDER_SUBMITTED_BLOCKED_SUMMARY_SKIPPED" ||
      blockReason === "ORDER_SUBMITTED_BLOCKED_NO_CONFIRM") &&
    cartSnapshot.length > 0
  ) {
    nextState = "FINAL_SUMMARY";
    hasSeenSummary = true;
  } else if (isCustomerEdit) {
    // Edit loop: FINAL_SUMMARY -> COLLECT_CUSTOMER_INFO (reset hasSeenSummary!)
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
  } else if (isCartEditFromSummary) {
    // Edit loop: FINAL_SUMMARY -> BROWSING (or CART_UPDATED/ITEM_CUSTOMIZATION) (reset hasSeenSummary!)
    hasSeenSummary = false;
    if (forcedCustomization || hasTool("openItemOptions")) {
      nextState = "ITEM_CUSTOMIZATION";
    } else if (hasTool("addToCart")) {
      nextState = "CART_UPDATED";
    } else {
      nextState = "BROWSING";
    }
  } else if (forcedCustomization || hasTool("openItemOptions")) {
    nextState = "ITEM_CUSTOMIZATION";
    hasSeenSummary = false;
  } else if (hasTool("addToCart")) {
    // Auto-skip ITEM_CUSTOMIZATION for no-variant items OR after customization completes
    nextState = "CART_UPDATED";
    hasSeenSummary = false;
  } else if (hasTool("filterMenu") || EDIT_CART_REGEX.test(transcript)) {
    // Multi-item loop: CART_UPDATED -> BROWSING (also GREETING -> BROWSING)
    nextState = "BROWSING";
    hasSeenSummary = false;
  } else if (hasTool("removeFromCart") || hasTool("updateCartItem")) {
    nextState = "CART_UPDATED";
    hasSeenSummary = false;
  } else if (hasTool("setOrderType")) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
    if (effectiveOrderType === "PICKUP" && !hasValidPhone) {
      replyTextHindi =
        "जी, Self Pickup सेट कर दिया है। आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?";
      displayText = replyTextHindi;
    } else if (effectiveOrderType === "DELIVERY" && (!hasValidPhone || missingDeliveryLocation)) {
      replyTextHindi =
        "जी, Home Delivery सेट कर दिया है। कृपया अपनी GPS लोकेशन, पता, नाम और 10 अंकों का फ़ोन नंबर बताएं।";
      displayText = replyTextHindi;
    } else if (effectiveOrderType === "DINE_IN" && !customerContext.name) {
      replyTextHindi =
        "जी, Dine-In सेट कर दिया है। क्या आपका नाम बता सकते हैं? (फ़ोन नंबर Dine-In के लिए optional है।)";
      displayText = replyTextHindi;
    }
  } else if (hasTool("setCustomerInfo") || hasTool("requestDeliveryLocation")) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
    if (isNewOrChangedPhone) {
      quickChipsOverride = PHONE_CONFIRM_CHIPS;
    } else if (missingPhoneForOrderType && !toolCalls.find((t) => t.name === "setCustomerInfo")?.args.phone) {
      replyTextHindi = `जी, ${effectiveOrderType === "PICKUP" ? "Self Pickup" : "Delivery"} सेट कर दिया है। आपका नाम और 10 अंकों का फ़ोन नंबर क्या है?`;
      displayText = replyTextHindi;
    } else if (cartSnapshot.length > 0 && !askedPaymentChoice && !nextPreferredPayment && effectiveOrderType && !missingDeliveryLocation) {
      replyTextHindi =
        "वेबसाइट पर अभी ऑनलाइन पेमेंट नहीं है — काउंटर (या डिलीवरी) पर आप Cash देंगे या UPI?";
      displayText = replyTextHindi;
      quickChipsOverride = buildPaymentChoiceChips(hasValidPhone);
    } else if (cartSnapshot.length === 0 && effectiveOrderType === "DINE_IN") {
      replyTextHindi =
        "जी, Dine-In सेट कर दिया है! बताइए, आप क्या ऑर्डर करना पसंद करेंगे — Pizza, Burger या Drinks?";
      displayText = replyTextHindi;
      quickChipsOverride = buildCategoryChips(menuContext, false);
    }
  } else if (CHECKOUT_INTENT_REGEX.test(transcript) && cartSnapshot.length > 0) {
    nextState = effectiveOrderType ? "COLLECT_CUSTOMER_INFO" : "CHECKOUT_TYPE";
    hasSeenSummary = false;
  } else if (previousState === "ORDER_SUBMITTED") {
    nextState = "ORDER_SUBMITTED";
  } else if (request.history.length === 0 && toolCalls.length === 0) {
    nextState = "GREETING";
  }

  if (nextState === "ITEM_CUSTOMIZATION") {
    const openCall = toolCalls.find((t) => t.name === "openItemOptions");
    if (openCall) {
      nextActiveItemId = openCall.args.menuItemId;
      nextActiveItemName = openCall.args.itemName;
    }
  } else if (nextState === "CART_UPDATED" || nextState === "ORDER_SUBMITTED" || nextState === "FINAL_SUMMARY" || nextState === "CHECKOUT_TYPE") {
    nextActiveItemId = undefined;
    nextActiveItemName = undefined;
    nextPendingAddOnNames = undefined;
  } else if (nextState === "BROWSING" && hasTool("filterMenu")) {
    nextActiveItemId = undefined;
    nextActiveItemName = undefined;
    nextPendingAddOnNames = undefined;
  }

  // Enforce ALLOWED_TRANSITIONS strictly as final safety check
  if (!isTransitionAllowed(previousState, nextState)) {
    transitionBlocked = true;
    blockReason = blockReason ?? `ILLEGAL_TRANSITION:${previousState}->${nextState}`;
    nextState = previousState;
  }

  // ── Rule 4: Derive State-Driven Mood & Quick Chips ──
  const activeItemObj = nextActiveItemId
    ? menuContext.items.find((i) => i.id === nextActiveItemId)
    : undefined;
  const defaults = getStateDefaults(nextState, {
    cartCount: cartSnapshot.length + (hasTool("addToCart") ? 1 : 0),
    hasOrderType: Boolean(effectiveOrderType),
    orderType: effectiveOrderType,
    hasDeliveryGps: customerContext.hasDeliveryGps,
    menuContext,
    activeItem: activeItemObj,
  });

  const finalMood: MascotMood =
    moodOverride ??
    (input.response.mood === "confused" || input.response.mood === "error_offline"
      ? input.response.mood
      : defaults.mood);

  const finalQuickChips: MascotQuickChip[] =
    nextState === "ORDER_SUBMITTED"
      ? []
      : quickChipsOverride ??
        (defaults.quickChips.length > 0
          ? defaults.quickChips
          : input.response.quickChips);

  const needsConfirmation =
    nextState === "FINAL_SUMMARY"
      ? true
      : nextState === "ORDER_SUBMITTED"
        ? false
        : input.response.needsConfirmation;

  // Deduplicate duplicate zero-arg tools (e.g. requestDeliveryLocation / showOrderSummary)
  const seenSingleton = new Set<string>();
  const dedupedToolCalls: MascotToolCall[] = [];
  for (const tc of toolCalls) {
    if (
      tc.name === "requestDeliveryLocation" ||
      tc.name === "showOrderSummary" ||
      tc.name === "requestOrderConfirmation"
    ) {
      if (seenSingleton.has(tc.name)) continue;
      seenSingleton.add(tc.name);
    }
    dedupedToolCalls.push(tc);
  }
  toolCalls = dedupedToolCalls;

  return {
    previousState,
    nextState,
    hasSeenSummary,
    activeItemId: nextActiveItemId,
    activeItemName: nextActiveItemName,
    pendingAddOnNames: nextPendingAddOnNames,
    preferredPayment: nextPreferredPayment,
    transitionBlocked,
    blockReason,
    response: {
      ...input.response,
      replyTextHindi,
      displayText,
      mood: finalMood,
      toolCalls,
      quickChips: finalQuickChips.slice(0, 4),
      needsConfirmation,
    },
  };
}
