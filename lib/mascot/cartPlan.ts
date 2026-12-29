import { createHash } from "node:crypto";
import {
  getAddOnsForVariant,
  normalizeVariantToken,
  type LiveMenuContext,
  type MenuContextItem,
} from "./menuContext";
import {
  isContradictoryExtraRequest,
  isExtraQuantityEdit,
  isExtraRemoval,
  removalVerb,
} from "./extraIntent";
import { resolveExtraConflict, resolveExtraQuantityEdit } from "./extraQty";
import { matchNamesLongestFirst, resolveExtraRemoval } from "./removeExtras";
import {
  classifyAddonScope,
  classifyPendingTurnDeterministic,
  detectRankingPreference,
  type SemanticIntent,
} from "./semanticIntent";
import type { CartEdit, CartPlan, PendingCartPlan } from "./cartPlanSchema";
import type { MascotChatRequestValue } from "./schemas";
import { priceCart } from "./checkout";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const pizza = /\bpizzas?\b|pijja|पिज़्ज़ा|पिज्जा|पिज्ज़ा|पिज़्ज़ा/iu;
const expensive =
  /most expensive|priciest|costliest|highest[- ]priced?|most costly|sabse (?:meh[ae]?ng|mah[aei]?ng|meng|m[ae]hng)|सबसे मह[ँं]?ग/iu;
const addons = /add[\s‐‑–-]*ons?|addons?|toppings?|extras?\b|ऐड[\s‐‑–-]*ऑन|एड[\s‐‑–-]*ऑन|टॉपिंग|एक्स्ट्रा/iu;
const several = /multiple|many|several|lots of|most add|zyada|bahut|कई|ज़?्यादा|बहुत/iu;
const swap =
  /\b(?:replace|swap|substitute|badal|badlo|badalna)\b|(?:uski|iski|ke) jagah|बदल|की जगह|रिप्लेस/iu;
const add =
  /\badd\b(?![\s‐‑–-]?ons?\b)|put (?:it|this)|load\s+(?:it|this|that)?\s*up|\border\s+(?:karna|karo|kar\s*do|de\s*do|this|that|it|the|a|me)\b|ऑर्डर\s+करना|ऑर्डर\s+कर\s*दो|ऑर्डर\s+करो|daal do|dal do|laga do|jod do|ऐड कर|जोड़|डाल|लगा\s*दो|सब\s+चाहिए|सारे\s+चाहिए|वो\s+सब\s+चाहिए/iu;
const yes =
  /^(?:yes|ok(?:ay)?|haan|han|ji|हाँ|हां|जी)?\s*(?:wahi wala(?: add kar do)?|वही वाला|isko add kar do|add (?:it|this one)(?: to (?:my |the )?cart)?|kar do|कर दो|इसे जोड़ दो|इसे ऐड कर दो)?$/iu;
const stop = /\b(?:don't|do not|not yet|never|no|cancel|stop|nahi|nahin|mat)\b|नहीं|मत करो|रद्द/iu;
const clean = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFC")
    .replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 2406))
    .replace(/[,!।]+/g, " ")
    .replace(/\.$/, "")
    .replace(/\s+/g, " ")
    .trim();

const availabilityInquiry =
  /\b(?:offer(?:s)?|available\s+hon|available\?|can\s+i\s+get|which\s+pizza|suggest|recommend)\b|available\s+हों|उपलब्ध\s+हों|ऑफ़र\s+करता|ऑफर\s+करता|सुझाव|बढ़िया\s+बताओ/iu;
function classify(t: string, semanticHint?: SemanticIntent | null) {
  const isPizza = pizza.test(t);
  const replace = swap.test(t) && (isPizza || /this one|previous one|wahi wala|इसे|वही वाला/.test(t));
  const ranking = isPizza ? detectRankingPreference(t) : semanticHint?.ranking ?? "none";
  const ranked = isPizza && ranking === "most_expensive";
  const premium = isPizza && ranking === "premium";
  const hasAddonOffer =
    addons.test(t) && (several.test(t) || /\boffer(?:s|ed)?\b|ऑफ़र|ऑफर|possible|available\s+हों|उपलब्ध\s+हों/iu.test(t));
  const recommend =
    (isPizza && hasAddonOffer && !ranked) ||
    premium ||
    semanticHint?.requestType === "recommend_item";
  const modelConfigure = semanticHint?.requestType === "configure_item";
  return {
    replace,
    ranked,
    premium,
    ranking: ranked ? ("most_expensive" as const) : premium ? ("premium" as const) : recommend ? ("most_addons" as const) : ("none" as const),
    recommend,
    fresh: replace || ranked || recommend || modelConfigure,
  };
}

export function isCartPlanRequest(req: MascotChatRequestValue) {
  return (
    !!req.journey &&
    (!!req.journey.plan ||
      isContradictoryExtraRequest(req.transcript, req.cartSnapshot) ||
      isExtraQuantityEdit(req.transcript, req.cartSnapshot) ||
      isExtraRemoval(req.transcript, req.cartSnapshot) ||
      classify(clean(req.transcript)).fresh)
  );
}

