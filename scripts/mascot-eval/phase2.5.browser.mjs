import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34195";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(db.pathname, "/phase22");
assert.equal(process.env.MASCOT_DRY_RUN, "true");

const T1 =
  "मुझे एक बहुत ही महंगा pizza order करना है large size का जिसके अंदर मुझे उस pizza से related जितने भी add-ons हैं वो सब उसके अंदर integrate चाहिए और इसका combo बना के cart में add कर दो।";
const T2 =
  "uh yes, add it and uh but but there is a thing uh it was a bit uh expensive for me. uh can you just uh you know.";
const T3 = "This was bit expensive for me. uh remove uh all the add-ons. uh and uh";
const T4 = "Yes, remove it from add from the cart.";
const T5 = "I said you to only remove the add-ons, not the pizza.";

const client = new Client({ connectionString: db.href });
await client.connect();
const orderCount = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await orderCount();

const server = spawn(
  process.execPath,
  [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "34195"],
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
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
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
    return { data, route: res.headers()["x-mascot-route-path"] };
  }
  const cart = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-cart") ?? "null")?.state.items ?? [],
    );
  const journey = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")));

  await page.goto(origin);
  await open();

  // T1 (+ T2 if proposed) -> 1 Maharaja Large + 11 add-ons (₹1980)
  const { data: d1 } = await send(T1);
  if (!d1.edit) {
    const { data: d2 } = await send(T2);
    assert.equal(d2.edit?.action, "add");
  }
  const cFull = await cart();
  assert.equal(cFull.length, 1);
  assert.equal(cFull[0].menuItemId, "maharaja");
  assert.equal(cFull[0].variant.id, "m-lg");
  assert.equal(cFull[0].addOns.length, 11);
  assert.equal(cFull[0].totalPrice, 1980);
  console.log("Browser T1/T2 PASS: { qty: 1, addOns: 11, subtotal: 1980 }");

  // T3: Price complaint + "remove all the add-ons" -> ALL 11 removed (₹840/₹42/₹882), pizza kept!
  const { data: d3 } = await send(T3);
  assert.equal(d3.edit?.action, "removeExtras");
  const cAfterRemove = await cart();
  assert.equal(cAfterRemove.length, 1);
  assert.equal(cAfterRemove[0].id, cFull[0].id);
  assert.equal(cAfterRemove[0].variant.id, "m-lg");
  assert.equal(cAfterRemove[0].quantity, 1);
  assert.equal(cAfterRemove[0].addOns.length, 0);
  assert.equal(cAfterRemove[0].totalPrice, 840);
  assert.equal((await journey()).focus?.targetKind, "addons");
  assert.match(await log.innerText(), /Subtotal ₹840 · GST ₹42 · Delivery ₹0 · Total ₹882/);
  console.log("Browser T3 PASS: ALL 11 add-ons removed, base pizza kept (₹840/₹42/₹882)");

  // Reload & reopen -> typed focus & base pizza persist!
  await page.reload();
  await open();
  assert.deepEqual(await cart(), cAfterRemove);
  assert.equal((await journey()).focus?.targetKind, "addons");

  // T4: Garbled pronoun follow-up MUST NOT delete pizza!
  const { data: d4, route: r4 } = await send(T4);
  assert.equal(r4, "pronoun_addons_already_gone");
  assert.deepEqual(d4.toolCalls, []);
  assert.deepEqual(await cart(), cAfterRemove);
  console.log("Browser T4 PASS: Ambiguous pronoun preserved base pizza");

  // T5: Corrective intent confirms base pizza is still in cart with 0 add-ons (no duplicate!)
  const { data: d5 } = await send(T5);
  assert.deepEqual(d5.toolCalls, []);
  assert.deepEqual(await cart(), cAfterRemove);
  console.log("Browser T5 PASS: Corrective check preserved exact single base line");

  // /cart and /checkout sync (₹840 / ₹42 / ₹882)
  await page.goto(origin + "/cart");
  await page.locator("#order-summary-section").waitFor();
  const bill = await page.locator("#order-summary-section").innerText();
  for (const v of ["₹840", "₹42", "₹882"]) assert.ok(bill.includes(v), bill);
  await context.clearPermissions();
  await page.goto(origin + "/checkout");
  await page.getByText("₹882", { exact: true }).first().waitFor({ state: "attached" });
  console.log("Browser /cart + /checkout sync PASS (₹840 / ₹42 / ₹882)");

  assert.equal(await orderCount(), before);
  console.log("ALL PHASE 2.5 BROWSER CHECKS PASSED — 0 orders created");
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
