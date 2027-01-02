import type { LiveMenuContext, MenuContextItem } from "./menuContext";
import { getPricedCompatibleAddOns } from "./pricing";
import type {
  MascotCartItemSnapshot,
  MascotHistoryTurn,
  MascotToolCall,
} from "@/types/mascot";

export interface RecommendedItemMemory {
  menuItemId: string;
  itemName: string;
  variantId?: string | null;
  variantName?: string | null;
  suggestedAddOns?: Array<{ addOnId: string; name: string; quantity: number }>;
  hasAddOns: boolean;
  addOnCount: number;
  startingPrice: number;
  reason?: string; // e.g. "multiple_addons", "most_expensive", "mentioned"
}

export interface PendingOfferMemory {
  requestedName: string;
  suggestedItem: {
    menuItemId: string;
    itemName: string;
    startingPrice: number;
  };
}

export interface SessionWorkingMemory {
  lastRecommendedItems: RecommendedItemMemory[]; // max 4 most recent
  pendingOffer?: PendingOfferMemory | null;
  lastDisplayedCategory?: string | null;
  lastSearchQuery?: string | null;
  userPreferences: {
    wantsMultipleAddOns?: boolean;
    preferredSize?: "small" | "medium" | "large" | null;
    pricePreference?: "most_expensive" | "cheapest" | null;
    dietaryNote?: string | null; // e.g., "veg", "spicy"
  };
  lastCartMutation?: {
    action: "add" | "replace" | "remove" | "modify_addons" | "update_qty";
    oldItemName?: string;
    newItemName?: string;
    turnNumber: number;
  } | null;
  rollingContextNotes: string[]; // max 6 ultra-short factual notes surviving >12 turns
}

const MAX_RECOMMENDED = 4;
const MAX_ROLLING_NOTES = 6;
const MAX_NOTE_LEN = 150;
const MEMORY_TTL_MS = 60 * 60_000;
const MAX_SESSIONS = 2_000;

interface StoredMemoryRecord {
  memory: SessionWorkingMemory;
  updatedAt: number;
}

const workingMemoryStore = new Map<string, StoredMemoryRecord>();

export function createEmptyWorkingMemory(): SessionWorkingMemory {
  return {
    lastRecommendedItems: [],
    pendingOffer: null,
    lastDisplayedCategory: null,
    lastSearchQuery: null,
    userPreferences: {},
    lastCartMutation: null,
    rollingContextNotes: [],
  };
}

/**
 * Strips any 10-digit Indian phone numbers or obvious PII before saving rolling notes.
 */
export function redactPIIForMemory(text: string): string {
  return text
    .replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g, "[phone]")
    .replace(/\b[6-9]\d{9}\b/g, "[phone]")
    .replace(/\s+/g, " ")
    .trim();
}

export function getSessionWorkingMemory(sessionId: string): SessionWorkingMemory {
  const now = Date.now();
  if (workingMemoryStore.size > MAX_SESSIONS) {
    for (const [id, rec] of workingMemoryStore.entries()) {
      if (now - rec.updatedAt > MEMORY_TTL_MS) workingMemoryStore.delete(id);
    }
  }
  const existing = workingMemoryStore.get(sessionId);
  if (existing) {
    existing.updatedAt = now;
    return existing.memory;
  }
  const fresh = createEmptyWorkingMemory();
  workingMemoryStore.set(sessionId, { memory: fresh, updatedAt: now });
  return fresh;
}

export function setSessionWorkingMemory(
  sessionId: string,
  memory: SessionWorkingMemory
): SessionWorkingMemory {
  workingMemoryStore.set(sessionId, {
    memory,
    updatedAt: Date.now(),
  });
  return memory;
}

export function resetSessionWorkingMemory(sessionId: string): void {
  workingMemoryStore.delete(sessionId);
}

/**
 * Merges incoming client-supplied memory when the server process restarted/reloaded
 * (e.g. dev HMR), preferring server state when already populated.
 */