export function buildProposalFromMenuItem(params: {
  sessionId: string;
  cartId: string;
  cart: MascotCartItemSnapshot[];
  menu: LiveMenuContext;
  menuItemId: string;
  variantId?: string;
  transcript: string;
}): CartPlan | null {
  const all = configurations(params.menu);
  all.sort(
    (a, b) =>
      a.item.id.localeCompare(b.item.id) || (a.variant?.id ?? "").localeCompare(b.variant?.id ?? ""),
  );
  const matching = all.filter(
    (s) => s.item.id === params.menuItemId && (!params.variantId || s.variant?.id === params.variantId),
  );
  if (!matching.length) return null;
  const chosen = matching.length === 1 ? matching[0] : undefined;
  const t = clean(params.transcript);
  const allOptionNames = [...new Set(all.flatMap((s) => s.options.map((a) => a.name)))];
  const scope = optionScope(t, allOptionNames);
  const lineKey = (l: MascotCartItemSnapshot) => [
    l.cartItemId,
    l.menuItemId,
    l.name,
    l.variantId ?? null,
    l.variantName ?? null,
    l.quantity,
    l.unitPrice,
    l.totalPrice,
    l.addOns.map((a) => [a.id, a.name, a.price, a.quantity]),
  ];
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        params.sessionId,
        params.cart.length ? params.cartId : null,
        params.cart.map(lineKey),
        all.map((s) => [
          s.item.id,
          s.item.name,
          s.item.isVeg,
          s.variant?.id,
          s.variant?.name,
          s.price,
          s.options.map((a) => [a.id, a.name, a.price]),
        ]),
      ]),
    )
    .digest("hex");
  const resolvedAddOnIds =
    chosen && scope.extras === "all"
      ? chosen.options.map((o) => o.id)
      : undefined;
  const unresolvedFields: NonNullable<CartPlan["unresolvedFields"]> = [];
  if (!chosen) unresolvedFields.push("size");
  if (scope.extras === "ask") unresolvedFields.push("addons");
  unresolvedFields.push("acceptance");
  return {
    action: "add",
    authorized: false,
    stage: !chosen ? "size" : scope.extras === "ask" ? "scope" : "ready",
    status: "proposed",
    ranking: detectRankingPreference(t),
    candidates: [params.menuItemId],
    variantId: chosen?.variant?.id,
    ranked: false,
    multiple: true,
    extras: scope.extras,
    ...(resolvedAddOnIds ? { resolvedAddOnIds } : {}),
    ...(scope.count !== undefined ? { count: scope.count } : {}),
    addOnQtyPolicy: "default_one",
    unresolvedFields,
    units: 1,
    revision,
  };
}

type Selection = {
  item: MenuContextItem;
  variant?: MenuContextItem["variants"][number];
  price: number;
  options: MenuContextItem["addOns"];
};
export type CartPlanResult = {
  message: string;
  references?: string[];
  plan?: PendingCartPlan;
  choices?: string[];
  change?: {
    item: MenuContextItem;
    action: CartEdit["action"];
    lineId: string;
    lines: MascotCartItemSnapshot[];
  };
};

function configurations(menu: LiveMenuContext) {
  const result: Selection[] = [];
  for (const item of menu.items) {
    const category = menu.categories.find((c) => c.id === item.categoryId);
    if (!pizza.test(item.categorySlug + " " + category?.name)) continue;
    // Never resurrect a menu item whose DB sizes are all unavailable through fallback options.
    if (
      menu.unavailableVariants?.some((v) => v.menuItemId === item.id) &&
      (!item.variants.length || item.optionsSource === "fallback")
    )
      continue;
    for (const variant of item.variants.length ? item.variants : [undefined]) {
      const price =
        item.optionsSource === "fallback" && variant?.originalPrice === 0
          ? item.basePrice
          : (variant?.price ?? item.displayPrice);
      const options = getAddOnsForVariant(item, variant?.name).sort(
        (a, b) => b.price - a.price || a.id.localeCompare(b.id),
      );
      result.push({ item, variant, price, options });
    }
  }
  return result;
}

const label = (s: Selection) =>
  `${s.item.name}${s.variant ? " (" + s.variant.name + ")" : ""} ₹${s.price}`;
const ask = (
  plan: CartPlan,
  stage: CartPlan["stage"],
  message: string,
  choices: string[],
): CartPlanResult => ({
  plan: { ...plan, stage },
  message,
  choices,
  references: plan.candidates.slice(0, 8),
});
function pick<T>(values: T[], text: string, name: (v: T) => string) {
  const index = text.match(/^(?:line |option |item )?(\d+)$/)?.[1];
  if (index) return values[Number(index) - 1];
  const matches = values.filter((v) => clean(name(v)) === text);
  return matches.length === 1 ? matches[0] : undefined;
}

const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const asNumber = (word: string) => numbers[word] ?? Number(word);

function optionScope(
  t: string,
  availableOptionNames: string[] = [],
): Pick<CartPlan, "extras" | "count" | "selectedIds"> & {
  hasExceptionOrNegation?: boolean;
  namedOptionNames?: string[];
} {
  const hasLoad =
    /\bload\s+(?:it|this|that)?\s*up\b|\bwith\s+everything\b|\bfull(?:y)?\s+loaded\b|\bplain\b/iu.test(
      t,
    );
  if (!addons.test(t) && !hasLoad) return { extras: "none" };
  const tail = t.split(pizza).at(-1) ?? t;
  const classified = classifyAddonScope(t, availableOptionNames, { tailText: tail });
  if (classified.hasExceptionOrNegation) {
    return { extras: "ask", hasExceptionOrNegation: true };
  }
  if (classified.scope === "top_n" && classified.topN !== undefined) {
    return { extras: "top", count: classified.topN };
  }
  if (classified.scope === "all_compatible") return { extras: "all" };
  if (classified.scope === "highest_priced") return { extras: "highest" };
  if (classified.scope === "none") return { extras: "none" };
  if (classified.scope === "named_subset" && classified.namedOptionNames.length > 0) {
    return { extras: "named", namedOptionNames: classified.namedOptionNames };
  }
  return { extras: "ask" };
}

