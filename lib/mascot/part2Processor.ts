import {
  buildActiveQueuePromptHindi,
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
  type CustomizationQueueItem,
} from "./customizationQueue";
import type { LiveMenuContext } from "./menuContext";
import {
  calculateAuthoritativeLinePrice,
  normalizeVariantKey,
  resolveVariantAddOnPrice,
} from "./pricing";
import {
  resolveReferenceFromMemory,
  updateWorkingMemory,
  type SessionWorkingMemory,
} from "./workingMemory";
import type {
  MascotCartItemSnapshot,
  MascotChatRequest,
  MascotChatResponse,
  MascotQuickChip,
  MascotReconciledCartSummary,
  MascotToolCall,
} from "@/types/mascot";

const EXPLICIT_CHECKOUT_REGEX =
  /(?:\b(?:check[\s-]*out|place\s+(?:my\s+)?order|order\s+place\s+kar\s*do|proceed\s+to\s+checkout|done\s+ordering|finish\s+ordering|final\s+(?:bill|summary|order)|order\s+summary|show\s+(?:me\s+)?(?:the\s+)?bill|bill\s+dikhao|bas\s+itna\s+hi|order\s+(?:laga|kar|place)\s*do)\b|चेक[\s-]*आउट|बिल\s+दिखाओ|बस\s+इतना\s+ही|ऑर्डर\s+समरी|फाइनल\s+बिल|ऑर्डर\s+(?:लगा|कर)\s*दो)/i;

const REPLACEMENT_INTENT_REGEX =
  /(?:\b(?:replace|swap|instead\s+of|ki\s+jagah|uski\s+jagah|badal\s*do|badlo|hata\s*kar|hata\s+ke|exchange)\b|की\s*जगह|हटा\s*कर|बदल\s*दो|रिप्लेस)/i;

/**
 * Returns true ONLY when the user explicitly requests checkout, final bill,
 * or finishing their order. Returns false during browsing, replacing, adding,
 * modifying add-ons, or customization turns.
 */
export function hasExplicitCheckoutIntent(text: string): boolean {
  const clean = text.trim();
  if (!clean) return false;
  return EXPLICIT_CHECKOUT_REGEX.test(clean);
}

/**
 * Computes an authoritative post-mutation cart snapshot + subtotal strictly
 * from existing cartSnapshot + validated toolCalls using lib/mascot/pricing.ts.
 */
