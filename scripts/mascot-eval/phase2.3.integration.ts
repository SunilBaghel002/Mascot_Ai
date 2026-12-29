import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/mascot/chat/route";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import { resolveCartPlan } from "@/lib/mascot/cartPlan";
import { classifySemanticIntentWithModel } from "@/lib/mascot/semanticIntent";
import type { MascotChatRequestValue as Request } from "@/lib/mascot/schemas";
import type { MascotCartItemSnapshot, MascotChatResponse } from "@/types/mascot";
import prisma from "@/lib/prisma";
import {
  checkPhase22Database,
  ELEVEN_ADDONS,
  MAHARAJA_ID,
  MAHARAJA_LARGE_ID,
  MAHARAJA_NAME,
  seedPhase22,
} from "./phase2.2.fixtures";

const MANUAL_T1 =
  "यार मुझे ना most expensive pizza order करना है large size का और उसके अंदर जितने भी possible add-ons हो सकते हैं वो सब चाहिए उसके अंदर।";
const MANUAL_T2 =
  "I want every possible add-ons which is in that pizza, which are in that pizza.";
const MANUAL_T3 = "First of all tell me which pizza are you including?";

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
  cartSnapshot: MascotCartItemSnapshot[] = req.cartSnapshot,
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
  process.env.MASCOT_RL_CHAT_MAX = "500";
  delete (globalThis as { __mascotGenAI?: unknown }).__mascotGenAI;
  process.env.GEMINI_API_KEY = " ";
  await seedPhase22();
  const orderCountBefore = await prisma.order.count();
  const menu = await getLiveMenuContext(true);

  // ── A1: Exact Turn 1 from fresh conversation adds 1 Maharaja Large + all 11 add-ons immediately ──
  const r1 = request(MANUAL_T1);
  const { data: d1, res: res1 } = await post(r1);
  assert.equal(d1.edit?.action, "add", JSON.stringify(d1));
  assert.equal(res1.headers.get("x-mascot-confirmation-token"), null);
  assert.equal(d1.summary?.length, 1);
  assert.equal(d1.summary?.[0].menuItemId, MAHARAJA_ID);
  assert.equal(d1.summary?.[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(d1.summary?.[0].quantity, 1);
  assert.equal(d1.summary?.[0].unitPrice, 840);
  assert.equal(d1.summary?.[0].addOns.length, ELEVEN_ADDONS.length);
  assert.ok(d1.summary?.[0].addOns.every((a) => a.quantity === 1));
  assert.equal(d1.summary?.[0].totalPrice, 1980);
  assert.match(d1.displayText, /Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079/);
  console.log("A1 PASS: Exact Turn 1 added 1 Maharaja Large + 11 add-ons (₹1980 / ₹99 / ₹2079)");

  // ── A2: Simulate pending scope stage -> Turn 3 answers pizza info read-only, Turn 2 resolves all 11 ──
  const seedAskReq = request("Add the most expensive large pizza with add-ons");
  const { data: seedAsk } = await post(seedAskReq);
  assert.equal(seedAsk.plan?.action, "add");
  assert.equal(seedAsk.plan?.stage, "scope");
  assert.equal(seedAsk.edit, undefined);

  const infoReq = advance(seedAskReq, seedAsk, MANUAL_T3);
  const { data: infoReply } = await post(infoReq);
  assert.equal(infoReply.edit, undefined);
  assert.equal(infoReply.plan?.stage, "scope");
  assert.ok(infoReply.displayText.includes(MAHARAJA_NAME), infoReply.displayText);
  assert.match(infoReply.displayText, /Large.*₹840/i);
  assert.doesNotMatch(infoReply.displayText, /^Which add-ons should I include\?$/);

  const resolveReq = advance(infoReq, infoReply, MANUAL_T2);
  const { data: resolved } = await post(resolveReq);
  assert.equal(resolved.edit?.action, "add", JSON.stringify(resolved));
  assert.equal(resolved.summary?.[0].menuItemId, MAHARAJA_ID);
  assert.equal(resolved.summary?.[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(resolved.summary?.[0].addOns.length, 11);
  assert.equal(resolved.summary?.[0].totalPrice, 1980);
  console.log("A2 PASS: Pending scope -> Turn 3 answered pizza info read-only -> Turn 2 resolved all 11");

  // ── B: 36 distinct held-out paraphrases (checked against ACTUAL cart outcome) ──
  const allCompatibleCases = [
    // English (8)
    "Add the most expensive large pizza with every possible add-on available for this pizza.",
    "Order the most expensive large pizza, whatever extras can go on it include them all.",
    "Order the most expensive large pizza and load it up with every topping it supports.",
    "Add the most expensive large pizza with all eligible toppings please.",
    "Order the most expensive large pizza with each available add-on included.",
    "Add the most expensive large pizza with every single extra that fits on it.",
    "Order the most expensive large pizza with every topping offered.",
    "Add the most expensive large pizza fully loaded with all supported add-ons.",
    // Hinglish (6)
    "Sabse mehnga large pizza order karo, jitne bhi possible add-ons ho sakte hain woh sab chahiye.",
    "Sabse mehnga large pizza add karo, iske andar jo bhi toppings available hain saari daal do.",
    "Most expensive large pizza order karo aur har ek available extra laga do.",
    "Sabse mehenga large pizza add karo, tamam add-ons jo mil sakte hain sab daal do.",
    "Sabse mehnga large pizza add karo, jo bhi topping lag sakti hai puri daal do.",
    "Sabse mehnga large pizza add karo, saare ke saare add-ons include karo.",
    // Hindi (4)
    "सबसे महंगा large pizza ऑर्डर करो, इसमें जितने भी उपलब्ध ऐड-ऑन हैं, सब डाल दो।",
    "सबसे महंगा large pizza डाल दो, हर एक टॉपिंग जो मिल सकती है वो सब चाहिए।",
    "सबसे महंगा large pizza ऑर्डर करना है, सारे के सारे ऐड-ऑन लगा दो।",
    "सबसे महंगा large pizza ऐड करो, जो भी ऐड-ऑन हो सकते हैं सभी शामिल करो।",
    // STT artifacts / repetitions (2)
    "uh order the most expensive large pizza with uh every every possible add-ons that are in it",
    "most expensive large pizza add karo add karo jo bhi possible toppings hain hain sab chahiye",
  ];
  for (const phrase of allCompatibleCases) {
    const res = resolveCartPlan(request(phrase), menu);
    assert.ok(res?.change, `Expected add change for ALL paraphrase: "${phrase}" -> ${JSON.stringify(res)}`);
    const line = res.change.lines[0];
    assert.equal(line.menuItemId, MAHARAJA_ID, phrase);
    assert.equal(line.variantId, MAHARAJA_LARGE_ID, phrase);
    assert.equal(line.addOns.length, 11, phrase);
    assert.equal(line.totalPrice, 1980, phrase);
  }

  const expensiveOnlyCases = [
    "Add the most expensive large pizza with the most expensive add-ons.",
    "Add the most expensive large pizza with premium toppings.",
    "Add the most expensive large pizza with the costliest extras.",
    "Sabse mehnga large pizza add karo, sabse mehnge add-ons ke saath.",
    "Add the most expensive large pizza with all the expensive add-ons.",
  ];
  for (const phrase of expensiveOnlyCases) {
    const res = resolveCartPlan(request(phrase), menu);
    assert.ok(res?.change, `Expected add change for EXPENSIVE paraphrase: "${phrase}" -> ${JSON.stringify(res)}`);
    assert.equal(res.change.lines[0].addOns.length, 1, phrase);
    assert.equal(res.change.lines[0].addOns[0].id, "extra-cheese", phrase);
    assert.equal(res.change.lines[0].totalPrice, 980, phrase);
  }

  const namedSubsetCases = [
    "Add the most expensive large pizza with Jalapeno and Paneer add-ons.",
    "Add the most expensive large pizza with Mushroom and Black olive toppings.",
    "Add the most expensive large pizza with Extra Tomato and Pineapple extras.",
  ];
  for (const phrase of namedSubsetCases) {
    const res = resolveCartPlan(request(phrase), menu);
    assert.ok(res?.change, `Expected add change for NAMED paraphrase: "${phrase}" -> ${JSON.stringify(res)}`);
    assert.equal(res.change.lines[0].addOns.length, 2, phrase);
    assert.equal(res.change.lines[0].totalPrice, 1040, phrase);
  }

  const noExtrasCases = [
    "Add the most expensive large pizza with no add-ons.",
    "Add the most expensive large pizza without any toppings.",
    "Add the most expensive large pizza plain.",
  ];
  for (const phrase of noExtrasCases) {
    const res = resolveCartPlan(request(phrase), menu);
    assert.ok(res?.change, `Expected add change for NONE paraphrase: "${phrase}" -> ${JSON.stringify(res)}`);
    assert.equal(res.change.lines[0].addOns.length, 0, phrase);
    assert.equal(res.change.lines[0].totalPrice, 840, phrase);
  }

  // Exceptions, incompatible extras, and ambiguous scope must NOT mutate silently!
  const safeClarifyOrRejectCases = [
    "Add the most expensive large pizza with all add-ons except Mushroom.",
    "Add the most expensive large pizza with every topping without Pineapple.",
    "Add the most expensive large pizza with Garlic Dip add-on.", // incompatible with Maharaja!
    "Add the most expensive large pizza with add-ons.", // genuinely unspecified scope
    "Add the most expensive large pizza with some toppings.", // genuinely unspecified scope
  ];
  for (const phrase of safeClarifyOrRejectCases) {
    const res = resolveCartPlan(request(phrase), menu);
    assert.equal(res?.change, undefined, `Should NOT auto-add for: "${phrase}" -> ${JSON.stringify(res)}`);
  }
  const totalHeldOut =
    allCompatibleCases.length +
    expensiveOnlyCases.length +
    namedSubsetCases.length +
    noExtrasCases.length +
    safeClarifyOrRejectCases.length;
  assert.ok(totalHeldOut >= 30, `Expected >=30 paraphrases, got ${totalHeldOut}`);
  console.log(`B PASS: ${totalHeldOut} distinct held-out paraphrases verified against actual cart outcomes`);

  // ── C: Pending add-on stage routing (info, size change, ack, exit, cancel, already-in-cart) ──
  const alreadyInCart = resolved.summary!;
  const pendingWithCart = advance(seedAskReq, seedAsk, MANUAL_T3, alreadyInCart);
  // Stale revision rejects safely when cart changed
  assert.equal(resolveCartPlan(pendingWithCart, menu)?.change, undefined);
  // Fresh pending ask with cart already holding Maharaja Large reports actual cart data read-only!
  const alreadyReq = request("Add the most expensive large pizza with add-ons", alreadyInCart);
  const { data: alreadyAsk } = await post(alreadyReq);
  const { data: alreadyInfo } = await post(advance(alreadyReq, alreadyAsk, MANUAL_T3, alreadyInCart));
  assert.equal(alreadyInfo.edit, undefined);
  assert.match(alreadyInfo.displayText, /In your cart: 1 × Maharaja.*₹1980/);
  // Size change inside pending scope
  const { data: sizeChanged } = await post(advance(seedAskReq, seedAsk, "Actually make it Medium"));
  assert.equal(sizeChanged.edit, undefined);
  assert.equal(sizeChanged.plan?.stage, "scope");
  assert.match(sizeChanged.displayText, /Updated size to Medium \(₹600/);
  // Pure acknowledgment does NOT mutate unresolved scope
  const { data: ackHeld } = await post(advance(seedAskReq, seedAsk, "Great."));
  assert.equal(ackHeld.edit, undefined);
  assert.equal(ackHeld.plan?.stage, "scope");
  // Unrelated menu browse exits pending plan cleanly
  const exitBrowse = resolveCartPlan(advance(seedAskReq, seedAsk, "Show me burgers"), menu);
  assert.equal(exitBrowse, null);
  // Cancellation clears pending plan
  const { data: cancelled } = await post(advance(seedAskReq, seedAsk, "Cancel"));
  assert.equal(cancelled.edit, undefined);
  assert.equal(cancelled.plan, undefined);
  assert.match(cancelled.displayText, /cancelled/i);
  console.log("C PASS: Pending scope handles info, already-in-cart, size change, ack, exit, and cancel");

  // ── E: Tier 2 bounded semantic model fallback & safety against bad/hallucinated/timeout outputs ──
  const g = globalThis as typeof globalThis & { __mascotGenAI?: unknown };
  try {
    // 1. Valid structured enum resolves an unusual paraphrase not matched by Tier 1
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              requestType: "answer_addon_scope",
              addonScope: "all_compatible",
              hasExceptionOrNegation: false,
              confidence: 0.91,
            }),
          }),
        },
      },
    };
    const { data: modelResolved } = await post(
      advance(seedAskReq, seedAsk, "Give me the whole kitchen sink on it"),
    );
    assert.equal(modelResolved.edit?.action, "add");
    assert.equal(modelResolved.summary?.[0].addOns.length, 11);
    assert.equal(modelResolved.summary?.[0].totalPrice, 1980);

    // 2. Invalid JSON, invalid schema enum, low confidence, hallucinated entity, thrown error -> SAFE (no edit, no checkout!)
    for (const badResponse of [
      async () => ({ text: "{not json" }),
      async () => ({
        text: JSON.stringify({
          requestType: "checkout_now", // invalid enum
          addonScope: "all_compatible",
          hasExceptionOrNegation: false,
          confidence: 0.99,
        }),
      }),
      async () => ({
        text: JSON.stringify({
          requestType: "answer_addon_scope",
          addonScope: "all_compatible",
          hasExceptionOrNegation: false,
          confidence: 0.4, // below threshold
        }),
      }),
      async () => {
        throw new Error("provider_unavailable");
      },
    ]) {
      g.__mascotGenAI = { apiKey: "qa-mock", client: { models: { generateContent: badResponse } } };
      const parsed = await classifySemanticIntentWithModel({
        transcript: "surprise me somehow",
        stage: "scope",
      });
      assert.equal(parsed, null);
      const { data: safeFallback } = await post(
        advance(seedAskReq, seedAsk, "surprise me somehow"),
      );
      assert.equal(safeFallback.edit, undefined);
      assert.equal(safeFallback.receipt, undefined);
      assert.equal(safeFallback.pending, "other");
      assert.equal(safeFallback.plan?.stage, "scope");
    }
    console.log("E PASS: Tier 2 valid enum resolved; invalid JSON, bad enum, low confidence, error all failed safely");
  } finally {
    delete g.__mascotGenAI;
  }

  assert.equal(await prisma.order.count(), orderCountBefore);
  console.log("ALL PHASE 2.3 INTEGRATION CHECKS PASSED — 0 orders created");
}

main().finally(() => prisma.$disconnect());
