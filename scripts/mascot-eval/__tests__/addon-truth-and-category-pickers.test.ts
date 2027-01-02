import assert from "node:assert/strict";
import { applyPart1PostProcessing, stripNegatedCorrections, resolveTargetCartLine } from "@/lib/mascot/part1Processor";
import { buildMultiCategoryPickers } from "@/lib/mascot/categoryPickers";
import { resolveNextActiveStage } from "@/lib/mascot/stageManager";
import { compressSpokenReply } from "@/lib/mascot/responseValidator";
import { evaluateDeterministicCheckout, createInitialCheckoutFlow } from "@/lib/mascot/checkoutFlow";
import type { LiveMenuContext, MenuContextItem } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

function makeMenu(): LiveMenuContext {
  const items: MenuContextItem[] = [
    {
      id: "b-1",
      categoryId: "classic-burgers",
      categorySlug: "classic-burgers",
      name: "Aloo Tikki Burger",
      isVeg: true,
      isBestSeller: true,
      basePrice: 65,
      displayPrice: 65,
      originalDisplayPrice: 65,
      hasVariants: false,
      hasAddOns: true,
      hasCustomization: true,
      requiresCustomization: true,
      optionsSource: "db",
      variants: [],
      addOns: [
        { id: "ao-slice", name: "Cheese Slice", addonGroup: "Extras", variantName: null, price: 20 },
        { id: "ao-cheese", name: "Extra Cheese", addonGroup: "Extras", variantName: null, price: 35 },
      ],
    },
    {
      id: "b-2",
      categoryId: "classic-burgers",
      categorySlug: "classic-burgers",
      name: "Paneer Tikka Burger",
      isVeg: true,
      isBestSeller: false,
      basePrice: 119,
      displayPrice: 119,
      originalDisplayPrice: 119,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "f-1",
      categoryId: "fries-sides",
      categorySlug: "fries-sides",
      name: "Classic Salted Fries",
      isVeg: true,
      isBestSeller: true,
      basePrice: 89,
      displayPrice: 89,
      originalDisplayPrice: 89,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "f-2",
      categoryId: "fries-sides",
      categorySlug: "fries-sides",
      name: "Peri Peri Fries",
      isVeg: true,
      isBestSeller: false,
      basePrice: 109,
      displayPrice: 109,
      originalDisplayPrice: 109,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "c-1",
      categoryId: "beverages",
      categorySlug: "beverages",
      name: "Coke 250ml",
      isVeg: true,
      isBestSeller: true,
      basePrice: 40,
      displayPrice: 40,
      originalDisplayPrice: 40,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "combo-solo",
      categoryId: "pizza-combos",
      categorySlug: "pizza-combos-a51141a6",
      name: "3 Solo Burger Combo Aloo Burger + Fries + Coke",
      isVeg: true,
      isBestSeller: true,
      basePrice: 165,
      displayPrice: 165,
      originalDisplayPrice: 165,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "combo-buddy",
      categoryId: "classic-burgers",
      categorySlug: "classic-burgers",
      name: "Buddy Combo 2 AlooTikki Burger + Fries + 2 Coke",
      isVeg: true,
      isBestSeller: true,
      basePrice: 279,
      displayPrice: 279,
      originalDisplayPrice: 279,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "addon-fries",
      categoryId: "fries-sides",
      categorySlug: "fries-sides",
      name: "add small fries",
      isVeg: true,
      isBestSeller: false,
      basePrice: 53,
      displayPrice: 53,
      originalDisplayPrice: 53,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
    {
      id: "plain-1",
      categoryId: "beverages",
      categorySlug: "beverages",
      name: "Water Bottle",
      isVeg: true,
      isBestSeller: false,
      basePrice: 20,
      displayPrice: 20,
      originalDisplayPrice: 20,
      hasVariants: false,
      hasAddOns: false,
      hasCustomization: false,
      requiresCustomization: false,
      optionsSource: "db",
      variants: [],
      addOns: [],
    },
  ];
  return {
    categories: [
      { id: "classic-burgers", name: "Classic Burgers", slug: "classic-burgers" },
      { id: "fries-sides", name: "Fries", slug: "fries-sides" },
      { id: "beverages", name: "Beverages", slug: "beverages" },
    ],
    offScheduleCategories: [],
    items,
    unavailableItems: [],
    unavailableVariants: [],
    synonyms,
    istTimestamp: { dateStr: "2027-01-02", timeStr: "12:00", day: 6, hour: 12, minute: 0, greeting: "Good Afternoon" },
    estimatedTokens: 200,
    cacheHit: true,
    cachedAt: "2027-01-02T06:30:00.000Z",
    expiresAt: "2027-01-02T06:31:00.000Z",
    updatedAt: "2027-01-02T06:30:00.000Z",
  };
}

function main() {
  const menu = makeMenu();
  console.log("\nAdd-On Truth Guard & Multi-Category Thought-Bubble Picker Suite:");

  const burgerCart = [
    {
      cartItemId: "ci-burger",
      menuItemId: "b-1",
      name: "Aloo Tikki Burger",
      addOns: [],
      quantity: 1,
      unitPrice: 65,
      totalPrice: 65,
    },
  ];

  // 1. "पांच चीज़ स्लाइस डलवा दो" -> emits REAL modifyCartItemAddOns(Cheese Slice × 5), NOT Extra Cheese, NOT fake lie!
  const r1 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: "addon-truth-1",
      transcript: "पांच चीज़ स्लाइस डलवा दो",
      inputSource: "voice",
      history: [],
      cartSnapshot: burgerCart,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      displayText: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      mood: "happy_cart",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
  });
  const mod1 = r1.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(mod1 && mod1.name === "modifyCartItemAddOns", "MUST emit real modifyCartItemAddOns!");
  assert.equal(mod1.args.operations[0]?.addOnId, "ao-slice", "MUST pick Cheese Slice (not Extra Cheese)!");
  assert.equal(mod1.args.operations[0]?.quantity, 5, "MUST apply Hindi qty 'पांच' = 5!");
  assert.ok(r1.response.replyTextHindi.includes("5×") && r1.response.replyTextHindi.includes("Cheese Slice"));
  console.log("  ✅ 1. 'पांच चीज़ स्लाइस डलवा दो' emits REAL modifyCartItemAddOns (Cheese Slice ×5)");

  // 2. Confirming bot's add-on suggestion with "डलवा दो" adds Cheese Slice cleanly!
  const r2 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: "addon-truth-2",
      transcript: "डलवा दो",
      inputSource: "voice",
      history: [
        { role: "assistant", text: "इसमें बहुत लोग Cheese Slice पसंद करते हैं — डलवा दूँ?" },
      ],
      cartSnapshot: burgerCart,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      displayText: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      mood: "happy_cart",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
  });
  const mod2 = r2.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(mod2 && mod2.name === "modifyCartItemAddOns", "'डलवा दो' must actually add suggested Cheese Slice!");
  assert.equal(mod2.args.operations[0]?.addOnId, "ao-slice");
  console.log("  ✅ 2. Confirming 'डलवा दो' adds suggested Cheese Slice instead of doing nothing");

  // 3. ZERO-LIE GUARD: invalid addOnId on item with NO matching add-ons NEVER says "टॉपिंग्स अपडेट कर दी हैं!"
  const r3 = applyPart1PostProcessing({
    menuContext: menu,
    request: {
      sessionId: "addon-truth-3",
      transcript: "ड्रैगन सॉस डाल दो",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        {
          cartItemId: "ci-water",
          menuItemId: "plain-1",
          name: "Water Bottle",
          addOns: [],
          quantity: 1,
          unitPrice: 20,
          totalPrice: 20,
        },
      ],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      displayText: "हो गया, टॉपिंग्स अपडेट कर दी हैं!",
      mood: "happy_cart",
      toolCalls: [
        {
          name: "modifyCartItemAddOns",
          args: {
            cartItemId: "ci-water",
            operations: [{ action: "add", addOnId: "non-existent-id", quantity: 1 }],
          },
        },
      ],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
  });
  assert.equal(r3.response.toolCalls.some((t) => t.name === "modifyCartItemAddOns"), false);
  assert.equal(r3.response.replyTextHindi.includes("अपडेट कर दी"), false, "MUST NOT lie about updating toppings when 0 ops succeeded!");
  assert.equal(r3.response.replyTextHindi.includes("नहीं हो पाई"), true);
  console.log("  ✅ 3. Zero-lie guard blocks fake 'टॉपिंग्स अपडेट कर दी हैं' when 0 add-ons matched");

  // 4. Multi-category thought-bubble picker cards ("बर्गर, फ्राइज़ और कोक कर दो")
  const pRes = buildMultiCategoryPickers({
    transcript: "बर्गर, फ्राइज़ और कोक कर दो",
    toolCalls: [
      { name: "filterMenu", args: { categorySlug: "fries", categoryName: "All Fries" } },
      { name: "addToCart", args: { menuItemId: "b-1", itemName: "Aloo Tikki Burger", quantity: 1, authoritativeUnitPrice: 65 } },
      { name: "addToCart", args: { menuItemId: "combo-solo", itemName: "3 Solo Burger Combo Aloo Burger + Fries + Coke", quantity: 1, authoritativeUnitPrice: 165 } },
      { name: "addToCart", args: { menuItemId: "c-1", itemName: "Coke 250ml", quantity: 1, authoritativeUnitPrice: 40 } },
    ],
    existingPickers: [],
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });

  assert.equal(pRes.toolCalls.some((t) => t.name === "filterMenu"), false, "Must NOT jump away to Fries page!");
  assert.equal(pRes.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "b-1"), false, "Must NOT silently guess Aloo Tikki Burger!");
  assert.equal(pRes.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "combo-solo"), false, "Must NOT add unrequested combo item!");
  assert.equal(pRes.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "c-1"), true, "Exact Coke MUST stay added!");
  assert.equal(pRes.categoryPickers.length, 2, "Expected 2 picker cards (Burgers + Fries)");
  assert.equal(pRes.replyTextHindi.includes("मैस्कॉट के पास"), false, "MUST NOT say 'मैस्कॉट के पास'!");
  assert.equal(pRes.replyTextHindi.includes("ऑप्शन स्क्रीन पर दिखा दिए हैं"), true, "Should naturally say options are on screen!");

  // Verify combos and 'add small fries' are completely excluded from picker options
  const allPickerOptIds = pRes.categoryPickers.flatMap((c) => c.options.map((o) => o.menuItemId));
  assert.equal(allPickerOptIds.includes("combo-solo"), false, "Combo solo must NOT appear in pickers!");
  assert.equal(allPickerOptIds.includes("combo-buddy"), false, "Buddy combo must NOT appear in pickers!");
  assert.equal(allPickerOptIds.includes("addon-fries"), false, "'add small fries' must NOT appear in pickers!");
  assert.equal(allPickerOptIds.includes("b-1"), true);
  assert.equal(allPickerOptIds.includes("b-2"), true);
  assert.equal(allPickerOptIds.includes("f-1"), true);
  assert.equal(allPickerOptIds.includes("f-2"), true);

  // Verify stageManager prioritizes category_pickers EVEN IF an incomplete voice_cards item exists!
  assert.equal(
    resolveNextActiveStage(
      {
        categoryPickers: pRes.categoryPickers,
        customizationQueue: [
          {
            queueItemId: "stale-q",
            menuItemId: "combo-solo",
            itemName: "3 Solo Burger Combo Aloo Burger + Fries + Coke",
            itemQuantity: 1,
            selectedVariantId: null,
            selectedVariantName: null,
            needsVariant: false,
            needsAddOnCheck: false,
            availableVariants: [],
            availableAddOnsForCurrentVariant: [],
            selectedAddOns: [],
            authoritativeUnitPrice: 165,
            authoritativeLineTotal: 165,
            status: "active",
          },
        ],
      },
      { type: "voice_cards", openedAt: 1 }
    ).type,
    "category_pickers",
    "category_pickers MUST show immediately without hiding behind stale customization card!"
  );

  // Selecting Burger removes ONLY Burgers card, keeping Fries card cleanly!
  const afterPick = buildMultiCategoryPickers({
    transcript: "1 Aloo Tikki Burger add kar do",
    toolCalls: [{ name: "openItemOptions", args: { menuItemId: "b-1", itemName: "Aloo Tikki Burger" } }],
    existingPickers: pRes.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "Aloo Tikki Burger चुन लिया!",
    currentDisplayText: "Aloo Tikki Burger चुन लिया!",
  });
  assert.equal(afterPick.categoryPickers.length, 1, "Only Fries card should remain after picking Burger!");
  assert.equal(afterPick.categoryPickers[0]!.categorySlug, "fries");

  // Single broad category ("burger dikhao") keeps normal filterMenu navigation (0 pickers)
  const singleCat = buildMultiCategoryPickers({
    transcript: "burger dikhao",
    toolCalls: [{ name: "filterMenu", args: { categorySlug: "burger", categoryName: "All Burgers" } }],
    existingPickers: [],
    menuContext: menu,
    currentReplyHindi: "ये रहे बर्गर!",
    currentDisplayText: "ये रहे बर्गर!",
  });
  assert.equal(singleCat.categoryPickers.length, 0);
  assert.equal(singleCat.toolCalls.some((t) => t.name === "filterMenu"), true);
  console.log("  ✅ 4. Multi-category picker cards (standalone Burgers & Fries only, combos/addons stripped, natural reply, instant stage priority)");

  // 5. Exact live bug: Cart has Onion Blend Pizza (0 add-ons), user self-corrects
  //    "एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़ ऐड कर दो", Gemini hallucinates "4 Cheese Extravaganza Pizza"!
  const onionMenu: LiveMenuContext = {
    ...menu,
    items: [
      ...menu.items,
      {
        id: "p-onion-blend",
        categoryId: "pizzas",
        categorySlug: "pizzas-d0f99a5e",
        name: "Onion Blend Pizza",
        isVeg: true,
        isBestSeller: false,
        basePrice: 99,
        displayPrice: 99,
        originalDisplayPrice: 99,
        hasVariants: false,
        hasAddOns: false,
        hasCustomization: false,
        requiresCustomization: false,
        optionsSource: "db",
        variants: [],
        addOns: [],
      },
      {
        id: "p-onion-with-ao",
        categoryId: "pizzas",
        categorySlug: "pizzas-d0f99a5e",
        name: "Onion Classic Pizza",
        isVeg: true,
        isBestSeller: false,
        basePrice: 129,
        displayPrice: 129,
        originalDisplayPrice: 129,
        hasVariants: false,
        hasAddOns: true,
        hasCustomization: true,
        requiresCustomization: true,
        optionsSource: "db",
        variants: [],
        addOns: [{ id: "ao-ec", name: "Extra Cheese", addonGroup: "Extras", variantName: null, price: 40 }],
      },
      {
        id: "p-4cheese",
        categoryId: "premium-pizzas",
        categorySlug: "premium-pizzas-d84c8ca8",
        name: "4 Cheese Paneer Extravaganza With Coke",
        isVeg: true,
        isBestSeller: true,
        basePrice: 239,
        displayPrice: 239,
        originalDisplayPrice: 239,
        hasVariants: false,
        hasAddOns: true,
        hasCustomization: true,
        requiresCustomization: true,
        optionsSource: "db",
        variants: [],
        addOns: [{ id: "ao-ec2", name: "Extra Cheese", addonGroup: "Extras", variantName: null, price: 40 }],
      },
    ],
  };

  assert.equal(stripNegatedCorrections("एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़ ऐड कर दो"), "एक्स्ट्रा चीज़ ऐड कर दो");

  const r5 = applyPart1PostProcessing({
    menuContext: onionMenu,
    request: {
      sessionId: "addon-onion-1",
      transcript: "भाई ऐसा करो जो मैंने अनियन पिज़्ज़ा ऐड किया है उसमें एक एक्स्ट्रा स्लाइस मतलब एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़ ऐड कर दो",
      inputSource: "voice",
      history: [],
      cartSnapshot: [
        { cartItemId: "ci-ob", menuItemId: "p-onion-blend", name: "Onion Blend Pizza", addOns: [], quantity: 1, unitPrice: 99, totalPrice: 99 },
      ],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "अच्छा ठीक है, क्या मैं इसे 4 Cheese Paneer Extravaganza With Coke में ऐड कर दूँ?",
      displayText: "अच्छा ठीक है, क्या मैं इसे 4 Cheese Paneer Extravaganza With Coke में ऐड कर दूँ?",
      mood: "speaking",
      toolCalls: [{ name: "openItemOptions", args: { menuItemId: "p-4cheese", itemName: "4 Cheese Paneer Extravaganza With Coke" } }],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
  });
  assert.equal(r5.response.toolCalls.some((t) => t.name === "openItemOptions"), false, "MUST strip foreign item openItemOptions!");
  assert.equal(r5.response.replyTextHindi.includes("4 Cheese"), false, "MUST NOT mention 4 Cheese item not in cart!");
  assert.ok(r5.response.replyTextHindi.includes("Onion Blend Pizza"), `Got: ${r5.response.replyTextHindi}`);
  console.log(`  ✅ 5. Cart-only add-on guard blocks foreign '4 Cheese' hallucination: "${r5.response.replyTextHindi}"`);

  // 6. Multi-item cart: matches Onion Classic Pizza (NOT last item Water Bottle) AND strips negated 'स्लाइस नहीं'!
  const multiCart = [
    { cartItemId: "ci-oc", menuItemId: "p-onion-with-ao", name: "Onion Classic Pizza", addOns: [], quantity: 1, unitPrice: 129, totalPrice: 129 },
    { cartItemId: "ci-w", menuItemId: "plain-1", name: "Water Bottle", addOns: [], quantity: 1, unitPrice: 20, totalPrice: 20 },
  ];
  assert.equal(resolveTargetCartLine("अनियन पिज़्ज़ा में एक्स्ट्रा चीज़ ऐड कर दो", multiCart)?.cartItemId, "ci-oc");
  const r6 = applyPart1PostProcessing({
    menuContext: onionMenu,
    request: {
      sessionId: "addon-onion-2",
      transcript: "अनियन पिज़्ज़ा में एक्स्ट्रा स्लाइस नहीं एक्स्ट्रा चीज़ ऐड कर दो",
      inputSource: "voice",
      history: [],
      cartSnapshot: multiCart,
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "क्या मैं इसे 4 Cheese में डाल दूँ?",
      displayText: "क्या मैं इसे 4 Cheese में डाल दूँ?",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 100,
    },
  });
  const mod6 = r6.response.toolCalls.find((t) => t.name === "modifyCartItemAddOns");
  assert.ok(mod6 && mod6.name === "modifyCartItemAddOns", "MUST add Extra Cheese to Onion Classic Pizza!");
  assert.equal(mod6.args.cartItemId, "ci-oc", "MUST target Onion Classic Pizza, NOT Water Bottle!");
  assert.equal(mod6.args.operations[0]?.addOnId, "ao-ec");
  console.log("  ✅ 6. Self-correction + smart cart resolver adds Extra Cheese to Onion Classic Pizza (NOT Water Bottle / 4 Cheese)");

  // 7. Duplicate "Self Pickup या Pickup" stutter collapse & clean checkout wording
  const stutter = compressSpokenReply({
    text: "आपको डाइन-इन चाहिए, सेल्फ पिकअप या पिकअप या डिलीवरी?",
    transcript: "checkout",
    state: "CHECKOUT_TYPE",
  });
  assert.equal(stutter.compressed, true);
  assert.equal(/सेल्फ\s*पिकअप\s*या\s*पिकअप/i.test(stutter.text), false, `Got: ${stutter.text}`);
  const coRes = evaluateDeterministicCheckout({
    transcript: "checkout",
    checkoutFlow: createInitialCheckoutFlow(),
    cartSnapshot: multiCart,
    customizationQueue: [],
    customerContext: { hasDeliveryGps: false },
  })!;
  assert.equal(coRes.replyTextHindi, "आपको Dine-In चाहिए, या Self Pickup, या फिर Delivery?");
  console.log(`  ✅ 7. Deduplicated order-type wording verified: "${coRes.replyTextHindi}"`);

  console.log("\nALL 7/7 ADD-ON TRUTH, CART-ONLY GUARD & PICKER TESTS PASSED!\n");
}

main();
process.exit(0);
