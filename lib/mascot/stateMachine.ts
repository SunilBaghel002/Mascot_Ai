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
import {
  buildInvalidPhoneReplyHindi,
  formatPhoneForSpeech,
  normalizeHindiPhoneNumber,
} from "./normalizer";
import { INDIAN_MOBILE_REGEX, type ConversationState } from "./schemas";
import synonyms from "./synonyms.json";
import {
  findLiveAddOn,
  hasExplicitConfirmIntent,
  isAvailabilityQuestion,
} from "./toolValidator";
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
    "FINAL_SUMMARY", // Pre-populated cart + details requesting summary directly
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
  ORDER_SUBMITTED: [
    "ORDER_SUBMITTED",
    "GREETING",
    "BROWSING",
    "ITEM_CUSTOMIZATION",
    "CART_UPDATED",
    "CHECKOUT_TYPE",
    "COLLECT_CUSTOMER_INFO",
  ],
};

const EDIT_CUSTOMER_INFO_REGEX =
  /(number\s+galat|galat\s+number|phone\s+galat|change\s+(number|phone|name|address)|edit\s+(number|phone|name|address)|naam\s+(galat|badl|change)|address\s+(galat|badl|change)|नंबर\s+गलत|गलत\s+नंबर|नाम\s+गलत|पता\s+गलत|बदल\s+दो)/i;

const EDIT_CART_REGEX =
  /(aur\s+item|aur\s+add|kuch\s+aur|ek\s+aur|hata\s+do|remove|cancel\s+item|pizza\s+dikhao|burger\s+dikhao|menu\s+dikhao|और\s+आइटम|और\s+ऐड|हटा\s+दो|कुछ\s+और)/i;

const REMOVE_INTENT_REGEX =
  /(?:\bremove\b|\bdelete\b|\bhata\s*kar\b|\bhatakar\b|\bhata\s*do\b|\bhatao\b|\bnikaal\s*do\b|\bnikal\s*do\b|हटाकर|हटा\s*कर|हटा\s*दो|हटाओ|निकाल\s*दो|रिमूव|डिलीट)/i;

const CHECKOUT_INTENT_REGEX =
  /(check\s*-?\s*out|bas\s+itna\s+hi|bas\s+ho\s+gaya|ho\s+gaya|bill\s*(dikhao|batao|banao|do)?|order\s*(place|kar\s*do|confirm)|बस\s*इतना\s*ही|बस\s*हो\s*गया|बिल|चेक\s*आउट)/i;

const PAYMENT_CASH_REGEX = /(^|\s)(cash|cod|cash\s+on\s+delivery|कैश)(\s|$|[,.!?।])/i;
const PAYMENT_UPI_REGEX = /(^|\s)(upi|gpay|google\s*pay|phonepe|paytm|यूपीआई)(\s|$|[,.!?।])/i;

const PHONE_CONFIRM_REGEX =
  /(number\s*(ye\s*)?sahi|sahi\s+hai|bilkul\s+sahi|thik\s+hai|theek\s+hai|haan|hanji|yes|ok|okay|नंबर\s*(ये\s*)?सही|सही\s*है|ठीक\s*है|हाँ|हांजी)/i;

const DELIVERY_FEE_QUESTION_REGEX =
  /(delivery\s*(charge|fee|cost|kitn|lagega|hai\s*kya)|shipping\s*(charge|fee)|डिलीवरी\s*(चार्ज|फ़ीस|फीस|चार्जेस|कितना|लगेगा|पैसा|रुपये))/i;

const LOCATION_SHARED_REGEX =
  /(?:location|लोकेशन|gps|address|पता)\s*(?:भी\s*)?(?:daal|dal|de|share|detect|set|bhej|ho\s*gayi|di\s*hai|डाल|दे|भेज|डिटेक्ट|सेट|हो\s*गई|दी\s*है)/i;

function detectPaymentPreference(transcript: string): PreferredPaymentMethod | undefined {
  const lower = transcript.trim().toLowerCase();
  if (/(online|website|abhi\s+pay|razorpay|\?)/i.test(lower)) return undefined;
  if (PAYMENT_CASH_REGEX.test(lower)) return "CASH";
  if (PAYMENT_UPI_REGEX.test(lower)) return "UPI";
  return undefined;
}

function getPaymentVenueHindi(
  orderType: MascotChatRequest["customerContext"]["orderType"]
): string {
  if (orderType === "DELIVERY") return "डिलीवरी पर";
  if (orderType === "DINE_IN" || orderType === "PICKUP") return "काउंटर पर";
  return "काउंटर या डिलीवरी पर";
}

function buildPaymentAskHindi(
  orderType: MascotChatRequest["customerContext"]["orderType"]
): string {
  if (orderType === "DELIVERY") {
    return "वेबसाइट पर अभी ऑनलाइन पेमेंट नहीं है — डिलीवरी के समय आप Cash on Delivery देंगे या UPI?";
  }
  if (orderType === "DINE_IN" || orderType === "PICKUP") {
    return "वेबसाइट पर अभी ऑनलाइन पेमेंट नहीं है — काउंटर पर आप Cash देंगे या UPI?";
  }
  return "वेबसाइट पर अभी ऑनलाइन पेमेंट नहीं है — ऑर्डर के समय आप Cash देंगे या UPI?";
}

function buildPaymentChoiceChips(
  hasPhone: boolean,
  orderType: MascotChatRequest["customerContext"]["orderType"]
): MascotQuickChip[] {
  const cashLabel =
    orderType === "DELIVERY"
      ? "💵 Cash on Delivery"
      : orderType === "DINE_IN" || orderType === "PICKUP"
        ? "💵 Cash (Counter)"
        : "💵 Cash";
  const upiLabel =
    orderType === "DELIVERY"
      ? "📱 UPI on Delivery"
      : orderType === "DINE_IN" || orderType === "PICKUP"
        ? "📱 UPI (Counter)"
        : "📱 UPI";

  return hasPhone
    ? [
        { id: "sm-pay-cash", label: cashLabel, value: "Cash se pay karunga" },
        { id: "sm-pay-upi", label: upiLabel, value: "UPI se pay karunga" },
        { id: "sm-pay-edit", label: "✏️ Number Edit Karo", value: "Number galat hai" },
      ]
    : [
        { id: "sm-pay-cash", label: cashLabel, value: "Cash se pay karunga" },
        { id: "sm-pay-upi", label: upiLabel, value: "UPI se pay karunga" },
        { id: "sm-pay-more", label: "➕ Aur Item Add Karo", value: "Aur item add karo" },
      ];
}

