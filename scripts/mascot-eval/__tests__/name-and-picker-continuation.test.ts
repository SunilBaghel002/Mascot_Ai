import assert from "node:assert/strict";
import {
  extractCustomerDetailsFromSpeech,
  sanitizeCustomerName,
} from "@/lib/mascot/normalizer";
import { buildMultiCategoryPickers } from "@/lib/mascot/categoryPickers";
import { evaluateDeterministicCheckout, createInitialCheckoutFlow } from "@/lib/mascot/checkoutFlow";
import { resolveNextActiveStage } from "@/lib/mascot/stageManager";
import type { LiveMenuContext, MenuContextItem } from "@/lib/mascot/menuContext";
import synonyms from "@/lib/mascot/synonyms.json";

function makeFullMenu(): LiveMenuContext {
  const items: MenuContextItem[] = [
    {
      id: "b-aloo", categoryId: "classic-burgers", categorySlug: "classic-burgers-655556cf",
      name: "Aloo Tikki Burger", isVeg: true, isBestSeller: true, basePrice: 65, displayPrice: 65,
      originalDisplayPrice: 65, hasVariants: false, hasAddOns: true, hasCustomization: true,
      requiresCustomization: true, optionsSource: "db", variants: [],
      addOns: [{ id: "ao-slice", name: "Cheese Slice", addonGroup: "Extras", variantName: null, price: 20 }],
    },
    {
      id: "b-cheese", categoryId: "classic-burgers", categorySlug: "classic-burgers-655556cf",
      name: "4 Cheese Pizza Burger", isVeg: true, isBestSeller: true, basePrice: 129, displayPrice: 129,
      originalDisplayPrice: 129, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "b-makhani", categoryId: "classic-burgers", categorySlug: "classic-burgers-655556cf",
      name: "Makhani Burger", isVeg: true, isBestSeller: false, basePrice: 75, displayPrice: 75,
      originalDisplayPrice: 75, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "f-reg", categoryId: "french-fries", categorySlug: "french-fries-d1d56870",
      name: "Regular French Fries", isVeg: true, isBestSeller: true, basePrice: 95, displayPrice: 95,
      originalDisplayPrice: 95, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "f-peri", categoryId: "french-fries", categorySlug: "french-fries-d1d56870",
      name: "Peri Peri Fries", isVeg: true, isBestSeller: true, basePrice: 119, displayPrice: 119,
      originalDisplayPrice: 119, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "f-cheesy", categoryId: "french-fries", categorySlug: "french-fries-d1d56870",
      name: "Cheesy French Fries", isVeg: true, isBestSeller: false, basePrice: 139, displayPrice: 139,
      originalDisplayPrice: 139, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "c-can", categoryId: "cold-drink", categorySlug: "cold-drink-df88cd4d",
      name: "Coke Can", isVeg: true, isBestSeller: true, basePrice: 67, displayPrice: 67,
      originalDisplayPrice: 67, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "c-masala", categoryId: "cold-drink", categorySlug: "cold-drink-df88cd4d",
      name: "Masala Coke", isVeg: true, isBestSeller: false, basePrice: 80, displayPrice: 80,
      originalDisplayPrice: 80, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "c-diet", categoryId: "cold-drink", categorySlug: "cold-drink-df88cd4d",
      name: "diet coke", isVeg: true, isBestSeller: false, basePrice: 95, displayPrice: 95,
      originalDisplayPrice: 95, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    // Traps that must NEVER leak into pickers!
    {
      id: "trap-free-coke", categoryId: "offer", categorySlug: "offer-dd397d9f",
      name: "Free Coke Can @ 1000 Bill", isVeg: true, isBestSeller: true, basePrice: 1, displayPrice: 1,
      originalDisplayPrice: 1, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "trap-combo", categoryId: "pizza-combos", categorySlug: "pizza-combos-a51141a6",
      name: "3 Solo Burger Combo Aloo Burger + Fries + Coke", isVeg: true, isBestSeller: true, basePrice: 165, displayPrice: 165,
      originalDisplayPrice: 165, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "trap-coke-fries", categoryId: "cold-drink", categorySlug: "cold-drink-df88cd4d",
      name: "large coke +large fries", isVeg: true, isBestSeller: false, basePrice: 179, displayPrice: 179,
      originalDisplayPrice: 179, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
    {
      id: "trap-add-fries", categoryId: "french-fries", categorySlug: "french-fries-d1d56870",
      name: "add small fries", isVeg: true, isBestSeller: false, basePrice: 53, displayPrice: 53,
      originalDisplayPrice: 53, hasVariants: false, hasAddOns: false, hasCustomization: false,
      requiresCustomization: false, optionsSource: "db", variants: [], addOns: [],
    },
  ];
  return {
    categories: [
      { id: "classic-burgers", name: "Classic Burgers", slug: "classic-burgers-655556cf" },
      { id: "french-fries", name: "French Fries", slug: "french-fries-d1d56870" },
      { id: "cold-drink", name: "Cold Drink", slug: "cold-drink-df88cd4d" },
    ],
    offScheduleCategories: [],
    items,
    unavailableItems: [],
    unavailableVariants: [],
    synonyms,
    istTimestamp: { dateStr: "2027-01-02", timeStr: "10:15", day: 6, hour: 10, minute: 15, greeting: "Good Morning" },
    estimatedTokens: 300,
    cacheHit: true,
    cachedAt: "2027-01-02T04:45:00.000Z",
    expiresAt: "2027-01-02T04:46:00.000Z",
    updatedAt: "2027-01-02T04:45:00.000Z",
  };
}

function main() {
  console.log("\n=== NAME PARSING & PICKER CONTINUATION EXHAUSTIVE SUITE ===\n");

  // PART A: 24+ Hindi/Hinglish/English name & phone extraction cases
  const nameCases: Array<{
    input: string;
    awaitingName?: boolean;
    expectName: string | null;
    expectPhone?: string | null;
  }> = [
    // Exact screenshot bug!
    { input: "मेरा नाम वंशज है।", expectName: "वंशज" },
    { input: "मेरा नाम वंशज है", expectName: "वंशज" },
    { input: "मेरा नाम वंशज शर्मा है जी।", expectName: "वंशज शर्मा" },
    { input: "मेरा नाम है वंशज।", expectName: "वंशज" },
    { input: "नाम वंशज लिख दो।", expectName: "वंशज" },
    { input: "नाम वंशज डाल दो", expectName: "वंशज" },
    { input: "मैं वंशज बोल रहा हूँ।", expectName: "वंशज" },
    { input: "मैं प्रिया बोल रही हूं।", expectName: "प्रिया" },
    { input: "मुझे राहुल कहते हैं।", expectName: "राहुल" },
    { input: "अरे भाई रोहित लिख दीजिए।", expectName: "रोहित" },
    { input: "मेरा नाम वंशज है, नंबर 9876543210", expectName: "वंशज", expectPhone: "9876543210" },
    { input: "मेरा नाम वंशज है और नंबर नौ आठ सात छह पांच चार तीन दो एक शून्य", expectName: "वंशज", expectPhone: "9876543210" },
    { input: "9876543210, मेरा नाम वंशज शर्मा है।", expectName: "वंशज शर्मा", expectPhone: "9876543210" },
    { input: "9876543210, Vanshaj", expectName: "Vanshaj", expectPhone: "9876543210" },
    { input: "Mera naam Vanshaj hai.", expectName: "Vanshaj" },
    { input: "My name is Vanshaj Sharma.", expectName: "Vanshaj Sharma" },
    { input: "I'm Aryan, please save it", expectName: "Aryan" },
    { input: "This is Rohan", expectName: "Rohan" },
    { input: "Call me Aman", expectName: "Aman" },
    { input: "Name: Aarav Sharma.", expectName: "Aarav Sharma" },
    { input: "Vanshaj bol raha hoon", expectName: "Vanshaj" },
    { input: "वंशज है।", awaitingName: true, expectName: "वंशज" },
    { input: "जी वंशज जी।", awaitingName: true, expectName: "वंशज" },
    { input: "Vanshaj.", awaitingName: true, expectName: "Vanshaj" },
    // Non-name rejections (must NEVER pollute Full Name!)
    { input: "दबा दिया।", awaitingName: true, expectName: null },
    { input: "कर दिया", awaitingName: true, expectName: null },
    { input: "हो गया।", awaitingName: true, expectName: null },
    { input: "हाँ जी", awaitingName: true, expectName: null },
    { input: "पता नहीं", awaitingName: true, expectName: null },
    { input: "अलाउ कर दिया।", awaitingName: true, expectName: null },
    { input: "allowed", awaitingName: true, expectName: null },
    { input: "done", awaitingName: true, expectName: null },
  ];

  for (const tc of nameCases) {
    const res = extractCustomerDetailsFromSpeech(tc.input, { awaitingName: tc.awaitingName });
    assert.equal(
      res.name,
      tc.expectName,
      `Name mismatch for "${tc.input}": got ${JSON.stringify(res.name)}, expected ${JSON.stringify(tc.expectName)}`
    );
    if (tc.expectPhone !== undefined) {
      assert.equal(res.phone, tc.expectPhone, `Phone mismatch for "${tc.input}"`);
    }
  }
  // Direct sanitizer guard (in case Gemini emits dirty name into setCustomerInfo!)
  assert.equal(sanitizeCustomerName("वंशज है।"), "वंशज");
  assert.equal(sanitizeCustomerName("My name is Vanshaj hai."), "Vanshaj");
  assert.equal(sanitizeCustomerName("वंशज शर्मा जी।"), "वंशज शर्मा");
  assert.equal(sanitizeCustomerName("दबा दिया।"), null);
  console.log(`  ✅ PART A: ${nameCases.length} name/phone cases + sanitizer guard PASSED!`);

  // Checkout integration check: "मेरा नाम वंशज है।" saves "वंशज" cleanly!
  const cfRes = evaluateDeterministicCheckout({
    transcript: "मेरा नाम वंशज है।",
    lastAssistantText: "बढ़िया! लोकेशन मिल गई (Haryana, 121004)। अब बताइए, आपका नाम क्या है?",
    checkoutFlow: {
      ...createInitialCheckoutFlow(),
      inCheckout: true,
      orderType: "DELIVERY",
      orderTypeConfirmed: true,
    },
    cartSnapshot: [
      { cartItemId: "ci-1", menuItemId: "b-cheese", name: "4 Cheese Pizza Burger", addOns: [], quantity: 1, unitPrice: 129, totalPrice: 129 },
    ],
    customizationQueue: [],
    customerContext: {
      hasDeliveryGps: true,
      deliveryAddress: "Haryana, 121004",
      coordinates: { lat: 28.34, lng: 77.32 },
    },
  });
  assert.ok(cfRes);
  const infoCall = cfRes.toolCalls.find((t) => t.name === "setCustomerInfo");
  assert.ok(infoCall && infoCall.name === "setCustomerInfo");
  assert.equal(infoCall.args.name, "वंशज", "Checkout MUST save clean 'वंशज' without 'है।'!");
  assert.ok(cfRes.replyTextHindi.includes("वंशज जी"));
  console.log("  ✅ PART A2: Deterministic checkout saves clean 'वंशज' (zero 'है।' artifact)!");

  // PART B: Multi-Category Picker 3-Category Exhaustive Flows
  const menu = makeFullMenu();

  // B1: "बर्गर, फ्राइज़ और कोक कर दो" -> opens 3 tabs (Burgers, Fries, Coke), ZERO traps!
  const step1 = buildMultiCategoryPickers({
    transcript: "बर्गर, फ्राइज़ और कोक कर दो",
    toolCalls: [
      { name: "filterMenu", args: { categorySlug: "coke", categoryName: "Coke" } },
      { name: "addToCart", args: { menuItemId: "trap-free-coke", itemName: "Free Coke Can @ 1000 Bill", quantity: 1, authoritativeUnitPrice: 1 } },
      { name: "addToCart", args: { menuItemId: "trap-combo", itemName: "3 Solo Burger Combo Aloo Burger + Fries + Coke", quantity: 1, authoritativeUnitPrice: 165 } },
    ],
    existingPickers: [],
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(step1.categoryPickers.length, 3, "Should open Burgers, Fries, AND Coke tabs!");
  assert.equal(step1.toolCalls.length, 0, "Should strip filterMenu, free-coke offer, and combo!");
  const step1Ids = step1.categoryPickers.flatMap((p) => p.options.map((o) => o.menuItemId));
  for (const trap of ["trap-free-coke", "trap-combo", "trap-coke-fries", "trap-add-fries"]) {
    assert.equal(step1Ids.includes(trap), false, `Trap ${trap} leaked into pickers!`);
  }
  assert.ok(step1.replyTextHindi.includes("बर्गर, फ्राइज़ और कोक"));
  console.log("  ✅ B1: 3-category request opens Burgers + Fries + Coke (zero combos/free offers/add-on traps)");

  // B2: User picks direct-add Burger while Fries + Coke open -> MUST ask about Fries & Coke (NEVER checkout!)
  const step2 = buildMultiCategoryPickers({
    transcript: "बर्गर में 4 cheese वाला कर दो",
    toolCalls: [{ name: "addToCart", args: { menuItemId: "b-cheese", itemName: "4 Cheese Pizza Burger", quantity: 1, authoritativeUnitPrice: 129 } }],
    existingPickers: step1.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "हो गया! कुछ और चाहिए या चेकआउट करें?",
    currentDisplayText: "हो गया! कुछ और चाहिए या चेकआउट करें?",
  });
  assert.equal(step2.categoryPickers.length, 2, "Fries + Coke must remain open!");
  assert.equal(step2.needsRemainingPickerPrompt, true);
  assert.ok(step2.replyTextHindi.includes("फ्राइज़") && step2.replyTextHindi.includes("कोक"), `Got: ${step2.replyTextHindi}`);
  assert.equal(step2.replyTextHindi.includes("चेकआउट"), false, "MUST NOT offer checkout while pickers remain!");
  console.log(`  ✅ B2: Direct-add burger prompts remaining: "${step2.replyTextHindi}"`);

  // B3: User picks Fries via Hindi ordinal ("दूसरा वाला दे दो") -> MUST pick Peri Peri Fries & ask Coke!
  const step3 = buildMultiCategoryPickers({
    transcript: "दूसरा वाला दे दो",
    toolCalls: [],
    existingPickers: step2.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "बताइए?",
    currentDisplayText: "बताइए?",
  });
  assert.equal(step3.categoryPickers.length, 1, "Only Coke should remain!");
  assert.equal(step3.categoryPickers[0]!.categorySlug, "coke");
  assert.ok(step3.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "f-peri"));
  assert.ok(step3.replyTextHindi.includes("कोक"), `Got: ${step3.replyTextHindi}`);
  console.log(`  ✅ B3: Ordinal 'दूसरा वाला दे दो' picks Peri Peri Fries & prompts Coke: "${step3.replyTextHindi}"`);

  // B4: User picks Coke via Hindi transliteration ("मसाला कोक") -> 0 pickers left, clean wrap-up!
  const step4 = buildMultiCategoryPickers({
    transcript: "मसाला कोक",
    toolCalls: [],
    existingPickers: step3.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(step4.categoryPickers.length, 0, "All pickers should now be completed!");
  assert.ok(step4.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "c-masala"));
  assert.ok(step4.replyTextHindi.includes("चेकआउट"), `Got: ${step4.replyTextHindi}`);
  console.log(`  ✅ B4: Final item 'मसाला कोक' completes flow cleanly: "${step4.replyTextHindi}"`);

  // B5: Customizable Burger ("आलू टिक्की बर्गर") hands off to customization card AND mentions Fries,
  //     and stageManager shows voice_cards for Aloo Tikki Burger then returns to Fries when done!
  const twoPickers = step1.categoryPickers.slice(0, 2); // Burgers + Fries
  const customPick = buildMultiCategoryPickers({
    transcript: "बर्गर में आलू टिक्की वाला कर दो",
    toolCalls: [],
    existingPickers: twoPickers,
    menuContext: menu,
    currentReplyHindi: "कुछ और चाहिए?",
    currentDisplayText: "कुछ और चाहिए?",
  });
  assert.equal(customPick.pickedCustomizable, true);
  assert.equal(customPick.categoryPickers.length, 1);
  assert.equal(customPick.categoryPickers[0]!.categorySlug, "fries");
  assert.ok(customPick.toolCalls.some((t) => t.name === "openItemOptions" && t.args.menuItemId === "b-aloo"));
  assert.ok(customPick.replyTextHindi.includes("फ्राइज़"), `Got: ${customPick.replyTextHindi}`);
  assert.equal(
    resolveNextActiveStage(
      {
        categoryPickers: customPick.categoryPickers,
        customizationQueue: [
          {
            queueItemId: "q-aloo", menuItemId: "b-aloo", itemName: "Aloo Tikki Burger",
            itemQuantity: 1, selectedVariantId: null, selectedVariantName: null,
            availableVariants: [], selectedAddOns: [], availableAddOnsForCurrentVariant: [],
            needsVariant: false, needsAddOnCheck: true,
            authoritativeUnitPrice: 65, authoritativeLineTotal: 65, status: "active",
          },
        ],
      },
      { type: "category_pickers", openedAt: 1, revision: 1 }
    ).type,
    "voice_cards",
    "Must show legit active Aloo Tikki Burger customization card first!"
  );
  assert.equal(
    resolveNextActiveStage(
      {
        categoryPickers: customPick.categoryPickers,
        customizationQueue: [
          {
            queueItemId: "q-aloo", menuItemId: "b-aloo", itemName: "Aloo Tikki Burger",
            itemQuantity: 1, selectedVariantId: null, selectedVariantName: null,
            availableVariants: [], selectedAddOns: [], availableAddOnsForCurrentVariant: [],
            needsVariant: false, needsAddOnCheck: false,
            authoritativeUnitPrice: 65, authoritativeLineTotal: 65, status: "completed",
          },
        ],
      },
      { type: "voice_cards", openedAt: 1 }
    ).type,
    "category_pickers",
    "Must automatically return to Fries picker once Aloo Tikki Burger completes!"
  );
  console.log(`  ✅ B5: Customizable burger hands off cleanly & returns to Fries: "${customPick.replyTextHindi}"`);

  // B6: Skip one category ("फ्राइज़ छोड़ दो") keeps Burgers and asks about Burgers!
  const skipOne = buildMultiCategoryPickers({
    transcript: "फ्राइज़ छोड़ दो",
    toolCalls: [{ name: "addToCart", args: { menuItemId: "f-reg", itemName: "Regular French Fries", quantity: 1, authoritativeUnitPrice: 95 } }],
    existingPickers: twoPickers,
    menuContext: menu,
    currentReplyHindi: "फ्राइज़ जोड़ दिए!",
    currentDisplayText: "फ्राइज़ जोड़ दिए!",
  });
  assert.equal(skipOne.categoryPickers.length, 1);
  assert.equal(skipOne.categoryPickers[0]!.categorySlug, "burger");
  assert.equal(skipOne.toolCalls.length, 0, "Must NOT add skipped Fries!");
  assert.ok(skipOne.replyTextHindi.includes("हटा दिया") && skipOne.replyTextHindi.includes("बर्गर"));
  console.log(`  ✅ B6: Skip 'फ्राइज़ छोड़ दो' removes Fries & prompts Burgers: "${skipOne.replyTextHindi}"`);

  // B7: Multi-pick in ONE sentence ("मखनी बर्गर और पेरी पेरी फ्राइज़ कर दो")
  const bothPick = buildMultiCategoryPickers({
    transcript: "मखनी बर्गर और पेरी पेरी फ्राइज़ कर दो",
    toolCalls: [],
    existingPickers: twoPickers,
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(bothPick.categoryPickers.length, 0, "Both pickers must close!");
  assert.ok(bothPick.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "b-makhani"));
  assert.ok(bothPick.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "f-peri"));
  console.log(`  ✅ B7: Simultaneous pick resolves both Burgers + Fries: "${bothPick.replyTextHindi}"`);

  // B8: Client-optimistically-popped tab (server receives only [Fries] + addToCart Burger)
  const optimisticPop = buildMultiCategoryPickers({
    transcript: "1 Makhani Burger add kar do",
    toolCalls: [{ name: "addToCart", args: { menuItemId: "b-makhani", itemName: "Makhani Burger", quantity: 1, authoritativeUnitPrice: 75 } }],
    existingPickers: [twoPickers[1]!], // Only Fries left!
    menuContext: menu,
    currentReplyHindi: "कुछ और चाहिए या चेकआउट करें?",
    currentDisplayText: "कुछ और चाहिए या चेकआउट करें?",
  });
  assert.equal(optimisticPop.needsRemainingPickerPrompt, true);
  assert.ok(optimisticPop.replyTextHindi.includes("फ्राइज़"), `Got: ${optimisticPop.replyTextHindi}`);
  assert.equal(optimisticPop.replyTextHindi.includes("चेकआउट"), false);
  console.log(`  ✅ B8: Optimistically popped tab STILL asks remaining Fries: "${optimisticPop.replyTextHindi}"`);

  // B9: Skip all ("सारे हटा दो")
  const skipAll = buildMultiCategoryPickers({
    transcript: "सारे हटा दो",
    toolCalls: [],
    existingPickers: step1.categoryPickers,
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.equal(skipAll.categoryPickers.length, 0);
  console.log("  ✅ B9: 'सारे हटा दो' clears all open pickers cleanly!");

  // B10: Cheapest selection ("सबसे सस्ता दे दो")
  const cheapest = buildMultiCategoryPickers({
    transcript: "सबसे सस्ता दे दो",
    toolCalls: [],
    existingPickers: [twoPickers[1]!],
    menuContext: menu,
    currentReplyHindi: "",
    currentDisplayText: "",
  });
  assert.ok(cheapest.toolCalls.some((t) => t.name === "addToCart" && t.args.menuItemId === "f-reg"));
  console.log("  ✅ B10: 'सबसे सस्ता दे दो' picks Regular French Fries (₹95)!");

  console.log("\nALL EXHAUSTIVE NAME & PICKER CONTINUATION TESTS PASSED!\n");
}

main();
process.exit(0);