// Consume numbers only when the noun or unit tells us what they count.
function quantities(t: string, scope: ReturnType<typeof optionScope>) {
  const match = t.match(
    /(?:^|\s)(-?\d+(?:\.\d+)?|one|two|three|four|five)\s*(?:x\s*)?(?:(?:most expensive|sabse mehngi|सबसे महंगा|available|large|medium|small)\s+)*(?:pizzas?\b|पिज्जा|पिज़्ज़ा)/,
  );
  const quantity = match ? asNumber(match[1]) : undefined;
  const rest = match ? t.replace(match[0], " ") : t;
  const times = rest.match(
    /(?:\b(?:qty|quantity|x)|×)\s*(?:of |to )?(\d+)\b|\b(\d+)\s*(?:x\b|each|times)/,
  );
  const doubled = /double|twice|dugn|dogun|दो ?गुन|डबल|दोगुन/.test(rest);
  const units = times ? Number(times[1] ?? times[2]) : doubled ? 2 : 1;
  const leftover = times ? rest.replace(times[0], " ") : rest;
  const unknown = scope.count === undefined ? leftover : leftover.replace(/\b\d+\b/, " ");
  const invalid =
    /\d|triple|thrice|\b(?:six|seven|eight|nine|ten)\b/.test(unknown) ||
    (doubled && units !== 2) ||
    (units !== 1 && scope.extras === "none") ||
    [quantity, units, scope.count].some(
      (n) => n !== undefined && (!Number.isInteger(n) || n < 1 || n > 20),
    );
  return { quantity, units, invalid };
}