export function hydrateWorkingMemory(
  sessionId: string,
  clientFallback?: SessionWorkingMemory | null
): SessionWorkingMemory {
  const server = getSessionWorkingMemory(sessionId);
  const serverEmpty =
    server.lastRecommendedItems.length === 0 &&
    !server.lastCartMutation &&
    server.rollingContextNotes.length === 0 &&
    !server.lastDisplayedCategory &&
    Object.keys(server.userPreferences).length === 0;

  if (serverEmpty && clientFallback) {
    const safe: SessionWorkingMemory = {
      lastRecommendedItems: (clientFallback.lastRecommendedItems ?? []).slice(0, MAX_RECOMMENDED),
      lastDisplayedCategory: clientFallback.lastDisplayedCategory ?? null,
      lastSearchQuery: clientFallback.lastSearchQuery ?? null,
      userPreferences: { ...(clientFallback.userPreferences ?? {}) },
      lastCartMutation: clientFallback.lastCartMutation ?? null,
      rollingContextNotes: (clientFallback.rollingContextNotes ?? [])
        .map((n) => redactPIIForMemory(n).slice(0, MAX_NOTE_LEN))
        .filter(Boolean)
        .slice(-MAX_ROLLING_NOTES),
    };
    return setSessionWorkingMemory(sessionId, safe);
  }
  return server;
}

function itemStartingPrice(item: MenuContextItem): number {
  if (item.variants.length > 0) {
    return Math.min(...item.variants.map((v) => v.price));
  }
  return item.displayPrice;
}

function toRecommendedMemory(
  item: MenuContextItem,
  reason?: string,
  extra?: Partial<RecommendedItemMemory>
): RecommendedItemMemory {
  const compatible = getPricedCompatibleAddOns(item);
  return {
    menuItemId: item.id,
    itemName: item.name,
    variantId: extra?.variantId ?? null,
    variantName: extra?.variantName ?? null,
    ...(extra?.suggestedAddOns ? { suggestedAddOns: extra.suggestedAddOns } : {}),
    hasAddOns: compatible.length > 0,
    addOnCount: compatible.length,
    startingPrice: itemStartingPrice(item),
    ...(reason ? { reason } : {}),
  };
}

function pushUniqueRecommendations(
  existing: RecommendedItemMemory[],
  additions: RecommendedItemMemory[]
): RecommendedItemMemory[] {
  const next = [...additions];
  for (const old of existing) {
    if (!next.some((n) => n.menuItemId === old.menuItemId)) {
      next.push(old);
    }
  }
  return next.slice(0, MAX_RECOMMENDED);
}

function appendRollingNote(notes: string[], note: string): string[] {
  const clean = redactPIIForMemory(note).slice(0, MAX_NOTE_LEN);
  if (!clean) return notes.slice(-MAX_ROLLING_NOTES);
  const deduped = notes.filter((n) => n !== clean);
  deduped.push(clean);
  return deduped.slice(-MAX_ROLLING_NOTES);
}

const MULTI_ADDON_PREF_REGEX =
  /(?:multiple\s+add[\s-]*ons?|more\s+add[\s-]*ons?|lots\s+of\s+add[\s-]*ons?|zyada\s+add[\s-]*ons?|kai\s+add[\s-]*ons?|toppings?\s+option|add[\s-]*ons?\s+wal[aei]|ज़्यादा\s*ऐड[\s-]*ऑन|कई\s*ऐड[\s-]*ऑन|मल्टीपल\s*ऐड[\s-]*ऑन)/i;

const SPICY_PREF_REGEX = /\b(?:spicy|teekha|tikha|hot)\b|तीखा|स्पाइसी/i;
const VEG_PREF_REGEX = /\b(?:pure\s+veg|veg\s+only|vegetarian|no\s+onion|jain)\b|शाकाहारी|वेज/i;

/**
 * Deterministic per-turn working memory updater.
 * Always runs server-side regardless of whether the frontend chat UI flag is ON or OFF.
 */