function formatLiveCategoryNames(menuContext: LiveMenuContext | undefined): string {
  const names = (menuContext?.categories ?? []).map((c) => c.name).filter(Boolean);
  if (names.length === 0) return "हमारे लाइव मेनू";
  if (names.length === 1) return names[0]!;
  return `${names.slice(0, -1).join(", ")} या ${names[names.length - 1]}`;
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

export type CustomerModalField = "name" | "phone" | "address" | "gps";

export interface EvaluateTransitionResult {
  previousState: ConversationState;
  nextState: ConversationState;
  hasSeenSummary: boolean;
  activeItemId?: string;
  activeItemName?: string;
  pendingAddOnNames?: string[];
  preferredPayment?: PreferredPaymentMethod;
  requestCustomerModal?: boolean;
  customerModalFields?: CustomerModalField[];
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
 * Returns true if an add-on name in the transcript is explicitly negated or being removed
 * (e.g. "Cheesy Dip को हटाकर", "without Extra Cheese", "bina dip").
 */
function isAddOnNegatedInTranscript(transcript: string, addOnName: string): boolean {
  const escaped = addOnName
    .trim()
    .toLowerCase()
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (!escaped) return false;
  const lower = transcript.toLowerCase();
  const afterNeg = new RegExp(
    `${escaped}.{0,18}(?:hata\\s*kar|hatakar|hata\\s*do|hatao|remove|delete|nahi|nahin|mat|हटाकर|हटा\\s*कर|हटा\\s*दो|हटाओ|नहीं|मत|बिना)`,
    "i"
  );
  const beforeNeg = new RegExp(
    `(?:without|no|bina|remove|delete|hata|nahi|mat|बिना|हटा|नहीं|मत)\\s+(?:any\\s+|the\\s+)?${escaped}`,
    "i"
  );
  return afterNeg.test(lower) || beforeNeg.test(lower);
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
  const result = matchSpokenAddOnsCore(transcript, combinedText, allowed);
  // Drop any add-on explicitly negated/removed in the user's actual utterance
  return result.filter((a) => !isAddOnNegatedInTranscript(transcript, a.name));
}

function matchSpokenAddOnsCore(
  transcript: string,
  combinedText: string,
  allowed: MenuContextItem["addOns"]
): Array<{ id: string; name: string; price: number; quantity: number }> {
  const negativeAddon = /(bina|no\s+add|without\s+add|skip\s+add|koi\s+add.*nahi|बिना\s+किसी)/i.test(
    transcript
  );
  if (negativeAddon) return [];

  const matched = new Map<string, { id: string; name: string; price: number; quantity: number }>();

  // Strip dip phrases before checking Extra Cheese so "cheesy dip" NEVER triggers Extra Cheese!
  const textWithoutDips = combinedText.replace(/\b(cheesy|cheese)\s+dip\b/gi, " ");

  for (const addon of allowed) {
    const aName = addon.name.toLowerCase();
    if (combinedText.includes(aName)) {
      matched.set(addon.id, { id: addon.id, name: addon.name, price: addon.price, quantity: 1 });
      continue;
    }

    for (const [canonical, aliases] of Object.entries(synonyms.addons)) {
      const canonicalClean = canonical.replace(/_/g, " ");
      const isThisAddon =
        canonical === "extra_cheese"
          ? aName.includes("extra cheese")
          : aName.includes(canonicalClean);
      if (!isThisAddon) continue;

      const haystack = canonical === "extra_cheese" ? textWithoutDips : combinedText;
      if (aliases.some((alias) => haystack.includes(alias.toLowerCase()))) {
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

  // Check if user is ALSO asking which add-ons are available in the SAME sentence (Hindi + Hinglish + English)
  const isAskingAddOnsList =
    /(?:kaun[\s-]*kaun\s*se|kya[\s-]*kya|which|what|list|bata|dikha|available|hai\s*kya|कौन[\s-]*कौन|कौन\s*से|क्या[\s-]*क्या|बता|दिखा|उपलब्ध).{0,40}(?:add[\s-]*ons?|toppings?|ऐड[\s-]*ऑन|टॉपिंग)|(?:add[\s-]*ons?|toppings?|ऐड[\s-]*ऑन|टॉपिंग).{0,30}(?:bata|dikha|kaun|kya|available|list|hai|बता|दिखा|कौन|क्या|उपलब्ध|हैं)/i.test(
      transcript
    );
  const buildAddOnListSnippet = (item: MenuContextItem, variantName?: string | null): string => {
    const list = getAddOnsForVariant(item, variantName);
    if (list.length === 0) return "इस आइटम पर अलग से add-ons नहीं हैं।";
    const formatted = list.slice(0, 5).map((a) => `${a.name} ₹${a.price}`).join(", ");
    return `इसके add-ons हैं: ${formatted} — कोई जोड़ें?`;
  };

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
      const trailingPrompt = isAskingAddOnsList
        ? buildAddOnListSnippet(candidateItem, matchedVariant.name)
        : "कुछ और जोड़ें या checkout करें?";
      replyTextHindi = `जी, ${quantity} ${candidateItem.name} (${matchedVariant.name})${addOnText} कार्ट में जोड़ दिया गया है (${lineTotal} रुपये)। ${trailingPrompt}`;
      displayText = replyTextHindi;
      moodOverride = "happy_cart";
      if (isAskingAddOnsList) {
        const availableAos = getAddOnsForVariant(candidateItem, matchedVariant.name);
        quickChipsOverride = [
          ...availableAos.slice(0, 3).map((a) => ({
            id: `sm-ao-list-${a.id}`,
            label: `+ ${a.name} ₹${a.price}`,
            value: `${a.name} add kar do`,
          })),
          { id: "sm-ao-co", label: "Checkout", value: "Bas itna hi, checkout kar do" },
        ];
      }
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

  // ── Rule 0A-Pre: In-Place Add-On Upgrade on Existing Cart Item (ZERO duplicate pizzas!) ──
  // e.g. cart has 1× Margherita (Medium), user says "एक extra cheese और एक cheesy dip कर दीजिए":
  // upgrade that existing cart line via removeFromCart + merged addToCart instead of adding a 2nd pizza!
  const isRemoveIntentPre = REMOVE_INTENT_REGEX.test(transcript);
  const explicitAnotherItemRegex =
    /(?:\b(?:ek\s+aur|another|one\s+more|second|2nd|dusra|doosra|new\s+pizza|new\s+burger|aur\s+ek\s+(?:pizza|burger|margherita|farmhouse|paneer|coke|coffee|drink))\b|एक\s+और|दूसरा|और\s+एक\s+(?:पिज़्ज़ा|पिज्जा|बर्गर|कोक))/i;
  if (!isRemoveIntentPre && !explicitAnotherItemRegex.test(transcript) && cartSnapshot.length > 0) {
    const dupAddCall = toolCalls.find((t) => t.name === "addToCart");
    if (dupAddCall && (dupAddCall.args.addOns?.length ?? 0) > 0) {
      // Did the user name the base dish itself (e.g. "1 more Margherita with cheese") OR purely add-ons?
      const txLower = transcript.toLowerCase();
      const mentionsBaseDish =
        txLower.includes(dupAddCall.args.itemName.toLowerCase()) ||
        /(?:\bpizza\b|\bburger\b|\bmargherita\b|\bfarmhouse\b|\bpaneer\b|पिज़्ज़ा|पिज्जा|बर्गर|मार्गरीटा)/i.test(
          transcript
        );
      if (!mentionsBaseDish) {
        const existingLine = [...cartSnapshot].reverse().find(
          (ci) =>
            ci.menuItemId === dupAddCall.args.menuItemId &&
            (!dupAddCall.args.variantId || ci.variantId === dupAddCall.args.variantId)
        );
        if (existingLine) {
          const mergedMap = new Map<string, { id: string; name: string; price: number; quantity: number }>();
          for (const oldAo of existingLine.addOns) {
            mergedMap.set(oldAo.id, { ...oldAo });
          }
          const newlyAddedNames: string[] = [];
          for (const newAo of dupAddCall.args.addOns ?? []) {
            if (!mergedMap.has(newAo.id)) {
              mergedMap.set(newAo.id, { ...newAo });
              newlyAddedNames.push(`${newAo.name} ₹${newAo.price}`);
            }
          }
          if (newlyAddedNames.length > 0) {
            const mergedAddOns = Array.from(mergedMap.values());
            const addOnSum = mergedAddOns.reduce((s, a) => s + a.price * a.quantity, 0);
            const updatedLineTotal = (existingLine.unitPrice + addOnSum) * existingLine.quantity;
            const currentOtherTotal = cartSnapshot
              .filter((c) => c.cartItemId !== existingLine.cartItemId)
              .reduce((s, c) => s + c.totalPrice, 0);
            const newSubtotal = currentOtherTotal + updatedLineTotal;

            toolCalls = [
              { name: "removeFromCart", args: { cartItemId: existingLine.cartItemId } },
              {
                name: "addToCart",
                args: {
                  menuItemId: existingLine.menuItemId,
                  itemName: existingLine.name,
                  ...(existingLine.variantId ? { variantId: existingLine.variantId } : {}),
                  ...(existingLine.variantName ? { variantName: existingLine.variantName } : {}),
                  addOns: mergedAddOns,
                  quantity: existingLine.quantity,
                  authoritativeUnitPrice: existingLine.unitPrice,
                },
              },
            ];
            const varLabel = existingLine.variantName ? ` (${existingLine.variantName})` : "";
            replyTextHindi = `जी, आपके ${existingLine.name}${varLabel} में ${newlyAddedNames.join(" और ")} जोड़ दिया गया है (नया कुल ${newSubtotal} रुपये)। कुछ और चाहिए या checkout करें?`;
            displayText = replyTextHindi;
            moodOverride = "happy_cart";
            nextActiveItemId = undefined;
            nextActiveItemName = undefined;
            nextPendingAddOnNames = undefined;
          }
        }
      }
    }
  }

  // Also append real live add-ons list whenever user asks about add-ons on addToCart OR filterMenu (compound sentence!)
  if (isAskingAddOnsList && !/add[\s-]*on/i.test(replyTextHindi)) {
    const addedCall = toolCalls.find((t) => t.name === "addToCart");
    const filterCall = toolCalls.find((t) => t.name === "filterMenu");
    const dbAdded = addedCall
      ? menuContext.items.find((i) => i.id === addedCall.args.menuItemId)
      : filterCall?.args.categorySlug
        ? menuContext.items.find(
            (i) =>
              i.categorySlug.toLowerCase() === filterCall.args.categorySlug?.toLowerCase() &&
              i.addOns.length > 0
          )
        : menuContext.items.find((i) => i.addOns.length > 0);
    if (dbAdded && dbAdded.addOns.length > 0) {
      const requestedVariant = addedCall?.args.variantName ?? (matchSpokenVariant(transcript, dbAdded)?.name ?? null);
      const snippet = buildAddOnListSnippet(dbAdded, requestedVariant);
      replyTextHindi = `${replyTextHindi.replace(/\s*(?:कुछ और जोड़ें या checkout करें|आप क्या लेना पसंद करेंगे)\??$/i, "").trim()} ${snippet}`;
      displayText = replyTextHindi;
      const availableAos = getAddOnsForVariant(dbAdded, requestedVariant);
      if (availableAos.length > 0) {
        quickChipsOverride = [
          ...availableAos.slice(0, 3).map((a) => ({
            id: `sm-ao-cmp-${a.id}`,
            label: `+ ${a.name} ₹${a.price}`,
            value: `${a.name} add kar do`,
          })),
          { id: "sm-ao-cmp-co", label: "Checkout", value: "Bas itna hi, checkout kar do" },
        ];
      }
    }
  }

  // ── Rule 0A: Remove Intent Guard (selective ADD-ON removal + NEVER jump to checkout!) ──
  const isRemoveIntent = REMOVE_INTENT_REGEX.test(transcript);
  if (isRemoveIntent) {
    // Strip any accidental checkout/summary/order tools!
    toolCalls = toolCalls.filter(
      (t) =>
        t.name !== "showOrderSummary" &&
        t.name !== "requestOrderConfirmation" &&
        t.name !== "submitOrderToPOS" &&
        t.name !== "addToCart"
    );
    hasSeenSummary = false;

    // 1) Check if user is asking to remove ONLY an ADD-ON (e.g. "pizza aur cheesy dip rehne do, extra cheese hata do")
    let handledAddonRemoval = false;
    const lowerTx = transcript.toLowerCase();
    for (const cartItem of cartSnapshot) {
      if (!cartItem.addOns || cartItem.addOns.length === 0) continue;

      const toRemove = cartItem.addOns.filter((ao) => {
        const aoLower = ao.name.toLowerCase();
        const escaped = aoLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        // Ignore if user explicitly said "keep this add-on" ("Cheesy Dip rehne do / रहने दो / keep / mat hata")
        const keepPattern = new RegExp(
          `${escaped}\\s*(?:ko\\s*)?(?:vaise\\s+hi\\s+|waise\\s+hi\\s+)?(?:rehne\\s*do|rahne\\s*do|chhod\\s*do|keep|mat\\s+hata|रहने\\s*दो|वैसे\\s*ही|छोड़\\s*दो|मत\\s+हटा)`,
          "i"
        );
        if (keepPattern.test(lowerTx)) return false;

        // Match if explicitly mentioned in the removal utterance
        const removePattern = new RegExp(
          `${escaped}.{0,25}(?:remove|delete|hata|nikaal|nikal|हटा|निकाल|रिमूव|डिलीट)|(?:remove|delete|hata|nikaal|nikal|हटा|निकाल)\\s+(?:the\\s+)?${escaped}`,
          "i"
        );
        return removePattern.test(lowerTx) || (lowerTx.includes(aoLower) && !keepPattern.test(lowerTx));
      });

      if (toRemove.length > 0 && toRemove.length <= cartItem.addOns.length) {
        const removeIds = new Set(toRemove.map((a) => a.id));
        const remainingAddOns = cartItem.addOns.filter((a) => !removeIds.has(a.id));
        const dbItem = menuContext.items.find((i) => i.id === cartItem.menuItemId);
        const dbVariant = cartItem.variantId
          ? dbItem?.variants.find((v) => v.id === cartItem.variantId)
          : undefined;
        const authoritativeUnitPrice =
          dbVariant?.price ?? dbItem?.displayPrice ?? cartItem.unitPrice;
        const remainingAddOnsTotal = remainingAddOns.reduce(
          (sum, a) => sum + a.price * a.quantity,
          0
        );
        const newLineTotal =
          (authoritativeUnitPrice + remainingAddOnsTotal) * cartItem.quantity;

        toolCalls = [
          { name: "removeFromCart", args: { cartItemId: cartItem.cartItemId } },
          {
            name: "addToCart",
            args: {
              menuItemId: cartItem.menuItemId,
              itemName: cartItem.name,
              ...(cartItem.variantId ? { variantId: cartItem.variantId } : {}),
              ...(cartItem.variantName ? { variantName: cartItem.variantName } : {}),
              addOns: remainingAddOns.map((a) => ({ ...a })),
              quantity: cartItem.quantity,
              authoritativeUnitPrice,
            },
          },
        ];
        const removedNames = toRemove.map((a) => a.name).join(", ");
        const keptNames = remainingAddOns.map((a) => a.name).join(", ");
        const variantLabel = cartItem.variantName ? ` (${cartItem.variantName})` : "";
        replyTextHindi = keptNames
          ? `जी, ${cartItem.name}${variantLabel} से ${removedNames} हटा दिया है — ${keptNames} वैसे ही रखा है (कुल ${newLineTotal} रुपये)।`
          : `जी, ${cartItem.name}${variantLabel} से ${removedNames} हटा दिया है, आइटम कार्ट में है (कुल ${newLineTotal} रुपये)।`;
        displayText = replyTextHindi;
        moodOverride = "happy_cart";
        quickChipsOverride = [
          { id: "rm-ao-checkout", label: "✅ Checkout", value: "Bas itna hi, checkout kar do" },
          ...buildCategoryChips(menuContext, false).slice(0, 3),
        ];
        handledAddonRemoval = true;
        break;
      }
    }

    if (!handledAddonRemoval && !hasTool("removeFromCart") && !hasTool("updateCartItem")) {
      if (cartSnapshot.length === 0) {
        replyTextHindi = "आपका कार्ट अभी खाली है जी, हटाने के लिए कोई आइटम नहीं है।";
        displayText = replyTextHindi;
        moodOverride = "speaking";
        quickChipsOverride = buildCategoryChips(menuContext, false);
      } else if (cartSnapshot.length === 1) {
        const sole = cartSnapshot[0]!;
        toolCalls.push({
          name: "removeFromCart",
          args: { cartItemId: sole.cartItemId },
        });
        replyTextHindi = `जी, ${sole.name}${sole.variantName ? ` (${sole.variantName})` : ""} कार्ट से हटा दिया गया है। कुछ और जोड़ना चाहेंगे?`;
        displayText = replyTextHindi;
        moodOverride = "speaking";
        quickChipsOverride = buildCategoryChips(menuContext, false);
      } else {
        // 2+ items in cart and ambiguous "इसे remove कर दो" -> ASK which item with quick chips!
        const listed = cartSnapshot
          .slice(0, 4)
          .map((c, idx) => `${idx + 1}) ${c.name}${c.variantName ? ` (${c.variantName})` : ""}`)
          .join(", ");
        replyTextHindi = `आपके कार्ट में ये आइटम्स हैं: ${listed}। इनमें से कौन सा हटाना चाहेंगे जी?`;
        displayText = replyTextHindi;
        moodOverride = "confused";
        quickChipsOverride = cartSnapshot.slice(0, 4).map((c) => ({
          id: `rm-${c.cartItemId}`,
          label: `🗑️ ${c.name}${c.variantName ? ` (${c.variantName})` : ""}`,
          value: `${c.name}${c.variantName ? ` ${c.variantName}` : ""} remove kar do`,
        }));
      }
    }
  }

  // ── Rule 0A: Cart-Status Verification ("क्या आपने burger में cheese slice add कर दी थी?") ──
  const isCartStatusAsk =
    /(?:kya\s+aapne|add\s+kar\s+di\s+thi|add\s+ki\s+thi|add\s+hua\s+kya|jod\s+diya\s+tha|laga\s+di\s+thi|क्या\s+आपने|ऐड\s+कर\s+दी|जोड़\s+दी\s+थी|कर\s+दी\s+थी|लग\s+गई\s+थी|जुड़\s+गया\s+क्या)/i.test(
      transcript
    );
  if (isCartStatusAsk && cartSnapshot.length > 0 && !hasTool("addToCart") && !hasTool("modifyCartItemAddOns")) {
    let matchedAddOn: ReturnType<typeof findLiveAddOn> = null;
    for (const item of menuContext.items) {
      for (const ao of item.addOns) {
        if (transcript.toLowerCase().includes(ao.name.toLowerCase())) {
          matchedAddOn = findLiveAddOn(menuContext, ao.name);
          break;
        }
      }
      if (matchedAddOn) break;
    }
    if (matchedAddOn) {
      const aoLower = matchedAddOn.addOn.name.toLowerCase();
      const targetCartLine =
        [...cartSnapshot].reverse().find((ci) => {
          const nameLow = ci.name.toLowerCase();
          return (
            (/burger|बर्गर/i.test(transcript) && nameLow.includes("burger")) ||
            (/pizza|पिज़्ज़ा|पिज्जा/i.test(transcript) && nameLow.includes("pizza")) ||
            ci.addOns.some((a) => a.name.toLowerCase().includes(aoLower))
          );
        }) ?? cartSnapshot[cartSnapshot.length - 1]!;
      const alreadyAdded = targetCartLine.addOns.some((a) =>
        a.name.toLowerCase().includes(aoLower)
      );
      if (alreadyAdded) {
        replyTextHindi = `हाँ जी, ${targetCartLine.name} में ${matchedAddOn.addOn.name} जुड़ चुकी है!`;
        displayText = replyTextHindi;
        moodOverride = "happy_cart";
      } else {
        replyTextHindi = `सॉरी जी, ${targetCartLine.name} में ${matchedAddOn.addOn.name} नहीं जुड़ी थी। क्या अभी जोड़ दूँ?`;
        displayText = replyTextHindi;
        moodOverride = "confused";
        quickChipsOverride = [
          {
            id: `fix-add-ao-${matchedAddOn.addOn.id}`,
            label: `+ ${matchedAddOn.addOn.name}`,
            value: `${targetCartLine.name} mein ${matchedAddOn.addOn.name} add kar do`,
          },
          { id: "fix-ao-no", label: "Rehne Do", value: "Rehne do, checkout karo" },
        ];
      }
    }
  }

  // ── Rule 0B: Availability Question Guard (check live add-ons + items accurately!) ──
  const isPureAvailabilityAsk =
    !isCartStatusAsk && !isRemoveIntent && isAvailabilityQuestion(transcript);
  if (isPureAvailabilityAsk && !hasTool("addToCart") && !hasTool("filterMenu")) {
    // Check if the user is asking about a live add-on (e.g. "cheesy dip nahi hai kya?")
    let matchedAddOn: ReturnType<typeof findLiveAddOn> = null;
    for (const item of menuContext.items) {
      for (const ao of item.addOns) {
        if (transcript.toLowerCase().includes(ao.name.toLowerCase())) {
          matchedAddOn = findLiveAddOn(menuContext, ao.name);
          break;
        }
      }
      if (matchedAddOn) break;
    }
    if (matchedAddOn) {
      const cleanNames = matchedAddOn.supportedItemNames
        .slice(0, 2)
        .map((n) => n.replace(/^\d+\.\s*/, "").trim());
      const itemsList = cleanNames.join(" / ");
      replyTextHindi = `हाँ जी, ${matchedAddOn.addOn.name} उपलब्ध है! क्या इसे ${itemsList} के साथ जोड़ दूँ?`;
      displayText = replyTextHindi;
      moodOverride = "speaking";
      quickChipsOverride = cleanNames.map((name) => ({
        id: `ao-q-${name.toLowerCase().replace(/\s+/g, "-")}`,
        label: `+ ${name} + ${matchedAddOn.addOn.name}`,
        value: `${name} ke saath ${matchedAddOn.addOn.name} add kar do`,
      }));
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

  const isDeliveryFeeQuestion = DELIVERY_FEE_QUESTION_REGEX.test(transcript);
  const isLocationSharedAck =
    LOCATION_SHARED_REGEX.test(transcript) &&
    (customerContext.hasDeliveryGps || Boolean(effectiveAddress));

  const isCheckoutOrSummaryAttempt =
    !isRemoveIntent &&
    !isPureAvailabilityAsk &&
    (hasTool("showOrderSummary") ||
      hasTool("requestOrderConfirmation") ||
      CHECKOUT_INTENT_REGEX.test(transcript) ||
      isLocationSharedAck);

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

  const paymentVenue = getPaymentVenueHindi(effectiveOrderType);
  const paymentLabelHindi =
    nextPreferredPayment === "UPI"
      ? `UPI (${paymentVenue})`
      : nextPreferredPayment === "CASH"
        ? `Cash (${paymentVenue})`
        : `Cash या UPI (${paymentVenue})`;

  const attemptedSubmit = hasTool("submitOrderToPOS");
  const isDryRunConfirmResponse =
    !attemptedSubmit &&
    input.response.mood === "order_confirmed" &&
    /\[DRY RUN\]|TEST-\d{6}\d+/i.test(input.response.displayText);
  const confirmedIntent = hasExplicitConfirmIntent(transcript);

  // Track whether the frontend should pop open the quick Customer Details modal (voice + typing)
  let requestCustomerModal = false;
  let customerModalFields: CustomerModalField[] = [];
  const openCustomerModal = (fields: CustomerModalField[]) => {
    requestCustomerModal = true;
    customerModalFields = Array.from(new Set(fields));
  };

  // Detect invalid phone attempt in transcript (e.g. "98765432", "5123456789", "paanch do teen...")
  // so invalid numbers NEVER advance out of COLLECT_CUSTOMER_INFO!
  let invalidPhoneBlockCode: string | undefined;
  const looksLikePhoneAttempt =
    /(?:\bnumber\b|\bphone\b|\bmobile\b|नंबर|फ़ोन|मोबाइल)/i.test(transcript) ||
    ((previousState === "COLLECT_CUSTOMER_INFO" || previousState === "CHECKOUT_TYPE") &&
      /(?:\d[\d\s-]{4,}|(?:एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|शून्य|zero|one|two|three|four|five|six|seven|eight|nine|paanch|saat|aath|nau).*(?:एक|दो|तीन|चार|पांच|पाँच|छह|सात|आठ|नौ|शून्य|zero|one|two|three|four|five|six|seven|eight|nine|paanch|saat|aath|nau))/i.test(
        transcript
      ));

  // Also catch cases where Gemini HALLUCINATED/padded digits (e.g. turning user's "98765432" into "9876543210")
  if (
    looksLikePhoneAttempt &&
    !isConfirmingExistingPhone &&
    !/(galat|edit|badl|change|गलत|बदल)/i.test(transcript)
  ) {
    const phoneCheck = normalizeHindiPhoneNumber(transcript);
    const rawNormalizedDigits = phoneCheck.normalized ?? transcript.replace(/\D/g, "");
    const geminiPhoneIsGrounded = Boolean(
      isNewOrChangedPhone &&
        infoToolCall?.args.phone &&
        (phoneCheck.isValid
          ? infoToolCall.args.phone === phoneCheck.normalized
          : rawNormalizedDigits.includes(infoToolCall.args.phone))
    );
    if (
      !geminiPhoneIsGrounded &&
      !phoneCheck.isValid &&
      (phoneCheck.digitCount ?? 0) >= 4
    ) {
      invalidPhoneBlockCode =
        phoneCheck.reason === "TOO_SHORT" || phoneCheck.reason === "TOO_LONG"
          ? "PHONE_INVALID_LENGTH"
          : phoneCheck.reason === "INVALID_START_DIGIT"
            ? "PHONE_INVALID_START"
            : "PHONE_INVALID_FORMAT";
      transitionBlocked = true;
      blockReason = invalidPhoneBlockCode;
      hasSeenSummary = false;
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "setCustomerInfo" &&
          t.name !== "showOrderSummary" &&
          t.name !== "requestOrderConfirmation" &&
          t.name !== "submitOrderToPOS"
      );
      replyTextHindi = buildInvalidPhoneReplyHindi(phoneCheck, effectiveOrderType);
      displayText = replyTextHindi;
      moodOverride = "confused";
      openCustomerModal(["phone"]);
      quickChipsOverride = [
        { id: "phone-retry", label: "Dobara Boloon", value: "Mera number dobara bolta hoon" },
        ...(effectiveOrderType !== "DINE_IN"
          ? [
              {
                id: "phone-dinein-opt",
                label: "Dine-In (Phone Optional)",
                value: "Dine-In kar do",
              },
            ]
          : [
              {
                id: "phone-skip",
                label: "Phone Skip Karo",
                value: "Phone skip kar do",
              },
            ]),
      ];
    }
  }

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

  // Answer delivery-charge questions honestly BEFORE hitting generic summary gate
  if (isDeliveryFeeQuestion && !attemptedSubmit && !isDryRunConfirmResponse) {
    toolCalls = toolCalls.filter(
      (t) =>
        t.name !== "showOrderSummary" &&
        t.name !== "requestOrderConfirmation" &&
        t.name !== "submitOrderToPOS"
    );
    hasSeenSummary = false;
    if (effectiveOrderType === "DINE_IN" || effectiveOrderType === "PICKUP") {
      replyTextHindi = `${effectiveOrderType === "PICKUP" ? "Self Pickup" : "Dine-In"} के लिए डिलीवरी चार्ज बिल्कुल ₹0 है जी।`;
    } else if (customerContext.hasDeliveryGps) {
      replyTextHindi = effectiveOrderType === "DELIVERY"
        ? "जी, आपकी लोकेशन के हिसाब से डिलीवरी फ़ीस स्क्रीन पर दिख रही है (Dine-In और Self Pickup ₹0 हैं)।"
        : "जी, Dine-In और Self Pickup पर ₹0 चार्ज है — Delivery चुनने पर आपकी लोकेशन के हिसाब से फ़ीस स्क्रीन पर दिख रही है। ऑर्डर कैसे लेना चाहेंगे?";
      if (!effectiveOrderType) {
        quickChipsOverride = [
          { id: "df-dinein", label: "🍽️ Dine-In (₹0)", value: "Dine-In kar do" },
          { id: "df-pickup", label: "🥡 Self Pickup (₹0)", value: "Self Pickup kar do" },
          { id: "df-delivery", label: "🛵 Delivery", value: "Delivery kar do" },
        ];
      }
    } else {
      replyTextHindi =
        "Dine-In और Self Pickup पर ₹0 चार्ज है जी। Delivery फ़ीस दूरी के हिसाब से लगती है — जानने के लिए 'Detect My Location' दबाएं।";
      if (!hasTool("requestDeliveryLocation")) {
        toolCalls.push({ name: "requestDeliveryLocation", args: {} });
      }
      quickChipsOverride = [
        { id: "df-gps", label: "📍 Detect My Location", value: "Detect my location" },
        { id: "df-pickup", label: "🥡 Self Pickup (₹0)", value: "Self Pickup kar do" },
        { id: "df-dinein", label: "🍽️ Dine-In (₹0)", value: "Dine-In kar do" },
      ];
    }
    displayText = replyTextHindi;
    moodOverride = "speaking";
  }

  // Enforce Checkout Prerequisite Gate whenever trying to summarize, confirm phone/payment, or submit!
  let checkoutGateState: ConversationState | undefined;
  let askedPaymentChoice = false;
  if (
    !forcedConfirmSubmit &&
    !invalidPhoneBlockCode &&
    !isDeliveryFeeQuestion &&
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
      hasSeenSummary = false;
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "showOrderSummary" &&
          t.name !== "submitOrderToPOS" &&
          t.name !== "requestOrderConfirmation"
      );
      replyTextHindi = isLocationSharedAck
        ? `जी, आपकी लोकेशन मिल गई है! कुल ${grandTotal} रुपये (5% GST सहित) — क्या आप Delivery, Self Pickup या Dine-In चुनेंगे?`
        : `जी, कुल ${grandTotal} रुपये (5% GST सहित)। ऑर्डर कैसे लेना चाहेंगे — Dine-In, Self Pickup या Delivery?`;
      displayText = replyTextHindi;
      moodOverride = "speaking";
    } else if (missingPhoneForOrderType) {
      transitionBlocked = true;
      blockReason = "CHECKOUT_MISSING_PHONE";
      checkoutGateState = "COLLECT_CUSTOMER_INFO";
      hasSeenSummary = false;
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "showOrderSummary" &&
          t.name !== "submitOrderToPOS" &&
          t.name !== "requestOrderConfirmation"
      );
      replyTextHindi = isLocationSharedAck
        ? `जी, आपकी लोकेशन सेव हो गई है! कृपया अपना नंबर डालिए — बोलकर या लिखकर भर सकते हैं।`
        : `कृपया अपना नाम और नंबर डालिए जी — बोलकर या लिखकर, दोनों से भर सकते हैं।`;
      displayText = replyTextHindi;
      moodOverride = "speaking";
      openCustomerModal(
        effectiveOrderType === "DELIVERY" && (!customerContext.hasDeliveryGps || !effectiveAddress)
          ? ["name", "phone", "address", "gps"]
          : ["name", "phone"]
      );
    } else if (missingDeliveryLocation) {
      transitionBlocked = true;
      blockReason = !customerContext.hasDeliveryGps
        ? "DELIVERY_GPS_MISSING"
        : "DELIVERY_ADDRESS_MISSING";
      checkoutGateState = "COLLECT_CUSTOMER_INFO";
      hasSeenSummary = false;
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "showOrderSummary" &&
          t.name !== "submitOrderToPOS" &&
          t.name !== "requestOrderConfirmation"
      );
      if (!customerContext.hasDeliveryGps && !hasTool("requestDeliveryLocation")) {
        toolCalls.push({ name: "requestDeliveryLocation", args: {} });
      }
      replyTextHindi = !customerContext.hasDeliveryGps
        ? "Doorstep Delivery के लिए GPS लोकेशन ज़रूरी है जी। बॉक्स में लोकेशन चुनें या Self Pickup / Dine-In कर लें।"
        : "Delivery के लिए कृपया बॉक्स में अपना पूरा पता भरें जी, या बोलकर बताएं।";
      displayText = replyTextHindi;
      openCustomerModal(!customerContext.hasDeliveryGps ? ["address", "gps"] : ["address"]);
      quickChipsOverride = [
        { id: "sm-gps", label: "Detect My Location", value: "Detect my location" },
        { id: "sm-pickup", label: "Self Pickup", value: "Self pickup kar do" },
        { id: "sm-dinein", label: "Dine-In", value: "Dine in kar do" },
      ];
      moodOverride = "speaking";
    } else if (
      isCheckoutOrSummaryAttempt ||
      spokenPayment ||
      isConfirmingExistingPhone ||
      isLocationSharedAck
    ) {
      // No Cash/UPI blocking gate — website accepts Cash or UPI directly at counter/delivery!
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
      replyTextHindi = `फाइनल बिल: कुल ${grandTotal} रुपये (5% GST सहित), ${effectiveOrderType}${phoneReadback}। पेमेंट ${paymentVenue} Cash या UPI से होगी — क्या ऑर्डर कन्फ़र्म कर दूँ?`;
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
        replyTextHindi = `कृपया कन्फ़र्म करें जी: ${effectiveOrderType}${phoneReadback}, कुल ${grandTotal} रुपये (5% GST सहित, पेमेंट ${paymentLabelHindi})। क्या ऑर्डर भेज दूँ?`;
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
  } else if (invalidPhoneBlockCode) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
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
    openCustomerModal(
      effectiveOrderType === "DELIVERY"
        ? ["name", "phone", "address", "gps"]
        : ["name", "phone"]
    );
    replyTextHindi = "जी, कृपया बॉक्स में अपनी सही जानकारी डालिए — बोलकर या लिखकर अपडेट कर सकते हैं।";
    displayText = replyTextHindi;
  } else if (isCartEditFromSummary) {
    // Edit loop: FINAL_SUMMARY -> BROWSING (or CART_UPDATED/ITEM_CUSTOMIZATION) (reset hasSeenSummary!)
    hasSeenSummary = false;
    if (forcedCustomization || hasTool("openItemOptions")) {
      nextState = "ITEM_CUSTOMIZATION";
    } else if (hasTool("filterMenu")) {
      nextState = "BROWSING";
    } else if (hasTool("addToCart")) {
      nextState = "CART_UPDATED";
    } else {
      nextState = "BROWSING";
    }
  } else if (forcedCustomization || hasTool("openItemOptions")) {
    nextState = "ITEM_CUSTOMIZATION";
    hasSeenSummary = false;
  } else if (hasTool("filterMenu")) {
    // Generic replacement ("remove burger, add pizza") -> BROWSING even with removeFromCart
    nextState = "BROWSING";
    hasSeenSummary = false;
  } else if (hasTool("addToCart")) {
    // Auto-skip ITEM_CUSTOMIZATION for no-variant items OR after customization completes
    nextState = "CART_UPDATED";
    hasSeenSummary = false;
  } else if (EDIT_CART_REGEX.test(transcript) && !hasTool("removeFromCart") && !hasTool("updateCartItem")) {
    // Multi-item loop: CART_UPDATED -> BROWSING (also GREETING -> BROWSING)
    nextState = "BROWSING";
    hasSeenSummary = false;
  } else if (hasTool("removeFromCart") || hasTool("updateCartItem")) {
    nextState = "CART_UPDATED";
    hasSeenSummary = false;
  } else if (hasTool("setOrderType")) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
    // Switching away from Delivery drops any stale GPS prompt cleanly
    if (effectiveOrderType === "PICKUP" || effectiveOrderType === "DINE_IN") {
      toolCalls = toolCalls.filter((t) => t.name !== "requestDeliveryLocation");
    }
    if (effectiveOrderType === "PICKUP") {
      if (!hasValidPhone) {
        replyTextHindi =
          "जी, Self Pickup सेट है! कृपया अपना नाम और नंबर डालिए — पेमेंट काउंटर पर या अभी नंबर/UPI पर कर सकते हैं।";
        displayText = replyTextHindi;
        if (cartSnapshot.length > 0) openCustomerModal(["name", "phone"]);
      } else if (!nextPreferredPayment) {
        replyTextHindi =
          "पिकअप के लिए आप काउंटर पर आकर पेमेंट करेंगे, या अभी से नंबर/UPI पर पेमेंट करना चाहेंगे?";
        displayText = replyTextHindi;
        quickChipsOverride = [
          { id: "sm-pk-counter", label: "Counter Par Pickup Ke Time", value: "Counter par pickup ke time" },
          { id: "sm-pk-upi", label: "Abhi Number/UPI Par", value: "Abhi number UPI par" },
        ];
      }
    } else if (effectiveOrderType === "DELIVERY") {
      if (!hasValidPhone || missingDeliveryLocation) {
        replyTextHindi =
          "जी, Home Delivery सेट है! कृपया अपना नंबर और GPS लोकेशन डालिए जी।";
        displayText = replyTextHindi;
        if (cartSnapshot.length > 0) {
          openCustomerModal(["name", "phone", "address", "gps"]);
        }
      } else if (!nextPreferredPayment) {
        replyTextHindi =
          "अभी वेबसाइट पर ऑनलाइन पेमेंट नहीं है — डिलीवरी पर आप Cash on Delivery करेंगे या UPI on Delivery?";
        displayText = replyTextHindi;
        quickChipsOverride = [
          { id: "sm-del-cod", label: "Cash on Delivery", value: "Cash on Delivery" },
          { id: "sm-del-upi", label: "UPI on Delivery", value: "UPI on Delivery" },
        ];
      }
    } else if (effectiveOrderType === "DINE_IN") {
      nextPreferredPayment = "CASH";
      replyTextHindi = !customerContext.name
        ? "ठीक है, Dine-In के लिए आप काउंटर पर Cash या UPI से पेमेंट कर दीजिएगा। कृपया अपना नाम बता दीजिए (फ़ोन optional है)।"
        : "ठीक है, Dine-In के लिए आप काउंटर पर Cash या UPI से पेमेंट कर दीजिएगा।";
      displayText = replyTextHindi;
      if (cartSnapshot.length > 0 && !customerContext.name) {
        openCustomerModal(["name", "phone"]);
      }
    }
  } else if (hasTool("setCustomerInfo") || hasTool("requestDeliveryLocation")) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
    if (isNewOrChangedPhone) {
      quickChipsOverride = PHONE_CONFIRM_CHIPS;
    } else if (missingPhoneForOrderType && !toolCalls.find((t) => t.name === "setCustomerInfo")?.args.phone) {
      replyTextHindi = `कृपया अपना नाम और नंबर डालिए जी — बोलकर या लिखकर, दोनों से भर सकते हैं।`;
      displayText = replyTextHindi;
      if (cartSnapshot.length > 0) {
        openCustomerModal(
          effectiveOrderType === "DELIVERY" && missingDeliveryLocation
            ? ["name", "phone", "address", "gps"]
            : ["name", "phone"]
        );
      }
    } else if (cartSnapshot.length > 0 && effectiveOrderType && !missingDeliveryLocation) {
      nextState = "FINAL_SUMMARY";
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
      replyTextHindi = `फाइनल बिल: कुल ${grandTotal} रुपये (5% GST सहित), ${effectiveOrderType}${phoneReadback}। पेमेंट ${paymentVenue} Cash या UPI से होगी — क्या ऑर्डर कन्फ़र्म कर दूँ?`;
      displayText = replyTextHindi;
    } else if (cartSnapshot.length === 0 && effectiveOrderType === "DINE_IN") {
      replyTextHindi = `जी, Dine-In सेट कर दिया है! बताइए, आप क्या ऑर्डर करना पसंद करेंगे — ${formatLiveCategoryNames(menuContext)}?`;
      displayText = replyTextHindi;
      quickChipsOverride = buildCategoryChips(menuContext, false);
    }
  } else if (
    EDIT_CUSTOMER_INFO_REGEX.test(transcript) &&
    !hasValidSubmittedOrder
  ) {
    nextState = "COLLECT_CUSTOMER_INFO";
    hasSeenSummary = false;
    openCustomerModal(
      effectiveOrderType === "DELIVERY"
        ? ["name", "phone", "address", "gps"]
        : ["name", "phone"]
    );
    replyTextHindi = "जी, कृपया बॉक्स में अपना सही नंबर या जानकारी डालिए — बोलकर या लिखकर भर सकते हैं।";
    displayText = replyTextHindi;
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

  // Preserve removal-before-addition ordering when a turn swaps items mid-order
  const removeFirst = (calls: MascotToolCall[]): MascotToolCall[] => {
    const prio: Record<string, number> = {
      removeFromCart: 1,
      updateCartItem: 2,
      filterMenu: 3,
      openItemOptions: 4,
      addToCart: 5,
    };
    return [...calls].sort((a, b) => (prio[a.name] ?? 10) - (prio[b.name] ?? 10));
  };

  // Compute authoritative projected subtotal after any remove/update/add in this turn
  const computeProjectedSubtotal = (calls: MascotToolCall[]): number => {
    const shadow = new Map<string, number>(
      cartSnapshot.map((item) => [item.cartItemId, item.totalPrice])
    );
    for (const tc of removeFirst(calls)) {
      if (tc.name === "removeFromCart") {
        shadow.delete(tc.args.cartItemId);
      } else if (tc.name === "updateCartItem") {
        const existing = cartSnapshot.find((i) => i.cartItemId === tc.args.cartItemId);
        if (existing) {
          if (tc.args.quantity <= 0) {
            shadow.delete(tc.args.cartItemId);
          } else {
            const addOnUnit = existing.addOns.reduce((s, a) => s + a.price * a.quantity, 0);
            shadow.set(tc.args.cartItemId, (existing.unitPrice + addOnUnit) * tc.args.quantity);
          }
        }
      } else if (tc.name === "addToCart") {
        const addOnUnit = (tc.args.addOns ?? []).reduce((s, a) => s + a.price * a.quantity, 0);
        shadow.set(`new-${shadow.size}`, (tc.args.authoritativeUnitPrice + addOnUnit) * tc.args.quantity);
      }
    }
    let total = 0;
    for (const v of shadow.values()) total += v;
    return Math.max(0, Math.round(total * 100) / 100);
  };

  // Handle combined mid-order swap ("nahi burger hata do, uski jagah pizza daal do"):
  // ensure removeFromCart executes before filterMenu/openItemOptions/addToCart + read back exact new ₹ total!
  const removedItemNames = toolCalls
    .filter((t): t is Extract<MascotToolCall, { name: "removeFromCart" }> => t.name === "removeFromCart")
    .map((t) => cartSnapshot.find((c) => c.cartItemId === t.args.cartItemId)?.name)
    .filter((n): n is string => Boolean(n));

  if (removedItemNames.length > 0 && isRemoveIntent) {
    toolCalls = removeFirst(toolCalls);
    const projectedSub = computeProjectedSubtotal(toolCalls);
    const removedLabel = removedItemNames.join(", ");
    const hasFilter = hasTool("filterMenu");
    const hasOpenOpts = hasTool("openItemOptions");
    const hasAdd = hasTool("addToCart");

    if (hasFilter && !hasAdd && !hasOpenOpts) {
      const catName =
        toolCalls.find((t) => t.name === "filterMenu")?.args.categoryName ??
        toolCalls.find((t) => t.name === "filterMenu")?.args.categorySlug ??
        "मेनू";
      replyTextHindi = `जी, ${removedLabel} हटा दिया गया है (नया कुल ${projectedSub} रुपये)। स्क्रीन पर ${catName} दिखा दिए हैं — कौन सा चुनना चाहेंगे?`;
      displayText = replyTextHindi;
    } else if (hasOpenOpts && !hasAdd) {
      const optName = toolCalls.find((t) => t.name === "openItemOptions")?.args.itemName ?? "आइटम";
      replyTextHindi = `जी, ${removedLabel} हटा दिया गया है (नया कुल ${projectedSub} रुपये)। ${optName} के लिए कौन सा साइज़ चाहिए जी?`;
      displayText = replyTextHindi;
    } else if (hasAdd) {
      const addedCall = toolCalls.find((t) => t.name === "addToCart");
      const addedName = addedCall?.args.itemName ?? "नया आइटम";
      if (removedLabel === addedName) {
        // Selective add-on update on the same item (e.g. removed Cheesy Dip OR attached Extra Cheese)
        const removedItem = cartSnapshot.find((c) => c.name === addedName);
        const keptIds = new Set((addedCall?.args.addOns ?? []).map((a) => a.id));
        const droppedAddOns = (removedItem?.addOns ?? [])
          .filter((a) => !keptIds.has(a.id))
          .map((a) => a.name);
        replyTextHindi =
          droppedAddOns.length > 0
            ? `जी, ${droppedAddOns.join(", ")} हटा दिया गया है — ${addedName} कार्ट में है (नया कुल ${projectedSub} रुपये)। कुछ और चाहिए?`
            : `जी, ${addedName} अपडेट कर दिया गया है (नया कुल ${projectedSub} रुपये)। कुछ और चाहिए?`;
      } else {
        replyTextHindi = `जी, ${removedLabel} हटाकर ${addedName} जोड़ दिया गया है (नया कुल ${projectedSub} रुपये)। कुछ और चाहिए या checkout करें?`;
      }
      displayText = replyTextHindi;
    } else {
      replyTextHindi = `जी, ${removedLabel} कार्ट से हटा दिया गया है (नया कुल ${projectedSub} रुपये)। कुछ और जोड़ना चाहेंगे?`;
      displayText = replyTextHindi;
    }
  }

  // Multi-item synthesis:
  // - If ALL items added (2+ addToCart, no openItemOptions) -> concise combined confirmation + ₹ total
  // - If SOME items added AND SOME need customization -> confirm added item(s) + ask ONLY pending item size
  const addedTurnCalls = toolCalls.filter(
    (t): t is Extract<MascotToolCall, { name: "addToCart" }> => t.name === "addToCart"
  );
  const optionTurnCalls = toolCalls.filter(
    (t): t is Extract<MascotToolCall, { name: "openItemOptions" }> => t.name === "openItemOptions"
  );
  if (!isRemoveIntent && addedTurnCalls.length >= 2 && optionTurnCalls.length === 0) {
    const addedSummary = addedTurnCalls
      .map((c) => `${c.args.quantity} ${c.args.itemName}${c.args.variantName ? ` (${c.args.variantName})` : ""}`)
      .join(" और ");
    const combinedNew = computeProjectedSubtotal(toolCalls);
    replyTextHindi = `जी, ${addedSummary} कार्ट में जोड़ दिए गए हैं (कुल ${combinedNew} रुपये)। कुछ और जोड़ें या checkout करें?`;
    displayText = replyTextHindi;
    moodOverride = "happy_cart";
  } else if (!isRemoveIntent && addedTurnCalls.length >= 1 && optionTurnCalls.length >= 1) {
    const addedSummary = addedTurnCalls
      .map((c) => `${c.args.quantity} ${c.args.itemName}${c.args.variantName ? ` (${c.args.variantName})` : ""}`)
      .join(", ");
    const pendingOpt = optionTurnCalls[0]!;
    const pendingItem = menuContext.items.find((i) => i.id === pendingOpt.args.menuItemId);
    const sizeText = pendingItem?.variants.length
      ? pendingItem.variants.map((v) => `${v.name} ₹${v.price}`).join(", ")
      : "";
    replyTextHindi = sizeText
      ? `जी, ${addedSummary} जोड़ दिया गया है! अब ${pendingOpt.args.itemName} का कौन सा साइज़ चाहिए — ${sizeText}?`
      : `जी, ${addedSummary} जोड़ दिया गया है! अब ${pendingOpt.args.itemName} के लिए options चुन लीजिए।`;
    displayText = replyTextHindi;
    moodOverride = "speaking";
    if (pendingItem && pendingItem.variants.length > 1) {
      quickChipsOverride = pendingItem.variants.slice(0, 4).map((v) => ({
        id: `sm-mi-var-${v.id}`,
        label: `${v.name} ₹${v.price}`,
        value: `${v.name} ${pendingItem.name} add karo`,
      }));
    }
  } else if (
    !isRemoveIntent &&
    addedTurnCalls.length === 1 &&
    optionTurnCalls.length === 0 &&
    !toolCalls.some((t) => t.name === "orderMultipleItems") &&
    !/,|(?:\b(?:aur|and|plus)\b)|और/i.test(transcript)
  ) {
    const added = addedTurnCalls[0]!;
    const dbItem = menuContext.items.find((i) => i.id === added.args.menuItemId);
    if (
      dbItem &&
      !dbItem.requiresCustomization &&
      dbItem.variants.length === 0 &&
      dbItem.addOns.length === 0
    ) {
      const updatedTotal = computeProjectedSubtotal(toolCalls);
      const lineTotal = added.args.authoritativeUnitPrice * added.args.quantity;
      replyTextHindi = `जी, ${added.args.quantity} ${dbItem.name} (${lineTotal} रुपये) कार्ट में जोड़ दिया गया है। नया कुल ${updatedTotal} रुपये है!`;
      displayText = replyTextHindi;
      moodOverride = "happy_cart";
      quickChipsOverride = [
        { id: "noopt-more", label: "Aur Kuch Chahiye", value: "Aur item add karo" },
        { id: "noopt-checkout", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ];
    }
  }

  // Enforce ALLOWED_TRANSITIONS strictly as final safety check
  if (!isTransitionAllowed(previousState, nextState)) {
    transitionBlocked = true;
    blockReason = blockReason ?? `ILLEGAL_TRANSITION:${previousState}->${nextState}`;
    nextState = previousState;
    if (nextState !== "FINAL_SUMMARY" && nextState !== "ORDER_SUBMITTED") {
      hasSeenSummary = false;
    }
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
    ...(requestCustomerModal
      ? {
          requestCustomerModal: true,
          customerModalFields:
            customerModalFields.length > 0
              ? customerModalFields
              : ["name", "phone"],
        }
      : {}),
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
