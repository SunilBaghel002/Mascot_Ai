import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/mascot/chat/route";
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

const MANUAL_T1 =
  "यार मुझे ना कोई महंगा सा pizza order करना है और मैं चाहिए मुझे चाहिए कि उसके अंदर जितने भी possible add-ons Hello Pizza Cafe offer करता है वो सारे add-ons उसके अंदर available हों।";
const MANUAL_T2 =
  "हाँ, add तो कर दो और साथ में जितने भी add-ons हैं ना, उन सबको add-on कर लेना।";
const MANUAL_T3 =
  "मैंने बोला ना कि मुझे large size का चाहिए और क्या कहते हैं सारे add-ons चाहिए।";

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

  // ── 1. Exact organic 2-turn manual transcript (NO injected pending plan!) ──
  const r1 = request(MANUAL_T1);
  const { data: d1, route: route1, res: res1 } = await post(r1);
  assert.equal(route1, "cart_plan_deterministic");
  assert.equal(d1.edit, undefined, "Turn 1 should propose, not silently add");
  assert.equal(res1.headers.get("x-mascot-confirmation-token"), null);
  assert.ok(d1.plan && "status" in d1.plan);
  assert.equal(d1.plan.status, "proposed");
  assert.equal(d1.plan.ranking, "premium");
  assert.deepEqual(d1.plan.candidates, [MAHARAJA_ID]);
  assert.equal(d1.plan.variantId, MAHARAJA_LARGE_ID);
  assert.equal(d1.plan.extras, "all");
  assert.equal(d1.plan.resolvedAddOnIds?.length, 11);
  assert.equal(d1.plan.authorized, false);
  console.log("T1 PASS: Organic proposal persisted", {
    route: route1,
    ranking: d1.plan.ranking,
    variantId: d1.plan.variantId,
    resolvedAddOns: d1.plan.resolvedAddOnIds?.length,
  });

  // Turn 2: Accept proposal + all add-ons -> NEVER re-ask size, commit all 11!
  const r2 = advance(r1, d1, MANUAL_T2);
  const { data: d2, route: route2, res: res2 } = await post(r2);
  assert.equal(route2, "cart_plan_deterministic");
  assert.equal(d2.edit?.action, "add", JSON.stringify(d2));
  assert.equal(res2.headers.get("x-mascot-confirmation-token"), null);
  assert.equal(d2.pending, "other");
  const line = d2.summary![0];
  assert.equal(line.menuItemId, MAHARAJA_ID);
  assert.equal(line.variantId, MAHARAJA_LARGE_ID);
  assert.equal(line.quantity, 1);
  assert.equal(line.unitPrice, 840);
  assert.equal(line.addOns.length, ELEVEN_ADDONS.length);
  assert.ok(line.addOns.every((a) => a.quantity === 1));
  assert.equal(line.totalPrice, 1980);
  assert.match(d2.displayText, /Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079/);
  console.log("T2 PASS: Accepted proposal kept Large + committed all 11 add-ons (₹1980/₹99/₹2079)");

  // ── 2. Organic proposal -> explicit size/all-addon correction (Turn 3 wording) ──
  const { data: d3, route: route3 } = await post(advance(r1, d1, MANUAL_T3));
  assert.equal(route3, "cart_plan_deterministic");
  assert.equal(d3.edit?.action, "add");
  assert.equal(d3.summary?.[0].variantId, MAHARAJA_LARGE_ID);
  assert.equal(d3.summary?.[0].addOns.length, 11);
  assert.equal(d3.summary?.[0].totalPrice, 1980);
  console.log("Turn 3 wording PASS: size + all add-ons merged cleanly into persisted proposal");

  // ── 3. Organic proposal -> read-only question -> accept ──
  const { data: info } = await post(advance(r1, d1, "Which pizza are you proposing?"));
  assert.equal(info.edit, undefined);
  assert.equal(info.plan?.action, "add");
  assert.match(info.displayText, /Maharaja.*Large.*₹840/i);
  const { data: afterInfo } = await post(advance(r1, info, "Yes, add it with all add-ons"));
  assert.equal(afterInfo.edit?.action, "add");
  assert.equal(afterInfo.summary?.[0].addOns.length, 11);
  console.log("Read-only follow-up PASS: preserved proposal across info question");

  // ── 4. Ranking distinction: premium vs most_expensive ──
  const { data: superlative } = await post(
    request("Add the most expensive large pizza with all add-ons"),
  );
  assert.equal(superlative.edit?.action, "add");
  assert.equal(superlative.summary?.[0].totalPrice, 1980);
  const { data: premInquiry } = await post(
    request("Recommend a premium pizza with every possible add-on"),
  );
  assert.equal(premInquiry.edit, undefined);
  assert.ok(premInquiry.plan && "ranking" in premInquiry.plan);
  assert.equal(premInquiry.plan.ranking, "premium");
  assert.equal(premInquiry.plan.status, "proposed");
  assert.equal(premInquiry.plan.variantId, MAHARAJA_LARGE_ID);
  assert.equal(premInquiry.plan.resolvedAddOnIds?.length, 11);
  // Size change to Medium (0 compatible add-ons on Medium in fixture) preserves extras: "all"
  const { data: medSwap } = await post(advance(r1, d1, "Actually make it Medium"));
  assert.equal(medSwap.edit, undefined);
  assert.match(medSwap.displayText, /no compatible add-ons/i);
  console.log("Ranking & size-change integrity PASS: premium != most_expensive, incompatible Medium refused");

  // ── 5. Fresh Tier 2 semantic router REACHABLE before generic LLM (mocked provider test!) ──
  try {
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async () => ({
            text: JSON.stringify({
              requestType: "recommend_item",
              ranking: "premium",
              addonScope: "all_compatible",
              hasExceptionOrNegation: false,
              confidence: 0.93,
            }),
          }),
        },
      },
    };
    const { data: modelProp, route: modelRoute } = await post(
      request("Could you pick something special with the works from your pizza list?"),
    );
    assert.equal(modelRoute, "cart_plan_semantic_model");
    assert.ok(modelProp.plan && "variantId" in modelProp.plan);
    assert.equal(modelProp.plan.variantId, MAHARAJA_LARGE_ID);
    assert.equal(modelProp.plan.extras, "all");
    assert.equal(modelProp.plan.resolvedAddOnIds?.length, 11);

    // Invalid model output must NEVER mutate cart or trigger checkout
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async () => ({ text: "{broken" }),
        },
      },
    };
    const { data: safeErr } = await post(request("something wild about pizza toppings"));
    assert.equal(safeErr.edit, undefined);
    assert.equal(safeErr.receipt, undefined);
    assert.equal(safeErr.pending, "other");
    console.log("Mocked Tier 2 fresh semantic router PASS (valid enum routed; invalid JSON safe)");
  } finally {
    delete g.__mascotGenAI;
  }

  // ── 6. Safety net: generic LLM bare addToCart blocked when add-ons requested & proposal persisted ──
  try {
    process.env.GEMINI_API_KEY = "qa-mock";
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async (args: { config?: { responseMimeType?: string } }) => {
            if (args.config?.responseMimeType === "application/json") {
              return {
                text: JSON.stringify({
                  requestType: "ambiguous",
                  addonScope: "unspecified",
                  hasExceptionOrNegation: false,
                  confidence: 0.7,
                }),
              };
            }
            return {
              text: "Added Maharaja Large to your cart!",
              functionCalls: [
                {
                  name: "addToCart",
                  args: { menuItemId: MAHARAJA_ID, itemName: "Maharaja Overloaded Extrvaganza With Coke", variantId: MAHARAJA_LARGE_ID, quantity: 1 },
                },
              ],
            };
          },
        },
      },
    };
    const { data: blocked, route: blockedRoute } = await post(
      request("I want Maharaja Overloaded Extrvaganza With Coke with all toppings"),
    );
    assert.equal(blockedRoute, "llm_blocked_incomplete_addon");
    assert.deepEqual(blocked.toolCalls, []);
    assert.ok(blocked.plan && "variantId" in blocked.plan);
    assert.equal(blocked.plan.variantId, MAHARAJA_LARGE_ID);

    // Generic LLM recommendation text asking "क्या मैं इसे कार्ट में ऐड कर दूँ?" persists structured proposal
    g.__mascotGenAI = {
      apiKey: "qa-mock",
      client: {
        models: {
          generateContent: async (args: { config?: { responseMimeType?: string } }) => {
            if (args.config?.responseMimeType === "application/json") {
              return {
                text: JSON.stringify({
                  requestType: "ambiguous",
                  addonScope: "unspecified",
                  hasExceptionOrNegation: false,
                  confidence: 0.7,
                }),
              };
            }
            return {
              text: "बिल्कुल जी, हमारे पास Maharaja Overloaded Extrvaganza With Coke है (लार्ज साइज 840 रुपये का)। क्या मैं इसे आपके कार्ट में ऐड कर दूँ?",
              functionCalls: [],
            };
          },
        },
      },
    };
    const llmReq = request("kuch badhiya pizza suggest karo");
    const { data: llmProp, route: llmPropRoute } = await post(llmReq);
    assert.equal(llmPropRoute, "llm_with_proposal");
    assert.ok(llmProp.plan && "variantId" in llmProp.plan);
    assert.equal(llmProp.plan.candidates[0], MAHARAJA_ID);
    assert.equal(llmProp.plan.variantId, MAHARAJA_LARGE_ID);
    // Accepting that persisted LLM proposal with all add-ons commits all 11 without asking size!
    const { data: acceptedLlm } = await post(advance(llmReq, llmProp, MANUAL_T2));
    assert.equal(acceptedLlm.edit?.action, "add");
    assert.equal(acceptedLlm.summary?.[0].variantId, MAHARAJA_LARGE_ID);
    assert.equal(acceptedLlm.summary?.[0].addOns.length, 11);
    assert.equal(acceptedLlm.summary?.[0].totalPrice, 1980);
    console.log("LLM safety nets PASS: bare addToCart blocked + LLM recommendation persisted as proposal");
  } finally {
    process.env.GEMINI_API_KEY = " ";
    delete g.__mascotGenAI;
  }

  assert.equal(await prisma.order.count(), orderCountBefore);
  console.log("ALL PHASE 2.4 INTEGRATION CHECKS PASSED — 0 orders created");
}

main().finally(() => prisma.$disconnect());
