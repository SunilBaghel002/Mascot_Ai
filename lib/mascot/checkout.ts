import { cartBill } from "@/lib/cartBill";
import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { createOrder } from "@/lib/services/createOrder";
import { getCachedDeliveryConfig, getCachedDeliveryZones } from "@/lib/settings";
import { calculateDeliveryFee, calculateDistanceKm } from "@/lib/delivery";
import { getAddOnsForVariant, getLiveMenuContext, type LiveMenuContext } from "./menuContext";
import { INDIAN_MOBILE_REGEX, type MascotChatRequestValue } from "./schemas";
import { hasValidCoordinates } from "./validators";
import { getStateDefaults, setSessionMachineState, type SessionMachineRecord } from "./stateMachine";
import type { MascotCartItemSnapshot, MascotChatResponse, MascotReceipt } from "@/types/mascot";

type Request = MascotChatRequestValue;
type Journey = NonNullable<Request["journey"]>;

export function checkoutIntent(text: string, pending: Journey["pending"]) {
  const phrase = text
    .toLowerCase()
    .replace(/[,!.।]+/g, " ")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^please | please$/g, "");
  if (/^(what did i order|my last order|order status|show my last order)\??$/.test(phrase))
    return "receipt";
  if (/^(show (me )?(my |the )?cart|cart dikhao|cart|कार्ट दिखाओ)$/.test(phrase)) return "cart";
  if (
    /^(checkout|check out|bas itna hi( checkout kar do)?|checkout (kar do|karo)|order summary( dikhao)?|show (my |the )?(bill|order summary)|bill (dikhao|bana do)|बिल दिखाओ|चेकआउट)$/.test(
      phrase,
    )
  )
    return "review";

  const command = phrase.replace(/^(yes|haan|han|हाँ|हां|जी हाँ|okay|ok)( ji| sahi hai)? /, "");
  if (
    /^(confirm hai order place kar do|confirm and place (my |the )?order|place (my |the )?order|confirm (my |the )?order|proceed with checkout|continue with checkout|(bill bana do aur )?order (place |confirm )?kar do|(ऑर्डर|आर्डर) (प्लेस |कन्फ़?र्म |कंफर्म )?कर दो)$/.test(
      command,
    )
  )
    return "submit";
  if (
    /^(confirm( it| hai| kar do)?|yes|ok|okay|go ahead|haan( ji)?|han|hanji|theek hai( kar do)?|thik hai( kar do)?|kar do|हाँ|हां|जी हाँ|ठीक है( कर दो)?|कन्फ़?र्म( कर दो)?|कंफर्म( कर दो)?)$/.test(
      command,
    )
  ) {
    if (pending === "checkout" || pending === "confirm") return "submit";
  }
  return null;
}