export function updateWorkingMemory(params: {
  memory: SessionWorkingMemory;
  turnNumber: number;
  transcript: string;
  history: MascotHistoryTurn[];
  replyText: string;
  toolCalls: MascotToolCall[];
  cartSnapshotBefore: MascotCartItemSnapshot[];
  menuContext: LiveMenuContext;
}): SessionWorkingMemory {
  const {
    memory,
    turnNumber,
    transcript,
    history,
    replyText,
    toolCalls,
    cartSnapshotBefore,
    menuContext,
  } = params;
  const lower = transcript.toLowerCase();
  const replyLower = replyText.toLowerCase();

  let nextPrefs = { ...memory.userPreferences };
  let nextRecs = [...memory.lastRecommendedItems];
  let lastDisplayedCategory = memory.lastDisplayedCategory ?? null;
  let lastSearchQuery = memory.lastSearchQuery ?? null;
  let lastCartMutation = memory.lastCartMutation ?? null;
  let notes = [...memory.rollingContextNotes];

  // 1. Capture user preferences from speech
  if (MULTI_ADDON_PREF_REGEX.test(lower)) {
    nextPrefs.wantsMultipleAddOns = true;
    notes = appendRollingNote(notes, "Customer prefers items with multiple add-on options.");
  }
  if (/\b(?:large|लार्ज|bada)\b/i.test(lower)) {
    nextPrefs.preferredSize = "large";
  } else if (/\b(?:medium|मीडियम)\b/i.test(lower)) {
    nextPrefs.preferredSize = "medium";
  } else if (/\b(?:small|regular|स्मॉल|छोटा)\b/i.test(lower)) {
    nextPrefs.preferredSize = "small";
  }
  if (/(most\s+expensive|costliest|sabse\s+mehanga|सबसे\s*महंगा)/i.test(lower)) {
    nextPrefs.pricePreference = "most_expensive";
    notes = appendRollingNote(notes, "Customer asked for most expensive option.");
  } else if (/(cheapest|sabse\s+sasta|सबसे\s*सस्ता)/i.test(lower)) {
    nextPrefs.pricePreference = "cheapest";
    notes = appendRollingNote(notes, "Customer asked for cheapest option.");
  }
  if (SPICY_PREF_REGEX.test(lower)) {
    nextPrefs.dietaryNote = "spicy";
    notes = appendRollingNote(notes, "Customer prefers spicy food.");
  } else if (VEG_PREF_REGEX.test(lower)) {
    nextPrefs.dietaryNote = "veg";
    notes = appendRollingNote(notes, "Customer prefers vegetarian items.");
  }

  // 2. Capture items mentioned directly in bot reply (handles "I recommend Four Cheese Extravaganza Pizza")
  const mentionedInReply: RecommendedItemMemory[] = [];
  for (const item of menuContext.items) {
    const nameLower = item.name.toLowerCase().trim();
    if (nameLower.length < 4) continue;
    if (replyLower.includes(nameLower)) {
      const reason = nextPrefs.wantsMultipleAddOns
        ? "multiple_addons"
        : nextPrefs.pricePreference ?? "mentioned";
      mentionedInReply.push(toRecommendedMemory(item, reason));
    }
  }
  // Prefer longer exact matches & higher add-on counts first when user wants multiple add-ons
  if (mentionedInReply.length > 0) {
    mentionedInReply.sort((a, b) => {
      if (nextPrefs.wantsMultipleAddOns && b.addOnCount !== a.addOnCount) {
        return b.addOnCount - a.addOnCount;
      }
      return b.itemName.length - a.itemName.length;
    });
    nextRecs = pushUniqueRecommendations(nextRecs, mentionedInReply);
  }

  // 3. Track validated tool calls & cart mutations
  for (const tc of toolCalls) {
    switch (tc.name) {
      case "filterMenu": {
        if (tc.args.categorySlug || tc.args.categoryName) {
          lastDisplayedCategory = tc.args.categoryName ?? tc.args.categorySlug ?? lastDisplayedCategory;
        }
        if (tc.args.searchQuery) lastSearchQuery = tc.args.searchQuery;
        const cartItemIds = new Set(cartSnapshotBefore.map((c) => c.menuItemId));
        const catSlugLower = (tc.args.categorySlug ?? "").toLowerCase();
        const isPizzaFilter =
          catSlugLower.includes("pizza") ||
          (tc.args.categoryName ?? "").toLowerCase().includes("pizza");
        const matched = menuContext.items
          .filter((i) => {
            if (nextPrefs.wantsMultipleAddOns && cartItemIds.has(i.id)) {
              return false;
            }
            if (nextPrefs.wantsMultipleAddOns && isPizzaFilter) {
              const catMatch = i.categorySlug.toLowerCase().includes("pizza");
              return catMatch && getPricedCompatibleAddOns(i).length >= 2;
            }
            if (tc.args.categorySlug && i.categorySlug.toLowerCase() !== catSlugLower) {
              return false;
            }
            if (tc.args.searchQuery && !i.name.toLowerCase().includes(tc.args.searchQuery.toLowerCase())) {
              return false;
            }
            return true;
          })
          .sort((a, b) =>
            nextPrefs.wantsMultipleAddOns
              ? getPricedCompatibleAddOns(b).length - getPricedCompatibleAddOns(a).length
              : 0
          )
          .slice(0, 2)
          .map((i) => toRecommendedMemory(i, nextPrefs.wantsMultipleAddOns ? "multiple_addons" : "filter"));
        if (matched.length > 0 && mentionedInReply.length === 0) {
          nextRecs = pushUniqueRecommendations(nextRecs, matched);
        }
        break;
      }
      case "openItemOptions": {
        const dbItem = menuContext.items.find((i) => i.id === tc.args.menuItemId);
        if (dbItem) {
          nextRecs = pushUniqueRecommendations(nextRecs, [
            toRecommendedMemory(dbItem, "opened_options"),
          ]);
        }
        break;
      }
      case "addToCart": {
        lastCartMutation = {
          action: "add",
          newItemName: tc.args.itemName,
          turnNumber,
        };
        notes = appendRollingNote(
          notes,
          `Added ${tc.args.quantity}x ${tc.args.itemName}${tc.args.variantName ? ` (${tc.args.variantName})` : ""}.`
        );
        break;
      }
      case "replaceCartItem": {
        const oldLine =
          (tc.args.oldCartItemId
            ? cartSnapshotBefore.find((c) => c.cartItemId === tc.args.oldCartItemId)
            : undefined) ??
          (tc.args.oldMenuItemId
            ? cartSnapshotBefore.find((c) => c.menuItemId === tc.args.oldMenuItemId)
            : undefined);
        const newItem = menuContext.items.find((i) => i.id === tc.args.newMenuItemId);
        lastCartMutation = {
          action: "replace",
          oldItemName: oldLine?.name,
          newItemName: newItem?.name,
          turnNumber,
        };
        notes = appendRollingNote(
          notes,
          `Replaced ${oldLine?.name ?? "previous item"} with ${newItem?.name ?? "new item"}.`
        );
        break;
      }
      case "removeFromCart": {
        const oldLine = cartSnapshotBefore.find((c) => c.cartItemId === tc.args.cartItemId);
        lastCartMutation = {
          action: "remove",
          oldItemName: oldLine?.name,
          turnNumber,
        };
        notes = appendRollingNote(notes, `Removed ${oldLine?.name ?? "item"} from cart.`);
        break;
      }
      case "modifyCartItemAddOns": {
        lastCartMutation = {
          action: "modify_addons",
          turnNumber,
        };
        notes = appendRollingNote(notes, "Modified add-ons on existing cart item.");
        break;
      }
      case "updateCartItem": {
        const line = cartSnapshotBefore.find((c) => c.cartItemId === tc.args.cartItemId);
        lastCartMutation = {
          action: "update_qty",
          newItemName: line?.name,
          turnNumber,
        };
        break;
      }
      default:
        break;
    }
  }

  // 4. Distill evicted turns once raw history hits/exceeds the 12-turn cap
  if (history.length >= 12) {
    const oldestUser = history.find((h) => h.role === "user");
    if (oldestUser) {
      notes = appendRollingNote(notes, `Earlier: ${oldestUser.text.slice(0, 80)}`);
    }
  }

  return {
    lastRecommendedItems: nextRecs,
    pendingOffer: memory.pendingOffer ?? null,
    lastDisplayedCategory,
    lastSearchQuery,
    userPreferences: nextPrefs,
    lastCartMutation,
    rollingContextNotes: notes,
  };
}

