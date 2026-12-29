import { priceCart } from "./checkout";
import {
  doubleVerb,
  isContradictoryExtraRequest,
  isExtraRemoval,
  isPureAcknowledgment,
  setOneIntent,
} from "./extraIntent";
import {
  computeCartRevision,
  filterTargetLines,
  matchNamesLongestFirst,
  resolveExtraRemoval,
  stripBenignRemovalClauses,
} from "./removeExtras";
import type { CartPlanResult } from "./cartPlan";
import type { AddonQtyPlan, ExtraConflictPlan } from "./cartPlanSchema";
import type { MascotChatRequestValue } from "./schemas";
import type { LiveMenuContext } from "./menuContext";

const MAX_ADDON_QTY = 20;
const unchanged = (reason: string) => ({ message: reason + " Your cart is unchanged." });

function detectQtyOperation(t: string): AddonQtyPlan["operation"] | null {
  const dbl = doubleVerb.test(t);
  const one = setOneIntent.test(t);
  if (dbl && one) return null;
  if (dbl) return "double";
  if (one) return "setOne";
  return null;
}

export function resolveExtraConflict(
  req: MascotChatRequestValue,
  menu: LiveMenuContext,
  t: string,
): CartPlanResult | null {
  const { journey, cartSnapshot: cart } = req;
  if (!journey) return null;
  const prior = journey.plan?.action === "extraConflict" ? journey.plan : undefined;
  const freshConflict = isContradictoryExtraRequest(t, cart);
  if (!freshConflict && !prior) return null;
  if (!cart.some((line) => line.addOns.length)) return unchanged("There are no selected add-ons.");
  if (!journey.turnId || new Set(cart.map((l) => l.cartItemId)).size !== cart.length)
    return unchanged("Please refresh and review the cart.");
  const lines = priceCart(cart, menu);
  if (!lines) return unchanged("An item or option is no longer available. Please review the cart.");
  const revision = computeCartRevision(req.sessionId, journey.cartId, cart, lines);

  // If the user is responding to a prior conflict prompt:
  if (prior && !freshConflict) {
    if (prior.revision !== revision)
      return unchanged("The cart or menu changed. Please choose again.");
    // Pure acknowledgments ("Great", "Okay", "Yes", "Haan") MUST NEVER resolve a conflict!
    if (isPureAcknowledgment(t)) {
      return {
        plan: prior,
        message: "Should I remove all add-ons, or reduce every add-on to quantity 1?",
        choices: ["Remove all add-ons", "Set all quantities to 1"],
      };
    }
    const cleanSetOne =
      /^(?:set (?:all )?quantities to 1|set (?:all )?to 1|quantity 1|make (?:each|all) 1|reduce (?:to )?1|1)$/.test(
        t,
      ) || (!isExtraRemoval(t, cart) && setOneIntent.test(t));
    if (isExtraRemoval(t, cart) && !setOneIntent.test(t)) {
      return resolveExtraRemoval(
        { ...req, journey: { ...journey, plan: undefined } },
        menu,
        t,
        true,
      );
    }
    if (cleanSetOne) {
      return resolveExtraQuantityEdit(
        { ...req, journey: { ...journey, plan: undefined } },
        menu,
        t,
        true,
        "setOne",
      );
    }
    if (/^(?:cancel|stop|never mind|nahi|nahin|रद्द)$/.test(t)) {
      return unchanged("Cancelled.");
    }
    return {
      plan: prior,
      message: "Should I remove all add-ons, or reduce every add-on to quantity 1?",
      choices: ["Remove all add-ons", "Set all quantities to 1"],
    };
  }

  // Fresh contradictory utterance (e.g. "remove all add-ons OR set add-on quantity to 1")
  const matchedItemNames = matchNamesLongestFirst(
    t,
    lines.map((l) => l.name),
  );
  const filtered = filterTargetLines(t, lines, journey, matchedItemNames);
  if (filtered.error) return unchanged(filtered.error);
  const targets = filtered.targets;
  if (!targets.length || targets.length > 50) return unchanged("Which configured item should I edit?");

  const plan: ExtraConflictPlan = {
    action: "extraConflict",
    stage: "choice",
    lineIds: targets.map((l) => l.cartItemId),
    choices: ["removeAll", "setOne"],
    revision,
  };
  return {
    plan,
    message: "Should I remove all add-ons, or reduce every add-on to quantity 1?",
    choices: ["Remove all add-ons", "Set all quantities to 1"],
  };
}

