import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34191";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(db.pathname, "/phase2");
assert.equal(process.env.MASCOT_DRY_RUN, "true");
const baseline = process.argv.includes("--baseline");
const removalBaseline = process.argv.includes("--removal-baseline");
const preload = require.resolve("./phase2.provider.cjs");
const client = new Client({ connectionString: db.href });
await client.connect();
const count = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await count();
const server = spawn(
  process.execPath,
  [
    ...(baseline || removalBaseline ? ["--require", preload] : []),
    require.resolve("next/dist/bin/next"),
    "start",
    "-H",
    "127.0.0.1",
    "-p",
    "34191",
  ],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      MASCOT_SKIP_TTS_WARMUP: "true",
      MASCOT_RL_CHAT_MAX: "100",
      GEMINI_API_KEY: baseline || removalBaseline ? "phase2-fixture" : " ",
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
  let drop = false;
  let invalidEdit = false;
  let turns = 0;
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
    if (url.endsWith("/chat")) {
      turns++;
      if (invalidEdit) {
        invalidEdit = false;
        const res = await route.fetch();
        const data = await res.json();
        data.edit.lineId = "wrong-line";
        return route.fulfill({ response: res, json: data });
      }
      if (drop) {
        drop = false;
        const res = await route.fetch();
        assert.equal(res.status(), 200);
        return route.abort();
      }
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
    if (baseline)
      console.log(
        text,
        data.toolCalls.map((t) => t.name),
        data.displayText,
      );
    return data;
  }
  const cart = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-cart") ?? "null")?.state.items ?? [],
    );
  async function reset() {
    page.once("dialog", (d) => d.accept());
    await button("New conversation").click();
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")).history.length === 1,
    );
  }
  const expensive =
    "Find the most expensive available pizza, choose its most expensive compatible add-ons, double their quantity, then add it to my cart.";
  const recommend = "Show me a pizza with multiple add-on options.";
  const replace = "Replace the previous pizza with this one.";
  await page.goto(origin);
  await open();
  await send(expensive);
  const trimExtras = "यह मेरे को महंगा पड़ रहा है, एक काम कर इसमें से add-ons remove कर दे, जो बहुत ज्यादा महंगे हैं";
  if (removalBaseline) {
    assert.equal((await cart())[0].addOns.length, 2);
    const bad = await send(trimExtras);
    console.log(
      "Before follow-up fix",
      bad.toolCalls.map((t) => t.name),
      "remaining lines",
      (await cart()).length,
    );
    assert.equal((await cart()).length, 0);
  } else if (baseline) {
    console.log("Before fix - ranked configuration", await cart());
    await reset();
    await send("Capsicum Blend Pizza add karo");
    assert.equal((await cart())[0].menuItemId, "caps");
    await send(recommend);
    await send(replace);
    console.log("Before fix - cart awaiting size", await cart());
  } else {
    const journey = () =>
      page.evaluate(() => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")));
    const verifyRanked = async () => {
      const lines = await cart();
      assert.equal(lines.length, 1, JSON.stringify((await journey()).history.at(-1)));
      assert.equal(lines[0].menuItemId, "four");
      assert.equal(lines[0].variant.id, "lg");
      assert.deepEqual(
        lines[0].addOns.map((a) => [a.id, a.quantity, a.price]),
        [
          ["herbs", 2, 56],
          ["olives", 2, 56],
        ],
      );
      assert.equal(lines[0].totalPrice, 544.5);
      assert.match(await log.innerText(), /Added to cart/);
      assert.match(await log.innerText(), /GST ₹27.23 · Delivery ₹0 · Total ₹572/);
      assert.equal((await journey()).pending, "other");
      assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
    };
    await verifyRanked();
    console.log("Chrome ranked configuration + exact extras, bill and no checkout");
    const premium = (await cart())[0];
    const reduced = await send(trimExtras);
    assert.deepEqual(reduced.toolCalls, []);
    assert.equal(reduced.edit?.action, "removeExtras");
    assert.deepEqual(await cart(), [{ ...premium, addOns: [], totalPrice: 320.5 }]);
    assert.match(await log.innerText(), /Removed add-ons/);
    assert.match(await log.innerText(), /GST ₹16.03 · Delivery ₹0 · Total ₹337/);
    assert.equal((await journey()).pending, "other");
    await page.reload();
    await open();
    assert.deepEqual(await cart(), [{ ...premium, addOns: [], totalPrice: 320.5 }]);
    await send(trimExtras);
    assert.equal((await cart())[0].id, premium.id);
    await reset();
    await send("Add the most expensive pizza with all add-ons doubled");
    const withExtras = (await cart())[0];
    assert.equal(withExtras.addOns.length, 3);
    await send("Order summary dikhao");
    assert.ok((await journey()).confirmationToken);
    await send("Isme se mehenge add ons hata do");
    assert.deepEqual(await cart(), [
      { ...withExtras, addOns: withExtras.addOns.filter((a) => a.id === "dip"), totalPrice: 360.5 },
    ]);
    assert.equal((await journey()).confirmationToken, null);
    assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
    assert.match(await log.innerText(), /GST ₹18.03 · Delivery ₹0 · Total ₹379/);
    console.log("Chrome expensive extras removed, base pizza and lower-priced doubled option preserved");
    await reset();
    invalidEdit = true;
    await send(expensive);
    await button("Retry").waitFor();
    assert.deepEqual(await cart(), []);
    assert.doesNotMatch(await log.innerText(), /Added to cart/);
    await button("Retry").click();
    await log.getByText(/Added to cart/).waitFor();
    await verifyRanked();
    console.log("Chrome invalid edit rejected and retried without false success");
    await reset();
    await send("सबसे महंगा पिज्जा चुनो, सबसे महंगे ऐड-ऑन दोगुने करके कार्ट में डाल दो");
    await verifyRanked();
    await reset();
    await send("Sabse mehnga pizza dikhao, sabse mehnge add-ons double karo");
    assert.equal((await cart()).length, 0);
    assert.equal((await journey()).plan.stage, "ready");
    await page.reload();
    await open();
    drop = true;
    const input = page.getByPlaceholder(/Pizza dikhao/);
    await input.fill("haan, wahi wala");
    await input.press("Enter");
    await button("Retry").waitFor();
    assert.equal((await cart()).length, 0);
    await button("Retry").click();
    await log.getByText(/Added to cart/).waitFor();
    await verifyRanked();
    assert.equal((await journey()).history.filter((m) => m.text === "haan, wahi wala").length, 1);
    console.log("Chrome Hindi + Hinglish plan after refresh and lost response retry");
    await reset();
    for (const item of ["Side Bowl", "Capsicum Blend Pizza", "Capsicum Blend Pizza", "Herbal Tea"])
      await send(item + " add karo");
    const prior = await cart();
    assert.deepEqual(
      prior.map((l) => l.menuItemId),
      ["side", "caps", "tea"],
    );
    assert.equal(prior[1].quantity, 2);
    await send("Order summary dikhao");
    assert.ok((await journey()).confirmationToken);
    const rec = await send(recommend);
    assert.match(rec.displayText, /Four Cheese Extravaganza/);
    const question = await send(replace);
    assert.equal(question.plan.stage, "size");
    assert.deepEqual(await cart(), prior);
    assert.equal((await journey()).confirmationToken, null);
    assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
    await send("Jumbo");
    assert.deepEqual(await cart(), prior);
    await page.reload();
    await open();
    const swap = await send("Large");
    assert.equal(swap.edit?.lineId, prior[1].id, JSON.stringify(swap));
    const updated = await cart();
    assert.deepEqual(
      updated.map((l) => l.id),
      prior.map((l) => l.id),
    );
    assert.equal(updated[1].quantity, 2);
    assert.equal(updated[1].menuItemId, "four");
    assert.equal(updated[1].variant.id, "lg");
    assert.equal(updated[1].totalPrice, 641);
    for (const i of [0, 2]) assert.deepEqual(updated[i], prior[i]);
    assert.match(await log.innerText(), /Replaced pizza/);
    assert.match(await log.innerText(), /Subtotal ₹771 · GST ₹38.55 · Delivery ₹0 · Total ₹810/);
    assert.equal((await journey()).pending, "other");
    assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
    const review = await send("Order summary dikhao");
    assert.match(review.displayText, /₹810/);
    await button("Confirm & Send to Kitchen").waitFor();
    assert.ok((await journey()).confirmationToken);
    console.log("Chrome replacement, invalid size preserved, stale quote cleared and explicit review");
    await page.goto(origin + "/cart");
    await page.locator("#order-summary-section").waitFor();
    const bill = await page.locator("#order-summary-section").innerText();
    for (const price of ["₹771", "₹38.55", "₹810"]) assert.ok(bill.includes(price), bill);
    assert.match(await page.locator("body").innerText(), /Four Cheese Extravaganza/);
    console.log("Chrome /cart card, subtotal, GST, total verified");
    await context.clearPermissions();
    await page.goto(origin + "/checkout");
    await page.getByText("₹810", { exact: true }).first().waitFor({ state: "attached" });
    assert.match(await page.locator("body").innerText(), /Four Cheese Extravaganza/);
    console.log("Chrome /checkout payable and destination verified");
  }
  assert.ok(turns);
  assert.equal(await count(), before);
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
