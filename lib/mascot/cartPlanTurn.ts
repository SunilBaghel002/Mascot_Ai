import { NextResponse } from "next/server";
import { cartBill } from "@/lib/cartBill";
import { isCartPlanRequest, resolveCartPlan } from "./cartPlan";
import { isExtraRemoval, removalVerb } from "./extraIntent";
import {
  classifySemanticIntentWithModel,
  hasSemanticModelAvailable,
  isAmbiguousRemovalPronoun,
  isCorrectionRestoreRequest,
  isExplicitWholeItemRemoval,
  shouldUseSemanticRouter,
} from "./semanticIntent";
import { checkoutIntent, priceCart, quoteDelivery } from "./checkout";
import { hasValidCoordinates } from "./validators";
import { getLiveMenuContext } from "./menuContext";
import { setSessionMachineState, type SessionMachineRecord } from "./stateMachine";
import type { MascotChatRequestValue } from "./schemas";
import type { MascotChatResponse } from "@/types/mascot";

function makeJsonResponse(
  response: Partial<MascotChatResponse>,
  text: string,
  state: SessionMachineRecord["state"],
  routePath: string,
  dryRun: boolean,
  startedAt: number,
  choices?: string[],
) {
  return NextResponse.json(
    {
      ...response,
      displayText: text,
      replyTextHindi: text,
      mood: "speaking",
      pending: "other",
      needsConfirmation: false,
      toolCalls: [],
      quickChips: (choices ?? []).slice(0, 4).map((value, i) => ({
        id: "plan-" + i,
        label: value.slice(0, 60),
        value: value.length > 200 ? String(i + 1) : value,
      })),
      latencyMs: Date.now() - startedAt,
    } satisfies MascotChatResponse,
    {
      headers: {
        "X-Mascot-State": state,
        "X-Mascot-Route-Path": routePath,
        "X-Mascot-Has-Seen-Summary": "false",
        "X-Mascot-Dry-Run": String(dryRun),
        "Cache-Control": "no-store",
      },
    },
  );
}