export function resolveExtraQuantityEdit(
  req: MascotChatRequestValue,
  menu: LiveMenuContext,
  t: string,
  fresh: boolean,
  operationOverride?: AddonQtyPlan["operation"],
): CartPlanResult | null {
  const { journey, cartSnapshot: cart } = req;
  if (!journey) return null;
  const prior = journey.plan?.action === "updateAddonQty" ? journey.plan : undefined;
  if (!fresh && !prior) return null;

  const guardText = stripBenignRemovalClauses(t);
  if (
    /\b(?:don't|don’t|do not|never|cancel|stop|nahi|nahin|mat|except|instead)\b|नहीं|मत|रद्द/iu.test(
      guardText,
    )
  )
    return unchanged("Please clarify how you want to update the add-on quantities.");
  if (!cart.some((line) => line.addOns.length)) return unchanged("There are no selected add-ons.");
  if (!journey.turnId || new Set(cart.map((l) => l.cartItemId)).size !== cart.length)
    return unchanged("Please refresh and review the cart.");

  const lines = priceCart(cart, menu);
  if (!lines) return unchanged("An item or option is no longer available. Please review the cart.");
  const revision = computeCartRevision(req.sessionId, journey.cartId, cart, lines);
  if (!fresh && prior?.revision !== revision)
    return unchanged("The cart or menu changed. Please choose again.");

  let operation: AddonQtyPlan["operation"] | null = operationOverride ?? detectQtyOperation(t);
  let targets = lines.filter((line) => line.addOns.length);

  if (fresh) {
    if (!operation)
      return unchanged("Should I double all add-on quantities or set each to 1?");
    const matchedItemNames = matchNamesLongestFirst(
      t,
      lines.map((l) => l.name),
    );
    const filtered = filterTargetLines(t, lines, journey, matchedItemNames);
    if (filtered.error) return unchanged(filtered.error);
    targets = filtered.targets;
  } else if (prior) {
    targets = targets.filter((l) => prior.lineIds.includes(l.cartItemId));
    operation = prior.operation;
    if (prior.stage === "source") {
      const index = t.match(/^(?:line\s*)?(\d+)$/)?.[1];
      const chosen = targets.filter(
        (l) => l.name.toLowerCase() === t || l.variantName?.toLowerCase() === t,
      );
      const line = index ? targets[Number(index) - 1] : chosen.length === 1 ? chosen[0] : undefined;
      if (line) targets = [line];
      else if (!index && chosen.length === 0) return null;
    } else {
      return null;
    }
  }

  if (!targets.length || targets.length > 50)
    return unchanged("Which configured item should I edit?");

  if (targets.length > 1) {
    const plan: AddonQtyPlan = {
      action: "updateAddonQty",
      stage: "source",
      lineIds: targets.map((l) => l.cartItemId),
      operation: operation!,
      revision,
    };
    const labels = targets.map(
      (line, i) =>
        `${i + 1}. ${line.name} ${line.variantName ?? ""} ×${line.quantity} (${line.addOns.length} add-ons)`,
    );
    return {
      plan,
      message: "Which cart line should I edit? " + labels.join(" · "),
      choices: targets.map((_, i) => "Line " + (i + 1)),
    };
  }

  const line = targets[0];
  const item = menu.items.find((i) => i.id === line.menuItemId);
  if (!item) return unchanged("That item is no longer available.");

  if (operation === "double") {
    const exceeding = line.addOns.filter((a) => a.quantity * 2 > MAX_ADDON_QTY);
    if (exceeding.length > 0) {
      return unchanged(
        `Cannot double add-on quantities because ${exceeding.map((a) => a.name).join(", ")} would exceed the max limit of ${MAX_ADDON_QTY} per add-on.`,
      );
    }
  } else if (line.addOns.every((a) => a.quantity === 1)) {
    return {
      message: `All ${line.addOns.length} add-ons on ${line.name} are already at quantity 1. Your cart is unchanged.`,
      references: [item.id],
    };
  }

  const updatedAddOns = line.addOns.map((a) => ({
    ...a,
    quantity: operation === "double" ? a.quantity * 2 : 1,
  }));
  const projected = lines.map((l) =>
    l === line ? { ...line, addOns: updatedAddOns } : l,
  );
  const priced = priceCart(projected, menu);
  if (!priced) return unchanged("Unable to verify the updated add-on pricing.");

  const summaryMsg =
    operation === "double"
      ? `Doubled all ${updatedAddOns.length} add-ons on ${line.name}${line.variantName ? " (" + line.variantName + ")" : ""}.`
      : `Set all ${updatedAddOns.length} add-ons on ${line.name}${line.variantName ? " (" + line.variantName + ")" : ""} to quantity 1.`;

  return {
    message: summaryMsg,
    references: [item.id],
    change: { action: "updateAddonQty", item, lineId: line.cartItemId, lines: priced },
  };
}
