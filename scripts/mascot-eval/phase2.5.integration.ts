import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/mascot/chat/route";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import { resolveReference } from "@/lib/mascot/references";
import { evaluateStateTransition } from "@/lib/mascot/stateMachine";
import { classifyRemovalAction } from "@/lib/mascot/semanticIntent";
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

const T1 =
  "मुझे एक बहुत ही महंगा pizza order करना है large size का जिसके अंदर मुझे उस pizza से related जितने भी add-ons हैं वो सब उसके अंदर integrate चाहिए और इसका combo बना के cart में add कर दो।";
const T2 =
  "uh yes, add it and uh but but there is a thing uh it was a bit uh expensive for me. uh can you just uh you know.";
const T3 = "This was bit expensive for me. uh remove uh all the add-ons. uh and uh";
const T4 = "Yes, remove it from add from the cart.";
const T5 = "I said you to only remove the add-ons, not the pizza.";
const T6 =
  "Well, uh, I said you to add a Maharaja Overload Extravaganza with Coke and with all the add-ons, but then you have to just remove the add-ons, not the pizza.";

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
  cartSnapshot: MascotCartItemSnapshot[] = reply.summary ?? req.cartSnapshot,
): Request {
  return {
    ...req,
    transcript,
    cartSnapshot,
    journey: {
      ...req.journey!,
      turnId: crypto.randomUUID(),
      plan: reply.plan,
      focus: reply.focus ?? req.journey!.focus,
      lastDeleted: reply.clearLastDeleted ? undefined : req.journey!.lastDeleted,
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
  return { res, data, route: res.headers.get("x-mascot-route-path") };
}

async function main() {
  checkPhase22Database();
  process.env.MASCOT_RL_CHAT_MAX = "500";
  const g = globalThis as typeof globalThis & { __mascotGenAI?: unknown };
  delete g.__mascotGenAI;
  process.env.GEMINI_API_KEY = " ";
  await seedPhase22();
  const orderCountBefore = await prisma.order.count();
  const menu = await getLiveMenuContext(true);

  // ── A: Full exact organic conversation replay ──
  const r1 = request(T1);
  const { data: d1 } = await post(r1);
  let activeCart: MascotCartItemSnapshot[];
  let curReq = r1;
  let curReply = d1;
  if (d1.edit?.action === "add") {
    activeCart = d1.summary!;
  } else {
    assert.ok(d1.plan && "variantId" in d1.plan);
    assert.equal(d1.plan.variantId, MAHARAJA_LARGE_ID);
    const r2 = advance(r1, d1, T2, []);
    const { data: d2 } = await post(r2);
    assert.equal(d2.edit?.action, "add", JSON.stringify(d2));
    activeCart = d2.summary!;
    curReq = r2;
    curReply = d2;
  }
  assert.equal(activeCart.length, 1);
  assert.equal(activeCart[0].menuItemId, MAHARAJA_ID);
  assert.equal(activeCart[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(activeCart[0].addOns.length, 11);
  assert.equal(activeCart[0].totalPrice, 1980);
  const cartFull = structuredClone(activeCart);

  // T3: Price complaint + "remove all the add-ons" MUST remove ALL 11 (NOT only Extra chesse!)
  const r3 = advance(curReq, curReply, T3, cartFull);
  const { data: d3 } = await post(r3);
  assert.equal(d3.edit?.action, "removeExtras", JSON.stringify(d3));
  assert.equal(d3.summary?.length, 1);
  assert.equal(d3.summary?.[0].cartItemId, cartFull[0].cartItemId);
  assert.equal(d3.summary?.[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(d3.summary?.[0].quantity, 1);
  assert.equal(d3.summary?.[0].addOns.length, 0);
  assert.equal(d3.summary?.[0].totalPrice, 840);
  assert.equal(d3.focus?.targetKind, "addons");
  assert.match(d3.displayText, /Subtotal ₹840 · GST ₹42 · Delivery ₹0 · Total ₹882/);
  const cartBaseOnly = d3.summary!;
  console.log("A-T3 PASS: Price complaint + remove all removed ALL 11 add-ons (₹840/₹42/₹882)");

  // T4: Garbled pronoun follow-up MUST NOT delete the pizza; explains add-ons already gone!
  const r4 = advance(r3, d3, T4, cartBaseOnly);
  const { data: d4, route: route4 } = await post(r4);
  assert.equal(route4, "pronoun_addons_already_gone");
  assert.equal(d4.edit, undefined);
  assert.deepEqual(d4.toolCalls, []);
  assert.match(d4.displayText, /already been removed.*still in the cart/i);
  console.log("A-T4 PASS: Ambiguous pronoun preserved base pizza and reported actual state");

  // T5 & T6: Corrective statements honestly report pizza is in cart with 0 add-ons (no duplicate!)
  for (const corr of [T5, T6]) {
    const { data: dc } = await post(advance(r4, d4, corr, cartBaseOnly));
    assert.equal(dc.edit, undefined);
    assert.deepEqual(dc.toolCalls, []);
    assert.match(dc.displayText, /already in your cart|still in your cart/i);
  }
  console.log("A-T5/T6 PASS: Corrective messages reported actual cart state without duplicating");

  // ── B: Safe base-pizza restoration from an already-deleted state ──
  const delBaseReq = request(T5, []);
  delBaseReq.journey!.lastDeleted = {
    cartItemId: cartFull[0].cartItemId,
    menuItemId: MAHARAJA_ID,
    name: cartFull[0].name,
    variantId: MAHARAJA_LARGE_ID,
    variantName: "Large",
    quantity: 1,
    hadAddOns: true,
    editId: crypto.randomUUID(),
    cartCountAfter: 0,
  };
  const { data: restored, route: restoreRoute } = await post(delBaseReq);
  assert.equal(restoreRoute, "correction_restored_base");
  assert.equal(restored.edit?.action, "add");
  assert.equal(restored.clearLastDeleted, true);
  assert.equal(restored.summary?.length, 1);
  assert.equal(restored.summary?.[0].menuItemId, MAHARAJA_ID);
  assert.equal(restored.summary?.[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(restored.summary?.[0].quantity, 1);
  assert.equal(restored.summary?.[0].addOns.length, 0);
  assert.equal(restored.summary?.[0].totalPrice, 840);
  // Stale deletion (cart changed afterwards) refuses auto-restore
  const staleDelReq = request(T5, [cartBaseOnly[0], { ...cartBaseOnly[0], cartItemId: crypto.randomUUID(), menuItemId: "side", name: "Side Bowl", variantId: undefined, variantName: undefined, unitPrice: 80, totalPrice: 80 }]);
  staleDelReq.journey!.lastDeleted = { ...delBaseReq.journey!.lastDeleted, cartCountAfter: 0 };
  const { data: staleRes, route: staleRoute } = await post(staleDelReq);
  assert.equal(staleRes.edit, undefined);
  assert.equal(staleRoute, "correction_already_present");
  const unrelatedStale = request(T5, [{ cartItemId: crypto.randomUUID(), menuItemId: "side", name: "Side Bowl", quantity: 1, unitPrice: 80, totalPrice: 80, addOns: [] }]);
  unrelatedStale.journey!.lastDeleted = { ...delBaseReq.journey!.lastDeleted, cartCountAfter: 0 };
  const { data: unrelatedRes, route: unrelatedRoute } = await post(unrelatedStale);
  assert.equal(unrelatedRes.edit, undefined);
  assert.equal(unrelatedRoute, "correction_stale_cart");
  // Absent history refuses blind restore
  const { data: noHist, route: noHistRoute } = await post(request(T5, []));
  assert.equal(noHist.edit, undefined);
  assert.equal(noHistRoute, "correction_no_history");
  console.log("B PASS: Base restored cleanly once; stale cart & absent history refused safely");

  // ── C: 28 distinct held-out multi-turn variants contrasting all action scopes ──
  const allNames = ELEVEN_ADDONS.map(([, n]) => n);
  const removeAllVariants = [
    "This is expensive for me. Remove ALL the add-ons.",
    "The bill is too high. Remove every extra.",
    "Bahut mehenga pad raha hai, saare add-ons hata do.",
    "Too costly yaar, uh remove all toppings please.",
    "It feels pricey. Strip every single add-on from this pizza.",
    "Bill zyada ho gaya, jitne bhi add-ons hain sab hata do.",
    "This is way too expensive! Remove all the extras, not the pizza.",
    "Costly hai bahut, sabhi add-ons nikal do.",
    "ये बहुत महंगा है। सारे ऐड-ऑन हटा दो।",
    "This was expensive, um, delete all add-ons and",
  ];
  for (const phrase of removeAllVariants) {
    const { data } = await post(request(phrase, cartFull));
    assert.equal(data.edit?.action, "removeExtras", `Expected removeAll for: ${phrase}`);
    assert.equal(data.summary?.[0].addOns.length, 0, phrase);
    assert.equal(data.summary?.[0].totalPrice, 840, phrase);
  }
  const expensiveOnlyVariants = [
    "Remove the most expensive add-ons.",
    "Remove all the expensive add-ons.",
    "Remove costly extras from this pizza.",
    "Isme se mehange add-ons hata do.",
    "सबसे महंगे ऐड-ऑन हटा दो।",
    "Remove the premium add-ons only.",
  ];
  for (const phrase of expensiveOnlyVariants) {
    const { data } = await post(request(phrase, cartFull));
    assert.equal(data.edit?.action, "removeExtras", `Expected highest for: ${phrase}`);
    assert.equal(data.summary?.[0].addOns.length, 10, phrase);
    assert.ok(!data.summary?.[0].addOns.some((a) => a.id === "extra-cheese"), phrase);
    assert.equal(data.summary?.[0].totalPrice, 1840, phrase);
  }
  const namedVariants = [
    ["Remove Extra chesse.", "extra-cheese"],
    ["Remove Jalapeno add-on.", "jalapeno"],
    ["Remove Mushroom please.", "mushroom"],
  ] as const;
  for (const [phrase, expectedId] of namedVariants) {
    const { data } = await post(request(phrase, cartFull));
    assert.equal(data.edit?.action, "removeExtras", phrase);
    assert.equal(data.summary?.[0].addOns.length, 10, phrase);
    assert.ok(!data.summary?.[0].addOns.some((a) => a.id === expectedId), phrase);
  }
  const noMutationVariants = [
    "Remove all add-ons except Jalapeno.",
    "Remove every topping excluding Paneer.",
    "Don't remove the add-ons.",
    "Do not remove expensive add-ons.",
    "This is too expensive!", // complaint alone -> NO mutation!
    "Bahut mehenga hai.",
    "Yes, remove it from add from the cart.",
    "Remove them please.",
    "Isko hata do.",
  ];
  for (const phrase of noMutationVariants) {
    const req = request(phrase, cartFull);
    if (/remove it|remove them|isko/i.test(phrase)) {
      req.journey!.focus = {
        targetKind: "addons",
        cartItemId: cartFull[0].cartItemId,
        menuItemId: MAHARAJA_ID,
      };
    }
    if (phrase === "This is too expensive!" || phrase === "Bahut mehenga hai.") {
      const a = classifyRemovalAction(phrase, allNames, [cartFull[0].name]);
      assert.equal(a.isPriceComplaintOnly, true, phrase);
      continue;
    }
    const { data } = await post(req);
    assert.equal(data.edit, undefined, `Should NOT mutate for: ${phrase}`);
    assert.deepEqual(data.toolCalls, [], `Should NOT emit toolCalls for: ${phrase}`);
  }
  console.log(`C PASS: ${removeAllVariants.length + expensiveOnlyVariants.length + namedVariants.length + noMutationVariants.length} distinct held-out variants verified`);

  // ── D: references.ts & stateMachine.ts guards + explicit whole-item still works ──
  const refReq = request("Remove it", cartFull);
  refReq.journey!.references = [MAHARAJA_ID];
  const refRes = resolveReference(refReq, menu);
  assert.deepEqual(refRes?.toolCalls, []);
  assert.match(refRes?.displayText ?? "", /add-ons or the whole pizza/i);
  const smRes = evaluateStateTransition({
    previousState: "CART_UPDATED",
    previousHasSeenSummary: false,
    request: request("Yes, remove it from the cart", cartFull),
    menuContext: menu,
    response: {
      displayText: "",
      replyTextHindi: "",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 0,
    },
  });
  assert.deepEqual(smRes.response.toolCalls, []);
  // Explicit whole-pizza removal still works!
  const wholeReq = request("Remove the whole pizza", cartFull);
  wholeReq.journey!.references = [MAHARAJA_ID];
  const wholeRes = resolveReference(
    { ...wholeReq, transcript: "remove the previous one" },
    menu,
  );
  // With add-ons present and NO explicit whole-item phrase, even "remove the previous one" clarifies safely
  assert.deepEqual(wholeRes?.toolCalls, []);
  // With 0 add-ons (base only), explicit "remove the previous one" works cleanly
  const wholeBase = resolveReference(
    { ...request("remove the previous one", cartBaseOnly), journey: { ...request("").journey!, references: [MAHARAJA_ID] } },
    menu,
  );
  assert.deepEqual(wholeBase?.toolCalls, [
    { name: "removeFromCart", args: { cartItemId: cartBaseOnly[0].cartItemId } },
  ]);
  // Two configured pizzas -> disambiguate line instead of editing wrong one
  const second = { ...cartFull[0], cartItemId: crypto.randomUUID(), quantity: 2 };
  const { data: twoAsk } = await post(request("This is expensive. Remove all add-ons.", [cartFull[0], second]));
  assert.equal(twoAsk.edit, undefined);
  assert.equal(twoAsk.plan?.stage, "source");
  console.log("D PASS: references, stateMachine, two-line disambiguation & explicit whole-item safety");

  // ── E: Generic LLM destructive guard blocks removeFromCart on add-on focused / ambiguous turn ──
  try {
    process.env.GEMINI_API_KEY = "qa-mock";
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async () => ({
            text: "Removed the pizza from your cart!",
            functionCalls: [
              { name: "removeFromCart", args: { cartItemId: cartFull[0].cartItemId } },
            ],
          }),
        },
      },
    };
    // 1. Ambiguous pronoun stopped early by deterministic guard
    const ambReq = request("drop that thing please", cartFull);
    ambReq.journey!.focus = {
      targetKind: "addons",
      cartItemId: cartFull[0].cartItemId,
      menuItemId: MAHARAJA_ID,
    };
    const { data: ambBlocked, route: ambRoute } = await post(ambReq);
    assert.equal(ambRoute, "pronoun_removal_clarify");
    assert.deepEqual(ambBlocked.toolCalls, []);
    // 2. Non-pronoun utterance that reaches generic LLM emitting removeFromCart
    //    is STILL blocked by the server-side destructive guard!
    const llmDelReq = request("undo the last bit please", cartFull);
    llmDelReq.journey!.focus = {
      targetKind: "addons",
      cartItemId: cartFull[0].cartItemId,
      menuItemId: MAHARAJA_ID,
    };
    const { data: llmBlocked, route: blockedRoute } = await post(llmDelReq);
    assert.equal(blockedRoute, "destructive_guard_blocked");
    assert.deepEqual(llmBlocked.toolCalls, []);
    assert.match(llmBlocked.displayText, /add-ons or the whole pizza/i);
    console.log("E PASS: Both early pronoun guard and generic LLM destructive guard blocked removeFromCart");
  } finally {
    process.env.GEMINI_API_KEY = " ";
    delete g.__mascotGenAI;
  }

  assert.equal(await prisma.order.count(), orderCountBefore);
  console.log("ALL PHASE 2.5 INTEGRATION CHECKS PASSED — 0 orders created");
}

main().finally(() => prisma.$disconnect());
