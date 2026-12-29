import { createHash } from "node:crypto";
import { priceCart } from "./checkout";
import { allScope, costly, matchesToken, removalVerb } from "./extraIntent";
import { classifyRemovalAction } from "./semanticIntent";
import type { CartPlanResult } from "./cartPlan";
import type { RemovalPlan } from "./cartPlanSchema";
import type { MascotChatRequestValue } from "./schemas";
import type { LiveMenuContext } from "./menuContext";
import type { MascotCartItemSnapshot } from "@/types/mascot";

const unchanged = (reason: string) => ({ message: reason + " Your cart is unchanged." });

// Strip non-negating conversational clauses before checking negative guards:
// 1. Explicit "keep/not/leave/don't remove the pizza/base" clauses.
const keepBaseClause =
  /(?:,?\s*(?:and|but|par|lekin|aur|पर|लेकिन|और)?\s*(?:not|keep|leave|don['’]t remove|do not remove)\s+(?:the\s+|my\s+|this\s+)?(?:pizza|item|burger|base)\b)|(?:,?\s*(?:and|but|par|lekin|aur|पर|लेकिन|और)?\s*(?:(?:the|my|this|ye|yeh|is|यह|इस)\s+)?(?:pizza|item|burger|base|पिज़्ज़ा|पिज्जा|आइटम|बर्गर)(?:\s+(?:ko|को))?\s+(?:rehne\s*do|rahne\s*do|chhod\s*do|mat\s+hata(?:o|na|ye)?|रहने\s*दो|छोड़\s*दो|मत\s+हटा(?:ओ|ना|इए)?))/giu;

// 2. "Nothing else / aur kuch nahi / no toppings / no add-ons" (means remove all extras, NOT cancel removal).
const nothingElseClause =
  /(?:,?\s*(?:and|aur|और)?\s*(?:nothing\s+(?:else|more)|kuch\s+(?:bhi\s+)?nahi(?:n)?|कुछ\s+(?:भी\s+)?नहीं))|(?:\bno\s+(?:more\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b)|(?:बिना\s+(?:किसी\s+)?(?:ऐड|एड)[\s‐‑–-]*ऑन)|(?:बिना\s+टॉपिंग)|(?:\bbas\s+itna\s+hi\b|बस\s+इतना\s+ही)/giu;

// 3. Meta-refusal to enumerate add-ons individually ("I do not want to specify each add-ons",
//    "naam nahi batana"), plus leading conversational filler "ना," / "no," before it.
const metaRefusalClause =
  /(?:^(?:ना|न|no|na)\b[\s,।]*)?(?:\bi\s+)?(?:do\s+not|don['’]t)\s+(?:want|wish|need)\s+to\s+(?:specify|name|list|mention|type|select)[^.!?\n]{0,45}|(?:don['’]t|do\s+not)\s+make\s+me\s+(?:specify|name|list|mention)[^.!?\n]{0,35}|(?:ek[\s-]*ek\s+)?naam\s+nahi\s+bata(?:na|unga|ungi)|(?:एक[\s-]*एक\s+)?नाम\s+नहीं\s+बता(?:ना|ऊंगा|ऊंगी)|अलग[\s-]*अलग\s+नहीं\s+बता(?:ना|ऊंगा|ऊंगी)/giu;

export function stripBenignRemovalClauses(t: string) {
  return t
    .replace(metaRefusalClause, " ")
    .replace(keepBaseClause, " ")
    .replace(nothingElseClause, " ");
}

export function matchNamesLongestFirst(text: string, candidates: string[]) {
  const unique = [...new Set(candidates)].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const matched: string[] = [];
  let remaining = text;
  for (const name of unique) {
    if (!matchesToken(remaining, name)) continue;
    matched.push(name);
    const lower = name.toLowerCase().trim();
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern =
      /^[a-z0-9]/.test(lower) && /[a-z0-9]$/.test(lower)
        ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "gi")
        : new RegExp(escaped, "gi");
    remaining = remaining.replace(pattern, " ");
  }
  return matched;
}

export function computeCartRevision(
  sessionId: string,
  cartId: string,
  cart: MascotChatRequestValue["cartSnapshot"],
  lines: MascotCartItemSnapshot[],
) {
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
  return createHash("sha256")
    .update(JSON.stringify([sessionId, cartId, cart.map(lineKey), lines.map(lineKey)]))
    .digest("hex");
}

export function filterTargetLines(
  t: string,
  lines: MascotCartItemSnapshot[],
  journey: NonNullable<MascotChatRequestValue["journey"]>,
  matchedItemNames: string[],
): { targets: MascotCartItemSnapshot[]; error?: string } {
  let targets = lines.filter((line) => line.addOns.length);
  const named = lines.filter((line) => matchedItemNames.includes(line.name));
  const sizes = lines.filter((line) => line.variantName && matchesToken(t, line.variantName));
  if (!sizes.length && /\b(?:small|medium|large|jumbo|regular)\b/i.test(t)) {
    return {
      targets: [],
      error: "That size is not in the cart. Which configured item should I edit?",
    };
  }
  if (named.length) targets = targets.filter((line) => named.includes(line));
  if (sizes.length) targets = targets.filter((line) => sizes.includes(line));
  if (
    !named.length &&
    !sizes.length &&
    /\bthis\b|\bit\b|isme|iske|इसमें|इससे|इसके/i.test(t) &&
    journey.references.length === 1
  ) {
    const referenced = lines.filter((l) => l.menuItemId === journey.references[0]);
    if (referenced.length) targets = targets.filter((l) => referenced.includes(l));
  }
  return { targets };
}

export function resolveExtraRemoval(
  req: MascotChatRequestValue,
  menu: LiveMenuContext,
  t: string,
  fresh: boolean,
): CartPlanResult | null {
  const { journey, cartSnapshot: cart } = req;
  if (!journey) return null;
  const prior = journey.plan?.action === "removeExtras" ? journey.plan : undefined;
  if (!fresh && !prior) return null;
  const guardText = stripBenignRemovalClauses(t);
  if (
    /\b(?:don't|don’t|do not|never|cancel|stop|nahi|nahin|mat|except|keep|leave|instead|cheapest|cheaper|cheap|half)\b|नहीं|मत|रद्द|छोड़|रहने|सस्त/iu.test(
      guardText,
    )
  )
    return unchanged("Please specify only the add-ons to remove.");
  if (!cart.some((line) => line.addOns.length)) return unchanged("There are no selected add-ons.");
  if (!journey.turnId || new Set(cart.map((l) => l.cartItemId)).size !== cart.length)
    return unchanged("Please refresh and review the cart.");
  const lines = priceCart(cart, menu);
  if (!lines) return unchanged("An item or option is no longer available. Please review the cart.");
  const revision = computeCartRevision(req.sessionId, journey.cartId, cart, lines);
  if (!fresh && prior?.revision !== revision)
    return unchanged("The cart or menu changed. Please choose again.");
  const matchedItemNames = matchNamesLongestFirst(
    t,
    lines.map((l) => l.name),
  );
  // Remove matched base-item names before scanning add-on names so e.g. "Cheese"
  // inside "Four Cheese Extravaganza" is never mistaken for an add-on name.
  let addonSearchText = t;
  for (const itemName of matchedItemNames) {
    const escaped = itemName.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    addonSearchText = addonSearchText.replace(new RegExp(escaped, "gi"), " ");
  }
  const selected = lines.flatMap((line) => line.addOns);
  const selectedNames = selected.map((a) => a.name);
  const menuAddonNames = menu.items.flatMap((i) => i.addOns.map((a) => a.name));
  // Action-local semantic removal analysis: price complaints in a separate clause
  // ("This was bit expensive for me. Remove all the add-ons.") NEVER override explicit ALL scope!
  const actionAnalysis = classifyRemovalAction(
    req.transcript,
    selectedNames,
    lines.map((l) => l.name),
  );
  if (fresh && actionAnalysis.isPriceComplaintOnly) {
    return unchanged("Tell me if you'd like to remove all add-ons or only the most expensive ones.");
  }
  if (fresh && actionAnalysis.hasException) {
    const kept = actionAnalysis.exceptionText ? ` (${actionAnalysis.exceptionText})` : "";
    return unchanged(
      `To avoid removing the wrong add-ons${kept}, please name the exact add-ons to remove or say 'remove all add-ons'.`,
    );
  }
  const matchedAllMenuAddOns = matchNamesLongestFirst(addonSearchText, [
    ...selectedNames,
    ...menuAddonNames,
  ]);
  const selectedSet = new Set(selectedNames.map((n) => n.toLowerCase()));
  let names = matchedAllMenuAddOns.filter((n) => selectedSet.has(n.toLowerCase()));
  const absentNames = matchedAllMenuAddOns.filter((n) => !selectedSet.has(n.toLowerCase()));
  const canonicalByLower = new Map<string, string>();
  for (const n of selectedNames) canonicalByLower.set(n.toLowerCase(), n);
  names = [...new Set(names.map((n) => canonicalByLower.get(n.toLowerCase()) ?? n))];
  if (
    fresh &&
    absentNames.length > 0 &&
    !names.length &&
    actionAnalysis.scope !== "highest" &&
    actionAnalysis.scope !== "all"
  ) {
    return unchanged(`${absentNames.join(", ")} is not applied to any item in your cart.`);
  }
  if (fresh && absentNames.length > 0 && names.length > 0) {
    return unchanged(
      `${absentNames.join(", ")} is not applied to that item. Please name only applied add-ons.`,
    );
  }
  // Explicit "no toppings, keep my pizza" / "bas large pizza chahiye aur kuch nahi" resolves to ALL.
  const onlyBase =
    !names.length &&
    actionAnalysis.scope !== "highest" &&
    (/\bno\s+(?:more\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b|\bbina\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b|बिना\s+(?:ऐड|एड)[\s‐‑–-]*ऑन/iu.test(
      t,
    ) ||
      /(?:\b(?:bas|sirf|only|just)\b|बस|सिर्फ|केवल)[^.!?\n]{0,35}(?:\bpizza\b|\bitem\b|\bburger\b|पिज़्ज़ा|पिज्जा|आइटम|बर्गर)/iu.test(
        t,
      ));
  let scope: RemovalPlan["scope"] = names.length
    ? "named"
    : actionAnalysis.scope === "highest"
      ? "highest"
      : actionAnalysis.scope === "all" || onlyBase
        ? "all"
        : actionAnalysis.scope === "named"
          ? "named"
          : !fresh && costly.test(t)
            ? "highest"
            : !fresh && allScope.test(t)
              ? "all"
              : "ask";
  let targets = lines.filter((line) => line.addOns.length);
  if (fresh) {
    if (
      scope !== "all" &&
      /\d|₹|more than|less than|above|below|over |under |\bonly one\b|एक ही|एक ऐड|quantity|क्वांटिटी|half|आधा/iu.test(
        t,
      )
    )
      return unchanged("Which add-ons should I remove completely? Please name them.");
    if (
      scope === "all" &&
      /\b(?:more than|less than|above|below|over|under|half)\b|₹|आधा/iu.test(t)
    )
      return unchanged("Which add-ons should I remove completely? Please name them.");
    if (
      /(?:remove|delete|drop)\s+(?:the |my )?(?:whole |entire )?(?:pizza|item)\s+(?:with|including|and its)|पूरा पिज्जा|पूरा पिज़्ज़ा/iu.test(
        t,
      )
    )
      return unchanged("Do you want to remove the item or only its add-ons?");
    const filtered = filterTargetLines(t, lines, journey, matchedItemNames);
    if (filtered.error) return unchanged(filtered.error);
    targets = filtered.targets;
    if (names.length)
      targets = targets.filter((line) => names.every((n) => line.addOns.some((a) => a.name === n)));
  } else if (prior) {
    targets = targets.filter((l) => prior.lineIds.includes(l.cartItemId));
    if (prior.stage === "source") {
      const index = t.match(/^(?:line\s*)?(\d+)$/)?.[1];
      const chosen = targets.filter(
        (l) => l.name.toLowerCase() === t || l.variantName?.toLowerCase() === t,
      );
      const line = index ? targets[Number(index) - 1] : chosen.length === 1 ? chosen[0] : undefined;
      if (line) targets = [line];
      else if (!index && chosen.length === 0 && !removalVerb.test(t)) return null;
      scope = prior.scope;
      names = prior.names;
    } else if (scope === "ask" && !removalVerb.test(t) && !/^(yes|ok|okay|haan|हाँ|हां)$/.test(t))
      return null;
  }
  if (!targets.length || targets.length > 50) return unchanged("Which configured item should I edit?");
  if (names.length > 50) return unchanged("Please choose fewer add-ons.");
  const plan: RemovalPlan = {
    action: "removeExtras",
    stage: "source",
    scope,
    names,
    revision,
    lineIds: targets.map((l) => l.cartItemId),
  };
  if (targets.length > 1) {
    const labels = targets.map(
      (line, i) =>
        `${i + 1}. ${line.name} ${line.variantName ?? ""} ×${line.quantity} (${line.addOns.map((a) => a.name).join(", ")})`,
    );
    return {
      plan,
      message: "Which cart line should I edit? " + labels.join(" · "),
      choices: targets.map((_, i) => "Line " + (i + 1)),
    };
  }
  const line = targets[0];
  if (scope === "ask") {
    return {
      plan: { ...plan, stage: "scope" },
      message: `Which add-ons should I remove from ${line.name}? ${line.addOns.map((a) => a.name + " ₹" + a.price).join(", ")}`,
      choices: ["Most expensive", "All add-ons", ...line.addOns.map((a) => a.name)],
    };
  }
  // Only compare options actually applied to this line, at the current variant override price.
  const highest = Math.max(...line.addOns.map((a) => a.price));
  const removed = line.addOns.filter(
    (a) => scope === "all" || (scope === "highest" ? a.price === highest : names.includes(a.name)),
  );
  const ids = new Set(removed.map((a) => a.id));
  const item = menu.items.find((i) => i.id === line.menuItemId);
  if (!item || !removed.length || (scope === "named" && removed.length !== names.length))
    return unchanged("Please choose an applied add-on.");
  const projected = lines.map((l) =>
    l === line ? { ...line, addOns: line.addOns.filter((a) => !ids.has(a.id)) } : l,
  );
  const priced = priceCart(projected, menu);
  if (!priced) return unchanged("Unable to verify the remaining items.");
  return {
    message: `${removed.map((a) => a.quantity + " × " + a.name).join(", ")} from ${line.name}.${scope === "highest" ? " Highest unit price ₹" + highest + "." : ""}`,
    references: [item.id],
    change: { action: "removeExtras", item, lineId: line.cartItemId, lines: priced },
  };
}