export async function cartPlanTurn(
  req: MascotChatRequestValue,
  machine: SessionMachineRecord,
  dryRun: boolean,
  startedAt: number,
) {
  const journey = req.journey;
  if (!journey || checkoutIntent(req.transcript, "other")) return null;

  // Phase 2.5A: Safe corrective base-pizza restoration using ONLY verified session-local history.
  if (isCorrectionRestoreRequest(req.transcript)) {
    const menu = await getLiveMenuContext(true);
    const deleted = journey.lastDeleted;
    if (deleted) {
      const stillInCart = req.cartSnapshot.find(
        (l) => l.menuItemId === deleted.menuItemId && l.variantId === deleted.variantId,
      );
      if (stillInCart && stillInCart.addOns.length === 0) {
        return makeJsonResponse(
          { clearLastDeleted: true, references: [stillInCart.menuItemId] },
          `Your ${stillInCart.name}${stillInCart.variantName ? " (" + stillInCart.variantName + ")" : ""} ×${stillInCart.quantity} is already in your cart with no add-ons.`,
          "CART_UPDATED",
          "correction_already_present",
          dryRun,
          startedAt,
        );
      }
      if (stillInCart && stillInCart.addOns.length > 0) {
        return makeJsonResponse(
          {
            focus: {
              targetKind: "addons",
              cartItemId: stillInCart.cartItemId,
              menuItemId: stillInCart.menuItemId,
              ...(stillInCart.variantId ? { variantId: stillInCart.variantId } : {}),
            },
            references: [stillInCart.menuItemId],
          },
          `Your ${stillInCart.name}${stillInCart.variantName ? " (" + stillInCart.variantName + ")" : ""} is still in your cart with ${stillInCart.addOns.length} add-ons. Say 'remove all add-ons' to keep only the pizza.`,
          "BROWSING",
          "correction_offer_strip",
          dryRun,
          startedAt,
          ["Remove all add-ons"],
        );
      }
      // Verify no unrelated cart edit intervened since the deletion.
      if (deleted.cartCountAfter !== req.cartSnapshot.length) {
        return makeJsonResponse(
          { clearLastDeleted: true },
          `Your cart changed after ${deleted.name} was removed, so I won't overwrite it automatically. Which pizza would you like me to add?`,
          "BROWSING",
          "correction_stale_cart",
          dryRun,
          startedAt,
        );
      }
      const dbItem = menu.items.find((i) => i.id === deleted.menuItemId);
      const dbVariant = deleted.variantId
        ? dbItem?.variants.find((v) => v.id === deleted.variantId)
        : undefined;
      if (!dbItem || (deleted.variantId && !dbVariant) || !journey.turnId) {
        return makeJsonResponse(
          { clearLastDeleted: true },
          "That previously deleted pizza or size is no longer available. Which available pizza would you like?",
          "BROWSING",
          "correction_unavailable",
          dryRun,
          startedAt,
        );
      }
      const restoredLine = {
        cartItemId: journey.turnId,
        menuItemId: dbItem.id,
        name: dbItem.name,
        ...(dbVariant ? { variantId: dbVariant.id, variantName: dbVariant.name } : {}),
        unitPrice: dbVariant?.price ?? dbItem.displayPrice,
        totalPrice: 0,
        quantity: deleted.quantity,
        addOns: [],
      };
      const priced = priceCart([...req.cartSnapshot, restoredLine], menu);
      if (!priced) {
        return makeJsonResponse(
          { clearLastDeleted: true },
          "I couldn't verify pricing for the previously removed pizza. Your cart is unchanged.",
          "BROWSING",
          "correction_price_error",
          dryRun,
          startedAt,
        );
      }
      const applied = priced.find((l) => l.cartItemId === journey.turnId)!;
      const { subtotal, tax } = cartBill(priced.reduce((sum, l) => sum + l.totalPrice, 0));
      const { grandTotal } = cartBill(subtotal, 0);
      setSessionMachineState(req.sessionId, {
        state: "CART_UPDATED",
        hasSeenSummary: false,
        pendingCheckout: false,
        preferredPayment: machine.preferredPayment,
      });
      return makeJsonResponse(
        {
          edit: {
            turnId: journey.turnId,
            action: "add",
            lineId: journey.turnId,
            categoryId: dbItem.categoryId,
            isVeg: dbItem.isVeg,
            imageUrl: dbItem.imageUrl ?? null,
          },
          summary: priced,
          deliveryFee: 0,
          clearLastDeleted: true,
          references: [dbItem.id],
          focus: {
            targetKind: "addons",
            cartItemId: journey.turnId,
            menuItemId: dbItem.id,
            ...(dbVariant ? { variantId: dbVariant.id } : {}),
            lastEditId: journey.turnId,
          },
        },
        `Sorry, the previous step removed the pizza too. Restored ${applied.quantity} × ${applied.name}${applied.variantName ? " (" + applied.variantName + ")" : ""} with no add-ons.\nSubtotal ₹${subtotal} · GST ₹${tax} · Delivery ₹0 · Total ₹${grandTotal}`,
        "CART_UPDATED",
        "correction_restored_base",
        dryRun,
        startedAt,
      );
    }
    // No trustworthy recent deletion snapshot: check actual cart honestly using focus or menu category!
    const existingPizza =
      (journey.focus && req.cartSnapshot.find((l) => l.cartItemId === journey.focus!.cartItemId)) ||
      req.cartSnapshot.find((l) => {
        const dbItem = menu.items.find((i) => i.id === l.menuItemId);
        return dbItem ? /pizza/i.test(dbItem.categorySlug) : /pizza/i.test(l.name);
      });
    if (existingPizza) {
      return makeJsonResponse(
        { references: [existingPizza.menuItemId] },
        existingPizza.addOns.length === 0
          ? `Your ${existingPizza.name}${existingPizza.variantName ? " (" + existingPizza.variantName + ")" : ""} ×${existingPizza.quantity} is still in your cart with no add-ons.`
          : `Your ${existingPizza.name}${existingPizza.variantName ? " (" + existingPizza.variantName + ")" : ""} is still in your cart with ${existingPizza.addOns.length} add-ons. Say 'remove all add-ons' to keep only the pizza.`,
        "BROWSING",
        "correction_cart_checked",
        dryRun,
        startedAt,
      );
    }
    return makeJsonResponse(
      {},
      "I don't see a pizza in your cart and there is no verified recent deletion to restore automatically. Which pizza and size would you like me to add?",
      "BROWSING",
      "correction_no_history",
      dryRun,
      startedAt,
    );
  }

  // Phase 2.5B: Ambiguous pronoun removal guard — never delete the whole pizza!
  if (
    !isExplicitWholeItemRemoval(req.transcript) &&
    !isExtraRemoval(req.transcript, req.cartSnapshot) &&
    isAmbiguousRemovalPronoun(req.transcript) &&
    (journey.focus?.targetKind === "addons" || req.cartSnapshot.some((l) => l.addOns.length > 0))
  ) {
    const focusedLine = journey.focus
      ? req.cartSnapshot.find((l) => l.cartItemId === journey.focus!.cartItemId)
      : undefined;
    if (journey.focus?.targetKind === "addons" && focusedLine && focusedLine.addOns.length === 0) {
      return makeJsonResponse(
        { references: [focusedLine.menuItemId] },
        `All add-ons have already been removed from ${focusedLine.name}${focusedLine.variantName ? " (" + focusedLine.variantName + ")" : ""}. Your pizza is still in the cart.`,
        "BROWSING",
        "pronoun_addons_already_gone",
        dryRun,
        startedAt,
      );
    }
    return makeJsonResponse(
      {},
      "Do you mean the add-ons or the whole pizza?",
      "BROWSING",
      "pronoun_removal_clarify",
      dryRun,
      startedAt,
      ["Remove all add-ons", "Remove the whole pizza"],
    );
  }

  const mayNameAbsentAddon =
    removalVerb.test(req.transcript) && req.cartSnapshot.some((line) => line.addOns.length > 0);
  const deterministicMatch = isCartPlanRequest(req) || mayNameAbsentAddon;
  const modelEligible =
    hasSemanticModelAvailable() && shouldUseSemanticRouter(req.transcript, !!journey.plan);
  if (!deterministicMatch && !modelEligible) return null;

  const menu = await getLiveMenuContext(true);
  let routePath = "cart_plan_deterministic";
  let result = deterministicMatch ? resolveCartPlan(req, menu) : null;

  // Tier 2 bounded semantic router: reachable BEFORE generic LLM tool handling
  // for BOTH fresh recommendation/configuration requests AND unresolved pending turns.
  const needsFreshModelRoute = !deterministicMatch && modelEligible;
  const needsPendingModelRoute =
    !!result &&
    !result.change &&
    !!result.plan &&
    result.plan.action !== "removeExtras" &&
    result.plan.action !== "updateAddonQty" &&
    result.plan.action !== "extraConflict" &&
    result.plan.stage === "scope" &&
    !!journey.plan &&
    journey.plan.action !== "removeExtras" &&
    journey.plan.action !== "updateAddonQty" &&
    journey.plan.action !== "extraConflict" &&
    journey.plan.stage === "scope" &&
    modelEligible;

  if (needsFreshModelRoute || needsPendingModelRoute) {
    const pendingItem = result?.plan && "candidates" in result.plan
      ? menu.items.find((i) => result!.plan && "candidates" in result!.plan && result!.plan.candidates.includes(i.id))
      : undefined;
    const pendingVariant = pendingItem?.variants.find(
      (v) => result?.plan && "variantId" in result.plan && v.id === result.plan.variantId,
    );
    const modelIntent = await classifySemanticIntentWithModel({
      transcript: req.transcript,
      stage: needsPendingModelRoute ? "scope" : "fresh",
      pendingItemName: pendingItem?.name,
      pendingSizeName: pendingVariant?.name,
      availableAddOnNames: pendingItem?.addOns.map((a) => a.name),
      availablePizzaNames: menu.items
        .filter((i) => /pizza/i.test(i.categorySlug))
        .map((i) => i.name),
    });
    if (modelIntent && modelIntent.requestType !== "ambiguous") {
      const retried = resolveCartPlan(req, menu, modelIntent);
      if (retried) {
        result = retried;
        routePath = "cart_plan_semantic_model";
      }
    } else if (needsFreshModelRoute && modelIntent === null) {
      result = {
        message:
          "Could you clarify which pizza, size, and add-ons you'd like (all, most expensive, or none)? Your cart is unchanged.",
      };
      routePath = "cart_plan_semantic_fallback_safe";
    }
  }
  if (!result) return null;
  const { change, choices, plan } = result;
  let text = result.message;
  const response: Partial<MascotChatResponse> = { plan, references: result.references ?? [] };
  if (change && journey.turnId) {
    const { item, lines, action, lineId } = change;
    const { subtotal, tax } = cartBill(lines.reduce((acc, line) => acc + line.totalPrice, 0));
    const delivery = req.customerContext.orderType === "DELIVERY";
    const coords = journey.coordinates;
    const quote =
      delivery && coords && hasValidCoordinates(coords)
        ? await quoteDelivery(coords, subtotal)
        : undefined;
    text += `\nSubtotal ₹${subtotal} · GST ₹${tax}`;
    if (delivery && (!quote || !quote.isDeliverable || subtotal < quote.minOrderAmount)) {
      text += !quote
        ? " · Delivery and total pending location."
        : ` · ${quote.message || "Delivery minimum not met."}`;
    } else {
      const fee = quote?.deliveryFee ?? 0;
      response.deliveryFee = fee;
      text += ` · Delivery ₹${fee} · Total ₹${cartBill(subtotal, fee).grandTotal}`;
    }
    response.edit = {
      turnId: journey.turnId,
      action,
      lineId,
      categoryId: item.categoryId,
      isVeg: item.isVeg,
      imageUrl: item.imageUrl ?? null,
    };
    response.summary = lines;
    const appliedLine = lines.find((l) => l.cartItemId === lineId);
    if (appliedLine && (action === "removeExtras" || action === "updateAddonQty")) {
      response.focus = {
        targetKind: "addons",
        cartItemId: appliedLine.cartItemId,
        menuItemId: appliedLine.menuItemId,
        ...(appliedLine.variantId ? { variantId: appliedLine.variantId } : {}),
        affectedAddOnIds: appliedLine.addOns.map((a) => a.id),
        lastEditId: journey.turnId,
      };
    } else if (appliedLine && (action === "add" || action === "replace")) {
      response.clearLastDeleted = true;
      response.focus = {
        targetKind: appliedLine.addOns.length > 0 ? "addons" : "whole_item",
        cartItemId: appliedLine.cartItemId,
        menuItemId: appliedLine.menuItemId,
        ...(appliedLine.variantId ? { variantId: appliedLine.variantId } : {}),
        lastEditId: journey.turnId,
      };
    }
  } else if (plan?.action === "removeExtras" || plan?.action === "extraConflict" || plan?.action === "updateAddonQty") {
    const firstLine = req.cartSnapshot.find((l) => plan.lineIds.includes(l.cartItemId));
    if (firstLine) {
      response.focus = {
        targetKind: "addons",
        cartItemId: firstLine.cartItemId,
        menuItemId: firstLine.menuItemId,
        ...(firstLine.variantId ? { variantId: firstLine.variantId } : {}),
      };
    }
  }
  const state = response.edit ? "CART_UPDATED" : plan ? "ITEM_CUSTOMIZATION" : "BROWSING";
  setSessionMachineState(req.sessionId, {
    state,
    hasSeenSummary: false,
    pendingCheckout: false,
    preferredPayment: machine.preferredPayment,
  });
  return makeJsonResponse(response, text, state, routePath, dryRun, startedAt, choices);
}
