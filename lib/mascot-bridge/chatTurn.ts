import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";
import type { MascotChatRequest, MascotChatResponse, MascotErrorCode } from "@/types/mascot";
import {
  applyCartEdit,
  cartItemsToMascotSnapshot,
  executeMascotToolCalls,
  type MascotBridgeContext,
} from "./MascotActionBridge";
import { cartVersion, saveSession, useMascotStore, type Message } from "./useMascotStore";

export async function sendTurn(clean: string, ctx: MascotBridgeContext, retry = false) {
  const state = useMascotStore.getState();
  if (!clean || state.isBusy || state.isSubmittingOrder) return;
  const cart = useCartStore.getState();
  const version = cartVersion();
  const coordinates = useLocationStore.getState().coordinates;
  const id = ((retry || clean === state.lastUserTranscript) && state.retryId) || crypto.randomUUID();
  const previous = state.history.filter((m) => m.id !== id);
  const user: Message = state.history.find((m) => m.id === id && m.role === "user") ?? {
    id,
    role: "user",
    text: clean,
    time: Date.now(),
  };
  const history = [...previous, user];
  const processing =
    !state.plan &&
    !/replace|swap|add|double|qty|quantity|बदल|जोड़|दोगुन|डबल|मात्रा|क्वांटिटी|remove|delete|drop|take off|take out|hata|nikaal|nikal|हटा|निकाल|रिमूव|डिलीट/i.test(clean) &&
    (state.pending === "checkout" ||
      state.pending === "confirm" ||
      /confirm|place|order kar do|ऑर्डर/i.test(clean));
  useMascotStore.setState({
    history,
    userTranscript: clean,
    lastUserTranscript: clean,
    retryId: id,
    mood: "thinking",
    isBusy: true,
    isSubmittingOrder: processing,
    errorCode: null,
    errorMessage: null,
    updatedAt: Date.now(),
  });
  saveSession();
  const delivery = state.orderType === "DELIVERY";
  const body: MascotChatRequest = {
    sessionId: state.sessionId,
    transcript: clean,
    history: previous
      .filter((m) => !m.error)
      .slice(-12)
      .map((m) => ({ role: m.role, text: m.text.slice(0, 2000) })),
    cartSnapshot: cartItemsToMascotSnapshot(cart.items),
    customerContext: {
      name: state.customerName.trim() || undefined,
      savedName: state.savedName || undefined,
      phone: state.customerPhone.trim() || undefined,
      orderType: state.orderType,
      deliveryAddress: delivery ? state.deliveryAddress.trim() : undefined,
      hasDeliveryGps: Boolean(coordinates),
      currentPage: ctx.pathname,
      hasSeenSummary: state.hasSeenSummary,
    },
    journey: {
      turnId: id,
      plan: state.plan,
      focus: state.focus,
      lastDeleted: state.lastDeleted,
      cartId: cart.cartId || crypto.randomUUID(),
      lastCartId: state.lastCartId,
      pending: state.pending,
      changed: !!state.version && state.version !== version,
      quote: state.confirmationToken ?? undefined,
      fee: state.deliveryFee,
      coordinates: delivery ? (coordinates ?? undefined) : undefined,
      preferences: state.preferences,
      references: state.references,
      activeItemId: state.activeItemId,
    },
  };

  function fail(message: string, code: MascotErrorCode) {
    useMascotStore.setState({
      history: [...history, { id, role: "assistant", time: Date.now(), text: message, error: true }],
      errorCode: code,
      errorMessage: message,
      mascotReply: message,
      mood: "error_offline",
      machineState: processing ? "ORDER_FAILED" : state.machineState,
    });
  }

  try {
    if (cart.lastEditId === id) {
      const text = "This cart update was already applied. Show your cart to review it.";
      useMascotStore.setState({
        history: [...history, { id, role: "assistant", time: Date.now(), text }],
        retryId: undefined,
        plan: undefined,
        mascotReply: text,
        pending: "other",
        mood: "speaking",
        machineState: "CART_UPDATED",
        confirmationToken: null,
        needsConfirmation: false,
        hasSeenSummary: false,
        showSummaryCard: false,
        version: "",
        quickChips: [],
      });
      return text;
    }
    const res = await fetch("/api/mascot/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(35_000),
    });
    const data = (await res.json()) as MascotChatResponse & { message?: string };
    if (!res.ok)
      return fail(data.message || "Unable to respond. Please retry.", data.errorCode ?? "NETWORK_ERROR");
    const machineState = res.headers.get("x-mascot-state") ?? "BROWSING";
    const mode = res.headers.get("x-mascot-dry-run");
    const dryRun = mode ? mode !== "false" : state.isDryRun;
    const receipt = data.receipt;
    if (
      !data.displayText ||
      !Array.isArray(data.toolCalls) ||
      ((machineState === "ORDER_SUBMITTED" || receipt || data.mood === "order_confirmed") &&
        (!receipt?.orderNumber ||
          !receipt.status ||
          !Number.isFinite(receipt.totalAmount) ||
          machineState !== "ORDER_SUBMITTED" ||
          mode !== "false" ||
          data.toolCalls.length))
    ) {
      return fail("Could not verify the response. Please retry.", "ORDER_FAILED");
    }
    const sameCart = cartVersion() === version;
    if (!sameCart && !receipt)
      return fail("Cart or details changed. Please review your cart.", "VALIDATION_FAILED");
    let nextLastDeleted = state.lastDeleted;
    let nextFocus = data.focus ?? state.focus;
    if (data.edit) {
      if (
        data.toolCalls.length ||
        receipt ||
        data.pending !== "other" ||
        data.needsConfirmation ||
        machineState !== "CART_UPDATED" ||
        !applyCartEdit(id, cart.items, data.edit, data.summary)
      ) {
        return fail("Could not apply the change. Please check your cart.", "VALIDATION_FAILED");
      }
      if (data.clearLastDeleted || data.edit.action === "add" || data.edit.action === "replace") {
        nextLastDeleted = undefined;
      }
      const action = {
        replace: "Replaced pizza.",
        add: "Added to cart.",
        removeExtras: "Removed add-ons.",
        updateAddonQty: "Updated add-on quantities.",
      }[data.edit.action];
      data.displayText = data.replyTextHindi = action + " " + data.displayText;
      data.mood = "happy_cart";
    } else {
      const removedCall = data.toolCalls.find((t) => t.name === "removeFromCart");
      if (removedCall && removedCall.name === "removeFromCart") {
        const deletedLine = cart.items.find((i) => i.id === removedCall.args.cartItemId);
        if (deletedLine) {
          nextLastDeleted = {
            cartItemId: deletedLine.id,
            menuItemId: deletedLine.menuItemId,
            name: deletedLine.name,
            ...(deletedLine.variant?.id ? { variantId: deletedLine.variant.id } : {}),
            ...(deletedLine.variant?.name ? { variantName: deletedLine.variant.name } : {}),
            quantity: Math.min(20, Math.max(1, deletedLine.quantity)),
            hadAddOns: (deletedLine.addOns?.length ?? 0) > 0,
            editId: id,
            cartCountAfter: Math.max(0, cart.items.length - 1),
          };
          nextFocus = {
            targetKind: "whole_item",
            cartItemId: deletedLine.id,
            menuItemId: deletedLine.menuItemId,
            ...(deletedLine.variant?.id ? { variantId: deletedLine.variant.id } : {}),
            scope: "whole",
            lastEditId: id,
          };
        }
      } else if (data.toolCalls.some((t) => t.name === "addToCart" || t.name === "updateCartItem")) {
        nextLastDeleted = undefined;
      }
      if (data.clearLastDeleted) nextLastDeleted = undefined;
      await executeMascotToolCalls(data.toolCalls, ctx);
    }
    // A receipt lookup for a previous purchase must never clear a new cart.
    const placed = receipt && data.submittedCartId === cart.cartId;
    if (placed) {
      if (sameCart && !body.journey?.changed) cart.clearCart();
      else useCartStore.setState({ cartId: crypto.randomUUID() });
    }
    if (data.summary && !data.edit && sameCart) {
      const items = cart.items.map((item, i) => {
        const line = data.summary![i];
        return {
          ...item,
          price: line.unitPrice,
          name: line.name,
          totalPrice: line.totalPrice,
          addOns: line.addOns,
          variant: item.variant && {
            ...item.variant,
            price: line.unitPrice,
            name: line.variantName ?? item.variant.name,
          },
        };
      });
      useCartStore.setState({ items });
    }
    const pending = data.pending ?? "other";
    const open = data.toolCalls.find((t) => t.name === "openItemOptions");
    const recommendations = data.quickChips
      .filter((c) => c.id.startsWith("fp-item-"))
      .map((c) => c.label);
    const preferences =
      /\b(prefer|allergic|vegetarian|vegan|no onion|only veg|non-veg|jain|spicy)\b|शाकाहारी/i.test(clean)
        ? [...state.preferences, clean.slice(0, 120)].slice(-3)
        : state.preferences;
    const assistant: Message = {
      id,
      role: "assistant",
      time: Date.now(),
      text: data.displayText,
      summary: data.summary,
      recommendations,
      orderNumber: receipt?.orderNumber,
    };
    useMascotStore.setState({
      history: [...history, assistant],
      retryId: undefined,
      pending,
      plan: data.plan,
      focus: placed ? undefined : nextFocus,
      lastDeleted: placed ? undefined : nextLastDeleted,
      machineState,
      version: pending === "confirm" || pending === "checkout" ? cartVersion() : "",
      activeItemId: data.plan
        ? undefined
        : (open?.args.menuItemId ??
          (machineState === "ITEM_CUSTOMIZATION" ? state.activeItemId : undefined)),
      references:
        data.references?.length ||
        (data.references && !data.toolCalls.length && data.pending === "other")
          ? data.references
          : data.toolCalls.some((t) => t.name === "filterMenu")
            ? []
            : state.references,
      preferences,
      lastCartId: placed ? cart.cartId : state.lastCartId,
      mood: data.mood,
      mascotReply: data.displayText,
      quickChips: data.quickChips,
      needsConfirmation: pending === "confirm",
      hasSeenSummary: pending === "confirm",
      showSummaryCard: pending === "confirm",
      showCustomerForm: res.headers.get("x-mascot-request-customer-modal") === "true",
      isDryRun: dryRun,
      confirmationToken: res.headers.get("x-mascot-confirmation-token"),
      paymentMethod: res.headers.get("x-mascot-payment-method") ?? state.paymentMethod,
      deliveryFee: data.deliveryFee ?? (data.edit ? 0 : useMascotStore.getState().deliveryFee),
    });
    return data.replyTextHindi;
  } catch {
    fail("Connection interrupted. Retry to check the result.", "NETWORK_ERROR");
  } finally {
    useMascotStore.setState({ isBusy: false, isSubmittingOrder: false });
    saveSession();
  }
}
