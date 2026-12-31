import assert from "node:assert/strict";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";

type LiveMenuItem = LiveMenuContext["items"][number];
import {
  createCustomizationQueueItem,
  normalizeQueueActivePointer,
} from "@/lib/mascot/customizationQueue";
import { applyPart1PostProcessing, resetPart1SessionMemory } from "@/lib/mascot/part1Processor";
import { stripVerboseInlinePrices } from "@/lib/mascot/responseValidator";
import type { MascotChatResponse } from "@/types/mascot";

function makePizza(id: string, name: string, prices: [number, number, number]): LiveMenuItem {
  const addOns = [
    { id: "ao-paneer", name: "Paneer", price: 50, group: "EXTRA ADD-ONS", variantName: null },
    { id: "ao-jalapeno", name: "Jalapeno", price: 50, group: "EXTRA ADD-ONS", variantName: null },
    { id: "ao-pineapple", name: "Pineapple", price: 50, group: "EXTRA ADD-ONS", variantName: null },
  ];
  return {
    id,
    name,
    description: "",
    categoryId: "cat-pizza",
    categorySlug: "pizzas-d0f99a5e",
    categoryName: "Pizzas",
    isVeg: true,
    isAvailable: true,
    hasVariants: true,
    hasAddOns: true,
    requiresCustomization: true,
    basePrice: prices[0],
    displayPrice: prices[0],
    discountPercent: 0,
    variants: [
      { id: `${id}-sm`, name: "Small", price: prices[0], originalPrice: prices[0], isAvailable: true },
      { id: `${id}-md`, name: "Medium", price: prices[1], originalPrice: prices[1], isAvailable: true },
      { id: `${id}-lg`, name: "Large", price: prices[2], originalPrice: prices[2], isAvailable: true },
    ],
    addOns,
  } as unknown as LiveMenuItem;
}

function buildMenu(): LiveMenuContext {
  const items = [
    makePizza("p-italian", "Italian Thin Crust Veggie Supreme Pizza", [300, 500, 700]),
    makePizza("p-maharaja", "Maharaja Cheese Crust With Coke", [259, 429, 769]),
    makePizza("p-4cheese", "4 Cheese Paneer Extravaganza With Coke", [239, 399, 710]),
  ];
  return {
    items,
    categories: [{ id: "cat-pizza", slug: "pizzas-d0f99a5e", name: "Pizzas" }],
    unavailableItems: [],
    offScheduleCategories: [],
    loadedAt: new Date().toISOString(),
    menuText: "",
  } as unknown as LiveMenuContext;
}

function makeLockedQueue(menu: LiveMenuContext) {
  const c1 = {
    ...createCustomizationQueueItem(menu.items[0]!, { variantId: "p-italian-lg", itemQuantity: 1 }),
    status: "completed" as const,
  };
  const c2 = createCustomizationQueueItem(menu.items[1]!, {
    variantId: "p-maharaja-md",
    itemQuantity: 1,
  });
  const c3 = createCustomizationQueueItem(menu.items[2]!, { itemQuantity: 1 });
  return normalizeQueueActivePointer([c1, c2, c3]).queue;
}

function fakeSizeLoopResponse(): MascotChatResponse {
  return {
    replyTextHindi:
      "Maharaja Cheese Crust With Coke के लिए कौन सा साइज़ चाहिए जी? स्क्रीन पर दिख रहे हैं उपलब्ध हैं और कोई Extra Cheese या add-on चाहिए?",
    displayText:
      "Maharaja Cheese Crust With Coke के लिए कौन सा साइज़ चाहिए जी? स्क्रीन पर दिख रहे हैं उपलब्ध हैं और कोई Extra Cheese या add-on चाहिए?",
    mood: "speaking",
    toolCalls: [{ name: "openItemOptions", args: { menuItemId: "p-maharaja", itemName: "Maharaja Cheese Crust With Coke" } }],
    quickChips: [
      { id: "v-sm", label: "Small ₹259", value: "Small" },
      { id: "v-md", label: "Medium ₹429", value: "Medium" },
      { id: "v-lg", label: "Large ₹769", value: "Large" },
    ],
    needsConfirmation: false,
    latencyMs: 100,
  };
}