export function computeReconciledCartSummary(
  cartSnapshot: MascotCartItemSnapshot[],
  toolCalls: MascotToolCall[],
  menuContext: LiveMenuContext
): MascotReconciledCartSummary {
  let items: MascotCartItemSnapshot[] = cartSnapshot.map((i) => ({
    ...i,
    addOns: i.addOns.map((a) => ({ ...a })),
  }));

  for (const tc of toolCalls) {
    switch (tc.name) {
      case "removeFromCart": {
        items = items.filter((i) => i.cartItemId !== tc.args.cartItemId);
        break;
      }
      case "updateCartItem": {
        if (tc.args.quantity <= 0) {
          items = items.filter((i) => i.cartItemId !== tc.args.cartItemId);
        } else {
          items = items.map((i) => {
            if (i.cartItemId !== tc.args.cartItemId) return i;
            const addOnSum = i.addOns.reduce((s, a) => s + a.price * (a.quantity || 1), 0);
            return {
              ...i,
              quantity: tc.args.quantity,
              totalPrice: Math.round((i.unitPrice + addOnSum) * tc.args.quantity * 100) / 100,
            };
          });
        }
        break;
      }
      case "modifyCartItemAddOns": {
        const targetId =
          tc.args.cartItemId ??
          (tc.args.menuItemId
            ? [...items].reverse().find((x) => x.menuItemId === tc.args.menuItemId)?.cartItemId
            : undefined);
        if (!targetId) break;
        items = items.map((item) => {
          if (item.cartItemId !== targetId) return item;
          const nextAddOns = item.addOns.map((a) => ({ ...a }));
          for (const op of tc.args.operations) {
            const idx = nextAddOns.findIndex((a) => a.id === op.addOnId);
            const delta = Math.max(1, Math.min(5, Math.round(op.quantity ?? 1)));
            if (op.action === "remove" && idx >= 0) {
              const cur = nextAddOns[idx]!.quantity || 1;
              if (op.quantity !== undefined && cur > delta) nextAddOns[idx]!.quantity = cur - delta;
              else nextAddOns.splice(idx, 1);
            } else if (op.action === "add") {
              if (idx >= 0) {
                nextAddOns[idx]!.quantity = Math.min(5, (nextAddOns[idx]!.quantity || 1) + delta);
                if (typeof op.price === "number") nextAddOns[idx]!.price = op.price;
              } else if (op.name && typeof op.price === "number") {
                nextAddOns.push({
                  id: op.addOnId,
                  name: op.name,
                  price: op.price,
                  quantity: delta,
                });
              }
            } else if (op.action === "set_quantity") {
              const qty = Math.max(0, Math.min(5, Math.round(op.quantity ?? 0)));
              if (qty <= 0 && idx >= 0) nextAddOns.splice(idx, 1);
              else if (idx >= 0) nextAddOns[idx]!.quantity = qty;
            }
          }
          const addOnSum = nextAddOns.reduce((s, a) => s + a.price * (a.quantity || 1), 0);
          return {
            ...item,
            addOns: nextAddOns,
            totalPrice: Math.round((item.unitPrice + addOnSum) * item.quantity * 100) / 100,
          };
        });
        break;
      }
      case "replaceCartItem": {
        const oldIdx = items.findIndex((i) =>
          tc.args.oldCartItemId
            ? i.cartItemId === tc.args.oldCartItemId
            : tc.args.oldMenuItemId
              ? i.menuItemId === tc.args.oldMenuItemId
              : false
        );
        const oldQty = oldIdx >= 0 ? items[oldIdx]!.quantity : 1;
        if (oldIdx >= 0) items.splice(oldIdx, 1);
        const dbNew = menuContext.items.find((i) => i.id === tc.args.newMenuItemId);
        if (!dbNew) break;
        const calc = calculateAuthoritativeLinePrice({
          menuItem: dbNew,
          variantId: tc.args.newVariantId ?? null,
          selectedAddOns: (tc.args.newAddOns ?? [])
            .map((a) => ({ addOnId: a.addOnId ?? a.id ?? "", quantity: a.quantity || 1 }))
            .filter((a) => Boolean(a.addOnId)),
          itemQuantity: tc.args.newQuantity ?? oldQty,
        });
        items.push({
          cartItemId: `replaced-${dbNew.id.slice(0, 8)}-${items.length}`,
          menuItemId: dbNew.id,
          name: dbNew.name,
          ...(calc.variantId ? { variantId: calc.variantId } : {}),
          ...(calc.variantName ? { variantName: calc.variantName } : {}),
          addOns: calc.addOns.map((a) => ({
            id: a.addOnId,
            name: a.name,
            price: a.unitPrice,
            quantity: a.quantity,
          })),
          quantity: calc.itemQuantity,
          unitPrice: calc.effectiveVariantPrice,
          totalPrice: calc.lineTotal,
        });
        break;
      }
      case "addToCart": {
        const dbItem = menuContext.items.find((i) => i.id === tc.args.menuItemId);
        if (dbItem) {
          const calc = calculateAuthoritativeLinePrice({
            menuItem: dbItem,
            variantId: tc.args.variantId ?? null,
            selectedAddOns: (tc.args.addOns ?? []).map((a) => ({
              addOnId: a.id,
              quantity: a.quantity || 1,
            })),
            itemQuantity: tc.args.quantity,
          });
          items.push({
            cartItemId: `added-${dbItem.id.slice(0, 8)}-${items.length}`,
            menuItemId: dbItem.id,
            name: dbItem.name,
            ...(calc.variantId ? { variantId: calc.variantId } : {}),
            ...(calc.variantName ? { variantName: calc.variantName } : {}),
            addOns: calc.addOns.map((a) => ({
              id: a.addOnId,
              name: a.name,
              price: a.unitPrice,
              quantity: a.quantity,
            })),
            quantity: calc.itemQuantity,
            unitPrice: calc.effectiveVariantPrice,
            totalPrice: calc.lineTotal,
          });
        } else {
          const addOnSum = (tc.args.addOns ?? []).reduce((s, a) => s + a.price * a.quantity, 0);
          items.push({
            cartItemId: `added-${items.length}`,
            menuItemId: tc.args.menuItemId,
            name: tc.args.itemName,
            ...(tc.args.variantId ? { variantId: tc.args.variantId } : {}),
            ...(tc.args.variantName ? { variantName: tc.args.variantName } : {}),
            addOns: (tc.args.addOns ?? []).map((a) => ({ ...a })),
            quantity: tc.args.quantity,
            unitPrice: tc.args.authoritativeUnitPrice,
            totalPrice: Math.round((tc.args.authoritativeUnitPrice + addOnSum) * tc.args.quantity * 100) / 100,
          });
        }
        break;
      }
      default:
        break;
    }
  }

  const itemCount = items.reduce((s, i) => s + i.quantity, 0);
  const subtotal = Math.round(items.reduce((s, i) => s + i.totalPrice, 0) * 100) / 100;
  return { items, itemCount, subtotal };
}

