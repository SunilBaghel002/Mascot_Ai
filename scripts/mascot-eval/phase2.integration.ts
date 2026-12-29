import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/mascot/chat/route";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import { resolveCartPlan } from "@/lib/mascot/cartPlan";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import type { MascotChatRequestValue as Request } from "@/lib/mascot/schemas";
import type { MascotCartItemSnapshot, MascotChatResponse } from "@/types/mascot";
import { cartBill } from "@/lib/cartBill";
import { getCachedDeliveryConfig } from "@/lib/settings";
import prisma from "@/lib/prisma";
import { seed, checkTestDatabase } from "./phase2.fixtures";

const expensive =
  "Find the most expensive available pizza, choose its most expensive compatible add-ons, double their quantity, then add it to my cart.";
const recommend = "Show me a pizza with multiple add-on options";
const replace = "Replace the previous pizza with this one";
function request(transcript: string, cartSnapshot: MascotCartItemSnapshot[] = []): Request {
  return {
    sessionId: "mascot-" + crypto.randomUUID(),
    transcript,
    history: [],
    cartSnapshot,
    customerContext: {
      orderType: "DINE_IN",
      hasSeenSummary: false,
      currentPage: "/",
      hasDeliveryGps: false,
    },
    journey: {
      cartId: crypto.randomUUID(),
      turnId: crypto.randomUUID(),
      pending: "other",
      references: [],
      changed: false,
      fee: 0,
      preferences: [],
    },
  };
}
function line(menuItemId = "caps", quantity = 2): MascotCartItemSnapshot {
  return {
    cartItemId: crypto.randomUUID(),
    menuItemId,
    name: menuItemId === "caps" ? "Capsicum Blend Pizza" : menuItemId,
    quantity,
    unitPrice: 1,
    totalPrice: 1,
    addOns: [],
  };
}
async function post(req: Request) {
  const res = await POST(
    new NextRequest("http://localhost/api/mascot/chat", { method: "POST", body: JSON.stringify(req) }),
  );
  const data = (await res.json()) as MascotChatResponse;
  assert.equal(res.status, 200, JSON.stringify(data));
  assert.equal(data.receipt, undefined);
  assert.deepEqual(data.toolCalls, []);
  assert.equal(data.pending, "other");
  assert.equal(data.needsConfirmation, false);
  assert.equal(res.headers.get("x-mascot-confirmation-token"), null);
  return data;
}
function next(req: Request, reply: MascotChatResponse, transcript: string): Request {
  return {
    ...req,
    transcript,
    journey: {
      ...req.journey!,
      turnId: crypto.randomUUID(),
      plan: reply.plan,
      references: reply.references ?? [],
    },
  };
}
async function main() {
  checkTestDatabase();
  process.env.MASCOT_RL_CHAT_MAX = "200";
  await seed();
  const before = await prisma.order.count();
  const menu = await getLiveMenuContext(true);
  const pure = (t: string) => resolveCartPlan(request(t), menu);
  assert.deepEqual(cartBill(544.5, 30, 40), {
    subtotal: 544.5,
    tax: 27.23,
    deliveryFee: 30,
    grandTotal: 562,
  });
  for (const t of [
    "Add 0 most expensive pizzas",
    "Add -1 most expensive pizza",
    "Add 21 most expensive pizzas",
    "Add the most expensive pizza with top 0 add-ons",
    "Don't add the most expensive pizza",
    "Add most expensive jumbo pizza",
    "Add most expensive pizza with top 1 add-on",
    "Add most expensive pizza with top 10 add-ons",
  ]) {
    const result = pure(t);
    assert.ok(result && !result.change, t);
  }
  for (const invalid of [
    "Add most expensive pizza without onions",
    "Add most expensive pizza with all add-ons x25",
    "Add most expensive pizza with all add-ons 0x",
    "Add most expensive pizza to my cart then choose toppings",
    "Add most expensive pizza with spinach",
  ]) {
    assert.ok(!pure(invalid)?.change, invalid);
  }
  const medium = pure("Add the most expensive medium pizza with all add-ons")!.change!.lines[0];
  assert.deepEqual(
    medium.addOns.map((a) => [a.id, a.price]),
    [
      ["small-only", 90],
      ["herbs", 56],
      ["dip", 20],
    ],
  );
  assert.equal(medium.totalPrice, 411);
  const two = pure("Add 2 most expensive pizzas with top 2 add-ons double")!.change!.lines[0];
  assert.equal(two.totalPrice, 1089);
  const tie = structuredClone(menu);
  tie.items.push({ ...tie.items.find((i) => i.id === "four")!, id: "tie", name: "Tied pizza" });
  assert.equal(resolveCartPlan(request(expensive), tie)?.plan?.stage, "product");
  console.log("Unit validation, eligible sizes, overrides, quantities, ties and rounding passed");
  for (const text of [
    expensive,
    "Sabse mehnga pizza chuno, sabse mehnge add-ons double karke cart mein add karo",
    "सबसे महंगा पिज्जा चुनो, सबसे महंगे ऐड-ऑन दोगुने करके कार्ट में डाल दो",
  ]) {
    const req = request(text);
    const data = await post(req);
    assert.ok(data.edit, JSON.stringify(data));
    assert.equal(data.edit.lineId, req.journey!.turnId);
    const item = data.summary![0];
    assert.equal(item.menuItemId, "four");
    assert.equal(item.variantId, "lg");
    assert.equal(item.unitPrice, 320.5);
    assert.deepEqual(
      item.addOns.map((a) => [a.id, a.price, a.quantity]),
      [
        ["herbs", 56, 2],
        ["olives", 56, 2],
      ],
    );
    assert.equal(item.totalPrice, 544.5);
    assert.match(data.displayText, /Total ₹572/);
    assert.deepEqual((await post(req)).summary, data.summary);
    assert.equal((await post({ ...req, cartSnapshot: data.summary! })).edit, undefined);
  }
  console.log("API English, Hindi, Hinglish and repeated turn passed");
  const configured = (await post(request("Add 2 most expensive pizzas with all add-ons doubled")))
    .summary![0];
  assert.equal(configured.addOns.length, 3);
  const trim = "यह मेरे को महंगा पड़ रहा है, एक काम कर इसमें से add-ons remove कर दे, जो बहुत ज्यादा महंगे हैं";
  const keep = [configured.addOns.find((a) => a.id === "dip")!];
  for (const text of [
    trim,
    "Remove the most expensive add-ons",
    "Remove expensive add-ons only.",
    "Remove the costly extras, not the pizza.",
    "Remove expensive add-ons, keep the pizza.",
    "Remove expensive add-ons, don't remove the pizza.",
    "Remove the costly ones from this pizza.",
    "Isme se mehenge add ons hata do",
    "Isme se mehange add-ons hata do.",
    "Iska price kam karo, premium add-ons hata do.",
    "सबसे महंगे ऐड-ऑन हटा दो",
    "Remove the expensive toppings from this pizza",
  ]) {
    const req = request(text, [configured]);
    const changed = await post(req);
    assert.equal(changed.edit?.action, "removeExtras", JSON.stringify({ text, changed }));
    assert.deepEqual(changed.summary, [{ ...configured, addOns: keep, totalPrice: 721 }]);
    assert.match(changed.displayText, /GST ₹36.05 .*Total ₹757/);
    assert.deepEqual((await post(req)).summary, changed.summary);
  }
  for (const allText of [
    "Remove all add-ons",
    "Sab add-ons hata do par pizza rehne do.",
    "सब ऐड-ऑन हटा दो पर पिज्जा रहने दो",
  ]) {
    const allRemoved = await post(request(allText, [configured]));
    assert.equal(allRemoved.edit?.action, "removeExtras", allText);
    assert.equal(allRemoved.summary?.[0].totalPrice, 641, allText);
    assert.deepEqual(allRemoved.summary?.[0].addOns, [], allText);
  }
  // Distinct-price override test on Medium (Mini Sauce ₹90 > Herbs ₹56 > Dip ₹20)
  const medConfigured = (await post(request("Add the most expensive medium pizza with all add-ons")))
    .summary![0];
  assert.equal(medConfigured.addOns.length, 3);
  const medTrimmed = await post(request("Remove expensive add-ons only", [medConfigured]));
  assert.equal(medTrimmed.edit?.action, "removeExtras");
  assert.deepEqual(
    medTrimmed.summary?.[0].addOns.map((a) => [a.id, a.price]),
    [
      ["herbs", 56],
      ["dip", 20],
    ],
  );
  assert.equal(medTrimmed.summary?.[0].totalPrice, 321);
  // Absent / substring add-on guard (Mini Sauce is on Medium only, not Large; Unavailable extra not applied)
  assert.equal((await post(request("Remove Mini Sauce add-on", [configured]))).edit, undefined);
  assert.equal((await post(request("Remove Olives and Mini Sauce add-ons", [configured]))).edit, undefined);
  // Base item name containing an add-on name must not trigger absent-addon refusal
  const pizzaNameWithAddon = structuredClone(menu);
  pizzaNameWithAddon.items.push({
    ...pizzaNameWithAddon.items.find((i) => i.id === "four")!,
    id: "cheese-dip-extra",
    name: "Special Cheese",
    addOns: [{ id: "cheese", name: "Cheese", price: 30, addonGroup: "Extras", variantName: null }],
  });
  const keepOlivesWithCheeseMenu = resolveCartPlan(
    request("Remove Olives from Four Cheese Extravaganza", [configured]),
    pizzaNameWithAddon,
  );
  assert.equal(keepOlivesWithCheeseMenu?.change?.action, "removeExtras");
  // Substring collision check: menu has "Garlic Dip" (not applied), cart has "Dip" (applied)
  const dipCollisionMenu = structuredClone(menu);
  dipCollisionMenu.items[0].addOns.push({
    id: "garlic-dip",
    name: "Garlic Dip",
    price: 45,
    addonGroup: "Extras",
    variantName: null,
  });
  const dipCollision = resolveCartPlan(
    request("Remove Garlic Dip", [configured]),
    dipCollisionMenu,
  );
  assert.equal(dipCollision?.change, undefined);
  assert.match(dipCollision?.message ?? "", /Garlic Dip is not applied/);
  // Keep Olives / except Dip / don't remove expensive add-ons must stay blocked
  for (const blocked of [
    "Don't remove expensive add-ons",
    "Keep Olives and remove expensive add-ons",
    "Remove all add-ons except Dip",
    "Remove the whole pizza with its add-ons",
  ]) {
    assert.equal((await post(request(blocked, [configured]))).edit, undefined, blocked);
  }
  const removalSource = request(trim, [configured]);
  for (const toolCalls of [
    [],
    [{ name: "removeFromCart" as const, args: { cartItemId: configured.cartItemId } }],
    [{ name: "updateCartItem" as const, args: { cartItemId: configured.cartItemId, quantity: 0 } }],
  ]) {
    const fallback = evaluateStateTransition({
      previousState: "CART_UPDATED",
      previousHasSeenSummary: false,
      request: removalSource,
      menuContext: menu,
      response: {
        displayText: "",
        replyTextHindi: "",
        mood: "speaking",
        toolCalls,
        quickChips: [],
        needsConfirmation: false,
        latencyMs: 0,
      },
    });
    assert.deepEqual(fallback.response.toolCalls, []);
  }
  const other = { ...configured, cartItemId: crypto.randomUUID() };
  const side = { ...line("side", 1), name: "Side Bowl", unitPrice: 80, totalPrice: 80 };
  const multi = request(trim, [configured, side, other]);
  const which = await post(multi);
  assert.equal(which.plan?.stage, "source");
  assert.equal(which.edit, undefined);
  // Exiting source disambiguation with an unrelated command does not trap the user
  const exitSource = resolveCartPlan(next(multi, which, "Pizza dikhao"), menu);
  assert.equal(exitSource, null);
  const target = next(multi, which, "Line 2");
  const trimmed = await post(target);
  assert.deepEqual(trimmed.summary, [configured, side, { ...other, addOns: keep, totalPrice: 721 }]);
  const staleRemoval = structuredClone(target);
  staleRemoval.cartSnapshot[0].quantity = 1;
  assert.equal((await post(staleRemoval)).edit, undefined);
  const generic = request("remove add-ons", [configured]);
  const whichOption = await post(generic);
  assert.equal(whichOption.plan?.stage, "scope");
  const oneLess = await post(next(generic, whichOption, "Olives"));
  assert.deepEqual(
    oneLess.summary?.[0].addOns.map((a) => a.id),
    ["herbs", "dip"],
  );
  assert.equal((await post(request(trim, [line()]))).edit, undefined);
  // Explicit whole-item removal still works via references when the line has no add-ons;
  // with add-ons present, ambiguous "remove the previous one" clarifies safely!
  const baseLine = { ...configured, addOns: [], totalPrice: configured.unitPrice * configured.quantity };
  const wholeReq = request("Remove the previous one", [baseLine]);
  wholeReq.journey!.references = [configured.menuItemId];
  const wholeRes = await POST(
    new NextRequest("http://localhost/api/mascot/chat", {
      method: "POST",
      body: JSON.stringify(wholeReq),
    }),
  );
  const wholeData = (await wholeRes.json()) as MascotChatResponse;
  assert.equal(wholeRes.status, 200);
  assert.deepEqual(wholeData.toolCalls, [
    { name: "removeFromCart", args: { cartItemId: configured.cartItemId } },
  ]);
  const ambigReq = request("Remove the previous one", [configured]);
  ambigReq.journey!.references = [configured.menuItemId];
  const ambigRes = await POST(
    new NextRequest("http://localhost/api/mascot/chat", {
      method: "POST",
      body: JSON.stringify(ambigReq),
    }),
  );
  const ambigData = (await ambigRes.json()) as MascotChatResponse;
  assert.deepEqual(ambigData.toolCalls, []);
  console.log(
    "Add-on removal preserved pizza, price overrides, cheaper extras, counts, siblings and ambiguity guards",
  );
  const tied = request("Add the most expensive pizza with the top 1 add-on");
  const tiedReply = await post(tied);
  assert.equal(tiedReply.plan?.stage, "tie");
  assert.deepEqual(
    (await post(next(tied, tiedReply, "Olives"))).summary?.[0].addOns.map((a) => a.id),
    ["olives"],
  );
  const inquiry = request("Find the most expensive pizza with the most expensive add-ons doubled");
  const proposal = await post(inquiry);
  assert.equal(proposal.plan?.stage, "ready");
  for (const t of ["add it", "haan, wahi wala", "हाँ वही वाला"]) {
    const added = await post(next(inquiry, proposal, t));
    assert.equal(added.summary?.[0].totalPrice, 544.5);
  }
  const clarify = request("Add the most expensive pizza with double add-ons");
  const scope = await post(clarify);
  assert.equal(scope.plan?.stage, "scope");
  assert.equal((await post(next(clarify, scope, "All add-ons"))).summary?.[0].totalPrice, 584.5);
  const delivery = request(expensive);
  delivery.customerContext.orderType = "DELIVERY";
  assert.match((await post(delivery)).displayText, /pending location/);
  delivery.journey!.coordinates = (await getCachedDeliveryConfig()).cafeLocation;
  const quoted = await post(delivery);
  assert.equal(typeof quoted.deliveryFee, "number");
  assert.ok(quoted.displayText.endsWith("Total ₹" + cartBill(544.5, quoted.deliveryFee).grandTotal));
  console.log("API retained selection, scope clarification and pending delivery passed");
  const req = request(recommend, [line("side", 1), line(), line("tea", 1)]);
  const snapshot = structuredClone(req.cartSnapshot);
  const rec = await post(req);
  assert.deepEqual(rec.references, ["four"]);
  const swap = next(req, rec, replace);
  const size = await post(swap);
  assert.equal(size.plan?.stage, "size");
  assert.equal(size.edit, undefined);
  assert.equal((await post(next(swap, size, "Jumbo"))).edit, undefined);
  assert.equal((await post(next(swap, size, "cancel"))).edit, undefined);
  const large = next(swap, size, "Large");
  const updated = await post(large);
  assert.equal(updated.edit?.lineId, snapshot[1].cartItemId);
  assert.deepEqual(
    updated.summary?.map((l) => [l.cartItemId, l.menuItemId, l.quantity, l.totalPrice]),
    [
      [snapshot[0].cartItemId, "side", 1, 80],
      [snapshot[1].cartItemId, "four", 2, 641],
      [snapshot[2].cartItemId, "tea", 1, 50],
    ],
  );
  assert.match(updated.displayText, /Total ₹810/);
  assert.deepEqual((await post(large)).summary, updated.summary);
  assert.deepEqual(req.cartSnapshot, snapshot);
  const stale = structuredClone(large);
  stale.cartSnapshot[1].quantity++;
  assert.equal((await post(stale)).edit, undefined);
  const ambiguous = request(recommend, [line(), line("caps", 3)]);
  const question = next(ambiguous, await post(ambiguous), replace);
  const source = await post(question);
  assert.equal(source.plan?.stage, "source");
  const second = next(question, source, "Line 2");
  const chosen = await post(next(second, await post(second), "Medium"));
  assert.equal(chosen.edit?.lineId, ambiguous.cartSnapshot[1].cartItemId);
  assert.equal(chosen.summary?.[1].quantity, 3);
  assert.equal(chosen.summary?.[0].menuItemId, "caps");
  console.log(
    "API exact source, preserved siblings, size/cancel, stale cart and ambiguous lines passed",
  );
  try {
    await prisma.menuItem.update({ where: { id: "four" }, data: { isAvailable: false } });
    assert.equal((await post(large)).edit, undefined);
    assert.equal((await post(request(expensive))).edit, undefined);
  } finally {
    await seed();
  }
  assert.equal(await prisma.order.count(), before);
  console.log("API fresh availability check and zero new orders passed");
  const basket = request(expensive);
  basket.cartSnapshot = (await post(basket)).summary!;
  const submit = async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/mascot/chat", {
        method: "POST",
        body: JSON.stringify({ ...basket, transcript: "Place my order" }),
      }),
    );
    assert.equal(response.status, 200);
    return (await response.json()) as MascotChatResponse;
  };
  assert.equal((await submit()).preview, true);
  assert.equal(await prisma.order.count(), before);
  checkTestDatabase();
  assert.equal(process.env.DIRECT_URL, process.env.DATABASE_URL);
  assert.equal(process.env.SMTP_HOST, "127.0.0.1");
  try {
    process.env.MASCOT_DRY_RUN = "false";
    const [first, second] = await Promise.all([submit(), submit()]);
    assert.ok(first.receipt?.orderNumber);
    assert.equal(first.receipt.totalAmount, 572);
    assert.deepEqual(second.receipt, first.receipt);
    assert.equal(await prisma.order.count(), before + 1);
  } finally {
    process.env.MASCOT_DRY_RUN = "true";
  }
  console.log("API preview, then concurrent explicit checkout yielded one local ₹572 receipt");
}
main().finally(() => prisma.$disconnect());