// The same random cart identity survives retries, refresh and concurrent sends.
// A new non-empty cart receives a fresh UUID, even for an identical purchase.
function orderId(sessionId: string, cartId: string) {
  const h = digest([sessionId, cartId]);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-8${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export async function quoteDelivery(coords: { lat: number; lng: number }, subtotal: number) {
  const [config, zones] = await Promise.all([getCachedDeliveryConfig(), getCachedDeliveryZones()]);
  const km = calculateDistanceKm(
    config.cafeLocation.lat,
    config.cafeLocation.lng,
    coords.lat,
    coords.lng,
  );
  return calculateDeliveryFee(km, subtotal, zones, config);
}

export function priceCart(lines: MascotCartItemSnapshot[], menu: LiveMenuContext) {
  const priced: MascotCartItemSnapshot[] = [];
  for (const line of lines) {
    const item = menu.items.find((i) => i.id === line.menuItemId);
    if (
      !item ||
      menu.unavailableVariants?.some(
        (v) =>
          v.menuItemId === item.id &&
          (!item.variants.length || item.optionsSource === "fallback" || v.variantId === line.variantId),
      )
    )
      return null;
    const variant = item.variants.find((v) => v.id === line.variantId);
    if (!variant && (line.variantId || item.variants.length > 1)) return null;
    // A legacy zero-valued fallback option means the menu base price.
    const unitPrice =
      item.optionsSource === "fallback" && variant?.originalPrice === 0
        ? item.basePrice
        : (variant?.price ?? item.displayPrice);
    const options = getAddOnsForVariant(item, variant?.name);
    const addOns = [];
    let extras = 0;
    for (const a of line.addOns) {
      const option = options.find((o) => o.id === a.id);
      if (!option) return null;
      addOns.push({ id: a.id, name: option.name, price: option.price, quantity: a.quantity });
      extras += option.price * a.quantity;
    }
    priced.push({
      ...line,
      name: item.name,
      variantName: variant?.name,
      unitPrice,
      addOns,
      totalPrice: Math.round((unitPrice + extras) * line.quantity * 100) / 100,
    });
  }
  return priced;
}

async function readReceipt(id: string): Promise<MascotReceipt | null> {
  const order = await prisma.order.findUnique({
    where: { id },
    select: {
      orderNumber: true,
      totalAmount: true,
      status: true,
      items: { select: { itemName: true, quantity: true, variantName: true } },
    },
  });
  if (!order) return null;
  return {
    ...order,
    totalAmount: Number(order.totalAmount),
    items: order.items.map(
      (i) => `${i.quantity} × ${i.itemName}${i.variantName ? " (" + i.variantName + ")" : ""}`,
    ),
  };
}

export async function checkoutTurn(
  request: Request,
  machine: SessionMachineRecord,
  dryRun: boolean,
  startedAt: number,
  reviewOnly = false,
): Promise<NextResponse | null> {
  const { journey, cartSnapshot, sessionId, customerContext: customer } = request;
  if (!journey) return null; // Legacy agent harness cannot commit a storefront order.
  let replayOnly = false;
  let intent = reviewOnly ? "review" : checkoutIntent(request.transcript, journey.pending);
  // Short replies can only answer the outstanding checkout question. After
  // worker rotation the saved question or the bound quote restores context.
  if (intent === "submit" && !checkoutIntent(request.transcript, "other")) {
    const last = request.history.at(-1);
    const resumed =
      machine.state === "GREETING" &&
      ((journey.pending === "confirm" && journey.quote) ||
        (last?.role === "assistant" && last.text.endsWith("Would you like to check out?")));
    replayOnly = !machine.pendingCheckout && !resumed;
  }
  if (
    machine.state === "ORDER_SUBMITTED" &&
    !cartSnapshot.length &&
    journey.lastCartId &&
    checkoutIntent(request.transcript, "confirm") === "submit"
  ) {
    intent = "receipt";
  }
  if (!intent) return null;

  function reply(
    text: string,
    state: SessionMachineRecord["state"],
    extra: Partial<MascotChatResponse> = {},
    headers: Record<string, string> = {},
    status = 200,
  ) {
    const summary = state === "FINAL_SUMMARY";
    const defaults = getStateDefaults(state, { orderType: customer.orderType });
    if (status < 400)
      setSessionMachineState(sessionId, {
        state,
        hasSeenSummary: summary,
        preferredPayment: machine.preferredPayment,
        pendingCheckout: summary || extra.pending === "checkout",
        checkoutQuote: headers["X-Mascot-Confirmation-Token"],
      });
    return NextResponse.json(
      {
        ...defaults,
        replyTextHindi: text,
        displayText: text,
        toolCalls: [],
        pending: summary ? "confirm" : "other",
        latencyMs: Date.now() - startedAt,
        ...(status >= 400 && { errorCode: "ORDER_FAILED", message: text }),
        ...extra,
      },
      {
        status,
        headers: {
          "X-Mascot-State": state,
          "X-Mascot-Route-Path": "checkout",
          "X-Mascot-Has-Seen-Summary": String(summary),
          "X-Mascot-Dry-Run": String(dryRun),
          "Cache-Control": "no-store",
          ...headers,
        },
      },
    );
  }

  function confirmed(receipt: MascotReceipt, submittedCartId?: string) {
    const title = receipt.status === "CANCELLED" ? "Order" : "Order placed";
    return reply(
      `${title} #${receipt.orderNumber} · ₹${receipt.totalAmount} · ${receipt.status}\n${receipt.items.join(", ")}`,
      "ORDER_SUBMITTED",
      { receipt, submittedCartId },
    );
  }

  const lookup = intent === "receipt" || (!cartSnapshot.length && intent === "submit");
  const id = orderId(sessionId, lookup ? (journey.lastCartId ?? journey.cartId) : journey.cartId);
  if (!dryRun && (lookup || intent === "submit")) {
    const existing = await readReceipt(id);
    if (existing) return confirmed(existing, lookup ? undefined : journey.cartId);
  }
  if (replayOnly) return null;
  if (!cartSnapshot.length) return reply("Your cart is empty.", "BROWSING");
  const lines = priceCart(cartSnapshot, await getLiveMenuContext(true));
  if (!lines) return reply("An item or option is unavailable. Please update your cart.", "BROWSING");
  const subtotal = lines.reduce((sum, item) => sum + item.totalPrice, 0);
  if (intent === "cart" || intent === "receipt") {
    return reply(`Cart subtotal ₹${subtotal}. Would you like to check out?`, "CART_UPDATED", {
      summary: lines,
      pending: "checkout",
    });
  }
  const orderType = customer.orderType;
  if (!orderType) return reply("Dine-in, pickup or delivery?", "CHECKOUT_TYPE");
  const delivery = orderType === "DELIVERY";
  const phone = customer.phone?.trim() ?? "";
  const address = delivery ? customer.deliveryAddress?.trim() : undefined;
  const coords = delivery ? journey.coordinates : undefined;
  const missing = [];
  if ((orderType !== "DINE_IN" || phone) && !INDIAN_MOBILE_REGEX.test(phone)) missing.push("phone");
  if (delivery && !address) missing.push("address");
  if (delivery && !hasValidCoordinates(coords)) missing.push("gps");
  if (missing.length) {
    const fields = missing.map((key) =>
      key === "phone"
        ? "valid 10-digit mobile number"
        : key === "gps"
          ? "GPS location"
          : "delivery address",
    );
    return reply(
      `Please provide your ${fields.join(" and ")}.`,
      "COLLECT_CUSTOMER_INFO",
      { pending: "details" },
      { "X-Mascot-Request-Customer-Modal": "true", "X-Mascot-Customer-Fields": missing.join(",") },
    );
  }
  let fee = 0;
  if (coords) {
    const result = await quoteDelivery(coords, subtotal);
    if (!result.isDeliverable || subtotal < result.minOrderAmount) {
      return reply(
        result.message || "Delivery minimum not met.",
        "COLLECT_CUSTOMER_INFO",
        { pending: "details" },
        { "X-Mascot-Request-Customer-Modal": "true", "X-Mascot-Customer-Fields": "address,gps" },
      );
    }
    fee = result.deliveryFee;
  }
  const total = cartBill(subtotal, fee).grandTotal;
  const fingerprint = digest([
    sessionId,
    journey.cartId,
    lines,
    customer.name?.trim() || "",
    phone,
    orderType,
    address,
    coords,
    fee,
    total,
  ]);
  const quote = Date.now() + "." + fingerprint;
  const [issued, prior] = (journey.quote ?? "").split(".");
  const age = Date.now() - Number(issued);
  const changed =
    journey.changed ||
    (machine.checkoutQuote && machine.checkoutQuote !== journey.quote) ||
    (journey.quote &&
      (prior !== fingerprint || !Number.isFinite(age) || age < 0 || age > 10 * 60_000)) ||
    (delivery && journey.fee !== fee) ||
    lines.some((line, i) => {
      const before = cartSnapshot[i];
      return (
        before.unitPrice !== line.unitPrice ||
        Math.abs(before.totalPrice - line.totalPrice) > 0.001 ||
        line.addOns.some((a, j) => before.addOns[j].price !== a.price)
      );
    });
  if (intent !== "submit" || changed || (journey.pending === "confirm" && !journey.quote)) {
    return reply(
      `${changed ? "Order details changed. " : ""}${orderType.replace("_", " ")} · ₹${total} including GST${delivery ? " and delivery" : ""}. Pay by cash or UPI ${delivery ? "on delivery" : "at the counter"}. Confirm order?`,
      "FINAL_SUMMARY",
      { summary: lines, deliveryFee: fee },
      { "X-Mascot-Confirmation-Token": quote },
    );
  }
  if (dryRun)
    return reply(`[DRY RUN] ₹${total} · Preview only. No order was placed.`, "CART_UPDATED", {
      preview: true,
      summary: lines,
      deliveryFee: fee,
    });

  const result = await createOrder(
    {
      customerName: customer.name,
      customerPhone: phone,
      orderType,
      deliveryAddress: address,
      deliveryLat: coords?.lat,
      deliveryLng: coords?.lng,
      items: lines.map((line) => ({
        menuItemId: line.menuItemId,
        itemName: line.name,
        quantity: line.quantity,
        basePrice: line.unitPrice,
        variantName: line.variantName,
        variantPrice: line.variantId ? line.unitPrice : 0,
        addonsPrice: line.addOns.reduce((s, a) => s + a.quantity * a.price, 0),
        addOns: line.addOns.map((a) => ({
          addonName: a.name,
          addonPrice: a.price,
          quantity: a.quantity,
        })),
      })),
    },
    { id, total },
  );
  if (result.status === 409) return checkoutTurn(request, machine, dryRun, startedAt, true);
  const receipt = await readReceipt(id);
  if (!receipt) {
    return reply(
      "Unable to verify your order. Your cart is saved. Please retry.",
      "CART_UPDATED",
      {},
      {},
      503,
    );
  }
  return confirmed(receipt, journey.cartId);
}