function findMenuItemMentionedInText(
  text: string,
  menuContext: LiveMenuContext
) {
  const lower = text.toLowerCase();
  return [...menuContext.items]
    .sort((a, b) => b.name.length - a.name.length)
    .find((item) => item.name.length >= 4 && lower.includes(item.name.toLowerCase().trim()));
}

/**
 * Part 2 deterministic post-processor (Problems 6 & 7):
 *  - Problem 6 (BUG-004): Atomic 3-step replaceCartItem validation, reconciledCart billing sync,
 *    and hard anti-premature-confirmation gate.
 *  - Problem 7 (BUG-002): Permanent structured SessionWorkingMemory updates & anaphora resolution.
 */
export function applyPart2PostProcessing(params: {
  request: MascotChatRequest;
  response: MascotChatResponse;
  menuContext: LiveMenuContext;
  workingMemory: SessionWorkingMemory;
  customizationQueue: CustomizationQueueItem[];
  turnNumber: number;
  inputIsCheckoutChip?: boolean;
}): {
  response: MascotChatResponse;
  customizationQueue: CustomizationQueueItem[];
  workingMemory: SessionWorkingMemory;
  reconciledCart: MascotReconciledCartSummary;
  burnConfirmationToken: boolean;
  rulesApplied: string[];
} {
  const { request, menuContext, turnNumber } = params;
  const transcript = request.transcript.trim();
  const lower = transcript.toLowerCase();
  const rulesApplied: string[] = [];

  let response: MascotChatResponse = { ...params.response };
  let toolCalls: MascotToolCall[] = [...response.toolCalls];
  let queue: CustomizationQueueItem[] = [...params.customizationQueue];
  let burnConfirmationToken = false;

  // ── PROBLEM 6.1: Atomic 3-Step Cart Item Replacement (BUG-004) ──
  const explicitReplaceCall = toolCalls.find(
    (t): t is Extract<MascotToolCall, { name: "replaceCartItem" }> =>
      t.name === "replaceCartItem"
  );
  const pairedRemove = toolCalls.find(
    (t): t is Extract<MascotToolCall, { name: "removeFromCart" }> =>
      t.name === "removeFromCart"
  );
  const pairedAdd = toolCalls.find(
    (t): t is Extract<MascotToolCall, { name: "addToCart" }> =>
      t.name === "addToCart"
  );
  const pairedOpen = toolCalls.find(
    (t): t is Extract<MascotToolCall, { name: "openItemOptions" }> =>
      t.name === "openItemOptions"
  );

  const memRefs = resolveReferenceFromMemory(
    transcript,
    params.workingMemory,
    request.cartSnapshot
  );

  const wantsReplacement =
    Boolean(explicitReplaceCall) ||
    (Boolean(pairedRemove) && (Boolean(pairedAdd) || Boolean(pairedOpen))) ||
    (REPLACEMENT_INTENT_REGEX.test(lower) && request.cartSnapshot.length > 0);

  if (wantsReplacement && request.cartSnapshot.length > 0) {
    // Resolve oldCartItemId
    const oldLine =
      (explicitReplaceCall?.args.oldCartItemId
        ? request.cartSnapshot.find((c) => c.cartItemId === explicitReplaceCall.args.oldCartItemId)
        : undefined) ??
      (explicitReplaceCall?.args.oldMenuItemId
        ? request.cartSnapshot.find((c) => c.menuItemId === explicitReplaceCall.args.oldMenuItemId)
        : undefined) ??
      (pairedRemove
        ? request.cartSnapshot.find((c) => c.cartItemId === pairedRemove.args.cartItemId)
        : undefined) ??
      (memRefs.targetOldCartItemId
        ? request.cartSnapshot.find((c) => c.cartItemId === memRefs.targetOldCartItemId)
        : undefined);

    // Resolve newMenuItemId (explicit -> paired -> workingMemory recommendation -> literal DB name in text)
    // Never self-replace an item with itself when resolving from memory!
    const safeRecommendedId =
      memRefs.recommendedItem?.menuItemId &&
      memRefs.recommendedItem.menuItemId !== oldLine?.menuItemId
        ? memRefs.recommendedItem.menuItemId
        : params.workingMemory.lastRecommendedItems.find(
            (r) => r.menuItemId !== oldLine?.menuItemId
          )?.menuItemId;
    const rawNewId =
      explicitReplaceCall?.args.newMenuItemId &&
      explicitReplaceCall.args.newMenuItemId !== oldLine?.menuItemId
        ? explicitReplaceCall.args.newMenuItemId
        : pairedAdd?.args.menuItemId && pairedAdd.args.menuItemId !== oldLine?.menuItemId
          ? pairedAdd.args.menuItemId
          : pairedOpen?.args.menuItemId && pairedOpen.args.menuItemId !== oldLine?.menuItemId
            ? pairedOpen.args.menuItemId
            : safeRecommendedId ??
              findMenuItemMentionedInText(
                transcript.replace(oldLine?.name ?? "", ""),
                menuContext
              )?.id;

    // Step 1: Validate ambiguity & availability BEFORE removing anything!
    if (!oldLine && memRefs.ambiguousOldCartItems && memRefs.ambiguousOldCartItems.length > 1) {
      rulesApplied.push("p6_replace_ambiguous_old_item");
      toolCalls = toolCalls.filter(
        (t) =>
          t.name !== "replaceCartItem" &&
          t.name !== "removeFromCart" &&
          t.name !== "addToCart" &&
          t.name !== "showOrderSummary" &&
          t.name !== "requestOrderConfirmation"
      );
      const list = memRefs.ambiguousOldCartItems.map((c) => c.name).join(", ");
      const msg = `आपके कार्ट में कई आइटम हैं (${list}) — कृपया बताइए इनमें से कौन सा बदलना है?`;
      response = {
        ...response,
        replyTextHindi: msg,
        displayText: msg,
        mood: "confused",
        needsConfirmation: false,
      };
    } else if (oldLine && rawNewId) {
      const dbNew = menuContext.items.find((i) => i.id === rawNewId);
      if (!dbNew) {
        // New item is unavailable or missing -> ABORT replacement, keep old cart intact!
        rulesApplied.push("p6_replace_aborted_new_unavailable");
        toolCalls = toolCalls.filter(
          (t) =>
            t.name !== "replaceCartItem" &&
            t.name !== "removeFromCart" &&
            t.name !== "addToCart" &&
            t.name !== "showOrderSummary" &&
            t.name !== "requestOrderConfirmation"
        );
        const msg = `माफ़ कीजिए जी, वह नया आइटम अभी उपलब्ध नहीं है — इसलिए आपका ${oldLine.name} कार्ट में सुरक्षित रखा गया है।`;
        response = {
          ...response,
          replyTextHindi: msg,
          displayText: msg,
          mood: "confused",
          needsConfirmation: false,
        };
      } else {
        burnConfirmationToken = true;
        // Strip uncoordinated old remove/add/replace/summary calls so we emit 1 clean atomic outcome
        toolCalls = toolCalls.filter(
          (t) =>
            t.name !== "replaceCartItem" &&
            t.name !== "removeFromCart" &&
            t.name !== "addToCart" &&
            t.name !== "openItemOptions" &&
            t.name !== "showOrderSummary" &&
            t.name !== "requestOrderConfirmation"
        );

        // Determine if user already gave variant/add-ons or if item requires zero customization
        const spokenVariantId =
          explicitReplaceCall?.args.newVariantId ??
          pairedAdd?.args.variantId ??
          (dbNew.variants.length > 0
            ? dbNew.variants.find((v) =>
                lower.includes(v.name.toLowerCase()) ||
                (normalizeVariantKey(v.name) === "large" && /\blarge\b|लार्ज/i.test(lower)) ||
                (normalizeVariantKey(v.name) === "medium" && /\bmedium\b|मीडियम/i.test(lower)) ||
                (normalizeVariantKey(v.name) === "small" && /\b(?:small|regular)\b|स्मॉल/i.test(lower))
              )?.id ?? null
            : null);

        const rawAddOns = explicitReplaceCall?.args.newAddOns ?? pairedAdd?.args.addOns ?? [];
        const resolvedAddOns = rawAddOns
          .map((a) => {
            const aid = ("addOnId" in a ? a.addOnId : undefined) ?? a.id ?? "";
            const resolved = aid
              ? resolveVariantAddOnPrice(
                  dbNew,
                  dbNew.variants.find((v) => v.id === spokenVariantId)?.name ?? null,
                  aid
                )
              : null;
            if (!resolved) return null;
            return {
              id: resolved.id,
              addOnId: resolved.id,
              name: resolved.name,
              price: resolved.unitPrice,
              quantity: Math.max(1, Math.min(5, a.quantity || 1)),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        const targetQty = explicitReplaceCall?.args.newQuantity ?? oldLine.quantity;
        const canCommitImmediately =
          !dbNew.requiresCustomization ||
          (dbNew.variants.length <= 1 && dbNew.addOns.length === 0) ||
          (Boolean(spokenVariantId) && resolvedAddOns.length > 0);

        if (canCommitImmediately) {
          // Atomic swap: single replaceCartItem tool call!
          const calc = calculateAuthoritativeLinePrice({
            menuItem: dbNew,
            variantId: spokenVariantId,
            selectedAddOns: resolvedAddOns.map((a) => ({ addOnId: a.addOnId, quantity: a.quantity })),
            itemQuantity: targetQty,
          });
          toolCalls.push({
            name: "replaceCartItem",
            args: {
              oldCartItemId: oldLine.cartItemId,
              oldMenuItemId: oldLine.menuItemId,
              newMenuItemId: dbNew.id,
              newItemName: dbNew.name,
              ...(calc.variantId ? { newVariantId: calc.variantId } : {}),
              ...(calc.variantName ? { newVariantName: calc.variantName } : {}),
              ...(calc.addOns.length > 0
                ? {
                    newAddOns: calc.addOns.map((a) => ({
                      id: a.addOnId,
                      addOnId: a.addOnId,
                      name: a.name,
                      price: a.unitPrice,
                      quantity: a.quantity,
                    })),
                  }
                : {}),
              newQuantity: calc.itemQuantity,
              newAuthoritativeUnitPrice: calc.effectiveVariantPrice,
            },
          });
          rulesApplied.push("p6_atomic_replace_committed");
          const msg = `जी, ${oldLine.name} की जगह ${calc.itemQuantity} ${dbNew.name}${calc.variantName ? ` (${calc.variantName})` : ""} लगा दिया गया है (₹${calc.lineTotal})। कुछ और जोड़ें या checkout करें?`;
          response = {
            ...response,
            replyTextHindi: msg,
            displayText: msg,
            mood: "happy_cart",
            needsConfirmation: false,
            quickChips: [
              { id: "p6-more", label: "Aur Item Add Karo", value: "Aur item dikhao" },
              { id: "p6-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
            ],
          };
        } else {
          // Step 2: Remove old item deterministically right now.
          // Step 3: Push new customizable item into customizationQueue as active Card #1!
          toolCalls.push({
            name: "removeFromCart",
            args: { cartItemId: oldLine.cartItemId },
          });
          const card = createCustomizationQueueItem(dbNew, {
            variantId: spokenVariantId,
            itemQuantity: targetQty,
            selectedAddOns: resolvedAddOns.map((a) => ({
              addOnId: a.addOnId,
              quantity: a.quantity,
            })),
          });
          queue = normalizeQueueActivePointer([card]).queue;
          rulesApplied.push("p6_atomic_replace_queued_customization");
          const qPrompt =
            buildActiveQueuePromptHindi(queue) ??
            `${dbNew.name} का कौन सा साइज़ और add-ons चाहिए?`;
          const msg = `जी, ${oldLine.name} कार्ट से हटा दिया है! अब ${qPrompt}`;
          const chips: MascotQuickChip[] = card.needsVariant
            ? card.availableVariants.slice(0, 4).map((v) => ({
                id: `p6-var-${v.id}`,
                label: `${v.name} ₹${v.fullPrice}`,
                value: `${v.name} size`,
              }))
            : card.availableAddOnsForCurrentVariant.slice(0, 3).map((a) => ({
                id: `p6-ao-${a.addOnId}`,
                label: `+ ${a.name} ₹${a.unitPrice}`,
                value: `${a.name} add kar do`,
              }));
          response = {
            ...response,
            replyTextHindi: msg,
            displayText: msg,
            mood: "speaking",
            needsConfirmation: false,
            quickChips: chips,
          };
        }
      }
    }
  }

  // ── PROBLEM 6.2: Hard Anti-Premature-Confirmation Gate ──
  const explicitCheckout =
    params.inputIsCheckoutChip === true || hasExplicitCheckoutIntent(transcript);
  const isConfirmingNow = /(?:haan|han|yes|confirm|done|proceed|place|हाँ|हां|कन्फ़र्म|कन्फर्म)/i.test(
    transcript
  );
  const hasIncompleteQueue = queue.some((q) => q.status !== "completed");
  const hasMutatingOrBrowseTool = toolCalls.some(
    (t) =>
      t.name === "replaceCartItem" ||
      t.name === "addToCart" ||
      t.name === "removeFromCart" ||
      t.name === "modifyCartItemAddOns" ||
      t.name === "updateCartItem" ||
      t.name === "filterMenu" ||
      t.name === "openItemOptions"
  );

  if (hasMutatingOrBrowseTool) {
    burnConfirmationToken = true;
  }

  const hadPrematureConfirmTool = toolCalls.some(
    (t) =>
      t.name === "showOrderSummary" ||
      t.name === "requestOrderConfirmation" ||
      t.name === "submitOrderToPOS"
  );

  // Block premature confirmation on active cart mutation/browse OR uninvited pending queue item —
  // NEVER block when user explicitly asked to checkout or confirm their visible summary!
  if (
    hadPrematureConfirmTool &&
    !explicitCheckout &&
    (hasMutatingOrBrowseTool || (hasIncompleteQueue && !isConfirmingNow))
  ) {
    rulesApplied.push("p6_blocked_premature_confirmation");
    toolCalls = toolCalls.filter(
      (t) =>
        t.name !== "showOrderSummary" &&
        t.name !== "requestOrderConfirmation" &&
        t.name !== "submitOrderToPOS"
    );
    response.needsConfirmation = false;
    burnConfirmationToken = true;
  }

  // Reconcile cart strictly from post-mutation state via pricing.ts
  const reconciledCart = computeReconciledCartSummary(
    request.cartSnapshot,
    toolCalls,
    menuContext
  );

  // Block showOrderSummary if reconciled cart is empty (e.g. old item removed, new item waiting in queue!)
  const wantsSummaryNow = toolCalls.some(
    (t) => t.name === "showOrderSummary" || t.name === "requestOrderConfirmation"
  );
  if (wantsSummaryNow && reconciledCart.items.length === 0) {
    rulesApplied.push("p6_blocked_summary_empty_reconciled_cart");
    toolCalls = toolCalls.filter(
      (t) =>
        t.name !== "showOrderSummary" &&
        t.name !== "requestOrderConfirmation" &&
        t.name !== "submitOrderToPOS"
    );
    response.needsConfirmation = false;
    if (hasIncompleteQueue) {
      const qPrompt = buildActiveQueuePromptHindi(queue);
      if (qPrompt) {
        response.replyTextHindi = qPrompt;
        response.displayText = qPrompt;
      }
    }
  }

  // ── PROBLEM 7.2: Update Permanent Structured Working Memory ──
  const updatedMemory = updateWorkingMemory({
    memory: params.workingMemory,
    turnNumber,
    transcript,
    history: request.history,
    replyText: response.displayText || response.replyTextHindi,
    toolCalls,
    cartSnapshotBefore: request.cartSnapshot,
    menuContext,
  });

  return {
    response: {
      ...response,
      toolCalls,
      ...(queue.length > 0 ? { customizationQueue: queue } : {}),
      workingMemory: updatedMemory,
      reconciledCart,
    },
    customizationQueue: queue,
    workingMemory: updatedMemory,
    reconciledCart,
    burnConfirmationToken,
    rulesApplied,
  };
}