function startPlan(
  t: string,
  journey: NonNullable<MascotChatRequestValue["journey"]>,
  intent: ReturnType<typeof classify>,
  menu: LiveMenuContext,
  all: Selection[],
  byId: Map<string, MenuContextItem>,
  revision: string,
  semanticHint?: SemanticIntent | null,
): CartPlan | CartPlanResult {
  const { replace, ranked, premium, ranking, recommend } = intent;
  const previous =
    journey.plan?.action === "removeExtras" ||
    journey.plan?.action === "updateAddonQty" ||
    journey.plan?.action === "extraConflict"
      ? undefined
      : journey.plan;
  const isRecommendationInquiry =
    (premium || availabilityInquiry.test(t)) &&
    !/\b(?:immediately|straight away|right now|directly)\b/i.test(t) &&
    !(ranked && add.test(t) && !availabilityInquiry.test(t));
  const wantsAdd =
    add.test(t) &&
    !isRecommendationInquiry &&
    !/\?|can you show|show me .*options$/.test(t);
  const allOptionNames = [...new Set(all.flatMap((s) => s.options.map((a) => a.name)))];
  let scope = optionScope(t, allOptionNames);
  if (
    scope.extras === "none" &&
    !scope.hasExceptionOrNegation &&
    semanticHint &&
    !semanticHint.hasExceptionOrNegation &&
    semanticHint.confidence >= 0.6
  ) {
    if (semanticHint.addonScope === "all_compatible") scope = { extras: "all" };
    else if (semanticHint.addonScope === "highest_priced") scope = { extras: "highest" };
    else if (semanticHint.addonScope === "top_n" && semanticHint.topN)
      scope = { extras: "top", count: semanticHint.topN };
  }
  if (/(?:under|below|less than|up to|budget)\s*₹?\s*(\d+)/.test(t))
    return {
      message: "Is the budget for the pizza alone or the full configuration? Your cart is unchanged.",
    };
  const { quantity: quantityRequested, units: multiplier, invalid } = quantities(t, scope);
  if (invalid)
    return {
      message:
        "Please specify the pizza count and add-on quantity separately (1 to 20 each). Your cart is unchanged.",
    };
  const noExtrasOnly = /\b(?:without\s+(?:any\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|no\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?))\b/iu.test(
    t,
  );
  if (
    !noExtrasOnly &&
    /\b(without|except|excluding|vegan|gluten|allerg\w*|jain|cheapest|but not|only if)\b|बिना/.test(t)
  )
    return { message: "Which exact pizza and options meet that restriction? Your cart is unchanged." };
  if (
    /\b(?:add|put)\b (?:it |this )?(?:to |in )(?:my |the )?cart .*?(?:choose|select|double|replace)/.test(
      t,
    )
  )
    return {
      message: "Which configuration should I finish before adding the pizza? Your cart is unchanged.",
    };

  const names = Array.from(byId.values()).filter((i) => t.includes(clean(i.name)));
  const unavailable = menu.unavailableItems.some((i) => t.includes(clean(i.name)));
  if (unavailable)
    return { message: "That pizza is unavailable. Which available pizza would you like?" };
  let pool = all;
  const needsMultiple = recommend || (replace && !!previous?.multiple);
  if (ranked && !expensive.test(t.split(pizza)[0]) && addons.test(t) && !names.length)
    return { message: "Which pizza should I use for the most expensive add-ons?" };
  if (needsMultiple) {
    const withMultiple = pool.filter((s) => s.options.length >= 2);
    if (withMultiple.length) pool = withMultiple;
    else if (!premium) pool = withMultiple;
  }
  if ((ranked || premium) && scope.extras !== "none")
    pool = pool.filter((s) => s.options.length >= (scope.count ?? 1));
  if (/\bnon[- ]?veg\b/.test(t)) pool = pool.filter((s) => !s.item.isVeg);
  else if (/\bveg(?:etarian)?\b|शाकाहारी/.test(t)) pool = pool.filter((s) => s.item.isVeg);
  const sizeTokens = t.match(/\b(?:small|medium|large|jumbo|regular)\b/g) ?? [];
  const sizes = pool.filter(
    (s) =>
      s.variant &&
      (t.includes(clean(s.variant.name)) ||
        sizeTokens.some(
          (token) => normalizeVariantToken(s.variant!.name) === normalizeVariantToken(token),
        )),
  );
  if (new Set(sizeTokens).size > 1)
    return { message: "Which single size would you like? Your cart is unchanged." };
  if (sizes.length) pool = sizes;
  else if (/\b(small|medium|large|jumbo|regular)\b/.test(t))
    return { message: "That size is unavailable. Which available size do you want?" };
  if (ranked && !addons.test(t) && /\bwith\b|के साथ/.test(t) && !replace)
    return { message: "Which size and compatible add-ons should I use? Your cart is unchanged." };
  if (replace) {
    const destination = t.split(/\bwith\b|\binstead use\b/).at(-1)!;
    const explicit = names.filter((i) => destination.includes(clean(i.name)) && destination !== t);
    const contextual =
      /this (one|pizza)|that (one|pizza)|with it|wahi|isko|isse|is se|इसे|इससे|वही|ये वाला/.test(t);
    if (!explicit.length && !contextual && !ranked)
      return { message: "Which available pizza should replace the previous one?" };
    const targetIds = explicit.length
      ? explicit.map((i) => i.id)
      : (previous?.candidates ?? journey.references);
    if (!ranked) pool = pool.filter((s) => targetIds.includes(s.item.id));
    if (!ranked && !explicit.length && targetIds.some((id) => !byId.has(id)))
      return {
        message: "The previous selection is unavailable or ambiguous. Which pizza should I use?",
      };
  } else if (names.length) pool = pool.filter((s) => names.includes(s.item));
  if (!pool.length)
    return {
      message: "No available pizza matches those choices. Which pizza or size would you like instead?",
    };
  if (ranked) {
    const highest = Math.max(...pool.map((s) => s.price));
    pool = pool.filter((s) => s.price === highest);
  } else if (premium) {
    // Non-superlative "expensive/premium" favors configurations with both high price and rich add-on support.
    const maxOptions = Math.max(...pool.map((s) => s.options.length));
    const rich = pool.filter((s) => s.options.length === maxOptions);
    const highest = Math.max(...rich.map((s) => s.price));
    pool = rich.filter((s) => s.price === highest);
  } else if (recommend) {
    const most = Math.max(...pool.map((s) => s.options.length));
    pool = pool.filter((s) => s.options.length === most);
  }
  const candidates = [...new Set(pool.map((s) => s.item.id))];
  if (candidates.length > 32)
    return { message: "Which pizza name or size should I use to narrow this down?" };
  const resolvedSelection =
    pool.length === 1 && (ranked || premium || sizes.length > 0 || (recommend && pool[0].options.length > 0))
      ? pool[0]
      : undefined;
  const resolvedExtras =
    recommend && !wantsAdd && !premium && scope.extras === "ask"
      ? ("none" as const)
      : scope.extras;
  const resolvedAddOnIds =
    resolvedSelection && resolvedExtras === "all"
      ? resolvedSelection.options.map((o) => o.id)
      : undefined;
  const plan: CartPlan = {
    action: replace ? "replace" : "add",
    authorized: replace || wantsAdd,
    stage: "ready",
    status: replace || wantsAdd ? "ready" : "proposed",
    ranking,
    revision,
    candidates,
    ranked: ranked || (premium && !!resolvedSelection),
    multiple: needsMultiple,
    quantity: quantityRequested,
    units: multiplier,
    addOnQtyPolicy: multiplier > 1 ? "explicit" : "default_one",
    variantId: resolvedSelection?.variant?.id,
    ...(resolvedAddOnIds ? { resolvedAddOnIds } : {}),
    extras: resolvedExtras,
    ...(scope.count !== undefined ? { count: scope.count } : {}),
  };
  if (scope.extras === "named" && scope.namedOptionNames?.length && pool.length === 1) {
    const allowed = pool[0].options;
    const namedLower = new Set(scope.namedOptionNames.map((n) => n.toLowerCase()));
    const matchedIds = allowed.filter((o) => namedLower.has(o.name.toLowerCase())).map((o) => o.id);
    if (matchedIds.length !== scope.namedOptionNames.length) {
      return {
        message: "One or more requested add-ons are not available for that pizza and size. Your cart is unchanged.",
      };
    }
    plan.selectedIds = matchedIds;
  } else if (scope.extras === "named" && scope.namedOptionNames?.length) {
    // Store IDs matched against candidate union; selectExtras validates per-variant compatibility.
    const namedLower = new Set(scope.namedOptionNames.map((n) => n.toLowerCase()));
    plan.selectedIds = [
      ...new Set(
        pool
          .flatMap((s) => s.options)
          .filter((o) => namedLower.has(o.name.toLowerCase()))
          .map((o) => o.id),
      ),
    ];
  }
  if (
    replace &&
    previous &&
    !ranked &&
    previous.candidates.length === 1 &&
    candidates[0] === previous.candidates[0]
  ) {
    plan.variantId ??= previous.variantId;
    plan.selectedIds = previous.selectedIds;
    if (!addons.test(t)) {
      plan.extras = previous.extras;
      plan.units = previous.units;
      plan.count = previous.count;
    }
  }
  return plan;
}