/**
 * Compact ~80–140 token summary injected into buildSystemPrompt().
 * Always capped under 520 chars to preserve Gemini low latency.
 */
export function formatWorkingMemoryForPrompt(memory?: SessionWorkingMemory | null): string {
  if (!memory) return "NONE";
  const parts: string[] = [];
  if (memory.pendingOffer) {
    const o = memory.pendingOffer;
    parts.push(
      `PendingOffer: requested="${o.requestedName}" (unavailable), offered="${o.suggestedItem.itemName}" [id=${o.suggestedItem.menuItemId},₹${o.suggestedItem.startingPrice}]`
    );
  }
  if (memory.lastRecommendedItems.length > 0) {
    const recs = memory.lastRecommendedItems
      .slice(0, 3)
      .map(
        (r) =>
          `${r.itemName} [id=${r.menuItemId},₹${r.startingPrice}${r.hasAddOns ? `,addons:${r.addOnCount}` : ""}]`
      )
      .join("; ");
    parts.push(`Recommended: ${recs}`);
  }
  if (memory.lastDisplayedCategory) {
    parts.push(`Category: ${memory.lastDisplayedCategory}`);
  }
  const prefs: string[] = [];
  if (memory.userPreferences.wantsMultipleAddOns) prefs.push("multiple_addons");
  if (memory.userPreferences.preferredSize) prefs.push(`size=${memory.userPreferences.preferredSize}`);
  if (memory.userPreferences.pricePreference) prefs.push(memory.userPreferences.pricePreference);
  if (memory.userPreferences.dietaryNote) prefs.push(memory.userPreferences.dietaryNote);
  if (prefs.length > 0) parts.push(`Prefs: ${prefs.join(",")}`);
  if (memory.lastCartMutation) {
    const m = memory.lastCartMutation;
    parts.push(
      `LastEdit: ${m.action}${m.oldItemName ? `(${m.oldItemName}${m.newItemName ? `->${m.newItemName}` : ""})` : m.newItemName ? `(${m.newItemName})` : ""}`
    );
  }
  if (memory.rollingContextNotes.length > 0) {
    parts.push(`Notes: ${memory.rollingContextNotes.slice(-3).join(" | ")}`);
  }
  const out = parts.join("\n");
  if (!out) return "NONE";
  return out.length > 520 ? `${out.slice(0, 517)}...` : out;
}

