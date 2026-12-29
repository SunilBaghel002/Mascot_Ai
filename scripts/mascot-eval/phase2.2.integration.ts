import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/mascot/chat/route";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import { resolveCartPlan } from "@/lib/mascot/cartPlan";
import type { MascotChatRequestValue as Request } from "@/lib/mascot/schemas";
import type { MascotCartItemSnapshot, MascotChatResponse } from "@/types/mascot";
import prisma from "@/lib/prisma";
import {
  checkPhase22Database,
  ELEVEN_ADDONS,
  MAHARAJA_ID,
  MAHARAJA_LARGE_ID,
  seedPhase22,
} from "./phase2.2.fixtures";

const TURN_1 =
  "मुझे ना सबसे most expensive pizza order करना है, large size का। Also, उसके अंदर सारे add-ons add कर दो जो भी available हैं।";
const TURN_2 =
  "एक काम करो। एक काम करो जितने भी add-ons हैं ना, उनकी quantity को double कर दो।";
const TURN_3 =
  "यार ये ना बहुत महंगा हो रहा है। एक काम करो जितने भी add-ons हैं वो remove कर दो। या एक काम करो add-ons की quantity को 1 कर दो। और या एक काम करो add-ons को remove कर दो and";
const TURN_4 =
  "Add-ons को complete हटा दो। सारे के सारे add-ons हट जाने चाहिए। बस मुझे large size pizza चाहिए और कुछ नहीं।";
const TURN_5 =
  "ना, I do not want to specify each add-ons. Just remove all the add-ons which I.";
const TURN_6 = "Great.";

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

function advance(
  req: Request,
  reply: MascotChatResponse,
  transcript: string,
  cartSnapshot: MascotCartItemSnapshot[],
): Request {
  return {
    ...req,
    transcript,
    cartSnapshot,
    journey: {
      ...req.journey!,
      turnId: crypto.randomUUID(),
      plan: reply.plan,
      references: reply.references ?? req.journey!.references,
      pending: reply.pending ?? "other",
    },
  };
}

async function post(req: Request) {
  const res = await POST(
    new NextRequest("http://localhost/api/mascot/chat", {
      method: "POST",
      body: JSON.stringify(req),
    }),
  );
  const data = (await res.json()) as MascotChatResponse;
  assert.equal(res.status, 200, JSON.stringify(data));
  return { res, data };
}

