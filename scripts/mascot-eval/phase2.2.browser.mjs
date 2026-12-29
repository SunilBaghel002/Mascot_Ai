import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34192";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(db.pathname, "/phase22");
assert.equal(process.env.MASCOT_DRY_RUN, "true");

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

const client = new Client({ connectionString: db.href });
await client.connect();
const orderCount = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await orderCount();

const server = spawn(
  process.execPath,
  [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "34192"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      MASCOT_SKIP_TTS_WARMUP: "true",
      MASCOT_RL_CHAT_MAX: "200",
      GEMINI_API_KEY: " ",
      SARVAM_API_KEY: " ",
    },
  },
);

let browser;
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => {
      if (/Ready in/i.test(d.toString())) resolve();
    });
    server.once("exit", () => reject(Error("Local test server failed to start")));
    setTimeout(() => reject(Error("Next startup timeout")), 20000).unref();
  });

  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  let dropNext = false;
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
    if (url.endsWith("/chat") && dropNext) {
      dropNext = false;
      const res = await route.fetch();
      assert.equal(res.status(), 200);
      return route.abort();
    }
    return route.continue();
  });

  const button = (name) => page.getByRole("button", { name, exact: true });
  const log = page.getByRole("log");
  async function open() {
    await button("Talk to our Pizzo Bot mascot").click();
    if (await button("Type instead of speaking").count())
      await button("Type instead of speaking").click();
    await log.waitFor();
  }
  async function send(text) {
    const response = page.waitForResponse((r) => r.url().endsWith("/chat"));
    const input = page.getByPlaceholder(/Pizza dikhao/);
    await input.fill(text);
    await input.press("Enter");
    await log.getByText(text, { exact: true }).last().waitFor();
    const res = await response;
    const data = await res.json();
    assert.equal(res.status(), 200, JSON.stringify(data));
    await log.getByRole("status").waitFor({ state: "hidden" });
    return data;
  }
  const cart = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-cart") ?? "null")?.state.items ?? [],
    );
  const journey = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")));
  async function reset() {
    page.once("dialog", (d) => d.accept());
    await button("New conversation").click();
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")).history.length === 1,
    );
  }

  await page.goto(origin);
  await open();

  // Turn 1: Add most expensive pizza (Large) + all 11 add-ons (qty 1)
  const d1 = await send(TURN_1);
  assert.equal(d1.edit?.action, "add");
  const c1 = await cart();
  assert.equal(c1.length, 1);
  assert.equal(c1[0].menuItemId, "maharaja");
  assert.equal(c1[0].variant.id, "m-lg");
  assert.equal(c1[0].quantity, 1);
  assert.equal(c1[0].addOns.length, 11);
  assert.ok(c1[0].addOns.every((a) => a.quantity === 1));
  assert.equal(c1[0].totalPrice, 1980);
  assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
  console.log("Browser Turn 1 PASS:", { qty: c1[0].quantity, addOns: c1[0].addOns.length, total: c1[0].totalPrice });

  // Prior confirmation pending -> Turn 2 must STILL edit add-on quantities & invalidate checkout!
  await send("Order summary dikhao");
  assert.ok((await journey()).confirmationToken);
  await button("Confirm & Send to Kitchen").waitFor();

  // Turn 2: Double all 11 add-ons with lost-response retry (must apply ONCE -> qty 2, NOT 4!)
  dropNext = true;
  const input = page.getByPlaceholder(/Pizza dikhao/);
  await input.fill(TURN_2);
  await input.press("Enter");
  await button("Retry").waitFor();
  assert.equal((await cart())[0].totalPrice, 1980);
  await button("Retry").click();
  await log.getByText(/Updated add-on quantities/).waitFor();
  const c2 = await cart();
  assert.equal(c2.length, 1);
  assert.equal(c2[0].id, c1[0].id);
  assert.equal(c2[0].quantity, 1);
  assert.equal(c2[0].addOns.length, 11);
  assert.ok(c2[0].addOns.every((a) => a.quantity === 2));
  assert.equal(c2[0].totalPrice, 3120);
  assert.equal((await journey()).confirmationToken, null);
  assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
  assert.match(await log.innerText(), /Subtotal ₹3120 · GST ₹156 · Delivery ₹0 · Total ₹3276/);
  console.log("Browser Turn 2 PASS (with retry + stale confirm cleared):", {
    qty: c2[0].quantity,
    addOnQty: c2[0].addOns[0].quantity,
    subtotal: c2[0].totalPrice,
  });

  // Turn 3: Contradiction -> asks remove-all vs qty-1, NO mutation; "Great." does NOT mutate!
  const d3 = await send(TURN_3);
  assert.equal(d3.plan?.action, "extraConflict");
  assert.deepEqual(await cart(), c2);
  const d3Ack = await send(TURN_6);
  assert.equal(d3Ack.plan?.action, "extraConflict");
  assert.deepEqual(await cart(), c2);
  console.log("Browser Turn 3 PASS: contradiction clarified, 'Great.' left cart unchanged");

  // Turn 4: Exact Hindi/Hinglish bulk remove-all ("और कुछ नहीं" works!)
  const d4 = await send(TURN_4);
  assert.equal(d4.edit?.action, "removeExtras");
  const c4 = await cart();
  assert.equal(c4.length, 1);
  assert.equal(c4[0].id, c1[0].id);
  assert.equal(c4[0].variant.id, "m-lg");
  assert.equal(c4[0].quantity, 1);
  assert.equal(c4[0].addOns.length, 0);
  assert.equal(c4[0].totalPrice, 840);
  assert.match(await log.innerText(), /Subtotal ₹840 · GST ₹42 · Delivery ₹0 · Total ₹882/);
  // Verify persistence across reload & reopen + /cart + /checkout
  await page.reload();
  await open();
  assert.deepEqual(await cart(), c4);
  await page.goto(origin + "/cart");
  await page.locator("#order-summary-section").waitFor();
  const billText = await page.locator("#order-summary-section").innerText();
  for (const val of ["₹840", "₹42", "₹882"]) assert.ok(billText.includes(val), billText);
  await context.clearPermissions();
  await page.goto(origin + "/checkout");
  await page.getByText("₹882", { exact: true }).first().waitFor({ state: "attached" });
  console.log("Browser Turn 4 PASS: 0 add-ons persisted across reload, /cart, /checkout (₹840/₹42/₹882)");

  // Turn 5 standalone + Turn 6 "Great." in fresh session
  await page.goto(origin);
  await open();
  await reset();
  await send(TURN_1);
  const c5Before = await cart();
  assert.equal(c5Before[0].addOns.length, 11);
  const d5 = await send(TURN_5);
  assert.equal(d5.edit?.action, "removeExtras");
  const c5 = await cart();
  assert.equal(c5[0].addOns.length, 0);
  assert.equal(c5[0].totalPrice, 840);
  // Set-to-1 flow verified in Chrome too
  await reset();
  await send(TURN_1);
  await send(TURN_2);
  assert.equal((await cart())[0].totalPrice, 3120);
  const dOne = await send("make each add-on quantity 1");
  assert.equal(dOne.edit?.action, "updateAddonQty");
  const cOne = await cart();
  assert.equal(cOne[0].totalPrice, 1980);
  assert.ok(cOne[0].addOns.every((a) => a.quantity === 1));
  console.log("Browser Turn 5 + Set-to-1 PASS: cart verified in sessionStorage");

  assert.equal(await orderCount(), before);
  console.log("ALL PHASE 2.2 BROWSER CHECKS PASSED — 0 orders created");
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