export interface MemoryReferenceResolution {
  targetOldCartItemId?: string;
  targetOldItemName?: string;
  ambiguousOldCartItems?: MascotCartItemSnapshot[];
  recommendedItem?: RecommendedItemMemory;
}

const PREVIOUS_ITEM_REGEX =
  /(?:previous|old|earlier|last|first|puran[aei]|pehl[aei]|pichl[aei]|पुराना|पुरानी|पहले\s*वाला|पिछला)/i;
const RECOMMENDED_ITEM_REGEX =
  /(?:newly\s+recommended|recommended|suggested|that\s+pizza|this\s+pizza|nay[aei]\s+wal[aei]|wo\s+wal[aei]|woh\s+wal[aei]|wahi|recommended\s+wal[aei]|नया\s*वाला|वही|वो\s*वाला|सुझाया)/i;

/**
 * Deterministic anaphora resolver: maps phrases like "replace the previous pizza
 * with the newly recommended pizza" or "add the pizza you recommended earlier"
 * to exact live cartItemId + DB menuItemId.
 */
export function resolveReferenceFromMemory(
  phrase: string,
  memory: SessionWorkingMemory | null | undefined,
  cartSnapshot: MascotCartItemSnapshot[]
): MemoryReferenceResolution {
  const lower = phrase.toLowerCase();
  const out: MemoryReferenceResolution = {};

  if (PREVIOUS_ITEM_REGEX.test(lower) && cartSnapshot.length > 0) {
    const wantsPizza = /pizza|पिज़्ज़ा|पिज्जा/i.test(lower);
    const wantsBurger = /burger|बर्गर/i.test(lower);
    const filtered = wantsPizza
      ? cartSnapshot.filter((c) => c.name.toLowerCase().includes("pizza"))
      : wantsBurger
        ? cartSnapshot.filter((c) => c.name.toLowerCase().includes("burger"))
        : cartSnapshot;

    const candidates = filtered.length > 0 ? filtered : cartSnapshot;
    if (candidates.length === 1) {
      out.targetOldCartItemId = candidates[0]!.cartItemId;
      out.targetOldItemName = candidates[0]!.name;
    } else if (candidates.length > 1) {
      out.ambiguousOldCartItems = candidates;
    }
  } else if (cartSnapshot.length === 1 && /replace|swap|badl|jagah|बदल|जगह/i.test(lower)) {
    out.targetOldCartItemId = cartSnapshot[0]!.cartItemId;
    out.targetOldItemName = cartSnapshot[0]!.name;
  }

  if (memory && memory.lastRecommendedItems.length > 0 && RECOMMENDED_ITEM_REGEX.test(lower)) {
    const wantsPizza = /pizza|पिज़्ज़ा|पिज्जा/i.test(lower);
    const match =
      (wantsPizza
        ? memory.lastRecommendedItems.find((r) => r.itemName.toLowerCase().includes("pizza"))
        : undefined) ?? memory.lastRecommendedItems[0];
    if (match) out.recommendedItem = match;
  }

  return out;
}
