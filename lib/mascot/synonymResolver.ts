import {
  normalizeVariantToken,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import synonymsData from "./synonyms.json";

export interface SynonymMatchResult {
  normalizedText: string;
  categoryIds: string[];
  categorySlugs: string[];
  menuItemIds: string[];
  menuItemNames: string[];
  variantTokens: string[];
  addOnIds: string[];
  addOnNames: string[];
  modifierTags: string[];
  ambiguous: boolean;
  matchedTerms: string[];
}

const STOPWORDS = new Set([
  "kya",
  "hai",
  "hain",
  "ka",
  "ki",
  "ke",
  "ko",
  "me",
  "mein",
  "se",
  "pe",
  "par",
  "ek",
  "do",
  "aur",
  "bhi",
  "kar",
  "karo",
  "dijiye",
  "dena",
  "de",
  "daal",
  "dal",
  "wala",
  "wali",
  "wale",
  "dikhao",
  "chahiye",
  "mujhe",
  "mera",
  "aaj",
  "abhi",
  "weather",
  "time",
  "hello",
  "namaste",
  "please",
  "want",
  "give",
  "need",
  "size",
  "order",
  "with",
]);

const SPICY_ITEM_HINTS = [
  "tikka",
  "peri",
  "jalapeno",
  "jalapeño",
  "spicy",
  "tandoori",
  "chili",
  "chilli",
  "schezwan",
  "hot",
];

/**
 * Normalizes noisy STT text without stripping Devanagari letters or matras.
 */
export function normalizeUtteranceText(text: string): string {
  if (!text || typeof text !== "string") return "";

  return text
    .toLowerCase()
    .replace(/['’`´"]/g, "")
    .replace(/[,.;:!?()[\]{}<>/\\|@#$%^&*_+=~-]+/g, " ")
    // Preserve Devanagari matras (\u0900-\u097F), letters, digits, whitespace
    .replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ")
    // Collapse 3+ repeated ASCII chars (e.g. "pizzzza" -> "pizza")
    .replace(/([a-z])\1{2,}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholePhrase(haystack: string, phrase: string): boolean {
  const normPhrase = normalizeUtteranceText(phrase);
  if (!normPhrase) return false;
  const re = new RegExp(`(?:^|\\s)${escapeRegex(normPhrase)}(?:$|\\s)`, "u");
  return re.test(haystack);
}

/**
 * Bounded Levenshtein distance for safe unseen-typo recovery on ASCII words.
 */
function levenshteinDistance(a: string, b: string, maxDist: number): number {
  if (Math.abs(a.length - b.length) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const prev = new Array<number>(b.length + 1);
  const curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > maxDist) return maxDist + 1;
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }

  return prev[b.length];
}

function isFuzzyTokenMatch(token: string, alias: string): boolean {
  // Apply fuzzy matching strictly to single ASCII tokens >= 4 chars (not Devanagari or stopwords)
  if (STOPWORDS.has(token)) return false;
  if (!/^[a-z]{4,}$/.test(token) || !/^[a-z]{4,}$/.test(alias)) return false;
  const maxDist = token.length >= 7 && alias.length >= 7 ? 2 : token.length >= 4 && alias.length >= 4 ? 1 : 0;
  if (maxDist === 0) return false;
  return levenshteinDistance(token, alias, maxDist) <= maxDist;
}

interface AliasEntry {
  alias: string;
  canonical: string;
}

function sortAliasesLongestFirst(record: Record<string, string[]>): AliasEntry[] {
  const list: AliasEntry[] = [];
  for (const [canonical, aliases] of Object.entries(record)) {
    for (const alias of aliases) {
      const norm = normalizeUtteranceText(alias);
      if (norm) list.push({ alias: norm, canonical });
    }
  }
  list.sort((a, b) => b.alias.length - a.alias.length);
  return list;
}

const SORTED_ITEM_ALIASES = sortAliasesLongestFirst(synonymsData.items);
const SORTED_CATEGORY_ALIASES = sortAliasesLongestFirst(synonymsData.categories);
const SORTED_VARIANT_ALIASES = sortAliasesLongestFirst(synonymsData.variants);
const SORTED_ADDON_ALIASES = sortAliasesLongestFirst(synonymsData.addOns);
const SORTED_MODIFIER_ALIASES = sortAliasesLongestFirst(synonymsData.modifiers);

function matchEntries(
  normalizedText: string,
  tokens: string[],
  entries: AliasEntry[],
  allowFuzzy: boolean
): Array<{ canonical: string; matchedAlias: string }> {
  const hits: Array<{ canonical: string; matchedAlias: string }> = [];
  const matchedCanonicals = new Set<string>();
  // Track consumed character spans for longest-phrase-wins (e.g. "cold drink" beats "cold")
  let residual = ` ${normalizedText} `;

  for (const entry of entries) {
    if (matchedCanonicals.has(entry.canonical)) continue;
    if (containsWholePhrase(residual.trim(), entry.alias)) {
      hits.push({ canonical: entry.canonical, matchedAlias: entry.alias });
      matchedCanonicals.add(entry.canonical);
      residual = residual.replace(
        new RegExp(`\\s${escapeRegex(entry.alias)}(?=\\s)`, "u"),
        " "
      );
    }
  }

  if (allowFuzzy) {
    for (const token of tokens) {
      for (const entry of entries) {
        if (matchedCanonicals.has(entry.canonical)) continue;
        if (entry.alias.includes(" ")) continue;
        if (isFuzzyTokenMatch(token, entry.alias)) {
          hits.push({ canonical: entry.canonical, matchedAlias: `${token}~${entry.alias}` });
          matchedCanonicals.add(entry.canonical);
          break;
        }
      }
    }
  }

  return hits;
}

/**
 * Resolves noisy Hindi/Hinglish/English speech against the live PostgreSQL menu context.
 * Uses longest-phrase-first matching, bounded Levenshtein fuzzy recovery, and dynamic ID lookup.
 */
export function resolveSynonymsToLiveMenu(
  utterance: string,
  liveMenu: LiveMenuContext
): SynonymMatchResult {
  const normalizedText = normalizeUtteranceText(utterance);
  const tokens = normalizedText.split(" ").filter(Boolean);

  const categoryIds = new Set<string>();
  const categorySlugs = new Set<string>();
  const menuItemIds = new Set<string>();
  const menuItemNames = new Set<string>();
  const variantTokens = new Set<string>();
  const addOnIds = new Set<string>();
  const addOnNames = new Set<string>();
  const modifierTags = new Set<string>();
  const matchedTerms = new Set<string>();

  if (!normalizedText) {
    return {
      normalizedText: "",
      categoryIds: [],
      categorySlugs: [],
      menuItemIds: [],
      menuItemNames: [],
      variantTokens: [],
      addOnIds: [],
      addOnNames: [],
      modifierTags: [],
      ambiguous: false,
      matchedTerms: [],
    };
  }

  // 1. Categories
  for (const hit of matchEntries(normalizedText, tokens, SORTED_CATEGORY_ALIASES, true)) {
    const target = hit.canonical.toLowerCase();
    const matchedCat = liveMenu.categories.find(
      (c) =>
        c.slug.toLowerCase() === target ||
        c.name.toLowerCase() === target ||
        c.slug.toLowerCase().includes(target.replace(/s$/, "")) ||
        c.name.toLowerCase().includes(target.replace(/s$/, ""))
    );
    if (matchedCat) {
      categoryIds.add(matchedCat.id);
      categorySlugs.add(matchedCat.slug);
      matchedTerms.add(hit.matchedAlias);
    }
  }

  // 2. Variants (keeping "regular" -> "small" alias parity via normalizeVariantToken)
  for (const hit of matchEntries(normalizedText, tokens, SORTED_VARIANT_ALIASES, true)) {
    const token =
      hit.canonical.toLowerCase() === "double patty"
        ? "double"
        : normalizeVariantToken(hit.canonical);
    if (token) {
      variantTokens.add(token);
      matchedTerms.add(hit.matchedAlias);
    }
  }

  // 3. Add-Ons (distinguish Cheese Burst vs Extra Cheese cleanly!)
  for (const hit of matchEntries(normalizedText, tokens, SORTED_ADDON_ALIASES, false)) {
    const target = hit.canonical.toLowerCase();
    for (const item of liveMenu.items) {
      for (const addon of item.addOns) {
        const aLower = addon.name.toLowerCase();
        if (aLower === target || aLower.includes(target)) {
          addOnIds.add(addon.id);
          addOnNames.add(addon.name);
          matchedTerms.add(hit.matchedAlias);
        }
      }
    }
  }

  // 4. Items (exact + phonetic aliases + substring match for broad terms like "paneer")
  for (const hit of matchEntries(normalizedText, tokens, SORTED_ITEM_ALIASES, true)) {
    const target = hit.canonical.toLowerCase();
    const exactMatches = liveMenu.items.filter(
      (i) => i.name.toLowerCase() === target
    );
    const matches =
      exactMatches.length > 0
        ? exactMatches
        : liveMenu.items.filter((i) => i.name.toLowerCase().includes(target));

    for (const item of matches) {
      menuItemIds.add(item.id);
      menuItemNames.add(item.name);
      matchedTerms.add(hit.matchedAlias);
    }
  }

  // Also check direct live item names not listed in synonyms.json
  for (const item of liveMenu.items) {
    if (containsWholePhrase(normalizedText, item.name)) {
      menuItemIds.add(item.id);
      menuItemNames.add(item.name);
      matchedTerms.add(item.name.toLowerCase());
    }
  }

  // 5. Modifiers (taste/dietary filters)
  for (const hit of matchEntries(normalizedText, tokens, SORTED_MODIFIER_ALIASES, true)) {
    modifierTags.add(hit.canonical);
    matchedTerms.add(hit.matchedAlias);

    // For "spicy" ("tikha"), also surface matching spicy menu items when none specifically matched
    if (hit.canonical === "spicy" && menuItemIds.size === 0) {
      for (const item of liveMenu.items) {
        const iLower = item.name.toLowerCase();
        if (SPICY_ITEM_HINTS.some((kw) => iLower.includes(kw))) {
          menuItemIds.add(item.id);
          menuItemNames.add(item.name);
        }
      }
    }
  }

  return {
    normalizedText,
    categoryIds: Array.from(categoryIds),
    categorySlugs: Array.from(categorySlugs),
    menuItemIds: Array.from(menuItemIds),
    menuItemNames: Array.from(menuItemNames),
    variantTokens: Array.from(variantTokens),
    addOnIds: Array.from(addOnIds),
    addOnNames: Array.from(addOnNames),
    modifierTags: Array.from(modifierTags),
    ambiguous: menuItemIds.size > 1,
    matchedTerms: Array.from(matchedTerms),
  };
}

/**
 * Computes an item's lowest currently available price (already includes active IST CloudDiscountRule).
 */
export function getItemStartingPrice(item: MenuContextItem): number {
  if (item.variants.length > 0) {
    return Math.min(...item.variants.map((v) => v.price));
  }
  return item.displayPrice;
}

export interface AmbiguousItemResult {
  ambiguous: boolean;
  matches: MenuContextItem[];
  searchQuery?: string;
  categorySlug?: string;
}

/**
 * Detects when an utterance matches multiple live menu items (e.g., "ek paneer pizza de do"
 * when 4 paneer pizzas exist) without naming any single exact item.
 */
export function detectAmbiguousItemRequest(
  utterance: string,
  liveMenu: LiveMenuContext
): AmbiguousItemResult {
  const normalized = normalizeUtteranceText(utterance);
  if (!normalized) return { ambiguous: false, matches: [] };

  // 1. If the user named one exact full live item name (longest match wins), it is NOT ambiguous
  const exactItems = liveMenu.items
    .filter((item) => containsWholePhrase(normalized, item.name))
    .sort((a, b) => b.name.length - a.name.length);
  if (exactItems.length === 1) {
    return {
      ambiguous: false,
      matches: exactItems,
      categorySlug: exactItems[0]!.categorySlug,
    };
  }
  // Multiple distinct exact names (e.g. "Margherita aur Farmhouse") -> explicit multi-item, not ambiguous
  if (exactItems.length > 1) {
    return { ambiguous: false, matches: exactItems };
  }

  // 2. Use synonym resolver + category scoping
  const resolved = resolveSynonymsToLiveMenu(utterance, liveMenu);
  const categorySlug =
    resolved.categorySlugs.length === 1 ? resolved.categorySlugs[0] : undefined;

  const candidatePool = categorySlug
    ? liveMenu.items.filter((i) => i.categorySlug === categorySlug)
    : liveMenu.items;

  let matches = candidatePool.filter((i) => resolved.menuItemIds.includes(i.id));

  // Fallback: check meaningful non-category tokens (e.g., "chicken", "paneer", "coffee")
  const tokens = normalized
    .split(" ")
    .filter((t) => t.length >= 4 && !STOPWORDS.has(t));
  let searchQuery: string | undefined;

  for (const tok of tokens) {
    if (
      categorySlug &&
      (categorySlug.toLowerCase().includes(tok) || tok.includes(categorySlug.toLowerCase().replace(/s$/, "")))
    ) {
      continue;
    }
    const tokenHits = candidatePool.filter((item) =>
      item.name.toLowerCase().includes(tok)
    );
    if (tokenHits.length > 1) {
      matches = tokenHits;
      searchQuery = tok;
      break;
    }
  }

  // Pick a clean searchQuery from matched item canonical terms when synonym matched (e.g. "panner" -> "paneer")
  if (!searchQuery && matches.length > 1) {
    const commonWord = matches[0]!.name
      .toLowerCase()
      .split(/\s+/)
      .find(
        (w) =>
          w.length >= 4 &&
          w !== categorySlug?.toLowerCase().replace(/s$/, "") &&
          matches.every((m) => m.name.toLowerCase().includes(w))
      );
    searchQuery = commonWord ?? resolved.matchedTerms.find((t) => t !== categorySlug);
  }

  // Sort deterministically by starting price ascending
  matches = [...matches].sort(
    (a, b) => getItemStartingPrice(a) - getItemStartingPrice(b)
  );

  return {
    ambiguous: matches.length > 1,
    matches,
    ...(searchQuery ? { searchQuery } : {}),
    ...(categorySlug ? { categorySlug } : {}),
  };
}

/**
 * Outputs a compact token-efficient alias cheat-sheet filtered strictly to
 * categories, items, variants, and add-ons that exist in liveMenu (zero dead aliases!).
 */
export function formatSynonymsForPrompt(liveMenu: LiveMenuContext): string {
  const lines: string[] = [];

  // Live categories only
  const catEntries: string[] = [];
  for (const [canonical, aliases] of Object.entries(synonymsData.categories)) {
    const cLow = canonical.toLowerCase();
    const liveCat = liveMenu.categories.find(
      (c) =>
        c.slug.toLowerCase() === cLow ||
        c.name.toLowerCase() === cLow ||
        c.slug.toLowerCase().includes(cLow.replace(/s$/, ""))
    );
    if (!liveCat) continue;
    catEntries.push(`${aliases.slice(0, 6).join("/")}=>${liveCat.slug}`);
  }
  if (catEntries.length > 0) lines.push(`CAT: ${catEntries.join(" | ")}`);

  // Live items only
  const itemEntries: string[] = [];
  for (const [canonical, aliases] of Object.entries(synonymsData.items)) {
    const target = canonical.toLowerCase();
    const exists = liveMenu.items.some((i) => i.name.toLowerCase().includes(target));
    if (!exists) continue;
    itemEntries.push(`${aliases.slice(0, 5).join("/")}=>${canonical}`);
  }
  if (itemEntries.length > 0) lines.push(`ITEM: ${itemEntries.join(" | ")}`);

  // Live variants only
  const liveVariantTokens = new Set<string>();
  for (const item of liveMenu.items) {
    for (const v of item.variants) {
      liveVariantTokens.add(normalizeVariantToken(v.name));
    }
  }
  const varEntries: string[] = [];
  for (const [canonical, aliases] of Object.entries(synonymsData.variants)) {
    const tok =
      canonical.toLowerCase() === "double patty"
        ? "double"
        : normalizeVariantToken(canonical);
    if (!liveVariantTokens.has(tok)) continue;
    varEntries.push(`${aliases.slice(0, 5).join("/")}=>${canonical}`);
  }
  if (varEntries.length > 0) lines.push(`SIZE: ${varEntries.join(" | ")}`);

  // Live add-ons only
  const liveAddonNames = new Set<string>();
  for (const item of liveMenu.items) {
    for (const a of item.addOns) liveAddonNames.add(a.name.toLowerCase());
  }
  const addonEntries: string[] = [];
  for (const [canonical, aliases] of Object.entries(synonymsData.addOns)) {
    const target = canonical.toLowerCase();
    const exists = Array.from(liveAddonNames).some((n) => n.includes(target));
    if (!exists) continue;
    addonEntries.push(`${aliases.slice(0, 5).join("/")}=>${canonical}`);
  }
  if (addonEntries.length > 0) lines.push(`ADDON: ${addonEntries.join(" | ")}`);

  return lines.join("\n");
}

/**
 * Combines static sttHotwords with live available item & category names,
 * deduplicated and capped at 50 entries (<= 64 chars each) for Sarvam Saaras v4.
 */
export function getSttHotwords(liveMenu: LiveMenuContext, maxTerms = 50): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  const add = (raw?: string | null) => {
    if (!raw || result.length >= maxTerms) return;
    const cleaned = raw.trim().slice(0, 64);
    const key = cleaned.toLowerCase();
    if (!cleaned || seen.has(key)) return;
    seen.add(key);
    result.push(cleaned);
  };

  add("Hello Pizza Cafe");
  for (const item of liveMenu.items) add(item.name);
  for (const cat of liveMenu.categories) add(cat.name);
  for (const term of synonymsData.sttHotwords) add(term);

  return result;
}