async function main() {
  checkPhase22Database();
  process.env.MASCOT_RL_CHAT_MAX = "300";
  process.env.GEMINI_API_KEY = " ";
  await seedPhase22();
  const orderCountBefore = await prisma.order.count();
  const menu = await getLiveMenuContext(true);

  // ── A: Full 6-turn exact reproduction (separate state per turn) ──
  const r1 = request(TURN_1);
  const { data: d1, res: res1 } = await post(r1);
  assert.equal(d1.edit?.action, "add", JSON.stringify(d1));
  assert.equal(res1.headers.get("x-mascot-confirmation-token"), null);
  assert.equal(d1.pending, "other");
  assert.equal(d1.receipt, undefined);
  const cart1 = d1.summary!;
  assert.equal(cart1.length, 1);
  assert.equal(cart1[0].menuItemId, MAHARAJA_ID);
  assert.equal(cart1[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(cart1[0].quantity, 1);
  assert.equal(cart1[0].addOns.length, ELEVEN_ADDONS.length);
  assert.ok(cart1[0].addOns.every((a) => a.quantity === 1));
  assert.equal(cart1[0].totalPrice, 1980);
  assert.match(d1.displayText, /Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079/);
  console.log("A-Turn 1 PASS: 1 Maharaja Large + 11 add-ons (qty 1), ₹1980 / ₹99 / ₹2079");

  // Turn 2: Double all selected add-on quantities (NO checkout!)
  const r2 = advance(r1, d1, TURN_2, cart1);
  const { data: d2, res: res2 } = await post(r2);
  assert.equal(d2.edit?.action, "updateAddonQty", JSON.stringify(d2));
  assert.equal(res2.headers.get("x-mascot-state"), "CART_UPDATED");
  assert.equal(res2.headers.get("x-mascot-confirmation-token"), null);
  assert.equal(d2.needsConfirmation, false);
  assert.equal(d2.pending, "other");
  assert.equal(d2.receipt, undefined);
  const cart2 = d2.summary!;
  assert.equal(cart2.length, 1);
  assert.equal(cart2[0].cartItemId, cart1[0].cartItemId);
  assert.equal(cart2[0].quantity, 1);
  assert.equal(cart2[0].addOns.length, 11);
  assert.ok(cart2[0].addOns.every((a) => a.quantity === 2));
  assert.equal(cart2[0].totalPrice, 3120);
  assert.match(d2.displayText, /Subtotal ₹3120 · GST ₹156 · Delivery ₹0 · Total ₹3276/);
  // Replay of exact same turnId must remain idempotent (same ₹3120, not ₹5400)
  const { data: d2Replay } = await post(r2);
  assert.equal(d2Replay.summary?.[0].totalPrice, 3120);
  console.log("A-Turn 2 PASS: All 11 add-ons doubled to qty 2, pizza qty 1, ₹3120 / ₹156 / ₹3276 (no checkout)");

  // Turn 3: Contradictory remove-all vs set-to-1 -> single bounded clarification, NO mutation!
  const r3 = advance(r2, d2, TURN_3, cart2);
  const { data: d3 } = await post(r3);
  assert.equal(d3.edit, undefined, JSON.stringify(d3));
  assert.equal(d3.plan?.action, "extraConflict");
  assert.match(d3.displayText, /remove all add-ons.*quantity 1/i);
  assert.doesNotMatch(d3.displayText, /name/i);
  // Pure acknowledgment "Great." must NOT resolve contradiction or mutate cart!
  const r3Ack = advance(r3, d3, TURN_6, cart2);
  const { data: d3Ack } = await post(r3Ack);
  assert.equal(d3Ack.edit, undefined);
  assert.equal(d3Ack.plan?.action, "extraConflict");
  console.log("A-Turn 3 PASS: Contradiction asked remove-all vs qty-1; 'Great.' did not mutate");

  // Turn 4: Explicit remove-all Hindi/Hinglish ("और कुछ नहीं" must NOT block!)
  const r4 = advance(r3, d3, TURN_4, cart2);
  const { data: d4 } = await post(r4);
  assert.equal(d4.edit?.action, "removeExtras", JSON.stringify(d4));
  assert.equal(d4.plan, undefined);
  const cart4 = d4.summary!;
  assert.equal(cart4.length, 1);
  assert.equal(cart4[0].cartItemId, cart1[0].cartItemId);
  assert.equal(cart4[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(cart4[0].quantity, 1);
  assert.equal(cart4[0].addOns.length, 0);
  assert.equal(cart4[0].totalPrice, 840);
  assert.match(d4.displayText, /Subtotal ₹840 · GST ₹42 · Delivery ₹0 · Total ₹882/);
  console.log("A-Turn 4 PASS: All 11 add-ons removed, pizza preserved, ₹840 / ₹42 / ₹882");

  // Turn 5 (tested independently against cart2 so we prove Turn 5 works on its own!)
  const r5 = advance(r3, d3, TURN_5, cart2);
  const { data: d5 } = await post(r5);
  assert.equal(d5.edit?.action, "removeExtras", JSON.stringify(d5));
  assert.equal(d5.summary?.[0].addOns.length, 0);
  assert.equal(d5.summary?.[0].totalPrice, 840);
  assert.match(d5.displayText, /Subtotal ₹840 · GST ₹42 · Delivery ₹0 · Total ₹882/);
  console.log("A-Turn 5 PASS: Meta-refusal + STT fragment removed all 11 add-ons cleanly");

  // ── B & C: Quantity editing variants (English, Hindi, Hinglish) & set-to-1 ──
  for (const dblPhrase of [
    "double all the add-ons",
    "jitne bhi add-ons hain unki quantity double kar do",
    "सभी ऐड-ऑन की मात्रा दोगुनी कर दो",
  ]) {
    const { data } = await post(request(dblPhrase, cart1));
    assert.equal(data.edit?.action, "updateAddonQty", dblPhrase);
    assert.equal(data.summary?.[0].quantity, 1, dblPhrase);
    assert.equal(data.summary?.[0].totalPrice, 3120, dblPhrase);
    assert.ok(data.summary?.[0].addOns.every((a) => a.quantity === 2), dblPhrase);
  }
  for (const onePhrase of [
    "make each add-on quantity 1",
    "sab add-ons ek-ek kar do",
    "set all add-ons quantity to 1",
    "add-ons की quantity को 1 कर दो",
  ]) {
    const { data } = await post(request(onePhrase, cart2));
    assert.equal(data.edit?.action, "updateAddonQty", onePhrase);
    assert.equal(data.summary?.[0].quantity, 1, onePhrase);
    assert.equal(data.summary?.[0].totalPrice, 1980, onePhrase);
    assert.ok(data.summary?.[0].addOns.every((a) => a.quantity === 1), onePhrase);
    assert.match(data.displayText, /Total ₹2079/);
  }
  // Already at quantity 1 -> polite no-op, no fake edit
  const { data: alreadyOne } = await post(request("make each add-on quantity 1", cart1));
  assert.equal(alreadyOne.edit, undefined);
  assert.match(alreadyOne.displayText, /already at quantity 1/i);
  // Exceeding max limit (20) -> refuse cleanly without clamping/mutating
  const qty12 = structuredClone(cart1);
  qty12[0].addOns = qty12[0].addOns.map((a) => ({ ...a, quantity: 12 }));
  const { data: capped } = await post(request("double all the add-ons", qty12));
  assert.equal(capped.edit, undefined);
  assert.match(capped.displayText, /max limit of 20/i);
  // A genuinely new doubling turn multiplies current qty again (2 -> 4)
  const { data: quad } = await post(request("double all the add-ons", cart2));
  assert.equal(quad.edit?.action, "updateAddonQty");
  assert.ok(quad.summary?.[0].addOns.every((a) => a.quantity === 4));
  // Pizza quantity must NOT be hijacked as add-on edit
  const pizzaQty = resolveCartPlan(request("double the pizza", cart1), menu);
  assert.equal(pizzaQty, null);
  console.log("B/C PASS: English/Hindi/Hinglish double & set-to-1, no-op, max-20 cap, 2->4, pizza qty separation");

  // ── D: All-removal variants + resolution of conflict via explicit set-to-1 ──
  for (const rmPhrase of [
    "remove all add-ons",
    "complete hata do add-ons",
    "saare ke saare add-ons hata do",
    "जितने भी ऐड-ऑन हैं सब हटा दो",
    "bas large pizza chahiye aur kuch nahi",
    "no toppings, keep my pizza",
  ]) {
    const { data } = await post(request(rmPhrase, cart2));
    assert.equal(data.edit?.action, "removeExtras", rmPhrase);
    assert.equal(data.summary?.[0].addOns.length, 0, rmPhrase);
    assert.equal(data.summary?.[0].totalPrice, 840, rmPhrase);
    assert.match(data.displayText, /Total ₹882/);
  }
  const rConflict = request(TURN_3, cart2);
  const { data: dConflict } = await post(rConflict);
  assert.equal(dConflict.plan?.action, "extraConflict");
  const { data: dResolvedOne } = await post(
    advance(rConflict, dConflict, "Set all quantities to 1", cart2),
  );
  assert.equal(dResolvedOne.edit?.action, "updateAddonQty");
  assert.equal(dResolvedOne.summary?.[0].totalPrice, 1980);
  // Negated / exception requests stay strictly blocked
  for (const blocked of [
    "Don't remove all add-ons",
    "Do not double the add-ons",
    "Remove all add-ons except Jalapeno",
    "No toppings, except Paneer",
  ]) {
    const { data } = await post(request(blocked, cart2));
    assert.equal(data.edit, undefined, blocked);
  }
  console.log("D/E PASS: Bulk removal variants, conflict resolution, and negation/exception guards");

  // ── F: Expensive-only, absent add-on, multiple cart lines, whole-pizza removal ──
  const { data: expensiveOnly } = await post(request("Remove expensive add-ons only", cart2));
  assert.equal(expensiveOnly.edit?.action, "removeExtras");
  assert.equal(expensiveOnly.summary?.[0].addOns.length, 10);
  assert.ok(!expensiveOnly.summary?.[0].addOns.some((a) => a.id === "extra-cheese"));
  assert.equal(expensiveOnly.summary?.[0].totalPrice, 2840);
  assert.match(expensiveOnly.displayText, /Total ₹2982/);
  // Absent add-on
  const { data: absent } = await post(request("Remove Garlic Dip", cart2));
  assert.equal(absent.edit, undefined);
  assert.match(absent.displayText, /Garlic Dip is not applied/);
  // Multiple configured cart lines -> disambiguate, NEVER confirm order
  const side: MascotCartItemSnapshot = {
    cartItemId: crypto.randomUUID(),
    menuItemId: "side",
    name: "Side Bowl",
    quantity: 1,
    unitPrice: 80,
    totalPrice: 80,
    addOns: [],
  };
  const second = { ...cart1[0], cartItemId: crypto.randomUUID() };
  const multiReq = request("double all the add-ons", [cart1[0], side, second]);
  const { data: multiAsk } = await post(multiReq);
  assert.equal(multiAsk.edit, undefined);
  assert.equal(multiAsk.plan?.action, "updateAddonQty");
  assert.equal(multiAsk.plan?.stage, "source");
  const { data: multiDone } = await post(
    advance(multiReq, multiAsk, "Line 2", [cart1[0], side, second]),
  );
  assert.equal(multiDone.edit?.action, "updateAddonQty");
  assert.equal(multiDone.edit?.lineId, second.cartItemId);
  assert.equal(multiDone.summary?.[0].totalPrice, 1980);
  assert.equal(multiDone.summary?.[1].totalPrice, 80);
  assert.equal(multiDone.summary?.[2].totalPrice, 3120);
  // Stale revision rejected
  const stale = advance(multiReq, multiAsk, "Line 2", [
    { ...cart1[0], quantity: 2 },
    side,
    second,
  ]);
  assert.equal((await post(stale)).data.edit, undefined);
  // Explicit whole-pizza removal still works (when pizza has no add-ons, or explicitly named whole pizza)
  const baseOnlyCart = [{ ...cart1[0], addOns: [], totalPrice: 840 }];
  const whole = request("Remove the previous one", baseOnlyCart);
  whole.journey!.references = [MAHARAJA_ID];
  const { data: wholeRes } = await post(whole);
  assert.deepEqual(wholeRes.toolCalls, [
    { name: "removeFromCart", args: { cartItemId: cart1[0].cartItemId } },
  ]);
  // Ambiguous "remove the previous one" while 11 add-ons are present must NOT delete the pizza!
  const ambWhole = request("Remove the previous one", cart1);
  ambWhole.journey!.references = [MAHARAJA_ID];
  const { data: ambWholeRes } = await post(ambWhole);
  assert.deepEqual(ambWholeRes.toolCalls, []);
  assert.match(ambWholeRes.displayText, /add-ons or the whole pizza/i);
  assert.equal(await prisma.order.count(), orderCountBefore);
  console.log("F/G PASS: Expensive-only, absent add-on, multi-line disambiguation, stale revision, whole-pizza removal, 0 orders created");
}

main().finally(() => prisma.$disconnect());