function describePendingPlan(
  plan: CartPlan,
  all: Selection[],
  cart: MascotCartItemSnapshot[],
  infoFields: SemanticIntent["infoFields"],
): CartPlanResult {
  const candidates = all.filter(
    (s) =>
      plan.candidates.includes(s.item.id) &&
      (!plan.variantId || s.variant?.id === plan.variantId),
  );
  if (!candidates.length) {
    return { message: "That pizza is no longer available. Please choose another pizza." };
  }
  const existing = cart.find(
    (l) =>
      plan.candidates.includes(l.menuItemId) &&
      (!plan.variantId || l.variantId === plan.variantId),
  );
  if (existing && candidates.length === 1) {
    const varLabel = existing.variantName ? ` (${existing.variantName})` : "";
    return {
      plan,
      references: [existing.menuItemId],
      message: `In your cart: ${existing.quantity} × ${existing.name}${varLabel} (base ₹${existing.unitPrice}, ${existing.addOns.length} add-ons, line total ₹${existing.totalPrice}).`,
    };
  }
  const wantsAddons = infoFields?.includes("addons");
  const lines = candidates.slice(0, 3).map((s) => {
    const base = label(s);
    if (wantsAddons) {
      const list = s.options.length
        ? s.options.map((a) => `${a.name} ₹${a.price}`).join(", ")
        : "no add-ons";
      return `${base} — ${s.options.length} eligible add-ons: ${list}`;
    }
    return `${base} (${s.options.length} eligible add-ons)`;
  });
  const suffix =
    plan.stage === "scope"
      ? " Which add-ons would you like (all, most expensive, or none)?"
      : plan.stage === "size"
        ? " Which size would you like?"
        : "";
  return {
    plan,
    references: plan.candidates.slice(0, 8),
    message: `Currently selected: ${lines.join(" · ")}.${suffix}`,
    choices:
      plan.stage === "scope"
        ? ["All add-ons", "Most expensive", "No add-ons"]
        : undefined,
  };
}

function selectExtras(
  plan: CartPlan,
  selected: Selection,
  t: string,
  fresh: boolean,
  pendingIntent?: SemanticIntent | null,
): CartPlanResult | Selection["options"] {
  if (plan.extras === "ask") {
    if (!fresh && plan.stage === "scope") {
      if (pendingIntent?.requestType === "answer_addon_scope") {
        if (pendingIntent.hasExceptionOrNegation) {
          return ask(
            plan,
            "scope",
            "Please name the exact add-ons you want (without exclusions).",
            ["All add-ons", "Most expensive", "No add-ons"],
          );
        }
        if (pendingIntent.addonScope === "all_compatible") plan.extras = "all";
        else if (pendingIntent.addonScope === "highest_priced") plan.extras = "highest";
        else if (pendingIntent.addonScope === "none") plan.extras = "none";
        else if (pendingIntent.addonScope === "top_n" && pendingIntent.topN) {
          plan.extras = "top";
          plan.count = pendingIntent.topN;
        } else if (pendingIntent.addonScope === "named_subset") {
          const matchedNames = matchNamesLongestFirst(
            t,
            selected.options.map((a) => a.name),
          );
          const lowerSet = new Set(matchedNames.map((n) => n.toLowerCase()));
          const ids = selected.options.filter((a) => lowerSet.has(a.name.toLowerCase())).map((a) => a.id);
          if (ids.length > 0) {
            plan.extras = "named";
            plan.selectedIds = ids;
          }
        }
      }
      if (plan.extras === "ask") {
        if (/^(all|all add-ons|sabhi|सभी)$/.test(t)) plan.extras = "all";
        else if (/^(highest|most expensive|sabse mehnga|सबसे महंगा)$/.test(t)) plan.extras = "highest";
        else if (/^(no add-ons|no extras)$/.test(t)) plan.extras = "none";
      }
    }
    if (plan.extras === "ask")
      return ask(plan, "scope", "Which add-ons should I include?", [
        "Most expensive",
        "All add-ons",
        "No add-ons",
      ]);
  }
  const options = selected.options;
  if (plan.extras === "all" && options.length === 0) {
    return {
      message: `${selected.item.name}${selected.variant ? " (" + selected.variant.name + ")" : ""} has no compatible add-ons available.`,
      references: [selected.item.id],
    };
  }
  if (plan.extras === "named") {
    const idSet = new Set(plan.selectedIds ?? []);
    const picked = options.filter((a) => idSet.has(a.id));
    if (!picked.length) {
      return ask(
        { ...plan, extras: "ask", selectedIds: undefined },
        "scope",
        "The requested add-ons aren't available for this size. Which add-ons should I include?",
        ["All add-ons", "Most expensive", "No add-ons"],
      );
    }
    return picked;
  }
  let extras =
    plan.extras === "none"
      ? []
      : plan.extras === "all"
        ? options
        : plan.extras === "top"
          ? options.slice(0, plan.count)
          : options.filter((a) => a.price === options[0].price);
  if (plan.extras === "top" && options[extras.length]?.price === extras.at(-1)?.price) {
    const cutoff = extras.at(-1)!.price;
    const higher = options.filter((a) => a.price > cutoff);
    const tied = options.filter((a) => a.price === cutoff);
    const selectedIds = new Set(plan.selectedIds);
    if (!fresh && plan.stage === "tie") {
      const chosen = pick(
        tied.filter((a) => !selectedIds.has(a.id)),
        t,
        (a) => a.name,
      );
      if (chosen) selectedIds.add(chosen.id);
    }
    const picked = tied.filter((a) => selectedIds.has(a.id));
    if (higher.length + picked.length < extras.length) {
      const available = tied.filter((a) => !selectedIds.has(a.id)).map((a) => a.name);
      return ask(
        { ...plan, selectedIds: picked.map((a) => a.id) },
        "tie",
        `Several add-ons tie at ₹${cutoff}. Pick one — ${available.join(", ")}.`,
        available,
      );
    }
    extras = [...higher, ...picked];
  }
  return extras;
}