function main() {
  console.log("\nActive-Card Mixed-Script No-Add-On & Anti-Size-Loop Test:");
  const menu = buildMenu();

  // Exact phrases from user screenshot & message
  const noAddOnPhrases = [
    "इसको बिना add-on के जोड़ दो।",
    "Add-on के जोड़ दो।",
    "bina add-on ke chhod do",
    "बिना ऐड-ऑन के छोड़ दो",
    "add-on mat daalo",
    "छोड़ दो",
    "no add-ons",
  ];

  for (const phrase of noAddOnPhrases) {
    const sid = `no-ao-${Math.random()}`;
    resetPart1SessionMemory(sid);
    const queue = makeLockedQueue(menu);
    const res = applyPart1PostProcessing({
      menuContext: menu,
      response: fakeSizeLoopResponse(),
      request: {
        sessionId: sid,
        transcript: phrase,
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customizationQueue: queue,
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const addCall = res.response.toolCalls.find((t) => t.name === "addToCart");
    assert.ok(addCall, `Expected addToCart for phrase: ${phrase}`);
    assert.equal(addCall.args.menuItemId, "p-maharaja");
    assert.equal(addCall.args.variantId, "p-maharaja-md");
    assert.equal(addCall.args.authoritativeUnitPrice, 429);
    assert.equal(addCall.args.addOns?.length ?? 0, 0);
    assert.equal(
      res.customizationQueue.find((q) => q.menuItemId === "p-maharaja")?.status,
      "completed"
    );
    assert.equal(
      res.customizationQueue.find((q) => q.menuItemId === "p-4cheese")?.status,
      "active"
    );
    console.log(`  ✅ PASS — "${phrase}" committed Medium ₹429 (0 add-ons) -> Card 3 active`);
  }

  // Unrecognized chatter while Medium is locked MUST NOT loop back to size question!
  {
    const sid = "no-ao-chatter";
    resetPart1SessionMemory(sid);
    const queue = makeLockedQueue(menu);
    const res = applyPart1PostProcessing({
      menuContext: menu,
      response: fakeSizeLoopResponse(),
      request: {
        sessionId: sid,
        transcript: "अरे भाई क्या हाल है",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customizationQueue: queue,
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    assert.equal(
      /कौन\s*सा\s*साइज़/.test(res.response.replyTextHindi),
      false,
      "MUST NOT re-ask size when Medium is already locked"
    );
    assert.equal(
      res.response.quickChips.some((c) => /small|medium|large/i.test(c.label)),
      false,
      "MUST NOT show Small/Medium/Large chips when Medium is already locked"
    );
    console.log("  ✅ PASS — Unrecognized turn keeps add-on step (zero size-loop leak)");
  }

  // Mixed positive + negative: "Paneer add kar do bina jalapeno ke" MUST add Paneer!
  {
    const sid = "no-ao-mixed-positive";
    resetPart1SessionMemory(sid);
    const queue = makeLockedQueue(menu);
    const res = applyPart1PostProcessing({
      menuContext: menu,
      response: fakeSizeLoopResponse(),
      request: {
        sessionId: sid,
        transcript: "Paneer add kar do bina jalapeno ke",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customizationQueue: queue,
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const addCall = res.response.toolCalls.find((t) => t.name === "addToCart");
    assert.ok(addCall, "Expected addToCart with Paneer");
    assert.ok(
      addCall.args.addOns?.some((a) => a.id === "ao-paneer"),
      "Paneer must be added even when 'bina jalapeno' is also present"
    );
    console.log("  ✅ PASS — 'Paneer add kar do bina jalapeno ke' adds Paneer (not skipped)");
  }

  // Grammar check for stripVerboseInlinePrices
  const stripped = stripVerboseInlinePrices(
    "Maharaja ke liye kaun sa size chahiye? हमारे पास Small ₹259, Medium ₹429, Large ₹769 उपलब्ध हैं।",
    false
  );
  assert.equal(stripped.text.includes("उपलब्ध हैं"), false);
  console.log("  ✅ PASS — stripVerboseInlinePrices produces clean Hindi without 'उपलब्ध हैं' duplication");

  // Exact screenshot ALL-ADD-ONS phrases (both size+all-addons in 1 turn, and all-addons when Large is locked!)
  const { isAvailabilityQuestion } = require("@/lib/mascot/toolValidator") as typeof import("@/lib/mascot/toolValidator");
  assert.equal(
    isAvailabilityQuestion("सारे add-on कर दो जितने भी आपके पास available है सारे add-on कर दो।"),
    false,
    "Order command with 'available है' must NOT be blocked as availability question"
  );
  for (const [label, phrase, preSelectLarge] of [
    ["Size + all add-ons (1 turn)", "Large size कर दो और आपके पास जितने भी add-on हैं, सारे add-on कर दो।", false],
    ["All available add-ons (Large locked)", "सारे add-on कर दो जितने भी आपके पास available है सारे add-on कर दो।", true],
    ["STT 'topic' typo for 'topping' (1 turn)", "आप ऐसा करिए large size कर दीजिए और जितनी topic है सारी डलवा दीजिए।", false],
    ["STT 'topic' typo for 'topping' (Large locked)", "आप ऐसा करिए large size कर दीजिए और जितनी topic है सारी डलवा दीजिए।", true],
  ] as const) {
    const sid = `all-ao-${Math.random()}`;
    resetPart1SessionMemory(sid);
    const card3 = createCustomizationQueueItem(menu.items[1]!, {
      variantId: preSelectLarge ? "p-maharaja-lg" : null,
      itemQuantity: 1,
    });
    const queue = normalizeQueueActivePointer([card3]).queue;
    const res = applyPart1PostProcessing({
      menuContext: menu,
      response: fakeSizeLoopResponse(),
      request: {
        sessionId: sid,
        transcript: phrase,
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customizationQueue: queue,
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const addCall = res.response.toolCalls.find((t) => t.name === "addToCart");
    assert.ok(addCall, `Expected addToCart for: ${label}`);
    assert.equal(addCall.args.variantId, "p-maharaja-lg");
    assert.equal(addCall.args.addOns?.length, 3, `Expected all 3 compatible add-ons for: ${label}`);
    console.log(`  ✅ PASS — ${label} -> Large + ALL ${addCall.args.addOns?.length} add-ons added!`);
  }

  // Exact screenshot 3-pizza single-turn per-card size + global "बिना किसी topping के" test!
  {
    const sid = "multi-3-per-card";
    resetPart1SessionMemory(sid);
    const c1 = createCustomizationQueueItem(menu.items[1]!, { itemQuantity: 1 }); // Maharaja (Small 259 / Med 429 / Large 769)
    const c2 = createCustomizationQueueItem(menu.items[0]!, { itemQuantity: 1 }); // Italian Thin Crust (Small 300 / Med 500 / Large 700)
    const c3 = createCustomizationQueueItem(menu.items[2]!, { itemQuantity: 1 }); // 4 Cheese Paneer Extravaganza (Small 239 / Med 399 / Large 710)
    const queue3 = normalizeQueueActivePointer([c1, c2, c3]).queue;
    const res3 = applyPart1PostProcessing({
      menuContext: menu,
      response: fakeSizeLoopResponse(),
      request: {
        sessionId: sid,
        transcript:
          "Maharaja cheese crust with coke का size है large और Italian thin crust का medium और 4 cheese extra vegetables का medium इन सबको बिना किसी topping के कर दो।",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customizationQueue: queue3,
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const adds = res3.response.toolCalls.filter((t) => t.name === "addToCart");
    assert.equal(adds.length, 3, `Expected all 3 addToCart calls, got ${adds.length}`);
    const mah = adds.find((a) => a.args.menuItemId === "p-maharaja")!;
    const ita = adds.find((a) => a.args.menuItemId === "p-italian")!;
    const four = adds.find((a) => a.args.menuItemId === "p-4cheese")!;
    assert.equal(mah.args.variantName, "Large", "Maharaja MUST be Large, NOT Medium!");
    assert.equal(mah.args.authoritativeUnitPrice, 769);
    assert.equal(mah.args.addOns?.length ?? 0, 0, "NO Extra Cheese may leak from '4 cheese'!");
    assert.equal(ita.args.variantName, "Medium");
    assert.equal(ita.args.addOns?.length ?? 0, 0);
    assert.equal(four.args.variantName, "Medium");
    assert.equal(four.args.addOns?.length ?? 0, 0);
    assert.ok(res3.customizationQueue.every((q) => q.status === "completed"), "All 3 cards MUST complete");
    console.log("  ✅ PASS — Exact 3-pizza single-turn: Maharaja Large + Italian Medium + 4 Cheese Medium, 0 toppings!");
  }

  // Warm, polite, deduped topping suggestion guard ("Paneer" & "Paneer Burst" must NOT both appear!)
  {
    const { buildToppingSuggestionPrompt } = require("@/lib/mascot/customizationQueue") as typeof import("@/lib/mascot/customizationQueue");
    const prompt = buildToppingSuggestionPrompt([
      { addOnId: "a1", name: "Extra Cheese", unitPrice: 70, addonGroup: "Extra" },
      { addOnId: "a2", name: "Paneer", unitPrice: 100, addonGroup: "Extra" },
      { addOnId: "a3", name: "Paneer Burst", unitPrice: 120, addonGroup: "Extra" },
      { addOnId: "a4", name: "Jalapeno", unitPrice: 100, addonGroup: "Extra" },
    ]);
    const paneerHits = prompt.match(/Paneer/gi) ?? [];
    assert.equal(paneerHits.length, 1, `Duplicate Paneer detected in: ${prompt}`);
    assert.ok(
      prompt.includes("Extra Cheese") && prompt.includes("Paneer") && /ज़्यादातर लोग/.test(prompt),
      `Expected warm host suggestion with top 2 unique toppings, got: ${prompt}`
    );
    assert.ok(prompt.length <= 115, `Suggestion must stay under 115c cap (got ${prompt.length}): ${prompt}`);
    console.log(`  ✅ PASS — Warm deduped topping suggestion (${prompt.length}c): ${prompt}`);
  }

  // Completed card topping-removal sync check (Jalapeno removed -> card price & selectedAddOns updated!)
  {
    const { updateQueueItemSelection } = require("@/lib/mascot/customizationQueue") as typeof import("@/lib/mascot/customizationQueue");
    const completedCard = {
      ...createCustomizationQueueItem(menu.items[0]!, {
        variantId: "p-italian-lg",
        itemQuantity: 1,
        selectedAddOns: [
          { addOnId: "ao-jalapeno", quantity: 1 },
          { addOnId: "ao-paneer", quantity: 1 },
        ],
      }),
      status: "completed" as const,
    };
    const synced = updateQueueItemSelection(
      [completedCard],
      completedCard.queueItemId,
      { addOns: [{ addOnId: "ao-paneer", quantity: 1 }], complete: true },
      menu
    );
    assert.equal(synced[0]!.selectedAddOns.length, 1, "Removed Jalapeno must NOT remain on card");
    assert.equal(synced[0]!.selectedAddOns[0]!.name, "Paneer");
    assert.equal(synced[0]!.authoritativeLineTotal, 750, "Large 700 + Paneer 50 = 750");
    console.log("  ✅ PASS — Topping removal syncs card add-ons & authoritative price (₹750, Jalapeno gone)");
  }

  // Broad vs specific filterMenu slug check ("pizza dikhao" -> "pizza", "premium pizza dikhao" -> "premium-pizzas-d84c8ca8")
  {
    const { validateAndSanitizeToolCalls } = require("@/lib/mascot/toolValidator") as typeof import("@/lib/mascot/toolValidator");
    const broadMenu: LiveMenuContext = {
      ...menu,
      categories: [
        { id: "c1", name: "Premium Pizzas", slug: "premium-pizzas-d84c8ca8" },
        { id: "c2", name: "Pizza Mania", slug: "pizza-mania-1111aaaa" },
      ],
    };
    const broadOut = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "filterMenu", args: { categorySlug: "pizzas-d0f99a5e", categoryName: "Pizzas", searchQuery: "pizza" } }],
      menuContext: {
        ...broadMenu,
        categories: [
          { id: "c0", name: "Pizzas", slug: "pizzas-d0f99a5e" },
          ...broadMenu.categories,
        ],
      },
      request: {
        sessionId: "broad-pizza-test",
        transcript: "मुझे पिज़्ज़ा दिखाओ",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const broadTc = broadOut.toolCalls[0];
    assert.ok(broadTc && broadTc.name === "filterMenu");
    assert.equal(broadTc.args.categorySlug, "pizza", "Broad 'मुझे पिज़्ज़ा दिखाओ' with searchQuery='pizza' must emit grouped slug 'pizza'");
    assert.equal(broadTc.args.searchQuery, undefined, "Redundant searchQuery='pizza' must be cleared so Margherita/Farmhouse show too");

    // responseValidator Rule 2 MUST also emit broad "pizza" instead of "pizzas-d0f99a5e"!
    const { detectRequestedCategorySlug, enforceConversationalRules } = require("@/lib/mascot/responseValidator") as typeof import("@/lib/mascot/responseValidator");
    const dbStyleMenu: LiveMenuContext = {
      ...broadMenu,
      istTimestamp: {
        dateStr: "2026-12-31",
        timeStr: "21:15",
        day: 4,
        hour: 21,
        minute: 15,
        greeting: "Good Evening",
      },
      categories: [
        { id: "c0", name: "Pizza", slug: "pizza-cat_pizz" },
        { id: "c00", name: "Pizzas", slug: "pizzas-d0f99a5e" },
        ...broadMenu.categories,
      ],
    };
    assert.equal(
      detectRequestedCategorySlug("पिज़्ज़ा दिखाओ", dbStyleMenu),
      "pizza",
      "detectRequestedCategorySlug must return broad 'pizza', NOT 'pizzas-d0f99a5e'!"
    );
    assert.equal(
      detectRequestedCategorySlug("premium pizza dikhao", dbStyleMenu),
      "premium-pizzas-d84c8ca8",
      "Specific 'premium pizza dikhao' must still return 'premium-pizzas-d84c8ca8'"
    );
    const rvOut = enforceConversationalRules({
      menuContext: dbStyleMenu,
      request: {
        sessionId: "rv-broad-pizza",
        transcript: "मुझे पिज़्ज़ा दिखाओ",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
      response: {
        replyTextHindi: "ये लीजिए पिज़्ज़ा।",
        displayText: "ये लीजिए पिज़्ज़ा।",
        mood: "speaking",
        toolCalls: [{ name: "filterMenu", args: { categorySlug: "pizzas-d0f99a5e", searchQuery: "pizza" } }],
        quickChips: [],
        needsConfirmation: false,
        latencyMs: 0,
      },
    });
    const rvTc = rvOut.response.toolCalls.find((t) => t.name === "filterMenu");
    assert.ok(rvTc, "Expected filterMenu call");
    assert.equal(rvTc.args.categorySlug, "pizza", "responseValidator must rewrite pizzas-d0f99a5e -> pizza");
    assert.equal(rvTc.args.searchQuery, undefined, "responseValidator must clear redundant searchQuery='pizza'");

    const specOut = validateAndSanitizeToolCalls({
      rawToolCalls: [{ name: "filterMenu", args: { categorySlug: "premium-pizzas-d84c8ca8", categoryName: "Premium Pizzas" } }],
      menuContext: broadMenu,
      request: {
        sessionId: "spec-pizza-test",
        transcript: "premium pizza dikhao",
        inputSource: "voice",
        history: [],
        cartSnapshot: [],
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      },
    });
    const specTc = specOut.toolCalls[0];
    assert.ok(specTc && specTc.name === "filterMenu");
    assert.equal(specTc.args.categorySlug, "premium-pizzas-d84c8ca8", "Specific 'premium pizza dikhao' must keep exact sub-category slug");
    console.log("  ✅ PASS — Broad 'pizza dikhao' -> 'pizza', specific 'premium pizza dikhao' -> 'premium-pizzas-d84c8ca8'");
  }

  console.log("\nALL ACTIVE-CARD NO-ADD-ON TESTS PASSED!\n");
}

main();
process.exit(0);
