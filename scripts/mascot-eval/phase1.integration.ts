import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { MODEL_TOOLS } from "@/lib/mascot/geminiClient";
import { POST } from "@/app/api/mascot/chat/route";
import { checkoutIntent } from "@/lib/mascot/checkout";
import { resetSessionMachineState } from "@/lib/mascot/stateMachine";
import { validateAndSanitizeToolCalls } from "@/lib/mascot/toolValidator";
import { getLiveMenuContext } from "@/lib/mascot/menuContext";
import prisma from "@/lib/prisma";
import type { MascotChatRequestValue } from "@/lib/mascot/schemas";

// Only run against a disposable cluster, with mail restricted to loopback.
async function main() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.host, "127.0.0.1:55489");
  assert.equal(url.username, "qa");
  assert.equal(process.env.SMTP_HOST, "127.0.0.1");
  assert.equal(process.env.MASCOT_DRY_RUN, "false");
  process.env.MASCOT_RL_CHAT_MAX = "200";
  const category = await prisma.category.upsert({
    where: { slug: "pizza" },
    create: { name: "Pizza", slug: "pizza" },
    update: {},
  });
  const product = await prisma.menuItem.upsert({
    where: { slug: "qa-classic" },
    update: {},
    create: {
      categoryId: category.id,
      name: "QA Classic",
      slug: "qa-classic",
      basePrice: 127,
      displayOrder: 1,
    },
  });
  const other = await prisma.menuItem.upsert({
    where: { slug: "qa-special" },
    update: {},
    create: {
      categoryId: category.id,
      name: "QA Special",
      slug: "qa-special",
      basePrice: 189,
      displayOrder: 2,
      variants: { create: { name: "Large", variantGroup: "Size", priceModifier: 201.5 } },
      addOns: {
        create: {
          addOn: { create: { name: "QA Extra", price: 15, addonGroup: "Extras" } },
          priceOverride: 12,
        },
      },
    },
    include: { variants: true, addOns: { include: { addOn: true } } },
  });
  function request(): MascotChatRequestValue {
    return {
      sessionId: "mascot-" + crypto.randomUUID(),
      transcript: "Yes, confirm and place my order.",
      history: [],
      customerContext: {
        orderType: "DINE_IN",
        hasDeliveryGps: false,
        currentPage: "/",
        hasSeenSummary: false,
      },
      journey: {
        cartId: crypto.randomUUID(),
        pending: "checkout",
        fee: 0,
        changed: false,
        references: [],
        preferences: [],
      },
      cartSnapshot: [
        {
          cartItemId: crypto.randomUUID(),
          menuItemId: product.id,
          name: product.name,
          quantity: 1,
          totalPrice: 127,
          unitPrice: 127,
          addOns: [],
        },
      ],
    };
  }
  async function send(body: MascotChatRequestValue, text = body.transcript, preview = false) {
    const res = await POST(
      new NextRequest("http://localhost/api/mascot/chat", {
        method: "POST",
        headers: { "x-mascot-eval": String(preview) },
        body: JSON.stringify({ ...body, transcript: text }),
      }),
    );
    return { status: res.status, headers: res.headers, data: await res.json() };
  }
  const start = await prisma.order.count();
  const req = request();
  const responses = await Promise.all(Array.from({ length: 5 }, () => send(req)));
  const receipt = responses[0].data.receipt;
  assert.ok(receipt?.orderNumber, JSON.stringify(responses[0].data));
  assert.equal(receipt.totalAmount, 133);
  assert.equal(receipt.status, "PENDING");
  for (const res of [...responses, await send(req, "Haan, order kar do."), await send(req)]) {
    assert.equal(res.status, 200);
    assert.deepEqual(res.data.receipt, receipt);
    assert.equal(res.data.needsConfirmation, false);
    assert.doesNotMatch(res.data.displayText, /\?/);
  }
  assert.equal(await prisma.order.count(), start + 1);
  assert.equal(
    (await prisma.menuItem.findUniqueOrThrow({ where: { id: product.id } })).totalOrders,
    product.totalOrders + 1,
  );
  console.log(
    "TC-001/002/005/006/011: one persisted order, same receipt on five concurrent sends and two replays",
  );

  for (const text of [
    "Yes.",
    "Confirm.",
    "Yes, confirm it.",
    "Place my order.",
    "Confirm my order.",
    "Proceed with checkout.",
    "Go ahead.",
    "Okay",
    "Haan, order kar do.",
    "Haan, confirm hai.",
    "Order place kar do.",
    "Bill bana do aur order confirm kar do.",
    "Theek hai, kar do.",
    "हाँ",
    "हाँ, ऑर्डर कर दो।",
    "Haan, confirm hai, order place kar do",
  ]) {
    assert.equal(checkoutIntent(text, "confirm"), "submit", text);
  }
  for (const text of ["Yes", "Okay", "Go ahead", "haan", "Confirm it"])
    assert.equal(checkoutIntent(text, "other"), null);
  for (const text of [
    "do not place my order",
    "yes add cheese",
    "cancel",
    "order mat kar do",
    "Is my order confirmed?",
  ])
    assert.equal(checkoutIntent(text, "confirm"), null);
  const menu = await getLiveMenuContext();
  const tools = validateAndSanitizeToolCalls({
    request: req,
    menuContext: menu,
    rawToolCalls: [{ name: "submitOrderToPOS" }, { name: "submitOrderToPOS" }],
  });
  assert.equal(tools.toolCalls.length, 0);
  assert.equal(
    MODEL_TOOLS.some((t) => t.name === "submitOrderToPOS"),
    false,
  );
  const empty = request();
  empty.cartSnapshot = [];
  assert.match((await send(empty)).data.displayText, /empty/);
  console.log(
    "TC-003/004/007/009: multilingual commands, empty cart, unrelated affirmatives, duplicate model calls",
  );

  const edit = request();
  const review = await send(edit, "Order summary dikhao");
  assert.equal(review.data.pending, "confirm");
  edit.journey!.pending = "confirm";
  edit.journey!.quote = review.headers.get("x-mascot-confirmation-token")!;
  assert.ok(edit.journey!.quote);
  edit.cartSnapshot[0].quantity = 2;
  edit.cartSnapshot[0].totalPrice = 254;
  const stale = await send(edit, "Yes");
  assert.match(stale.data.displayText, /changed/);
  assert.equal(stale.data.receipt, undefined);
  edit.journey!.quote = stale.headers.get("x-mascot-confirmation-token")!;
  const price = request();
  price.cartSnapshot[0].unitPrice = 1;
  assert.equal((await send(price)).data.summary[0].unitPrice, 127);
  const staleInfo = request();
  staleInfo.journey!.quote = (await send(staleInfo, "checkout")).headers.get(
    "x-mascot-confirmation-token",
  )!;
  staleInfo.journey!.pending = "confirm";
  staleInfo.customerContext.name = "QA";
  assert.match((await send(staleInfo, "Yes")).data.displayText, /changed/);
  const missing = request();
  missing.cartSnapshot[0].menuItemId = "unavailable-fixture";
  assert.match((await send(missing)).data.displayText, /unavailable/);
  const pickup = request();
  pickup.customerContext.orderType = "PICKUP";
  assert.equal((await send(pickup)).headers.get("x-mascot-customer-fields"), "phone");
  pickup.customerContext.phone = "9000000000";
  pickup.customerContext.orderType = "DELIVERY";
  assert.equal((await send(pickup)).headers.get("x-mascot-customer-fields"), "address,gps");
  const preview = await send(request(), "Place my order", true);
  assert.equal(preview.data.preview, true);
  assert.equal(await prisma.order.count(), start + 1);
  resetSessionMachineState(edit.sessionId);
  const placed = await send(edit, "Yes");
  assert.equal(placed.data.receipt.totalAmount, 267);
  assert.deepEqual((await send(edit, "Yes")).data.receipt, placed.data.receipt);
  console.log(
    "TC-010/012/018: changed quote rejected, delivery and phone gates, evaluation safety, restored confirmation",
  );

  const special = request();
  special.cartSnapshot = [
    {
      cartItemId: crypto.randomUUID(),
      quantity: 2,
      menuItemId: other.id,
      name: other.name,
      variantId: other.variants[0].id,
      variantName: "Large",
      unitPrice: 201.5,
      totalPrice: 451,
      addOns: [{ id: other.addOns[0].addOnId, name: "QA Extra", price: 12, quantity: 2 }],
    },
  ];
  const bill = await send(special);
  assert.equal(bill.data.receipt.totalAmount, 474);
  const db = await prisma.order.findUniqueOrThrow({
    where: { orderNumber: bill.data.receipt.orderNumber },
    include: { items: { include: { addOns: true } } },
  });
  assert.equal(Number(db.taxAmount), 22.55);
  assert.equal(Number(db.items[0].addOns[0].addonPrice), 12);
  assert.equal(db.items[0].variantName, "Large");
  console.log("Variant, add-on override, quantity, tax and final rounding verified in PostgreSQL");

  const browse = request();
  const list = await send(browse, "Pizza dikhao");
  assert.equal(list.data.toolCalls[0].name, "filterMenu");
  browse.journey!.references = list.data.references;
  assert.equal(browse.journey!.references.length, 2);
  assert.match((await send(browse, "Add it to my cart")).data.displayText, /Which/);
  const first = await send(browse, "Pehle wala dikhao");
  assert.deepEqual(first.data.references, [product.id]);
  browse.journey!.references = first.data.references;
  browse.history = Array.from({ length: 12 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user",
    text: String(i),
  }));
  assert.equal((await send(browse, "Isko add kar do")).data.toolCalls[0].args.menuItemId, product.id);
  assert.equal((await send(browse, "Remove the previous one")).data.toolCalls[0].name, "removeFromCart");
  empty.journey!.lastCartId = req.journey!.cartId;
  assert.equal((await send(empty, "What did I order?")).data.receipt, undefined);
  empty.sessionId = req.sessionId;
  assert.deepEqual((await send(empty, "What did I order?")).data.receipt, receipt);
  empty.sessionId = "invalid";
  assert.equal((await send(empty)).status, 400);
  console.log("TC-017/019/023/024: menu, reference resolution, isolation and invalid ID");

  // Force a real server-side write failure in this process only. No schema changes.
  const pool = globalThis.pgPoolGlobal;
  assert.ok(pool);
  const connections = await Promise.all(Array.from({ length: 5 }, () => pool.connect()));
  for (const connection of connections) {
    await connection.query("SET default_transaction_read_only = on");
    connection.release();
  }
  const priorCount = await prisma.order.count();
  const failed = await send(request());
  assert.equal(failed.status, 503);
  assert.equal(failed.data.receipt, undefined);
  assert.equal(failed.data.errorCode, "ORDER_FAILED");
  assert.equal(await prisma.order.count(), priorCount);
  console.log("TC-008: read-only PostgreSQL refused the write, no receipt or additional order");
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