export function resolveCartPlan(
  req: MascotChatRequestValue,
  menu: LiveMenuContext,
  semanticHint?: SemanticIntent | null,
): CartPlanResult | null {
  const { journey, cartSnapshot: cart } = req;
  const t = clean(req.transcript);
  const mayNameAbsentAddon =
    !!journey &&
    removalVerb.test(t) &&
    cart.some((l) => l.addOns.length > 0) &&
    (() => {
      let textWithoutItems = t;
      for (const name of matchNamesLongestFirst(
        t,
        cart.map((l) => l.name),
      )) {
        const escaped = name.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        textWithoutItems = textWithoutItems.replace(new RegExp(escaped, "gi"), " ");
      }
      return (
        matchNamesLongestFirst(
          textWithoutItems,
          menu.items.flatMap((i) => i.addOns.map((a) => a.name)),
        ).length > 0
      );
    })();
  if (!journey || (!isCartPlanRequest(req) && !mayNameAbsentAddon && !semanticHint)) return null;
  if (
    journey.plan?.action === "extraConflict" ||
    isContradictoryExtraRequest(t, cart)
  ) {
    const conflict = resolveExtraConflict(req, menu, t);
    if (conflict) return conflict;
  }
  const removing = isExtraRemoval(t, cart) || mayNameAbsentAddon;
  if (removing || journey.plan?.action === "removeExtras") {
    const removal = resolveExtraRemoval(req, menu, t, removing);
    if (removal) return removal;
  }
  const qtyEditing = isExtraQuantityEdit(t, cart);
  if (qtyEditing || journey.plan?.action === "updateAddonQty") {
    const qtyEdit = resolveExtraQuantityEdit(req, menu, t, qtyEditing);
    if (qtyEdit) return qtyEdit;
  }
  const intent = classify(t, semanticHint);
  const previous =
    journey.plan?.action === "removeExtras" ||
    journey.plan?.action === "updateAddonQty" ||
    journey.plan?.action === "extraConflict"
      ? undefined
      : journey.plan;
  const { replace } = intent;
  // A follow-up answering a pending add-on scope or proposal (e.g., "every possible add-ons in that pizza")
  // must merge into the existing plan rather than spawning a fresh un-authorized recommendation!
  const continuesPending =
    !!previous &&
    (previous.stage === "scope" || previous.status === "proposed" || previous.stage === "ready") &&
    !intent.ranked &&
    !intent.premium &&
    !intent.replace;
  const fresh = continuesPending ? false : intent.fresh;
  if (!fresh && !previous) return null;
  const all = configurations(menu);
  all.sort(
    (a, b) =>
      a.item.id.localeCompare(b.item.id) || (a.variant?.id ?? "").localeCompare(b.variant?.id ?? ""),
  );
  const lineKey = (l: MascotCartItemSnapshot) => [
    l.cartItemId,
    l.menuItemId,
    l.name,
    l.variantId ?? null,
    l.variantName ?? null,
    l.quantity,
    l.unitPrice,
    l.totalPrice,
    l.addOns.map((a) => [a.id, a.name, a.price, a.quantity]),
  ];
  const revision = createHash("sha256")
    .update(
      JSON.stringify([
        req.sessionId,
        cart.length ? journey.cartId : null,
        cart.map(lineKey),
        all.map((s) => [
          s.item.id,
          s.item.name,
          s.item.isVeg,
          s.variant?.id,
          s.variant?.name,
          s.price,
          s.options.map((a) => [a.id, a.name, a.price]),
        ]),
      ]),
    )
    .digest("hex");
  if (previous && (!fresh || replace) && previous.revision !== revision)
    return {
      message: "The menu or cart changed. Please select the pizza again. Your cart is unchanged.",
    };
  let pendingIntent: SemanticIntent | null = null;
  if (previous && !fresh) {
    const pendingOptions = all
      .filter(
        (s) =>
          previous.candidates.includes(s.item.id) &&
          (!previous.variantId || s.variant?.id === previous.variantId),
      )
      .flatMap((s) => s.options.map((a) => a.name));
    pendingIntent = classifyPendingTurnDeterministic(
      t,
      previous.stage,
      pendingOptions,
      previous.status === "proposed",
    );
    if (pendingIntent.requestType === "ambiguous" && semanticHint && semanticHint.confidence >= 0.6) {
      pendingIntent = semanticHint;
    }
    if (pendingIntent.requestType === "cancel_plan") {
      return { message: "Okay, I cancelled that selection. Your cart is unchanged." };
    }
    if (pendingIntent.requestType === "ask_pending_info") {
      return describePendingPlan(previous, all, cart, pendingIntent.infoFields);
    }
    if (pendingIntent.requestType === "unrelated_or_exit") {
      return null;
    }
    if (previous.stage === "scope" && pendingIntent.requestType === "acknowledgment") {
      return ask(previous, "scope", "Which add-ons should I include?", [
        "All add-ons",
        "Most expensive",
        "No add-ons",
      ]);
    }
  }
  const byId = new Map(all.map((s) => [s.item.id, s.item]));
  const follow = !!t && yes.test(t);
  let plan: CartPlan;
  if (fresh) {
    const stopCheckText = t.replace(
      /\b(?:no\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|without\s+(?:any\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|plain)\b/giu,
      " ",
    );
    if (stop.test(stopCheckText)) return { message: "Your cart is unchanged." };
    const result = startPlan(t, journey, intent, menu, all, byId, revision, semanticHint);
    if ("message" in result) return result;
    plan = result;
  } else {
    plan = { ...previous! };
    // Preserve known variant/extras/quantity while merging newly provided user details.
    if (
      previous!.stage === "scope" &&
      pendingIntent?.requestType === "change_size" &&
      pendingIntent.sizeHint
    ) {
      const targetSize = all.find(
        (s) =>
          plan.candidates.includes(s.item.id) &&
          s.variant &&
          normalizeVariantToken(s.variant.name) === normalizeVariantToken(pendingIntent!.sizeHint!),
      );
      if (!targetSize) {
        return ask(
          plan,
          "scope",
          `That size is unavailable. Still keeping your current selection — which add-ons should I include?`,
          ["All add-ons", "Most expensive", "No add-ons"],
        );
      }
      plan.variantId = targetSize.variant?.id;
      return ask(
        plan,
        "scope",
        `Updated size to ${targetSize.variant?.name} (₹${targetSize.price}, ${targetSize.options.length} eligible add-ons). Which add-ons should I include?`,
        ["All add-ons", "Most expensive", "No add-ons"],
      );
    }
    if (pendingIntent?.requestType === "accept_proposal") {
      if (pendingIntent.explicitAcceptance) plan.authorized = true;
      if (pendingIntent.sizeHint) {
        const targetSize = all.find(
          (s) =>
            plan.candidates.includes(s.item.id) &&
            s.variant &&
            normalizeVariantToken(s.variant.name) === normalizeVariantToken(pendingIntent!.sizeHint!),
        );
        if (!targetSize) {
          return ask(
            plan,
            "size",
            "That size is unavailable. Which available size would you like?",
            all
              .filter((s) => plan.candidates.includes(s.item.id) && s.variant)
              .map((s) => s.variant!.name),
          );
        }
        if (plan.extras === "all" && targetSize.options.length === 0) {
          return ask(
            previous!,
            "ready",
            `${targetSize.variant?.name} has no compatible add-ons available for ${targetSize.item.name}. Keeping ${all.find((s) => s.variant?.id === previous?.variantId)?.variant?.name ?? "your current size"} — would you like to keep it?`,
            ["Add it", "Cancel"],
          );
        }
        plan.variantId = targetSize.variant?.id;
        // Recalculate resolved add-on IDs for the newly chosen variant.
        plan.resolvedAddOnIds =
          plan.extras === "all" ? targetSize.options.map((o) => o.id) : undefined;
      }
      if (!pendingIntent.hasExceptionOrNegation) {
        if (pendingIntent.addonScope === "all_compatible") plan.extras = "all";
        else if (pendingIntent.addonScope === "highest_priced") plan.extras = "highest";
        else if (pendingIntent.addonScope === "none") plan.extras = "none";
        else if (pendingIntent.addonScope === "top_n" && pendingIntent.topN) {
          plan.extras = "top";
          plan.count = pendingIntent.topN;
        }
      } else if (pendingIntent.addonScope !== "unspecified") {
        return ask(
          { ...plan, extras: "ask", authorized: false },
          "scope",
          "Please name the exact add-ons you want (without exclusions).",
          ["All add-ons", "Most expensive", "No add-ons"],
        );
      }
    }
    if (pendingIntent?.requestType === "answer_addon_scope" && pendingIntent.sizeHint) {
      const targetSize = all.find(
        (s) =>
          plan.candidates.includes(s.item.id) &&
          s.variant &&
          normalizeVariantToken(s.variant.name) === normalizeVariantToken(pendingIntent!.sizeHint!),
      );
      if (targetSize) plan.variantId = targetSize.variant?.id;
    }
    if (follow) plan.authorized = true;
    const handledProposal =
      pendingIntent?.requestType === "accept_proposal" &&
      (pendingIntent.explicitAcceptance ||
        pendingIntent.addonScope !== "unspecified" ||
        !!pendingIntent.sizeHint);
    if (!follow && !handledProposal && plan.stage === "ready" && /^(?:add it|add this one|isko add)/.test(t))
      return ask(plan, "ready", "Do you want the proposed configuration as shown?", [
        "Add it",
        "Cancel",
      ]);
    if (!follow && !handledProposal && plan.stage === "ready") return null;
  }
  const candidates = plan.candidates.map((id) => byId.get(id)).filter((i) => !!i);
  if (!candidates.length || candidates.length !== plan.candidates.length)
    return { message: "That choice is no longer available. Please choose another pizza." };
  let item = candidates[0];
  if (candidates.length > 1) {
    const choice = !fresh && pick(candidates, t, (i) => i.name);
    if (!choice)
      return ask(
        plan,
        "product",
        `Which pizza — ${candidates.map((i, n) => labelChoice(i.name, n)).join(", ")}?`,
        candidates.map((i) => i.name),
      );
    item = choice;
    plan.candidates = [item.id];
  }
  let source: MascotCartItemSnapshot | undefined;
  if (plan.action === "replace") {
    const pizzas = cart.filter((line) => byId.has(line.menuItemId));
    if (!pizzas.length)
      return { message: "There is no available pizza line to replace. Your cart is unchanged." };
    const sourceText = t.split(/\bwith\b/)[0];
    const named = pizzas.filter((l) => sourceText.includes(clean(byId.get(l.menuItemId)!.name)));
    if (
      fresh &&
      !named.length &&
      /\bwith\b/.test(t) &&
      !/previous|old|last|in (?:my |the )?cart|my pizza|the pizza|current|first|this pizza/.test(
        sourceText,
      ) &&
      !/^(replace|swap) (?:a )?pizza$/.test(sourceText.trim())
    )
      return { message: "Which pizza in the cart should I replace? Your cart is unchanged." };
    const possible = named.length ? named : pizzas;
    source = plan.sourceId
      ? possible.find((i) => i.cartItemId === plan.sourceId)
      : possible.length === 1
        ? possible[0]
        : !fresh && plan.stage === "source"
          ? pick(possible, t, (i) => i.name)
          : undefined;
    if (!source)
      return ask(
        plan,
        "source",
        `Which cart line should I replace? ${pizzas.map((l, i) => labelChoice(l.name + " " + (l.variantName ?? "") + " ×" + l.quantity, i)).join(", ")}`,
        pizzas.map((_, i) => "Line " + (i + 1)),
      );
    if (source.menuItemId === item.id && !plan.variantId && !plan.ranked && plan.extras === "none")
      return {
        message: "That pizza is already on this line. Which size or customization should change?",
      };
    plan.sourceId = source.cartItemId;
  }
  let choices = all.filter(
    (s) =>
      s.item.id === item.id &&
      (!plan.multiple || s.options.length >= 2) &&
      (plan.extras === "none" || s.options.length >= (plan.count ?? 1)),
  );
  if (plan.ranked && !plan.variantId)
    choices = choices.filter((s) => s.price === Math.max(...choices.map((c) => c.price)));
  if (!choices.length)
    return { message: "No compatible size and add-ons are available. Your cart is unchanged." };
  if (!plan.authorized && plan.multiple && plan.extras === "none") {
    const sizes = choices
      .map((s) => `${s.variant?.name ?? "Standard"} ₹${s.price} (${s.options.length} add-ons)`)
      .join(", ");
    return ask(plan, "ready", `${item.name} · ${sizes}.`, ["Add it"]);
  }
  let selected = plan.variantId
    ? choices.find((s) => s.variant?.id === plan.variantId)
    : choices.length === 1
      ? choices[0]
      : undefined;
  if (!selected && !fresh && plan.stage === "size") {
    selected =
      pick(choices, t, (s) => s.variant?.name ?? "") ??
      (!t.includes(" ")
        ? pick(choices, normalizeVariantToken(t), (s) => normalizeVariantToken(s.variant?.name))
        : undefined);
  }
  if (!selected)
    return ask(
      plan,
      "size",
      `Which size for ${item.name}? ${choices.map((s) => s.variant?.name + " ₹" + s.price).join(", ")}`,
      choices.map((s) => s.variant!.name),
    );
  plan.variantId = selected.variant?.id;
  const extras = selectExtras(plan, selected, t, fresh, pendingIntent);
  if (!Array.isArray(extras)) return extras;
  // Configuration Integrity Gate: for ALL scope, verify exact match with every eligible option ID.
  if (plan.extras === "all") {
    const expectedIds = new Set(selected.options.map((o) => o.id));
    const chosenIds = new Set(extras.map((o) => o.id));
    if (expectedIds.size !== chosenIds.size || [...expectedIds].some((id) => !chosenIds.has(id))) {
      return {
        message: "Unable to verify all compatible add-ons for that size. Your cart is unchanged.",
      };
    }
  }
  plan.resolvedAddOnIds = extras.map((a) => a.id);
  const lineId = source?.cartItemId ?? journey.turnId;
  if (!journey.turnId || !lineId)
    return { message: "Please refresh the storefront before editing your cart." };
  const line = {
    cartItemId: lineId,
    menuItemId: item.id,
    name: item.name,
    variantId: selected.variant?.id,
    variantName: selected.variant?.name,
    unitPrice: selected.price,
    totalPrice: 0,
    quantity: plan.quantity ?? source?.quantity ?? 1,
    addOns: extras.map((a) => ({ id: a.id, name: a.name, price: a.price, quantity: plan.units })),
  };
  const description =
    label(selected) + extras.map((a) => ` + ${plan.units} × ${a.name} ₹${a.price} each`).join("");
  if (!plan.authorized) {
    return ask(
      { ...plan, status: "proposed", unresolvedFields: ["acceptance"] },
      "ready",
      `${description}. Add it to your cart?`,
      ["Add it"],
    );
  }

  if (
    new Set(cart.map((l) => l.cartItemId)).size !== cart.length ||
    (!source && cart.some((l) => l.cartItemId === lineId))
  )
    return { message: "That edit is already present or ambiguous. Check your cart." };
  const projected = source ? cart.map((l) => (l.cartItemId === lineId ? line : l)) : [...cart, line];
  const lines = priceCart(projected, menu);
  if (!lines) return { message: "An item or option is unavailable. Your cart is unchanged." };
  // Build confirmation text strictly from the applied authoritative line.
  const applied = lines.find((l) => l.cartItemId === lineId)!;
  const appliedDesc =
    `${applied.quantity} × ${applied.name}${applied.variantName ? " (" + applied.variantName + ")" : ""} ₹${applied.unitPrice}` +
    applied.addOns.map((a) => ` + ${a.quantity} × ${a.name} ₹${a.price} each`).join("");
  return {
    message: appliedDesc,
    references: [item.id],
    change: { item, action: plan.action, lineId, lines },
  };
}

function labelChoice(name: string, index: number) {
  return `${index + 1}. ${name}`;
}
