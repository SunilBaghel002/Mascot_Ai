import type { MascotChatRequestValue } from "./schemas";
import type { MascotChatResponse, MascotToolCall } from "@/types/mascot";
import type { LiveMenuContext } from "./menuContext";
import { isAmbiguousRemovalPronoun, isExplicitWholeItemRemoval } from "./semanticIntent";

export function referencedItems(response: MascotChatResponse, menu: LiveMenuContext) {
  const ids = new Set<string>();
  for (const call of response.toolCalls) {
    if (call.name === "openItemOptions" || call.name === "addToCart") ids.add(call.args.menuItemId);
  }
  if (!ids.size) {
    for (const chip of response.quickChips) {
      const item = menu.items.find((i) => chip.value === i.name + " add karo");
      if (item) ids.add(item.id);
    }
    const text = response.displayText.toLowerCase();
    const named = menu.items
      .filter((i) => text.includes(i.name.toLowerCase()))
      .sort((a, b) => text.indexOf(a.name.toLowerCase()) - text.indexOf(b.name.toLowerCase()));
    for (const item of named) {
      if (!named.some((other) => other !== item && other.name.includes(item.name))) ids.add(item.id);
    }
  }
  return [...ids].slice(0, 8);
}

export function resolveReference(
  request: MascotChatRequestValue,
  menu: LiveMenuContext,
): MascotChatResponse | null {
  const { journey, cartSnapshot } = request;
  if (!journey) return null;
  const text = request.transcript
    .toLowerCase()
    .trim()
    .replace(/[?.!।]+$/, "");
  const choices = journey.references.map((id) => menu.items.find((i) => i.id === id)).filter((i) => !!i);
  function answer(
    message: string,
    toolCalls: MascotToolCall[] = [],
    references?: string[],
  ): MascotChatResponse {
    return {
      displayText: message,
      replyTextHindi: message,
      mood: "speaking",
      needsConfirmation: false,
      toolCalls,
      references,
      quickChips: [],
      latencyMs: 0,
    };
  }

  if (/^(remove the previous one|remove it|remove the last one|isko hata do)$/.test(text)) {
    const explicitWhole = isExplicitWholeItemRemoval(request.transcript);
    const addonFocused = journey.focus?.targetKind === "addons";
    // Knowing which pizza was referenced is NOT permission to delete the whole pizza
    // when the conversation is about add-ons or the targeted line has add-ons!
    if (!explicitWhole && (addonFocused || isAmbiguousRemovalPronoun(request.transcript))) {
      const focusedLine = journey.focus
        ? cartSnapshot.find((l) => l.cartItemId === journey.focus!.cartItemId)
        : undefined;
      if (addonFocused && focusedLine && focusedLine.addOns.length === 0) {
        return answer(
          `All add-ons have already been removed from ${focusedLine.name}${focusedLine.variantName ? " (" + focusedLine.variantName + ")" : ""}. Your pizza is still in the cart.`,
          [],
          [focusedLine.menuItemId],
        );
      }
      if (cartSnapshot.some((l) => l.addOns.length > 0) || addonFocused) {
        return answer("Do you mean the add-ons or the whole pizza?");
      }
    }
    const candidates = cartSnapshot.filter((i) => journey.references.includes(i.menuItemId));
    const line =
      candidates.length === 1
        ? candidates[0]
        : cartSnapshot.length === 1 &&
            (!journey.references.length || text.includes("previous") || text.includes("last"))
          ? cartSnapshot[0]
          : null;
    if (line && !explicitWhole && line.addOns.length > 0) {
      return answer("Do you mean the add-ons or the whole pizza?");
    }
    return line
      ? answer(
          `Removed ${line.name} from your cart.`,
          [{ name: "removeFromCart", args: { cartItemId: line.cartItemId } }],
          [line.menuItemId],
        )
      : answer(
          cartSnapshot.length ? "Which cart item and size should I remove?" : "Your cart is empty.",
        );
  }
  const first = /^(pehle wala dikhao|पहले वाला दिखाओ|show (me )?the first one)$/.test(text);
  const details =
    first ||
    /^(show me its details|what about this one|wahi wala|वही वाला|show its details)$/.test(text);
  const add = /^(add it( to my cart)?|add this one|isko add kar do|इसे ऐड कर दो|इसको ऐड कर दो)$/.test(
    text,
  );
  const named = menu.items.filter((i) => text === i.name.toLowerCase() + " add karo");
  if (!details && !add && !named.length) return null;
  if (named.length > 1) return answer("Which menu category do you mean?");
  const item =
    named.length === 1
      ? named[0]
      : first || journey.references.length === 1
        ? menu.items.find((i) => i.id === journey.references[0])
        : undefined;
  if (!item)
    return answer(
      choices.length
        ? `Which item do you mean — ${choices.map((i) => i.name).join(", ")}?`
        : "Which menu item do you mean?",
    );
  if (details) {
    const prices =
      item.variants.map((v) => `${v.name} ₹${v.price}`).join(", ") || `₹${item.displayPrice}`;
    return answer(`${item.name} · ${item.isVeg ? "Veg" : "Non-veg"} · ${prices}`, [], [item.id]);
  }
  const args = { menuItemId: item.id, itemName: item.name };
  if (item.requiresCustomization) {
    return answer(`Choose options for ${item.name}.`, [{ name: "openItemOptions", args }], [item.id]);
  }
  const variant = item.variants[0];
  return answer(
    `Added ${item.name} to your cart. Would you like to check out?`,
    [
      {
        name: "addToCart",
        args: {
          ...args,
          quantity: 1,
          authoritativeUnitPrice: item.displayPrice,
          variantId: variant?.id,
          variantName: variant?.name,
        },
      },
    ],
    [item.id],
  );
}
